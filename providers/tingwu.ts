import { TranscriptionProvider, TranscriptionConfig, TranscriptionCallbacks } from './base';
import { Notice } from 'obsidian';

// 阿里云通义听悟转录Provider
export class TingwuProvider extends TranscriptionProvider {
  private ws: WebSocket | null = null;
  private lastSendTime = 0;
  private sendInterval = 200; // 200ms发送一次

  async startTranscribing(callbacks: TranscriptionCallbacks): Promise<void> {
    try {
      // 1. 初始化音频采集
      await this.initAudioCapture();

      // 2. 创建WebSocket连接
      const wsUrl = `wss://tingwu-realtime.aliyuncs.com/api/v1/realtime?app_key=${this.config.appKey}`;
      
      this.ws = new WebSocket(wsUrl);
      console.log('WebSocket URL:', wsUrl);
      
      this.ws.onopen = () => {
        console.log('WebSocket connected to Tingwu');
        callbacks.onConnected?.();
        console.log('WebSocket connected to Tingwu');
        
        // 发送认证消息
        this.ws?.send(JSON.stringify({
          header: {
            app_key: this.config.appKey,
            token: this.config.apiKey,
            namespace: 'SpeechTranscriber'
          },
          payload: {
            format: 'pcm',
            sample_rate: 16000,
            enable_intermediate_result: true,
            enable_punctuation_prediction: true,
            enable_inverse_text_normalization: true
          }
        }));
      };

      this.ws.onmessage = (event) => {
        try {
          const data = JSON.parse(event.data);
          
          // 转录结果
          if (data.header?.namespace === 'SpeechTranscriber' && 
              data.header?.name === 'TranscriptionResultChanged') {
            const sentences = data.payload?.sentences || [];
            sentences.forEach((sentence: any) => {
              if (sentence.text) {
                callbacks.onTranscript(
                  sentence.text,
                  sentence.status === 2, // 2=最终结果
                  Date.now()
                );
              }
            });
          }
          // 任务失败
          else if (data.header?.name === 'TaskFailed') {
            console.error('Transcription task failed:', data);
            console.error('Transcription service error:', data);
            callbacks.onError(new Error('转录服务错误，请检查API密钥'));
          }
        } catch (e) {
          console.error('WebSocket message parse error:', e);
        }
      };

      this.ws.onerror = (error) => {
        console.error('WebSocket error:', error);
        console.log('Closing WebSocket due to error');
        callbacks.onError(new Error('语音转录连接失败'));
      };

      this.ws.onclose = () => {
        console.log('WebSocket closed, readyState:', this.ws?.readyState);
        callbacks.onDisconnected?.();
        this.isRecording = false;
      };

      // 3. 设置音频处理
      this.setupAudioProcessing(callbacks);
      
      this.isRecording = true;
      
    } catch (err: any) {
      console.error('Transcription start error:', err);
      console.log('Stopping transcription due to error');
      new Notice(`🎤 麦克风启动失败: ${err.message || '请检查权限'}`, 5000);
      this.stopTranscribing();
      throw err;
    }
  }

  private setupAudioProcessing(callbacks: TranscriptionCallbacks): void {
    if (!this.audioContext || !this.analyser) return;

    this.audioProcessor = this.audioContext.createScriptProcessor(4096, 1, 1);
    
    this.audioProcessor.onaudioprocess = (e) => {
      if (!this.isRecording || !this.ws || this.ws.readyState !== WebSocket.OPEN) return;
      
      // 获取单声道PCM数据
      const inputData = e.inputBuffer.getChannelData(0);
      const buffer = this.floatTo16BitPCM(inputData);
      
      // 每200ms发送一次
      const now = Date.now();
      if (now - this.lastSendTime >= this.sendInterval) {
        this.lastSendTime = now;
        
        // 发送音频数据（二进制）
        try {
          console.log('Sending audio data:', buffer.byteLength, 'bytes');
          this.ws.send(buffer.buffer);
        } catch (err) {
          console.error('Failed to send audio data:', err);
        }
      }
    };

    this.analyser.connect(this.audioProcessor);
    this.audioProcessor.connect(this.audioContext.destination);
  }

  stopTranscribing(): void {
    this.isRecording = false;
    
    // 发送停止消息
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      try {
        console.log('Sending stop message');
        this.ws.send(JSON.stringify({
          header: {
            namespace: 'SpeechTranscriber',
            name: 'StopTranscription'
          }
        }));
      } catch (e) {
        console.error('Error sending stop message:', e);
      }
      this.ws.close();
    }
    
    // 停止音频
    console.log('Stopping audio capture');
    this.stopAudioCapture();
    
    this.ws = null;
  }
}
