import { TranscriptionProvider, TranscriptionCallbacks, TranscriptionConfig } from './base';
/**
 * 腾讯云实时语音转写 Provider
 * 文档: https://cloud.tencent.com/document/product/1093
 */
export declare class TencentProvider extends TranscriptionProvider {
    private ws;
    private secretId;
    private secretKey;
    private appId;
    private engineModelType;
    constructor(config: TranscriptionConfig);
    startTranscribing(callbacks: TranscriptionCallbacks): Promise<void>;
    stopTranscribing(): Promise<void>;
    private connectWebSocket;
    /**
     * 生成腾讯云API签名 (使用 Web Crypto API)
     */
    private generateSignature;
    private sendAudioData;
    private handleMessage;
}
