interface MeetingScribePluginInterface {
}
export declare class AISummarizer {
    plugin: MeetingScribePluginInterface;
    constructor(plugin: MeetingScribePluginInterface);
    generateSummary(transcript: string, provider: string, apiKey: string, model: string, topic: string, customUrl?: string): Promise<string>;
    private callQwenAPI;
    private callOpenAIAPI;
    private callKimiAPI;
    private callZhipuAPI;
    private callMinimaxAPI;
    private callModelScopeAPI;
    private callCustomAPI;
}
export {};
