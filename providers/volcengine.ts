import { TranscriptionProvider, TranscriptionConfig, TranscriptionCallbacks } from './base';
const pako = require('pako');

/**
 * 豆包语音实时转写 Provider
 * 火山引擎: https://www.volcengine.com/docs/6561/1354869
 * 
 * WebSocket 接口: wss://openspeech.bytedance.com/api/v3/sauc/bigmodel_async
 * 鉴权方式: HTTP Header 鉴权
 */
export class VolcengineProvider extends TranscriptionProvider {
  private ws: WebSocket | null = null;
  private reconnectTimer: number | null = null;
  private isManuallyDisconnected: boolean = false;
  private currentCallbacks: TranscriptionCallbacks | null = null;
  private lastAudioTime: number = 0;
  private audioTimeoutTimer: number | null = null;
  private sessionEnded: boolean = false;
  private sequenceNumber: number = 1;
  private wsUrl: string = ''; // 代理地址
  
  // 关键修复：服务器分配的序列号 - 必须在收到服务器响应后才能发送音频
  private serverSequenceNumber: number | null = null;
  private audioProcessingEnabled: boolean = false; // 是否已收到服务器确认

  // 协议常量
  private static readonly PROTOCOL_VERSION = 0x01;
  private static readonly MSG_TYPE_FULL_CLIENT_REQUEST = 0x01;
  private static readonly MSG_TYPE_AUDIO_ONLY_REQUEST = 0x02;
  private static readonly SERIALIZATION_NONE = 0x00;
  private static readonly SERIALIZATION_JSON = 0x01;
  private static readonly COMPRESSION_GZIP = 0x01;
  private static readonly FLAG_POS_SEQUENCE = 0x01;
  private static readonly FLAG_NEG_WITH_SEQUENCE = 0x03;

  // 火山引擎配置属性
  private appId: string = '';
  private accessToken: string = '';
  private secretKey: string = '';
  private resourceId: string = 'volc.bigasr.sauc.duration';
  private engineModelType: string = '16k_zh';
  private showSnippet: boolean = true;

  constructor(config: TranscriptionConfig) {
    super(config);

    // 火山引擎配置映射
    this.appId = config.appId || '';
    this.accessToken = config.apiKey || '';
    this.secretKey = config.appKey || '';
    this.wsUrl = config.apiUrl || ''; // 代理地址

    if (config.model) {
      this.engineModelType = config.model;
    }

    // 解析额外参数
    if (typeof config.extraParams === 'string') {
      try {
        const params = JSON.parse(config.extraParams);
        if (params.showSnippet !== undefined) this.showSnippet = params.showSnippet;
        if (params.resourceId) this.resourceId = params.resourceId;
      } catch (e) {}
    } else if (config.extraParams) {
      const params = config.extraParams as Record<string, unknown>;
      if (typeof params.showSnippet === 'boolean') this.showSnippet = params.showSnippet;
      if (typeof params.resourceId === 'string') this.resourceId = params.resourceId;
    }
  }

  async startTranscribing(callbacks: TranscriptionCallbacks): Promise<void> {
    try {
      await this.initAudioCapture();
      this.isRecording = true;
      this.currentCallbacks = callbacks;
      this.sessionEnded = false;
      this.sequenceNumber = 1;  // 初始序列号从1开始
      await this.connectWebSocket(callbacks);
      this.setupAudioProcessing();  // 直接启动音频处理
      this.startAudioTimeoutDetection(callbacks);

      if (callbacks.onConnected) {
        callbacks.onConnected();
      }
    } catch (error) {
      this.isRecording = false;
      this.stopAudioCapture();
      if (callbacks.onError) {
        callbacks.onError(error as Error);
      }
    }
  }

  async stopTranscribing(): Promise<void> {
    this.isRecording = false;
    this.isManuallyDisconnected = true;

    if (this.audioTimeoutTimer) {
      clearTimeout(this.audioTimeoutTimer);
      this.audioTimeoutTimer = null;
    }

    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }

    if (this.ws) {
      this.ws.close();
    }

    this.ws = null;
    this.stopAudioCapture();
  }

  private async connectWebSocket(callbacks: TranscriptionCallbacks): Promise<void> {
    if (!this.appId || !this.accessToken) {
      throw new Error('AppId 和 Access Token 都是必需的');
    }

    // 获取代理地址（根据配置自动生成）
    let wsUrl = this.wsUrl || '';
    
    // 如果没有配置代理地址，自动生成 localhost 代理地址
    if (!wsUrl || wsUrl.includes('openspeech.bytedance.com')) {
      // 默认使用代理地址
      const proxyUrl = `ws://localhost:3000/ws?appid=${encodeURIComponent(this.appId)}&token=${encodeURIComponent(this.accessToken)}`;
      
      console.log('=== 豆包语音实时转写 ===');
      console.log('⚠️ 由于浏览器限制，尝试通过代理连接...');
      console.log('代理地址:', proxyUrl.substring(0, 80) + '...');
      console.log('');
      console.log('请确保代理服务已启动:');
      console.log('  cd "C:\\Users\\Yang\\Documents\\Obsidian\\OBCommonConfig\\.obsidian\\plugins\\meeting-scribe"');
      console.log('  node volcengine-proxy.js --port=3000 --appid=' + this.appId + ' --token=你的AccessToken');
      console.log('');
      
      wsUrl = proxyUrl;
    } else {
      console.log('=== 豆包语音实时转写（自定义代理）===');
      console.log('URL:', wsUrl.substring(0, 100) + '...');
    }

    this.ws = new WebSocket(wsUrl);

    // 连接状态追踪
    let wsOpenFired = false;

    this.ws.onopen = () => {
      console.log('豆包 WebSocket 已连接 (ws.onopen)');
      wsOpenFired = true;
      this.isManuallyDisconnected = false;
      this.lastAudioTime = Date.now();

      // 发送 Full Client Request
      this.sendFullClientRequest();
    };

    this.ws.onmessage = (event) => {
      this.handleMessage(event.data, callbacks);
    };

    this.ws.onerror = (error) => {
      console.error('豆包 WebSocket 错误:', error);
      if (callbacks.onError) {
        callbacks.onError(new Error('WebSocket 连接失败'));
      }
    };

    this.ws.onclose = (event) => {
      console.log('豆包 WebSocket 已关闭:', event.code, event.reason);
      if (!wsOpenFired) {
        console.error('⚠️ ws.onopen 从未触发！readyState:', this.ws?.readyState);
      }

      if (this.audioTimeoutTimer) {
        clearTimeout(this.audioTimeoutTimer);
        this.audioTimeoutTimer = null;
      }

      if (!this.isManuallyDisconnected && this.isRecording && this.currentCallbacks) {
        console.warn('豆包 WebSocket 异常断开，3秒后重连...');
        this.reconnectTimer = window.setTimeout(() => {
          if (this.isRecording && !this.isManuallyDisconnected && this.currentCallbacks) {
            this.connectWebSocket(this.currentCallbacks);
          }
        }, 3000);
      } else if (!this.isManuallyDisconnected && callbacks.onDisconnected) {
        callbacks.onDisconnected();
      }
    };

    await new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(() => {
        if (!wsOpenFired) {
          console.error('❌ WebSocket 连接超时！readyState:', this.ws?.readyState);
        }
        reject(new Error('WebSocket 连接超时'));
      }, 10000);

      // 不再重复定义 onopen，因为已经在上面定义过了
      this.ws!.onerror = () => {
        clearTimeout(timeout);
        reject(new Error('WebSocket 连接失败'));
      };
    });
  }

  /**
   * 构建 Header（参考火山引擎文档）
   * Header 格式: 4字节
   * Byte 0: Protocol version (4bits) + Header size (4bits)
   * Byte 1: Message type (4bits) + Message type specific flags (4bits)
   * Byte 2: Message serialization method (4bits) + Message Compression (4bits)
   * Byte 3: Reserved (8bits)
   */
  private buildHeader(messageType: number, serialization: number, flags: number): Uint8Array {
    const header = new Uint8Array(4);
    // Byte 0: Protocol version (4bits) + Header size (4bits)
    header[0] = (VolcengineProvider.PROTOCOL_VERSION << 4) | 0x01; // Header size = 1 (1x4=4 bytes)
    // Byte 1: Message type (4bits) + Message type specific flags (4bits)
    header[1] = (messageType << 4) | flags;
    // Byte 2: Message serialization method (4bits) + Message Compression (4bits)
    header[2] = (serialization << 4) | VolcengineProvider.COMPRESSION_GZIP;
    // Byte 3: Reserved (8bits)
    header[3] = 0x00;
    return header;
  }

  /**
   * 发送 Full Client Request
   * 协议格式: Header(4字节) + Sequence(4字节, big-endian) + PayloadSize(4字节, big-endian) + JSON Payload(GZIP压缩)
   */
  private sendFullClientRequest(): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;

    const requestId = this.generateReqId();

    const payload = {
      user: { uid: 'meeting-scribe' },
      audio: { format: 'pcm', rate: 16000, bits: 16, channel: 1 },
      request: {
        reqid: requestId,
        model_name: 'bigmodel',
        enable_itn: true,
        enable_punc: true,
        enable_ddc: true,
        show_utterances: true,
        enable_nonstream: false
      }
    };

    const jsonStr = JSON.stringify(payload);
    const encoder = new TextEncoder();
    const payloadBytes = encoder.encode(jsonStr);

    // GZIP 压缩
    const compressedPayload = this.gzipCompressSync(payloadBytes);

    console.log('原始 payload 大小:', payloadBytes.length);
    console.log('GZIP 压缩后大小:', compressedPayload.length);

    // Header: message_type=1 (full client), serialization=1 (json), flags=1 (pos sequence)
    const header = this.buildHeader(
      VolcengineProvider.MSG_TYPE_FULL_CLIENT_REQUEST,
      VolcengineProvider.SERIALIZATION_JSON,
      VolcengineProvider.FLAG_POS_SEQUENCE
    );

    // 构建消息
    const message = this.buildMessage(header, this.sequenceNumber, compressedPayload);

    // 调试：打印完整二进制消息
    const hexPreview = Array.from(message.slice(0, Math.min(24, message.length)))
      .map(b => b.toString(16).padStart(2, '0').toUpperCase())
      .join(' ');
    console.log('发送 Full Client Request, seq:', this.sequenceNumber, '| Header:', 
      `ver=${header[0]>>4}, type=${header[0]&0xF}, ser=${header[1]>>4}, flags=${header[1]&0xF}`, 
      '| 二进制:', hexPreview, '| 总长度:', message.length);

    this.ws.send(message);
    this.sequenceNumber++;
  }

  /**
   * 发送音频数据
   */
  private async sendAudioData(pcmData: Int16Array, isLast: boolean = false): Promise<void> {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN || this.sessionEnded) return;

    // 关键修复：必须使用服务器分配的序列号
    if (this.serverSequenceNumber === null) {
      console.warn('尚未收到服务器分配的序列号，音频数据将被丢弃');
      return;
    }

    const payload = new Uint8Array(pcmData.buffer);
    const compressedPayload = this.gzipCompressSync(payload);

    // Header: message_type=2 (audio only), serialization=0 (none), flags
    const flags = isLast ? VolcengineProvider.FLAG_NEG_WITH_SEQUENCE : VolcengineProvider.FLAG_POS_SEQUENCE;
    const header = this.buildHeader(
      VolcengineProvider.MSG_TYPE_AUDIO_ONLY_REQUEST,
      VolcengineProvider.SERIALIZATION_NONE,
      flags
    );

    // 使用服务器分配的序列号（不是本地序列号）
    // 最后一个包序列号为负
    const seq = isLast ? -this.serverSequenceNumber : this.serverSequenceNumber;

    const message = this.buildMessage(header, seq, compressedPayload);

    console.log('发送 Audio Data, seq:', seq, 'isLast:', isLast, '(服务器分配)');

    this.ws.send(message);

    // 每次发送后递增服务器序列号
    if (!isLast) {
      this.serverSequenceNumber++;
    }
    this.lastAudioTime = Date.now();
  }

  /**
   * 构建消息: Header + Sequence(4字节, big-endian) + Size(4字节, big-endian) + Payload
   */
  private buildMessage(header: Uint8Array, sequence: number, payload: Uint8Array): Uint8Array {
    const message = new Uint8Array(header.length + 4 + 4 + payload.length);
    let offset = 0;

    // Header (2字节)
    message.set(header, offset);
    offset += header.length;

    // Sequence (4字节, big-endian, 有符号) - 火山引擎使用大端序
    // 直接操作Uint8Array来确保字节序正确
    message[offset] = (sequence >> 24) & 0xFF;
    message[offset + 1] = (sequence >> 16) & 0xFF;
    message[offset + 2] = (sequence >> 8) & 0xFF;
    message[offset + 3] = sequence & 0xFF;
    offset += 4;

    // Payload Size (4字节, big-endian, 无符号) - 火山引擎使用大端序
    const payloadLen = payload.length;
    message[offset] = (payloadLen >> 24) & 0xFF;
    message[offset + 1] = (payloadLen >> 16) & 0xFF;
    message[offset + 2] = (payloadLen >> 8) & 0xFF;
    message[offset + 3] = payloadLen & 0xFF;
    offset += 4;

    // Payload
    message.set(payload, offset);

    return message;
  }

  /**
   * GZIP 压缩（使用 pako.js）
   */
  private gzipCompressSync(data: Uint8Array): Uint8Array {
    try {
      // pako gzip compression, returns Uint8Array
      return pako.gzip(data);
    } catch (error) {
      console.error('GZIP 压缩失败:', error);
      return data;
    }
  }

  /**
   * GZIP 解压
   */
  private gzipDecompressSync(data: Uint8Array): Uint8Array {
    try {
      return pako.inflate(data);
    } catch (error) {
      console.error('GZIP 解压失败:', error);
      return data;
    }
  }

  /**
   * 处理服务端响应
   */
  private handleMessage(data: any, callbacks: TranscriptionCallbacks): void {
    try {
      console.log('豆包响应类型:', typeof data, data instanceof Blob ? `size: ${data.size}` : '');

      if (data instanceof Blob) {
        data.arrayBuffer().then(buffer => {
          const uint8Array = new Uint8Array(buffer);
          console.log('Blob转为ArrayBuffer, length:', uint8Array.length);
          this.parseResponse(uint8Array, callbacks);
        });
        return;
      }

      if (data instanceof ArrayBuffer) {
        const uint8Array = new Uint8Array(data);
        console.log('ArrayBuffer, length:', uint8Array.length);
        this.parseResponse(uint8Array, callbacks);
        return;
      }

      // 尝试解析 JSON
      if (typeof data === 'string') {
        try {
          const response = JSON.parse(data);
          console.log('豆包响应 (JSON):', JSON.stringify(response));
          this.processResponse(response, callbacks);
        } catch (e) {
          console.log('豆包响应 (文本):', data);
        }
      }

    } catch (error) {
      console.error('解析豆包响应失败:', error);
    }
  }

  /**
   * 解析二进制响应
   */
  private parseResponse(data: Uint8Array, callbacks: TranscriptionCallbacks): void {
    if (data.length < 2) {
      console.warn('响应数据太短:', data.length);
      // 尝试直接解压整个数据作为 GZIP JSON
      this.tryParseGzipJson(data, callbacks);
      return;
    }

    // 打印前20字节用于调试
    console.log('响应数据前20字节:', Array.from(data.slice(0, Math.min(20, data.length))).map(b => b.toString(16).padStart(2, '0')).join(' '));

    let offset = 0;

    // Header (2字节)
    const headerByte0 = data[offset++];
    const headerByte1 = data[offset++];

    const version = (headerByte0 >> 4) & 0x0F;
    const messageType = headerByte0 & 0x0F;
    const serialization = (headerByte1 >> 4) & 0x0F;
    const flags = headerByte1 & 0x0F;

    console.log(`Header: version=${version}, type=${messageType}, serialization=${serialization}, flags=${flags}`);

    const hasSequence = (flags & 0x01) !== 0;
    const isLastPackage = (flags & 0x02) !== 0;
    const hasEvent = (flags & 0x04) !== 0;

    let sequence = 0;
    if (hasSequence && offset + 4 <= data.length) {
      const seqBytes = data.slice(offset, offset + 4);
      sequence = (seqBytes[0] << 24) | (seqBytes[1] << 16) | (seqBytes[2] << 8) | seqBytes[3];
      offset += 4;
    }

    let event = 0;
    if (hasEvent && offset + 4 <= data.length) {
      const eventBytes = data.slice(offset, offset + 4);
      event = (eventBytes[0] << 24) | (eventBytes[1] << 16) | (eventBytes[2] << 8) | eventBytes[3];
      offset += 4;
    }

    if (offset + 4 > data.length) {
      console.warn('响应数据不完整，无法读取payload size');
      // 尝试直接解压
      this.tryParseGzipJson(data.slice(offset), callbacks);
      return;
    }
    // 详细打印每个字节的值
    const sizeBytes = data.slice(offset, offset + 4);
    console.log(`Payload size bytes: ${Array.from(sizeBytes).map(b => b.toString(16).padStart(2, '0')).join(' ')}`);
    const payloadSize = (sizeBytes[0] << 24) | (sizeBytes[1] << 16) | (sizeBytes[2] << 8) | sizeBytes[3];
    offset += 4;

    console.log(`Payload size: ${payloadSize}, remaining: ${data.length - offset}`);

    if (offset + payloadSize > data.length) {
      console.warn(`响应数据不完整，实际: ${data.length - offset}, 期望: ${payloadSize}`);
      // 尝试直接解压整个数据
      this.tryParseGzipJson(data, callbacks);
      return;
    }

    let payload = data.slice(offset, offset + payloadSize);

    // 解压缩 GZIP
    if (serialization === VolcengineProvider.SERIALIZATION_JSON) {
      try {
        // 尝试 GZIP 解压
        const decompressed = this.gzipDecompressSync(payload);
        const decoder = new TextDecoder();
        const jsonStr = decoder.decode(decompressed);
        const response = JSON.parse(jsonStr);
        console.log('豆包响应解析:', JSON.stringify(response));
        this.processResponse(response, callbacks, isLastPackage);
      } catch (e) {
        console.error('解压/解析失败:', e);
        // 尝试直接解析payload为JSON
        try {
          const decoder = new TextDecoder();
          const jsonStr = decoder.decode(payload);
          const response = JSON.parse(jsonStr);
          console.log('豆包响应(未解压):', JSON.stringify(response));
          this.processResponse(response, callbacks, isLastPackage);
        } catch (e2) {
          console.error('JSON解析也失败:', e2);
        }
      }
    }

    this.lastAudioTime = Date.now();
  }

  /**
   * 尝试直接解压整个数据作为GZIP JSON
   */
  private tryParseGzipJson(data: Uint8Array, callbacks: TranscriptionCallbacks): void {
    try {
      console.log('尝试直接GZIP解压...');
      const decompressed = this.gzipDecompressSync(data);
      const decoder = new TextDecoder();
      const jsonStr = decoder.decode(decompressed);
      console.log('解压后内容:', jsonStr.substring(0, 200));
      const response = JSON.parse(jsonStr);
      this.processResponse(response, callbacks);
    } catch (e) {
      console.error('直接解压失败:', e);
      // 尝试直接解析JSON
      try {
        const decoder = new TextDecoder();
        const jsonStr = decoder.decode(data);
        const response = JSON.parse(jsonStr);
        console.log('直接JSON解析成功:', JSON.stringify(response));
        this.processResponse(response, callbacks);
      } catch (e2) {
        console.error('JSON解析也失败:', e2);
        console.log('原始数据(hex):', Array.from(data.slice(0, Math.min(50, data.length))).map(b => b.toString(16).padStart(2, '0')).join(' '));
      }
    }
  }

  /**
   * 处理响应数据
   */
  private processResponse(response: any, callbacks: TranscriptionCallbacks, isLastPackage: boolean = false): void {
    if (response.code && response.code !== 0) {
      console.error('豆包错误:', response.code, response.message);
      if (callbacks.onError) {
        callbacks.onError(new Error(`豆包错误 (${response.code}): ${response.message || '未知错误'}`));
      }
      return;
    }



    // 处理识别结果
    if (response.result) {
      let text = '';
      if (response.result.utterances && response.result.utterances.length > 0) {
        text = response.result.utterances.map((u: any) => u.text || '').join('');
      } else if (response.result.text) {
        text = response.result.text;
      } else if (response.result.snippet) {
        text = response.result.snippet;
      }

      const isFinal = isLastPackage || response.result.is_final;

      if (text && callbacks.onTranscript) {
        callbacks.onTranscript(text, isFinal, Date.now());
        if (isFinal) {
          console.log('豆包最终识别结果:', text);
          this.sessionEnded = true;
        }
      }
    }

    if (response.event === 'finish' || response.event === 'eos') {
      this.sessionEnded = true;
    }
  }

  /**
   * 设置音频处理循环
   */
  private setupAudioProcessing(): void {
    if (!this.audioContext || !this.analyser) return;

    this.audioProcessor = this.audioContext.createScriptProcessor(4096, 1, 1);

    this.audioProcessor.onaudioprocess = async (e) => {
      if (!this.isRecording || !this.ws || this.ws.readyState !== WebSocket.OPEN || this.sessionEnded) return;

      const inputData = e.inputBuffer.getChannelData(0);
      const pcmData = this.floatTo16BitPCM(inputData);

      await this.sendAudioData(pcmData);
    };

    this.analyser.connect(this.audioProcessor);
    this.audioProcessor.connect(this.audioContext.destination);
  }

  /**
   * 音频超时检测
   */
  private startAudioTimeoutDetection(callbacks: TranscriptionCallbacks): void {
    this.audioTimeoutTimer = window.setTimeout(() => {
      if (!this.isRecording) return;

      const elapsed = (Date.now() - this.lastAudioTime) / 1000;

      if (elapsed > 15) {
        console.warn('豆包: 超过15秒无音频数据，停止识别');
        this.stopTranscribing();
      } else {
        this.startAudioTimeoutDetection(callbacks);
      }
    }, 5000);
  }

  /**
   * 生成请求 ID
   */
  private generateReqId(): string {
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
      const r = (Math.random() * 16) | 0;
      const v = c === 'x' ? r : (r & 0x3) | 0x8;
      return v.toString(16);
    });
  }
}
