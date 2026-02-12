import { TranscriptionProvider, TranscriptionConfig, TranscriptionCallbacks } from './base';
import { Notice } from 'obsidian';

// OpenAI Whisper API转录Provider (使用分段HTTP API)
export class WhisperProvider extends TranscriptionProvider {
  private mediaRecorder: MediaRecorder | null = null;
  private chunks: Blob[] = [];
  private intervalId: number | null = null;
  private sendInterval = 5000; // 5秒发送一次

  async startTranscribing(callbacks: TranscriptionCallbacks): Promise<void> {
    try {
      // 1. 初始化音频采集
      await this.initAudioCapture();

      if (!this.mediaStream) {
        throw new Error('无法获取音频流');
      }

      // 2. 设置MediaRecorder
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
        await this.sendAudioToWhisper(callbacks);
      };

      // 3. 开始录制
      this.mediaRecorder.start(1000); // 每秒收集数据
      
      // 4. 设置定时发送
      this.intervalId = window.setInterval(async () => {
        if (this.chunks.length > 0 && this.mediaRecorder?.state === 'recording') {
          this.mediaRecorder.requestData();
          await this.sendAudioToWhisper(callbacks);
        }
      }, this.sendInterval);

      callbacks.onConnected?.();
      this.isRecording = true;
      new Notice('🎤 使用OpenAI Whisper转录', 3000);
      
    } catch (err: any) {
      console.error('Transcription start error:', err);
      new Notice(`🎤 麦克风启动失败: ${err.message || '请检查权限'}`, 5000);
      this.stopTranscribing();
      throw err;
    }
  }

  private async sendAudioToWhisper(callbacks: TranscriptionCallbacks): Promise<void> {
    if (this.chunks.length === 0) return;

    const blob = new Blob(this.chunks, { type: this.mediaRecorder?.mimeType || 'audio/webm' });
    this.chunks = [];

    try {
      const formData = new FormData();
      formData.append('file', blob, 'audio.webm');
      formData.append('model', this.config.model || 'whisper-1');
      formData.append('language', 'zh');
      formData.append('response_format', 'json');

      const response = await fetch('https://api.openai.com/v1/audio/transcriptions', {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${this.config.apiKey}`
        },
        body: formData
      });

      if (!response.ok) {
        const error = await response.json();
        throw new Error(`Whisper API错误: ${error.error?.message || response.statusText}`);
      }

      const data = await response.json();
      
      if (data.text && data.text.trim()) {
        callbacks.onTranscript(data.text, true, Date.now());
      }
    } catch (err: any) {
      console.error('Whisper API error:', err);
      callbacks.onError(new Error(`API请求失败: ${err.message}`));
    }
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

    // 停止音频
    this.stopAudioCapture();

    this.mediaRecorder = null;
    this.chunks = [];
  }
}
