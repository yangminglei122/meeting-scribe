import { ModelOption } from './index';
export declare class ModelFetcher {
    static fetchModels(providerId: string, apiKey: string, modelsEndpoint?: string): Promise<ModelOption[]>;
    private static fetchOpenAIModels;
    private static getOpenAIPresetModels;
    private static fetchKimiModels;
    private static fetchQwenModels;
    private static getQwenPresetModels;
    private static fetchMiniMaxModels;
    private static getMiniMaxPresetModels;
    private static fetchModelScopeModels;
}
