import { TranscriptionProvider, TranscriptionCallbacks } from './base';
export declare class TingwuProvider extends TranscriptionProvider {
    private ws;
    private lastSendTime;
    private sendInterval;
    startTranscribing(callbacks: TranscriptionCallbacks): Promise<void>;
    private setupAudioProcessing;
    stopTranscribing(): void;
}
