// 转录Provider接口定义

export interface TranscriptionConfig {
  provider: string;
  apiKey: string;
  apiUrl?: string;
  model?: string;
  appKey?: string; // 用于Tingwu和腾讯云
  appId?: string; // 腾讯云 AppId
  extraParams?: Record<string, any>;
  timestampOffset?: number; // 腾讯云时间偏移（秒）
  protocol?: 'websocket' | 'http'; // 协议选择
}

export interface AudioDevice {
  deviceId: string;
  label: string;
  kind: string;
}

export interface TranscriptionCallbacks {
  onTranscript: (text: string, isFinal: boolean, timestamp: number) => void;
  onError: (error: Error) => void;
  onConnected?: () => void;
  onDisconnected?: () => void;
}

export abstract class TranscriptionProvider {
  protected config: TranscriptionConfig;
  protected audioContext: AudioContext | null = null;
  protected mediaStream: MediaStream | null = null;
  protected audioProcessor: ScriptProcessorNode | null = null;
  protected analyser: AnalyserNode | null = null;
  protected isRecording = false;
  protected selectedDeviceId: string | null = null;

  constructor(config: TranscriptionConfig) {
    this.config = config;
  }

  // 抽象方法：开始转录
  abstract startTranscribing(callbacks: TranscriptionCallbacks): Promise<void>;

  // 抽象方法：停止转录
  abstract stopTranscribing(): void;

  // 获取录音状态
  get isTranscribing(): boolean {
    return this.isRecording;
  }

  // 设置音频设备
  setAudioDevice(deviceId: string): void {
    this.selectedDeviceId = deviceId;
  }

  // 获取可用音频设备
  static async getAudioDevices(): Promise<AudioDevice[]> {
    try {
      // 先请求权限，否则标签会是空的
      await navigator.mediaDevices.getUserMedia({ audio: true });
      
      const devices = await navigator.mediaDevices.enumerateDevices();
      return devices
        .filter(device => device.kind === 'audioinput')
        .map(device => ({
          deviceId: device.deviceId,
          label: device.label || `麦克风 ${device.deviceId.slice(0, 8)}...`,
          kind: device.kind
        }));
    } catch (error) {
      console.error('Failed to enumerate audio devices:', error);
      return [];
    }
  }

  // 初始化音频采集
  protected async initAudioCapture(): Promise<MediaStream> {
    const constraints: MediaStreamConstraints = {
      audio: {
        deviceId: this.selectedDeviceId ? { exact: this.selectedDeviceId } : undefined,
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
        sampleRate: 16000, // 大多数STT服务需要16kHz
        channelCount: 1 // 单声道
      } as any
    };

    this.mediaStream = await navigator.mediaDevices.getUserMedia(constraints);
    
    // 创建音频上下文
    this.audioContext = new (window.AudioContext || (window as any).webkitAudioContext)({
      sampleRate: 16000
    });

    const source = this.audioContext.createMediaStreamSource(this.mediaStream);
    this.analyser = this.audioContext.createAnalyser();
    this.analyser.fftSize = 512;

    source.connect(this.analyser);

    return this.mediaStream;
  }

  // 停止音频采集
  protected stopAudioCapture(): void {
    this.mediaStream?.getTracks().forEach(track => track.stop());
    this.audioProcessor?.disconnect();
    this.analyser?.disconnect();
    this.audioContext?.close().catch(() => {});

    this.mediaStream = null;
    this.audioProcessor = null;
    this.analyser = null;
    this.audioContext = null;
    this.isRecording = false;
  }

  // 将Float32Array转换为Int16Array（PCM）
  // 注意：返回的Int16Array使用平台默认字节序，但在volcengine中会转换为大端序
  protected floatTo16BitPCM(input: Float32Array): Int16Array {
    const output = new Int16Array(input.length);
    for (let i = 0; i < input.length; i++) {
      const s = Math.max(-1, Math.min(1, input[i]));
      output[i] = s < 0 ? s * 0x8000 : s * 0x7FFF;
    }
    return output;
  }
  
  // 将Float32Array转换为大端序的Int16Array（PCM）
  // 专用于豆包等需要大端序音频数据的服务
  protected floatTo16BitPCM_BE(input: Float32Array): Int16Array {
    const output = new Int16Array(input.length);
    for (let i = 0; i < input.length; i++) {
      const s = Math.max(-1, Math.min(1, input[i]));
      let val = s < 0 ? s * 0x8000 : s * 0x7FFF;
      // 转换为大端序：交换高低字节
      output[i] = ((val & 0xFF) << 8) | ((val >> 8) & 0xFF);
    }
    return output;
  }
}

// Provider工厂
export class TranscriptionProviderFactory {
  private static providers: Map<string, new (config: TranscriptionConfig) => TranscriptionProvider> = new Map();

  static register(name: string, provider: new (config: TranscriptionConfig) => TranscriptionProvider): void {
    this.providers.set(name, provider);
  }

  static create(config: TranscriptionConfig): TranscriptionProvider {
    const ProviderClass = this.providers.get(config.provider);
    if (!ProviderClass) {
      throw new Error(`Unknown transcription provider: ${config.provider}`);
    }
    return new ProviderClass(config);
  }

  static getAvailableProviders(): string[] {
    return Array.from(this.providers.keys());
  }
}
