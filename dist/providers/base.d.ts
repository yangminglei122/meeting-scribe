export interface TranscriptionConfig {
    provider: string;
    apiKey: string;
    apiUrl?: string;
    model?: string;
    appKey?: string;
    extraParams?: Record<string, any>;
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
export declare abstract class TranscriptionProvider {
    protected config: TranscriptionConfig;
    protected audioContext: AudioContext | null;
    protected mediaStream: MediaStream | null;
    protected audioProcessor: ScriptProcessorNode | null;
    protected analyser: AnalyserNode | null;
    protected isRecording: boolean;
    protected selectedDeviceId: string | null;
    constructor(config: TranscriptionConfig);
    abstract startTranscribing(callbacks: TranscriptionCallbacks): Promise<void>;
    abstract stopTranscribing(): void;
    get isTranscribing(): boolean;
    setAudioDevice(deviceId: string): void;
    static getAudioDevices(): Promise<AudioDevice[]>;
    protected initAudioCapture(): Promise<MediaStream>;
    protected stopAudioCapture(): void;
    protected floatTo16BitPCM(input: Float32Array): Int16Array;
}
export declare class TranscriptionProviderFactory {
    private static providers;
    static register(name: string, provider: new (config: TranscriptionConfig) => TranscriptionProvider): void;
    static create(config: TranscriptionConfig): TranscriptionProvider;
    static getAvailableProviders(): string[];
}
