import { TranscriptionProvider, TranscriptionConfig, TranscriptionCallbacks } from './base';
import { Notice } from 'obsidian';

// 自定义API转录Provider
// 支持用户配置任意的转录API端点
export class CustomProvider extends TranscriptionProvider {
  private ws: WebSocket | null = null;
  private mediaRecorder: MediaRecorder | null = null;
  private chunks: Blob[] = [];
  private useWebSocket: boolean = true;
  private sendInterval: number = 1000;
  private intervalId: number | null = null;

  async startTranscribing(callbacks: TranscriptionCallbacks): Promise<void> {
    try {
      // 1. 初始化音频采集
      await this.initAudioCapture();

      const apiUrl = this.config.apiUrl;
      if (!apiUrl) {
        throw new Error('未配置API地址');
      }

      // 判断使用WebSocket还是HTTP
      this.useWebSocket = apiUrl.startsWith('ws://') || apiUrl.startsWith('wss://');

      if (this.useWebSocket) {
        await this.startWebSocketTranscription(apiUrl, callbacks);
      } else {
        await this.startHttpTranscription(apiUrl, callbacks);
      }
      
      this.isRecording = true;
      
    } catch (err: any) {
      console.error('Transcription start error:', err);
      new Notice(`🎤 麦克风启动失败: ${err.message || '请检查权限'}`, 5000);
      this.stopTranscribing();
      throw err;
    }
  }

  private async startWebSocketTranscription(apiUrl: string, callbacks: TranscriptionCallbacks): Promise<void> {
    // 建立WebSocket连接
    this.ws = new WebSocket(apiUrl);
    
    this.ws.onopen = () => {
      console.log('WebSocket connected to custom API:', apiUrl);
      callbacks.onConnected?.();
      
      // 发送认证信息（如果有）
      if (this.config.apiKey) {
        this.ws?.send(JSON.stringify({
          type: 'auth',
          token: this.config.apiKey,
          ...this.config.extraParams
        }));
      }
    };

    this.ws.onmessage = (event) => {
      try {
        const data = JSON.parse(event.data);
        console.log('Custom API message:', data);
        
        // 通用处理逻辑 - 支持多种响应格式
        const text = data.text || data.transcript || data.result || data.message;
        const isFinal = data.isFinal || data.final || data.done || data.completed;
        
        if (text) {
          callbacks.onTranscript(text, isFinal, Date.now());
        }
        
        if (data.error) {
          callbacks.onError(new Error(data.error));
        }
      } catch (e) {
        // 如果不是JSON，直接当作文本处理
        if (typeof event.data === 'string') {
          callbacks.onTranscript(event.data, true, Date.now());
        }
      }
    };

    this.ws.onerror = (error) => {
      console.error('WebSocket error:', error);
      callbacks.onError(new Error('自定义API连接失败'));
    };

    this.ws.onclose = () => {
      console.log('WebSocket closed');
      callbacks.onDisconnected?.();
      this.isRecording = false;
    };

    // 设置音频处理 - 流式发送PCM数据
    this.setupPCMStreaming();
  }

  private async startHttpTranscription(apiUrl: string, callbacks: TranscriptionCallbacks): Promise<void> {
    // HTTP模式：使用MediaRecorder录制音频片段，然后发送
    if (!this.mediaStream) return;

    // 配置MediaRecorder
    const mimeType = MediaRecorder.isTypeSupported('audio/webm') 
      ? 'audio/webm' 
      : 'audio/mp4';
    
    this.mediaRecorder = new MediaRecorder(this.mediaStream, {
      mimeType,
      audioBitsPerSecond: 16000
    });

    this.mediaRecorder.ondataavailable = (event) => {
      if (event.data.size > 0) {
        this.chunks.push(event.data);
      }
    };

    this.mediaRecorder.onstop = async () => {
      await this.sendAudioToHttpApi(apiUrl, callbacks);
    };

    // 开始录制，每3秒一个片段
    this.mediaRecorder.start(3000);
    
    // 也可以设置定时器发送
    this.intervalId = window.setInterval(async () => {
      if (this.chunks.length > 0 && this.mediaRecorder?.state === 'recording') {
        this.mediaRecorder.requestData();
        await this.sendAudioToHttpApi(apiUrl, callbacks);
      }
    }, this.sendInterval);

    new Notice('🎤 使用HTTP模式录制音频', 3000);
  }

  private async sendAudioToHttpApi(apiUrl: string, callbacks: TranscriptionCallbacks): Promise<void> {
    if (this.chunks.length === 0) return;

    const blob = new Blob(this.chunks, { type: this.mediaRecorder?.mimeType || 'audio/webm' });
    this.chunks = [];

    try {
      const headers: Record<string, string> = {
        'Content-Type': 'audio/webm'
      };
      
      if (this.config.apiKey) {
        headers['Authorization'] = `Bearer ${this.config.apiKey}`;
      }

      // 添加自定义header
      if (this.config.extraParams?.headers) {
        Object.assign(headers, this.config.extraParams.headers);
      }

      const response = await fetch(apiUrl, {
        method: 'POST',
        headers,
        body: blob
      });

      if (!response.ok) {
        throw new Error(`HTTP ${response.status}: ${response.statusText}`);
      }

      const data = await response.json();
      
      // 通用响应解析
      const text = data.text || data.transcript || data.result || data.message ||
                   data.output?.text || data.data?.text;
      
      if (text) {
        callbacks.onTranscript(text, true, Date.now());
      }
    } catch (err: any) {
      console.error('HTTP API error:', err);
      callbacks.onError(new Error(`API请求失败: ${err.message}`));
    }
  }

  private setupPCMStreaming(): void {
    if (!this.audioContext || !this.analyser) return;

    this.audioProcessor = this.audioContext.createScriptProcessor(4096, 1, 1);
    
    this.audioProcessor.onaudioprocess = (e) => {
      if (!this.isRecording || !this.ws || this.ws.readyState !== WebSocket.OPEN) return;
      
      const inputData = e.inputBuffer.getChannelData(0);
      const buffer = this.floatTo16BitPCM(inputData);
      
      // 发送PCM数据
      try {
        // 支持两种模式：直接发送二进制或base64编码
        if (this.config.extraParams?.binaryMode) {
          this.ws.send(buffer.buffer);
        } else {
          const base64 = this.arrayBufferToBase64(buffer.buffer);
          this.ws.send(JSON.stringify({
            type: 'audio',
            data: base64,
            format: 'pcm16',
            sampleRate: 16000
          }));
        }
      } catch (err) {
        console.error('Failed to send audio data:', err);
      }
    };

    this.analyser.connect(this.audioProcessor);
    this.audioProcessor.connect(this.audioContext.destination);
  }

  private arrayBufferToBase64(buffer: ArrayBuffer): string {
    const bytes = new Uint8Array(buffer);
    let binary = '';
    for (let i = 0; i < bytes.byteLength; i++) {
      binary += String.fromCharCode(bytes[i]);
    }
    return btoa(binary);
  }

  stopTranscribing(): void {
    this.isRecording = false;

    // 清除定时器
    if (this.intervalId) {
      clearInterval(this.intervalId);
      this.intervalId = null;
    }

    // 停止MediaRecorder
    if (this.mediaRecorder && this.mediaRecorder.state !== 'inactive') {
      this.mediaRecorder.stop();
    }

    // 关闭WebSocket
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      try {
        this.ws.send(JSON.stringify({ type: 'stop' }));
      } catch (e) {}
      this.ws.close();
    }

    // 停止音频
    this.stopAudioCapture();

    this.ws = null;
    this.mediaRecorder = null;
    this.chunks = [];
  }
}
