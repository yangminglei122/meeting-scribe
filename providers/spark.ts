import { TranscriptionProvider, TranscriptionConfig, TranscriptionCallbacks } from './base';
import { Notice } from 'obsidian';

// Helper: HMAC-SHA1 using Web Crypto (renderer). Returns Base64.
async function hmacSha1Impl(data: string, key: string): Promise<string> {
  const encoder = new TextEncoder();
  const keyData = encoder.encode(key);
  const messageData = encoder.encode(data);
  const cryptoKey = await (crypto as any).subtle.importKey(
    'raw',
    keyData,
    { name: 'HMAC', hash: 'SHA-1' },
    false,
    ['sign']
  );
  const signatureBuffer = await (crypto as any).subtle.sign('HMAC', cryptoKey, messageData);
  const bytes = new Uint8Array(signatureBuffer);
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i++) binary += String.fromCharCode(bytes[i]);
  if (typeof btoa !== 'undefined') return btoa(binary);
  return Buffer.from(bytes).toString('base64');
}

// Helper: generate auth URL per Xunfei spec
async function generateAuthUrlImpl(opts: {
  wsUrl: string;
  accessKeyId: string;
  appId: string;
  accessKeySecret: string;
  audioEncode: string;
  language: string;
  sampleRate: number;
  uuid: string;
}): Promise<string> {
  const date = new Date();
  const utcStr = date.toISOString();
  const utc = utcStr.replace('Z', '+0800');
  const params: Record<string, string> = {
    accessKeyId: opts.accessKeyId,
    appId: opts.appId,
    uuid: opts.uuid,
    utc: utc,
    audio_encode: opts.audioEncode,
    lang: opts.language,
    samplerate: String(opts.sampleRate)
  };
  const sortedKeys = Object.keys(params).sort();
  const encodedParts: string[] = [];
  for (const key of sortedKeys) {
    const encodedKey = encodeURIComponent(key);
    const encodedValue = encodeURIComponent(params[key]);
    encodedParts.push(`${encodedKey}=${encodedValue}`);
  }
  const baseString = encodedParts.join('&');
  const signature = await hmacSha1Impl(baseString, opts.accessKeySecret);
  const allParams: Record<string, string> = { ...params, signature };
  const allEncodedParts: string[] = [];
  for (const key of Object.keys(allParams).sort()) {
    allEncodedParts.push(`${encodeURIComponent(key)}=${encodeURIComponent(allParams[key])}`);
  }
  return `${opts.wsUrl}?${allEncodedParts.join('&')}`;
}

/**
 * 讯飞实时语音转写大模型 Provider
 * 接口地址: wss://office-api-ast-dx.iflyaisol.com/ast/communicate/v1
 * 认证方式: HMAC-SHA1 + URL编码参数排序 (按讯飞官方文档)
 * 参考: https://www.xfyun.cn/doc/spark/asr_llm/rtasr_llm.html
 */
export class SparkProvider extends TranscriptionProvider {
  private ws: WebSocket | null = null;
  private reconnectTimer: number | null = null;
  private isManuallyDisconnected: boolean = false;
  private currentCallbacks: TranscriptionCallbacks | null = null;
  private lastAudioTime: number = 0;
  private audioTimeoutTimer: number | null = null;
  private sessionEnded: boolean = false;
  private sessionId: string = '';
  
  // 讯飞配置
  private appId: string = '';
  private accessKeyId: string = '';
  private accessKeySecret: string = ''; // APISecret
  private wsUrl: string = 'wss://office-api-ast-dx.iflyaisol.com/ast/communicate/v1';
  private audioEncode: string = 'pcm_s16le';
  private language: string = 'autodialect';
  private sampleRate: number = 16000;
  
  constructor(config: TranscriptionConfig) {
    super(config);
    
    this.appId = config.appId || '';
    this.accessKeyId = config.apiKey || '';       // APIKey -> accessKeyId
    this.accessKeySecret = config.appKey || '';   // APISecret -> accessKeySecret
    
    if (config.apiUrl) {
      this.wsUrl = config.apiUrl.startsWith('wss://') || config.apiUrl.startsWith('ws://') 
        ? config.apiUrl 
        : 'wss://' + config.apiUrl;
    }
    
    if (typeof config.extraParams === 'string') {
      try {
        const params = JSON.parse(config.extraParams);
        if (params.audioEncode) this.audioEncode = params.audioEncode;
        if (params.language) this.language = params.language;
        if (params.sampleRate) this.sampleRate = params.sampleRate;
      } catch (e) {}
    } else if (config.extraParams) {
      const params = config.extraParams as Record<string, unknown>;
      if (typeof params.audioEncode === 'string') this.audioEncode = params.audioEncode;
      if (typeof params.language === 'string') this.language = params.language;
      if (typeof params.sampleRate === 'number') this.sampleRate = params.sampleRate;
    }
  }
  
  async startTranscribing(callbacks: TranscriptionCallbacks): Promise<void> {
    try {
      await this.initAudioCapture();
      this.isRecording = true;
      this.currentCallbacks = callbacks;
      this.sessionEnded = false;
      await this.connectWebSocket(callbacks);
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
    
    if (this.ws && this.ws.readyState === WebSocket.OPEN && !this.sessionEnded) {
      try {
        // 发送结束帧
        this.ws.send(JSON.stringify({ end: true, sessionId: this.sessionId }));
        this.sessionEnded = true;
        console.log('讯飞结束帧已发送');
      } catch (e) {
        console.error('发送结束帧失败:', e);
      }
    }
    
    if (this.ws) {
      this.ws.close();
      this.ws = null;
    }
    
    this.stopAudioCapture();
  }
  
  private async connectWebSocket(callbacks: TranscriptionCallbacks): Promise<void> {
    if (!this.appId || !this.accessKeyId || !this.accessKeySecret) {
      throw new Error('AppId、APIKey 和 APISecret 都是必需的。');
    }
    
    const url = await generateAuthUrlImpl({
      wsUrl: this.wsUrl,
      accessKeyId: this.accessKeyId,
      appId: this.appId,
      accessKeySecret: this.accessKeySecret,
      audioEncode: this.audioEncode,
      language: this.language,
      sampleRate: this.sampleRate,
      uuid: this.generateUUID()
    });
    
    console.log('=== 讯飞实时语音转写大模型 ===');
    console.log('WebSocket URL (完整):', url);
    
    // 首先尝试浏览器 WebSocket（在 renderer 进程）
    let usedNodeWsAdapter = false;
    try {
      this.ws = new WebSocket(url);

      this.ws.onopen = () => {
        console.log('讯飞 WebSocket 已连接 (browser WS)');
        this.isManuallyDisconnected = false;
        this.lastAudioTime = Date.now();
      };

      this.ws.onmessage = (event) => {
        this.handleMessage(event.data, callbacks);
      };

      this.ws.onerror = (error) => {
        console.error('讯飞 WebSocket 错误 (browser WS):', error);
        // 尝试回退到 Node ws（仅尝试一次）
        if (!usedNodeWsAdapter) {
          try {
            const nodeRequire = (window as any).require || (globalThis as any).require;
            if (nodeRequire) {
              const Ws = nodeRequire('ws');
              const nodeSocket = new Ws(url, { headers: { Origin: 'http://localhost' } });
              usedNodeWsAdapter = true;

              const adapter: any = {};
              adapter.send = (d: any) => nodeSocket.send(d);
              adapter.close = (code?: number, reason?: string) => nodeSocket.close(code, reason);
              nodeSocket.on('open', () => { if (adapter.onopen) adapter.onopen(); });
              nodeSocket.on('message', (data: any) => { if (adapter.onmessage) adapter.onmessage({ data }); });
              nodeSocket.on('error', (err: any) => { if (adapter.onerror) adapter.onerror(err); });
              nodeSocket.on('close', (code: number, reason: any) => { if (adapter.onclose) adapter.onclose({ code, reason }); });

              this.ws = adapter as unknown as WebSocket;
              console.log('使用 Node ws 作为 WebSocket 适配器（从 onerror 回退）');
              return;
            }
          } catch (e) {
            console.warn('尝试回退到 Node ws 失败:', e);
          }
        }

        if (callbacks.onError) {
          const msg = (error && (error as any).message) ? (error as any).message : String(error);
          callbacks.onError(new Error('讯飞 WebSocket 连接失败: ' + msg));
        }
      };

      this.ws.onclose = (event) => {
        console.log('讯飞 WebSocket 已关闭 (browser WS):', event.code, event.reason);
        // 事件处理继续下方统一逻辑
      };
    } catch (e) {
      // 在某些 Electron/Obsidian 环境中，浏览器 WS 可能被阻塞或不支持自定义头部。
      // 尝试使用 Node 的 ws 模块（通过 window.require），并适配为类似浏览器的接口。
      try {
        const nodeRequire = (window as any).require || (globalThis as any).require;
        if (nodeRequire) {
          const Ws = nodeRequire('ws');
          const nodeSocket = new Ws(url, { headers: { Origin: 'http://localhost' } });
          usedNodeWsAdapter = true;

          // 适配器对象，映射浏览器 WebSocket 接口
          const adapter: any = {};
          adapter.readyState = nodeSocket.readyState;
          adapter.send = (d: any) => nodeSocket.send(d);
          adapter.close = (code?: number, reason?: string) => nodeSocket.close(code, reason);
          // event callbacks to be set below
          nodeSocket.on('open', () => { if (adapter.onopen) adapter.onopen(); });
          nodeSocket.on('message', (data: any) => { if (adapter.onmessage) adapter.onmessage({ data }); });
          nodeSocket.on('error', (err: any) => { if (adapter.onerror) adapter.onerror(err); });
          nodeSocket.on('close', (code: number, reason: any) => { if (adapter.onclose) adapter.onclose({ code, reason }); });

          this.ws = adapter as unknown as WebSocket;
          console.log('使用 Node ws 作为 WebSocket 适配器');
        } else {
          throw e;
        }
      } catch (e2) {
        console.error('无法创建 WebSocket（浏览器/Node ws 均失败）', e2);
        if (callbacks.onError) callbacks.onError(new Error('无法创建 WebSocket 连接'));
        throw e2;
      }
    }

    // 为 ws 统一注册 onclose/onerror/onopen/onmessage 处理（如果尚未注册）
    if (!usedNodeWsAdapter) {
      // browser WS already has handlers above
    }

    // 统一 onclose 处理（browser 和 adapter 都会触发）
    if (this.ws) {
      const prevOnClose = (this.ws as any).onclose;
      (this.ws as any).onclose = (event: any) => {
        console.log('讯飞 WebSocket 已关闭:', event && event.code, event && event.reason);
      
      if (this.audioTimeoutTimer) {
        clearTimeout(this.audioTimeoutTimer);
        this.audioTimeoutTimer = null;
      }
      
      if (this.isManuallyDisconnected || !this.isRecording) {
        if (callbacks.onDisconnected) {
          callbacks.onDisconnected();
        }
        return;
      }
      
      if (this.sessionEnded) {
        console.log('语音转写会话已结束');
        if (callbacks.onDisconnected) {
          callbacks.onDisconnected();
        }
        return;
      }
      
      console.warn('讯飞 WebSocket 异常断开，3秒后重连...');
      this.reconnectTimer = window.setTimeout(() => {
        if (this.isRecording && !this.isManuallyDisconnected && !this.sessionEnded && this.currentCallbacks) {
          this.connectWebSocket(this.currentCallbacks);
        }
      }, 3000);
    };
    
    // 等待连接超时
    await new Promise<void>((resolve, reject) => {
      if (!this.ws) {
        reject(new Error('WebSocket 未初始化'));
        return;
      }
      
      const timeout = setTimeout(() => {
        reject(new Error('WebSocket 连接超时'));
      }, 10000);
      // 为兼容 adapter，使用事件或回调判断
      const handleOpen = () => { clearTimeout(timeout); resolve(); };
      const handleError = (e: any) => { clearTimeout(timeout); reject(new Error('WebSocket 连接失败')); };

      if ((this.ws as any).addEventListener) {
        (this.ws as any).addEventListener('open', handleOpen);
        (this.ws as any).addEventListener('error', handleError);
      } else {
        // adapter uses onopen/onerror callbacks
        (this.ws as any).onopen = handleOpen;
        (this.ws as any).onerror = handleError;
      }
    });
  }
  
  /**
   * 生成带认证参数的 URL
   * 按讯飞官方文档: https://www.xfyun.cn/doc/spark/asr_llm/rtasr_llm.html
   * 
   * 签名规则:
   * 1. 将所有请求参数（不包含 signature）按参数名进行升序排序
   * 2. 对每个参数的键和值分别进行 URL 编码
   * 3. 按照 "编码后的键=编码后的值&" 的格式拼接所有参数
   * 4. 移除最后一个多余的 "&" 符号，得到 baseString
   * 5. 以 accessKeySecret 为密钥，对 baseString 进行 HmacSHA1 加密
   * 6. 对 HmacSHA1 加密后的字节数组进行 Base64 编码，得到最终的 signature
   */
  // generateAuthUrl and hmacSha1 implementations moved to module-level helpers
  
  private generateUUID(): string {
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
      const r = (Math.random() * 16) | 0;
      const v = c === 'x' ? r : (r & 0x3) | 0x8;
      return v.toString(16);
    });
  }
  
  private handleMessage(data: string, callbacks: TranscriptionCallbacks): void {
    try {
      const response = JSON.parse(data);
      console.log('讯飞响应:', JSON.stringify(response).substring(0, 200) + '...');
      
      // 错误处理
      if (response.action === 'error' || (response.code && response.code !== 0)) {
        console.error('讯飞错误:', response.code, response.desc);
        if (callbacks.onError) {
          callbacks.onError(new Error(`讯飞错误 (${response.code}): ${response.desc || '未知错误'}`));
        }
        return;
      }
      
      // 握手成功
      if (response.action === 'started') {
        console.log('讯飞 WebSocket 握手成功');
        // 保存 sessionId 用于结束会话
        if (response.sessionId) {
          this.sessionId = response.sessionId;
        }
        return;
      }
      
      // 处理识别结果
      if (response.action === 'result' && response.data) {
        this.parseRecognitionResult(response.data, callbacks);
      }
      
      // 检查是否结束
      if (response.data && response.data.ls === true) {
        console.log('讯飞识别会话结束');
        this.sessionEnded = true;
      }
      
      this.lastAudioTime = Date.now();
      
    } catch (error) {
      console.error('解析讯飞响应失败:', error);
    }
  }
  
  private parseRecognitionResult(data: any, callbacks: TranscriptionCallbacks): void {
    if (!callbacks.onTranscript) return;
    
    try {
      // 解析讯飞返回的数据结构
      const cn = data.cn;
      if (!cn || !cn.st || !cn.st.rt) return;
      
      const st = cn.st;
      const rt = st.rt;
      
      // 提取识别文本
      let transcript = '';
      for (const r of rt) {
        if (r.ws) {
          for (const w of r.ws) {
            if (w.cw) {
              for (const c of w.cw) {
                transcript += c.w || '';
              }
            }
          }
        }
      }
      
      if (transcript) {
        const isFinal = st.type === '0';
        callbacks.onTranscript(transcript, isFinal, Date.now());
        
        if (isFinal) {
          console.log('讯飞最终识别结果:', transcript);
        }
      }
      
    } catch (error) {
      console.error('解析识别结果失败:', error);
    }
  }
  
  private startAudioTimeoutDetection(callbacks: TranscriptionCallbacks): void {
    this.audioTimeoutTimer = window.setTimeout(() => {
      if (!this.isRecording) return;
      
      const now = Date.now();
      const elapsed = (now - this.lastAudioTime) / 1000;
      
      if (elapsed > 15) {
        console.warn('超过15秒无音频数据，停止识别');
        this.stopTranscribing();
      } else {
        this.startAudioTimeoutDetection(callbacks);
      }
    }, 5000);
  }
  
  protected sendAudioData(audioData: Float32Array): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN || !this.isRecording || this.sessionEnded) return;
    
    const pcmData = this.floatTo16BitPCM(audioData);
    
    try {
      // 发送二进制音频数据
      this.ws.send(pcmData);
      this.lastAudioTime = Date.now();
    } catch (error) {
      console.error('发送音频数据失败:', error);
    }
  }
  
  protected floatTo16BitPCM(float32Array: Float32Array): Int16Array {
    const buffer = new ArrayBuffer(float32Array.length * 2);
    const view = new DataView(buffer);
    
    for (let i = 0; i < float32Array.length; i++) {
      let s = Math.max(-1, Math.min(1, float32Array[i]));
      view.setInt16(i * 2, s < 0 ? s * 0x8000 : s * 0x7FFF, true);
    }
    
    return new Int16Array(buffer);
  }
}



// EOF: balanced braces
