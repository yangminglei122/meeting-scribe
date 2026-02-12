import { TranscriptionProvider, TranscriptionCallbacks } from './base';
export declare class WhisperProvider extends TranscriptionProvider {
    private mediaRecorder;
    private chunks;
    private intervalId;
    private sendInterval;
    startTranscribing(callbacks: TranscriptionCallbacks): Promise<void>;
    private sendAudioToWhisper;
    stopTranscribing(): void;
}
