export { TranscriptionProvider, TranscriptionProviderFactory } from './base';
export type { TranscriptionConfig, TranscriptionCallbacks, AudioDevice } from './base';
export { TingwuProvider } from './tingwu';
export { WhisperProvider } from './whisper';
export { CustomProvider } from './custom';
export { ModelFetcher } from './model-fetcher';
export interface ModelOption {
    value: string;
    label: string;
}
export interface TranscriptionProviderInfo {
    id: string;
    name: string;
    description: string;
    requiredFields: string[];
    optionalFields?: string[];
    defaultUrl?: string;
    defaultModel?: string;
    models?: ModelOption[];
    allowCustomModel?: boolean;
}
export declare const TRANSCRIPTION_PROVIDERS: TranscriptionProviderInfo[];
export interface LLMProviderInfo {
    id: string;
    name: string;
    defaultUrl?: string;
    modelsEndpoint?: string;
    models: ModelOption[];
    allowCustomModel?: boolean;
    fetchModels?: boolean;
}
export declare const LLM_PROVIDERS: LLMProviderInfo[];
