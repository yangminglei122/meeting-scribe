import { TranscriptionProvider, TranscriptionCallbacks } from './base';
export declare class CustomProvider extends TranscriptionProvider {
    private ws;
    private mediaRecorder;
    private chunks;
    private useWebSocket;
    private sendInterval;
    private intervalId;
    startTranscribing(callbacks: TranscriptionCallbacks): Promise<void>;
    private startWebSocketTranscription;
    private startHttpTranscription;
    private sendAudioToHttpApi;
    private setupPCMStreaming;
    private arrayBufferToBase64;
    stopTranscribing(): void;
}
