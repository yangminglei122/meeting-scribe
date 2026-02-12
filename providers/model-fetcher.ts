import { ModelOption } from './index';

// 模型获取服务
export class ModelFetcher {
  // 从API获取模型列表
  static async fetchModels(providerId: string, apiKey: string, modelsEndpoint?: string): Promise<ModelOption[]> {
    if (!modelsEndpoint || !apiKey) {
      return [];
    }

    try {
      switch (providerId) {
        case 'openai':
          return await this.fetchOpenAIModels(apiKey, modelsEndpoint);
        case 'kimi':
          return await this.fetchKimiModels(apiKey, modelsEndpoint);
        case 'qwen':
          return await this.fetchQwenModels(apiKey, modelsEndpoint);
        case 'minimax':
          return await this.fetchMiniMaxModels(apiKey, modelsEndpoint);
        case 'modelscope':
          return await this.fetchModelScopeModels(apiKey, modelsEndpoint);
        default:
          return [];
      }
    } catch (error) {
      console.error(`Failed to fetch models for ${providerId}:`, error);
      return [];
    }
  }

  private static async fetchOpenAIModels(apiKey: string, endpoint: string): Promise<ModelOption[]> {
    try {
      const response = await fetch(endpoint, {
        method: 'GET',
        headers: {
          'Authorization': `Bearer ${apiKey}`
        }
      });

      if (!response.ok) {
        // 返回预设列表
        return this.getOpenAIPresetModels();
      }

      const data = await response.json();
      
      if (!data.data || !Array.isArray(data.data)) {
        return this.getOpenAIPresetModels();
      }
      
      // 过滤出chat completions相关的模型，扩大过滤范围
      const models = (data.data || [])
        .filter((model: any) => {
          const id = model.id?.toLowerCase() || '';
          // 过滤GPT系列、o系列、或其他聊天模型
          return (
            id.includes('gpt') ||
            id.includes('o1') ||
            id.includes('o3') ||
            id.includes('o4') ||
            id.includes('chat') ||
            id.includes('turbo') ||
            id.includes('preview')
          );
        })
        .map((model: any) => ({
          value: model.id,
          label: model.id
        }));
      
      // 如果没有找到模型，返回预设列表
      if (models.length === 0) {
        return this.getOpenAIPresetModels();
      }
      
      return models;
    } catch (error) {
      console.warn('Failed to fetch OpenAI models, using preset list:', error);
      return this.getOpenAIPresetModels();
    }
  }

  private static getOpenAIPresetModels(): ModelOption[] {
    return [
      { value: 'gpt-4o', label: 'GPT-4o (最强)' },
      { value: 'gpt-4o-mini', label: 'GPT-4o Mini (快速)' },
      { value: 'gpt-4-turbo', label: 'GPT-4 Turbo' },
      { value: 'gpt-3.5-turbo', label: 'GPT-3.5 Turbo' },
      { value: 'gpt-4.1', label: 'GPT-4.1' },
      { value: 'o1', label: 'o1 (推理)' },
      { value: 'o3', label: 'o3 (推理)' },
      { value: 'o1-mini', label: 'o1-mini' },
      { value: 'o3-mini', label: 'o3-mini' }
    ];
  }

  private static async fetchKimiModels(apiKey: string, endpoint: string): Promise<ModelOption[]> {
    const response = await fetch(endpoint, {
      method: 'GET',
      headers: {
        'Authorization': `Bearer ${apiKey}`
      }
    });

    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }

    const data = await response.json();
    
    return (data.data || [])
      .filter((model: any) => model.id.includes('kimi'))
      .map((model: any) => ({
        value: model.id,
        label: model.id
      }));
  }

  private static async fetchQwenModels(apiKey: string, endpoint: string): Promise<ModelOption[]> {
    try {
      // 先尝试从API获取
      const response = await fetch(endpoint, {
        method: 'GET',
        headers: {
          'Authorization': `Bearer ${apiKey}`
        }
      });

      if (response.ok) {
        const data = await response.json();
        if (data.data && Array.isArray(data.data)) {
          // 过滤出聊天模型
          const models = data.data
            .filter((model: any) => {
              const id = model.id?.toLowerCase() || '';
              return (
                id.includes('qwen') ||
                id.includes('chat') ||
                id.includes('text') ||
                id.includes('coder') ||
                id.includes('math')
              );
            })
            .map((model: any) => ({
              value: model.id,
              label: model.id
            }));
          
          if (models.length > 0) {
            return models;
          }
        }
      }
      
      // 如果API调用失败或没有获取到模型，返回预设列表
      return this.getQwenPresetModels();
    } catch (error) {
      console.warn('Failed to fetch Qwen models, using preset list:', error);
      return this.getQwenPresetModels();
    }
  }

  private static getQwenPresetModels(): ModelOption[] {
    return [
      { value: 'qwen-max', label: 'qwen-max (最强)' },
      { value: 'qwen-plus', label: 'qwen-plus (均衡)' },
      { value: 'qwen-turbo', label: 'qwen-turbo (快速)' },
      { value: 'qwen-long', label: 'qwen-long (长文本)' },
      { value: 'qwen-coder-plus', label: 'qwen-coder-plus (编程)' },
      { value: 'qwen-math-plus', label: 'qwen-math-plus (数学)' },
      { value: 'qwen2.5-72b-instruct', label: 'qwen2.5-72b-instruct' },
      { value: 'qwen2.5-32b-instruct', label: 'qwen2.5-32b-instruct' },
      { value: 'qwen2.5-14b-instruct', label: 'qwen2.5-14b-instruct' }
    ];
  }

  private static async fetchMiniMaxModels(apiKey: string, endpoint: string): Promise<ModelOption[]> {
    try {
      const response = await fetch(endpoint, {
        method: 'GET',
        headers: {
          'Authorization': `Bearer ${apiKey}`
        }
      });

      if (!response.ok) {
        // 如果API调用失败，返回预设模型列表
        return this.getMiniMaxPresetModels();
      }

      const data = await response.json();
      
      if (data.data && Array.isArray(data.data)) {
        const models = data.data
          .filter((model: any) => 
            model.id && (
              model.id.includes('abab') || 
              model.id.includes('MiniMax') ||
              model.id.includes('minimax') ||
              model.id.includes('chat')
            )
          )
          .map((model: any) => ({
            value: model.id,
            label: model.id
          }));
        
        if (models.length > 0) {
          return models;
        }
      }
      
      // 如果没有获取到模型，返回预设列表
      return this.getMiniMaxPresetModels();
    } catch (error) {
      console.warn('Failed to fetch MiniMax models, using preset list:', error);
      return this.getMiniMaxPresetModels();
    }
  }

  private static getMiniMaxPresetModels(): ModelOption[] {
    return [
      { value: 'MiniMax-Text-01', label: 'MiniMax-Text-01 (最新)' },
      { value: 'MiniMax-Text-01-v', label: 'MiniMax-Text-01-v' },
      { value: 'abab6.5s-chat', label: 'abab6.5s-chat (最新)' },
      { value: 'abab6.5-chat', label: 'abab6.5-chat' },
      { value: 'abab5.5s-chat', label: 'abab5.5s-chat' },
      { value: 'abab2.5-chat', label: 'abab2.5-chat' }
    ];
  }

  private static async fetchModelScopeModels(apiKey: string, endpoint: string): Promise<ModelOption[]> {
    // ModelScope通过DashScope调用，返回常用模型列表
    return [
      { value: 'qwen2.5-72b-instruct', label: 'qwen2.5-72b-instruct' },
      { value: 'qwen2.5-32b-instruct', label: 'qwen2.5-32b-instruct' },
      { value: 'qwen2.5-14b-instruct', label: 'qwen2.5-14b-instruct' },
      { value: 'qwen2.5-7b-instruct', label: 'qwen2.5-7b-instruct' },
      { value: 'qwen2.5-coder-32b-instruct', label: 'qwen2.5-coder-32b-instruct' },
      { value: 'llama3.3-70b-instruct', label: 'llama3.3-70b-instruct' },
      { value: 'deepseek-v3', label: 'deepseek-v3' },
      { value: 'deepseek-r1', label: 'deepseek-r1' }
    ];
  }
}
