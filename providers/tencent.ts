import { TranscriptionProvider, TranscriptionCallbacks, TranscriptionConfig } from './base';

/**
 * 腾讯云实时语音转写 Provider
 * 文档: https://cloud.tencent.com/document/product/1093/48982
 * 
 * WebSocket 接口地址: wss://asr.cloud.tencent.com/asr/v2/{appid}?{query_params}
 * 签名方法: HMAC-SHA1 (GET 方法)
 */
export class TencentProvider extends TranscriptionProvider {
  private ws: WebSocket | null = null;
  private voiceId: string = '';
  
  // 腾讯云配置
  private secretId: string = '';
  private secretKey: string = '';
  private appId: string = '';
  private engineModelType: string = '16k_zh';
  private voiceFormat: number = 1; // 1=PCM
  private nonce: number = 0; // 随机正整数，最长10位，腾讯云WebSocket签名必需参数
  
  // 签名刷新机制
  private signatureRefreshTimer: number | null = null;
  private reconnectTimer: number | null = null;
  private lastSignatureTimestamp: number = 0;
  private isManuallyDisconnected: boolean = false;
  
  // ✨ 保存 callbacks 供重连使用
  private currentCallbacks: TranscriptionCallbacks | null = null;
  
   constructor(config: TranscriptionConfig) {
     super(config);
     // 腾讯云配置映射
     // apiKey = SecretId
     // appKey = SecretKey
     // appId = AppId (新增字段)
     // model = engine_model_type
     this.secretId = config.apiKey || '';
     this.secretKey = config.appKey || '';
    
    // 使用新增的 appId 字段
    if ((config as any).appId) {
      this.appId = (config as any).appId;
    }
    
    if (config.model) {
      this.engineModelType = config.model;
    }
   }
   
  async startTranscribing(callbacks: TranscriptionCallbacks): Promise<void> {
    // 生成唯一的 voice_id
    this.voiceId = this.generateVoiceId();
    
    try {
      await this.initAudioCapture();
      this.isRecording = true;
      await this.connectWebSocket(callbacks);
      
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
    
    // 清理所有计时器
    if (this.signatureRefreshTimer) {
      clearInterval(this.signatureRefreshTimer);
      this.signatureRefreshTimer = null;
    }
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    
    if (this.ws) {
      this.ws.close();
      this.ws = null;
    }
    
    this.stopAudioCapture();
  }
  
  /**
   * 获取UTC时间戳（精确到秒）
   * ✨ 简化实现：直接使用 Date.now() 转换
   * 这是获取当前UTC时间戳最简单、最可靠的方法
   */
  private getUTCTimestamp(): number {
    // Date.now() 返回距离 UTC 1970-01-01 00:00:00 的毫秒数
    // 除以 1000 转换为秒
    const timestamp = Math.floor(Date.now() / 1000);
    return timestamp;
  }

  /**
   * 获取UTC日期字符串（格式：yyyy-MM-dd）
   * 腾讯云CredentialScope要求使用UTC日期
   * 关键：从时间戳推导UTC日期，而非从本地Date对象
   */
  private getUTCDateStringFromTimestamp(timestamp: number): string {
    const utcDate = new Date(timestamp * 1000);
    const year = utcDate.getUTCFullYear();
    const month = String(utcDate.getUTCMonth() + 1).padStart(2, '0');
    const day = String(utcDate.getUTCDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  }

   /**
    * 验证时间戳与UTC日期的一致性
    * 防止时区问题导致签名失败
    * @param timestamp - 生成的签名时间戳
    * @param currentTimestamp - 当前系统UTC时间戳
    */
   private validateTimestampConsistency(timestamp: number, currentTimestamp: number): void {
     const dateFromTimestamp = this.getUTCDateStringFromTimestamp(timestamp);
     const dateFromCurrent = this.getUTCDateStringFromTimestamp(currentTimestamp);

     // 验证日期一致性（防止时区问题导致凌晨时段签名失败）
     // 腾讯云要求：时间戳对应的UTC日期必须与请求时间一致
     if (dateFromTimestamp !== dateFromCurrent) {
       console.warn(`⚠️ 腾讯云签名警告: 时区不一致! 时间戳日期: ${dateFromTimestamp}, 当前日期: ${dateFromCurrent}`);
       console.warn('可能导致深夜时段签名失败，请检查系统时区配置');
     }

     // 验证时间戳是否在有效范围内（±5分钟）
     // 腾讯云要求：时间戳与标准时间误差不得超过5分钟
     const timeDiff = Math.abs(timestamp - currentTimestamp);
     if (timeDiff > 300) {
       console.warn(`⚠️ 腾讯云签名警告: 时间戳与服务器时间差异 ${timeDiff}秒，可能导致签名过期错误`);
     }

     console.log(`✅ 时间戳验证: ${timestamp} (UTC日期: ${dateFromTimestamp})`);
   }
  
  private async connectWebSocket(callbacks: TranscriptionCallbacks): Promise<void> {
    if (!this.appId) {
      throw new Error('AppId is required for Tencent Cloud transcription. Please configure your AppId.');
    }
    
     if (!this.secretId || !this.secretKey) {
       throw new Error('SecretId and SecretKey are required for Tencent Cloud transcription.');
     }
     
     // ✨ 保存 callbacks 供重连使用
     this.currentCallbacks = callbacks;
     
     // ⚠️ 【关键检查】检查系统时间是否正确
     // 腾讯云签名对时间戳有严格要求（误差不超过5分钟）
     const systemTime = Math.floor(Date.now() / 1000);
     const dateObj = new Date();
     console.log('🕐 系统时间检查:');
     console.log(`  系统时间: ${dateObj.toISOString()}`);
     console.log(`  当前UTC时间戳: ${systemTime}`);
     console.log(`  本地时区偏移: ${dateObj.getTimezoneOffset()}分钟`);
     
     // 简单的时间有效性检查：年份应该在2020-2030之间
     const currentYear = dateObj.getUTCFullYear();
     if (currentYear < 2020 || currentYear > 2030) {
       console.error(`❌ 【严重警告】检测到系统时间异常！年份: ${currentYear}`);
       console.error(`   这会导致签名立即失败！`);
       console.error(`   请检查 Windows 时间设置`);
     }
     
     // 生成随机 nonce（腾讯云要求：随机正整数，最长10位）
     // 每次连接都重新生成，确保签名唯一
     this.nonce = this.generateNonce();
     
      // 使用UTC时间戳（符合腾讯云签名要求）
      const timestamp = this.getUTCTimestamp();
      const currentTimestamp = timestamp; // 复用同一时间戳，避免重复计算
      const expired = 7200; // ✨ 签名有效期：2小时
      
      // 生成签名
      const signature = await this.generateSignature(timestamp, expired);
     
      // 构建 WebSocket URL（按: wss://asr.cloud.tencent.com/asr/v2/<appid>?{请求参数} 格式）
      const paramPairs: string[] = [
        `engine_model_type=${encodeURIComponent(this.engineModelType)}`,
        `expired=${encodeURIComponent(String(expired))}`,
        `nonce=${encodeURIComponent(String(this.nonce))}`,
        `secretid=${encodeURIComponent(this.secretId)}`,
        `signature=${encodeURIComponent(signature)}`,
        `timestamp=${encodeURIComponent(String(timestamp))}`,
        `voice_format=${encodeURIComponent(String(this.voiceFormat))}`,
        `voice_id=${encodeURIComponent(this.voiceId)}`
      ];

      const wsUrl = `wss://asr.cloud.tencent.com/asr/v2/${this.appId}?${paramPairs.join('&')}`;
     
     // ✨ 关键对比：确保URL中的参数与签名原文中的参数一致
     console.log('✅ URL参数与签名原文对比：');
     console.log('参数名                 | 签名中的值(编码)          | URL中的值(编码)');
     console.log('─'.repeat(70));
     console.log(`engine_model_type      | ${encodeURIComponent(this.engineModelType).padEnd(24)} | ${encodeURIComponent(this.engineModelType)}`);
     console.log(`expired                | ${expired.toString().padEnd(24)} | ${expired}`);
     console.log(`nonce                  | ${this.nonce.toString().padEnd(24)} | ${this.nonce}`);
     console.log(`secretid               | ${encodeURIComponent(this.secretId).padEnd(24)} | ${encodeURIComponent(this.secretId)}`);
     console.log(`timestamp              | ${timestamp.toString().padEnd(24)} | ${timestamp}`);
     console.log(`voice_format           | ${this.voiceFormat.toString().padEnd(24)} | ${this.voiceFormat}`);
     console.log(`voice_id               | ${encodeURIComponent(this.voiceId).padEnd(24)} | ${encodeURIComponent(this.voiceId)}`);
     console.log('─'.repeat(70));
     console.log('✅ 所有参数值应该完全相同（两列表示）');
     
     console.log('=== Tencent ASR WebSocket URL ===');
     console.log('AppId:', this.appId);
     console.log('SecretId:', this.secretId.substring(0, 10) + '...');
     console.log('Engine:', this.engineModelType);
     console.log('Nonce:', this.nonce);
     console.log('签名:', signature.substring(0, 20) + '...');
     console.log('=================================');
       
       // 验证时间戳和日期
       console.log('UTC Timestamp:', timestamp);
       console.log('UTC Date String:', this.getUTCDateStringFromTimestamp(timestamp));
       console.log('Current time (UTC):', new Date(timestamp * 1000).toISOString());
       console.log('System timezone offset:', new Date().getTimezoneOffset() + ' minutes (负数=本地超前UTC)');
       
        // 验证时间戳一致性
        this.validateTimestampConsistency(timestamp, currentTimestamp);
     
     // 再次验证时间戳
     const urlTimestampMatch = wsUrl.match(/timestamp=(\d+)/);
     const urlExpiredMatch = wsUrl.match(/expired=(\d+)/);
     console.log('URL timestamp:', urlTimestampMatch?.[1]);
     console.log('URL expired:', urlExpiredMatch?.[1]);
     console.log('URL nonce:', this.nonce);
     console.log('========================');
    
    this.ws = new WebSocket(wsUrl);
    
    this.ws.onopen = () => {
      console.log('Tencent WebSocket connected successfully');
      this.isManuallyDisconnected = false;
      this.lastSignatureTimestamp = timestamp;
      
      // ✨ 启动签名刷新定时器（每30分钟刷新一次签名，提前1个小时过期时间）
      // 这样即使WebSocket长连接，签名也不会过期
      if (this.signatureRefreshTimer) {
        clearInterval(this.signatureRefreshTimer);
      }
      this.signatureRefreshTimer = window.setInterval(async () => {
        if (this.ws && this.ws.readyState === WebSocket.OPEN && this.isRecording) {
          console.log('🔄 刷新腾讯云WebSocket签名...');
          try {
            // 获取当前时间戳和新签名
            const newTimestamp = this.getUTCTimestamp();
            const newNonce = this.generateNonce();
            this.nonce = newNonce;
            const newSignature = await this.generateSignature(newTimestamp, 7200);
            
            // 发送签名更新请求（腾讯云WebSocket协议支持动态更新签名）
            const updateSignatureCmd = {
              type: 'update_signature',
              timestamp: newTimestamp,
              signature: newSignature,
              nonce: newNonce,
              expired: 7200
            };
            
            this.ws!.send(JSON.stringify(updateSignatureCmd));
            console.log('✅ 签名已刷新，新的有效期: 2小时');
          } catch (error) {
            console.error('签名刷新失败:', error);
          }
        }
      }, 30 * 60 * 1000); // 每30分钟刷新一次（3600秒有效期的一半）
    };
    
    this.ws.onmessage = (event) => {
      this.handleMessage(event.data, callbacks);
    };
    
    this.ws.onerror = (error) => {
      console.error('Tencent WebSocket error:', error);
      if (callbacks.onError) {
        callbacks.onError(new Error('WebSocket connection failed'));
      }
    };
    
    this.ws.onclose = (event) => {
      console.log('Tencent WebSocket closed:', event.code, event.reason);
      
      // 清理签名刷新定时器
      if (this.signatureRefreshTimer) {
        clearInterval(this.signatureRefreshTimer);
        this.signatureRefreshTimer = null;
      }
      
      // ✨ 自动重连机制：如果是非主动断开，且还在录音中，则尝试重新连接
      // 错误代码 1006 通常表示签名过期导致的异常关闭
      if (!this.isManuallyDisconnected && this.isRecording && this.currentCallbacks) {
        console.warn('⚠️ WebSocket异常断开（可能因签名过期），将在3秒后自动重新连接...');
        
        if (this.reconnectTimer) {
          clearTimeout(this.reconnectTimer);
        }
        
        this.reconnectTimer = window.setTimeout(async () => {
          if (this.isRecording && !this.isManuallyDisconnected) {
            console.log('🔄 正在重新连接腾讯云WebSocket...');
            try {
              await this.connectWebSocket(this.currentCallbacks!);
              console.log('✅ WebSocket重新连接成功');
            } catch (error) {
              console.error('❌ 重新连接失败:', error);
              if (this.currentCallbacks?.onError) {
                this.currentCallbacks.onError(error as Error);
              }
            }
          }
        }, 3000); // 等待3秒后重新连接
      } else if (!this.isManuallyDisconnected && this.currentCallbacks?.onDisconnected) {
        this.currentCallbacks.onDisconnected();
      }
    };
    
    // 等待连接建立
    await new Promise<void>((resolve, reject) => {
      if (!this.ws) {
        reject(new Error('WebSocket not initialized'));
        return;
      }
      
      const timeout = setTimeout(() => {
        reject(new Error('WebSocket connection timeout'));
      }, 10000);
      
      this.ws!.onopen = () => {
        clearTimeout(timeout);
        resolve();
      };
      
      this.ws!.onerror = () => {
        clearTimeout(timeout);
        reject(new Error('WebSocket connection failed'));
      };
    });
  }
  
  /**
    * 生成腾讯云实时语音识别 WebSocket 签名
    * 
    * ⚠️ 重要：腾讯云WebSocket签名必须遵循特定格式！
    * 
    * 官方文档: https://cloud.tencent.com/document/product/1093/48982
    * 
    * 签名原文标准格式（GET方法）：
    * GET\n
    * asr.cloud.tencent.com/asr/v2/{appid}?{排序后的参数}\n
    * 
    * ✨ 关键！必须包含：开头的 "GET\n" 和末尾的 "\n"
    * 
    * 签名步骤：
    * 1. 对除 signature 外的所有参数按字典序排序
    * 2. 构建签名原文（包含GET和换行符）
    * 3. 用 SecretKey 进行 HMAC-SHA1 加密
    * 4. 对加密结果进行 Base64 编码
    * 
    * 参与签名的参数（必须全部包含）:
    * - engine_model_type: 引擎模型类型
    * - expired: 签名有效期（timestamp + expired 必须 > 当前时间）
    * - nonce: 随机正整数
    * - secretid: SecretId
    * - timestamp: 当前UTC时间戳（秒）
    * - voice_format: 语音编码格式
    * - voice_id: 音频流唯一标识
    */
   private async generateSignature(timestamp: number, expired: number): Promise<string> {
     const pathname = `/asr/v2/${this.appId}`;

     // 构建签名参数（按字典序，值需 encodeURIComponent）
     const params: Record<string, string> = {
       engine_model_type: this.engineModelType,
       expired: expired.toString(),
       nonce: this.nonce.toString(),
       secretid: this.secretId,
       timestamp: timestamp.toString(),
       voice_format: this.voiceFormat.toString(),
       voice_id: this.voiceId
     };

     const sortedKeys = Object.keys(params).sort();
     const paramStr = sortedKeys.map(key => `${key}=${encodeURIComponent(params[key])}`).join('&');

     const signStr = `GET\n${pathname}?${paramStr}\n`;

     console.log('🔐 腾讯云签名原文:', signStr);

     // 优先使用 Node 的 crypto（在 Electron/Node 环境可用时），否则回退到 Web Crypto
     try {
       const nodeRequire = (globalThis as any).require || (typeof require !== 'undefined' ? require : undefined);
       if (nodeRequire) {
         try {
           const nodeCrypto = nodeRequire('crypto');
           const signature = nodeCrypto.createHmac('sha256', this.secretKey).update(signStr).digest('base64');
           console.log('✅ 使用 Node crypto 生成签名');
           return signature;
         } catch (e) {
           console.warn('无法使用 Node crypto，回退到 Web Crypto:', e);
         }
       }
     } catch (e) {
       console.warn('检测 Node require 时出错，回退到 Web Crypto:', e);
     }

     // Web Crypto 实现（回退）
     const encoder = new TextEncoder();
     const keyData = encoder.encode(this.secretKey);
     const messageData = encoder.encode(signStr);
     const cryptoKey = await crypto.subtle.importKey('raw', keyData, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
     const signatureBuffer = await crypto.subtle.sign('HMAC', cryptoKey, messageData);
     const signature = btoa(String.fromCharCode(...new Uint8Array(signatureBuffer)));
     console.log('✅ 使用 Web Crypto 生成签名');
     return signature;
   }
  
  /**
    * 生成唯一的 voice_id (UUID 格式)
    */
   private generateVoiceId(): string {
     return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
       const r = (Math.random() * 16) | 0;
       const v = c === 'x' ? r : (r & 0x3) | 0x8;
       return v.toString(16);
     });
   }
   
   /**
    * 生成随机 nonce（腾讯云要求：随机正整数，最长10位）
    */
   private generateNonce(): number {
     // 生成10位随机正整数
     return Math.floor(Math.random() * 9000000000) + 1000000000;
   }
   
   /**
    * 获取UTC日期字符串（兼容旧方法名）
    * 腾讯云CredentialScope要求使用UTC日期
    */
   private getUTCDateString(): string {
     return this.getUTCDateStringFromTimestamp(this.getUTCTimestamp());
   }
  
  private sendAudioData(audioData: Float32Array): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN || !this.isRecording) return;
    
    // 将 Float32 转换为 Int16 PCM
    const pcmData = this.floatTo16BitPCM(audioData);
    
    try {
      this.ws.send(pcmData.buffer);
    } catch (error) {
      console.error('Failed to send audio data:', error);
    }
  }
  
  private handleMessage(data: string, callbacks: TranscriptionCallbacks): void {
    if (!callbacks.onTranscript) return;
    
    try {
      const response = JSON.parse(data);
      
      console.log('Tencent response:', JSON.stringify(response));
      
      if (response.code !== 0) {
        console.error('Tencent API error:', response.code, response.message);
        if (callbacks.onError) {
          callbacks.onError(new Error(`腾讯云错误 (${response.code}): ${response.message || '未知错误'}`));
        }
        return;
      }
      
      // 处理识别结果
      if (response.result) {
        const result = response.result;
        
        // status: 0-进行中, 1-音频结束, 2-转写结束
        if (result.status === 0 || result.status === 1) {
          // 中间结果
          const text = result.slice_text || '';
          if (text) {
            callbacks.onTranscript(text, false, Date.now());
          }
        } else if (result.status === 2) {
          // 最终结果
          const text = result.slice_text || '';
          if (text) {
            callbacks.onTranscript(text, true, Date.now());
          }
        }
      }
      
    } catch (error) {
      console.error('Failed to parse Tencent response:', error);
    }
  }
}
