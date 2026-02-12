import { PluginSettingTab, App, Plugin } from 'obsidian';
interface MeetingScribePluginInterface extends Plugin {
    settings: MeetingScribeSettings;
    saveSettings(): Promise<void>;
}
export interface LLMProviderConfig {
    apiKey: string;
    model: string;
    apiUrl: string;
}
export interface MeetingScribeSettings {
    transcriptionProvider: 'tingwu' | 'whisper' | 'tencent' | 'custom';
    transcriptionApiKey: string;
    transcriptionApiUrl: string;
    transcriptionAppKey: string;
    transcriptionModel: string;
    transcriptionExtraParams: string;
    selectedAudioDevice: string;
    llmProvider: 'qwen' | 'openai' | 'kimi' | 'zhipu' | 'minimax' | 'modelscope' | 'custom';
    llmApiKey: string;
    llmModel: string;
    llmApiUrl: string;
    llmConfigs: Record<string, LLMProviderConfig>;
    summaryInterval: number;
    outputTemplate: string;
    autoSaveToNote: boolean;
    encryptKeys: boolean;
    tingwuApiKey?: string;
    tingwuAppKey?: string;
}
export declare const DEFAULT_SETTINGS: MeetingScribeSettings;
export declare class MeetingScribeSettingTab extends PluginSettingTab {
    plugin: MeetingScribePluginInterface;
    constructor(app: App, plugin: MeetingScribePluginInterface);
    display(): void;
    private renderAudioDeviceSection;
    private renderTranscriptionSection;
    private testTranscriptionAPI;
    private renderSummarySection;
    private testLLMAPI;
    private renderModelSelection;
    private renderPrivacySection;
    private renderActionsSection;
    private renderHelpSection;
}
export {};
