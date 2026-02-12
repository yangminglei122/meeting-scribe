// 使用接口替代直接导入，避免循环依赖
interface MeetingScribePluginInterface {
  // 插件实例，用于访问app等
}

export class AISummarizer {
  plugin: MeetingScribePluginInterface;

  constructor(plugin: MeetingScribePluginInterface) {
    this.plugin = plugin;
  }

  async generateSummary(
    transcript: string,
    provider: string,
    apiKey: string,
    model: string,
    topic: string,
    customUrl?: string
  ): Promise<string> {
    // 安全截断（避免超长上下文）
    const truncated = transcript.length > 10000 
      ? transcript.substring(0, 10000) + '...（内容过长已截断）'
      : transcript;

    if (provider === 'qwen') {
      return this.callQwenAPI(truncated, apiKey, model, topic);
    } else if (provider === 'openai') {
      return this.callOpenAIAPI(truncated, apiKey, model, topic);
    } else if (provider === 'kimi') {
      return this.callKimiAPI(truncated, apiKey, model, topic);
    } else if (provider === 'zhipu') {
      return this.callZhipuAPI(truncated, apiKey, model, topic);
    } else if (provider === 'minimax') {
      return this.callMinimaxAPI(truncated, apiKey, model, topic);
    } else if (provider === 'modelscope') {
      return this.callModelScopeAPI(truncated, apiKey, model, topic);
    } else if (provider === 'custom') {
      if (!customUrl) {
        throw new Error('自定义API需要配置API地址');
      }
      return this.callCustomAPI(truncated, apiKey, model, topic, customUrl);
    } else {
      throw new Error(`不支持的提供商: ${provider}`);
    }
  }

  private async callQwenAPI(
    transcript: string,
    apiKey: string,
    model: string,
    topic: string
  ): Promise<string> {
    const prompt = `你是一名专业会议秘书，请基于以下"${topic}"会议转录内容生成结构化中文纪要：

要求：
1. 用3-5个要点总结核心讨论内容
2. 明确标注已做出的关键决策
3. 提取所有待办事项（格式：- [ ] 任务描述 @负责人 ⏰截止时间）
4. 指出存在的争议或待决议题
5. 语言简洁专业，避免主观评价

会议转录：
${transcript}`;

    const response = await fetch('https://dashscope.aliyuncs.com/api/v1/services/aigc/text-generation/generation', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
        'X-DashScope-Async': 'enable'
      },
      body: JSON.stringify({
        model: model || 'qwen-max',
        input: {
          messages: [
            {
              role: 'system',
              content: '你是一名专业的会议秘书，擅长生成结构化会议纪要'
            },
            {
              role: 'user',
              content: prompt
            }
          ]
        }
      })
    });

    if (!response.ok) {
      const error = await response.text();
      throw new Error(`Qwen API错误 (${response.status}): ${error}`);
    }

    const data = await response.json();
    return data.output?.choices?.[0]?.message?.content || data.output?.text || '（总结生成失败）';
  }

  private async callOpenAIAPI(
    transcript: string,
    apiKey: string,
    model: string,
    topic: string
  ): Promise<string> {
    const prompt = `作为专业会议秘书，请为"${topic}"会议生成结构化中文纪要：

【要求】
1. 核心议题（3-5条）
2. 关键决策（标注决策人）
3. 行动项（格式：- [ ] 任务 @负责人 ⏰DDL）
4. 待决议题
5. 下次会议建议

【转录内容】
${transcript}`;

    const response = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${apiKey}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        model: model || 'gpt-4o',
        messages: [
          { role: 'system', content: '你是一名专业的会议秘书' },
          { role: 'user', content: prompt }
        ],
        temperature: 0.3
      })
    });

    if (!response.ok) {
      const error = await response.json();
      throw new Error(`OpenAI API错误: ${error.error?.message || response.statusText}`);
    }

    const data = await response.json();
    return data.choices?.[0]?.message?.content || '（总结生成失败）';
  }

  private async callKimiAPI(
    transcript: string,
    apiKey: string,
    model: string,
    topic: string
  ): Promise<string> {
    const prompt = `作为专业会议秘书，请为"${topic}"会议生成结构化中文纪要：

【要求】
1. 核心议题（3-5条）
2. 关键决策（标注决策人）
3. 行动项（格式：- [ ] 任务 @负责人 ⏰DDL）
4. 待决议题
5. 下次会议建议

【转录内容】
${transcript}`;

    const response = await fetch('https://api.moonshot.cn/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${apiKey}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        model: model || 'kimi-k2.5',
        messages: [
          { role: 'system', content: '你是一名专业的会议秘书' },
          { role: 'user', content: prompt }
        ],
        temperature: 0.3
      })
    });

    if (!response.ok) {
      const error = await response.json();
      throw new Error(`Kimi API错误: ${error.error?.message || response.statusText}`);
    }

    const data = await response.json();
    return data.choices?.[0]?.message?.content || '（总结生成失败）';
  }

  private async callZhipuAPI(
    transcript: string,
    apiKey: string,
    model: string,
    topic: string
  ): Promise<string> {
    const prompt = `作为专业会议秘书，请为"${topic}"会议生成结构化中文纪要：

【要求】
1. 核心议题（3-5条）
2. 关键决策（标注决策人）
3. 行动项（格式：- [ ] 任务 @负责人 ⏰DDL）
4. 待决议题
5. 下次会议建议

【转录内容】
${transcript}`;

    const response = await fetch('https://open.bigmodel.cn/api/paas/v4/chat/completions', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${apiKey}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        model: model || 'glm-4-flash',
        messages: [
          { role: 'system', content: '你是一名专业的会议秘书' },
          { role: 'user', content: prompt }
        ],
        temperature: 0.3
      })
    });

    if (!response.ok) {
      const error = await response.json();
      throw new Error(`智谱AI API错误: ${error.error?.message || response.statusText}`);
    }

    const data = await response.json();
    return data.choices?.[0]?.message?.content || '（总结生成失败）';
  }

  private async callMinimaxAPI(
    transcript: string,
    apiKey: string,
    model: string,
    topic: string
  ): Promise<string> {
    const prompt = `作为专业会议秘书，请为"${topic}"会议生成结构化中文纪要：

【要求】
1. 核心议题（3-5条）
2. 关键决策（标注决策人）
3. 行动项（格式：- [ ] 任务 @负责人 ⏰DDL）
4. 待决议题
5. 下次会议建议

【转录内容】
${transcript}`;

    const response = await fetch('https://api.minimax.chat/v1/text/chatcompletion_v2', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${apiKey}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        model: model || 'abab6.5s-chat',
        messages: [
          { role: 'system', content: '你是一名专业的会议秘书' },
          { role: 'user', content: prompt }
        ],
        temperature: 0.3
      })
    });

    if (!response.ok) {
      const error = await response.json();
      throw new Error(`MiniMax API错误: ${error.error?.message || response.statusText}`);
    }

    const data = await response.json();
    return data.choices?.[0]?.message?.content || '（总结生成失败）';
  }

  private async callModelScopeAPI(
    transcript: string,
    apiKey: string,
    model: string,
    topic: string
  ): Promise<string> {
    const prompt = `作为专业会议秘书，请为"${topic}"会议生成结构化中文纪要：

【要求】
1. 核心议题（3-5条）
2. 关键决策（标注决策人）
3. 行动项（格式：- [ ] 任务 @负责人 ⏰DDL）
4. 待决议题
5. 下次会议建议

【转录内容】
${transcript}`;

    const response = await fetch('https://api-inference.modelscope.cn/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${apiKey}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        model: model || 'qwen2.5-72b-instruct',
        messages: [
          { role: 'system', content: '你是一名专业的会议秘书' },
          { role: 'user', content: prompt }
        ],
        temperature: 0.3
      })
    });

    if (!response.ok) {
      const error = await response.json();
      throw new Error(`ModelScope API错误: ${error.error?.message || response.statusText}`);
    }

    const data = await response.json();
    return data.choices?.[0]?.message?.content || '（总结生成失败）';
  }

  private async callCustomAPI(
    transcript: string,
    apiKey: string,
    model: string,
    topic: string,
    apiUrl: string
  ): Promise<string> {
    const prompt = `作为专业会议秘书，请为"${topic}"会议生成结构化中文纪要：

【要求】
1. 核心议题（3-5条）
2. 关键决策（标注决策人）
3. 行动项（格式：- [ ] 任务 @负责人 ⏰DDL）
4. 待决议题

【转录内容】
${transcript}`;

    const headers: Record<string, string> = {
      'Content-Type': 'application/json'
    };

    if (apiKey) {
      headers['Authorization'] = `Bearer ${apiKey}`;
    }

    const response = await fetch(apiUrl, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model: model || 'default',
        messages: [
          { role: 'system', content: '你是一名专业的会议秘书' },
          { role: 'user', content: prompt }
        ],
        temperature: 0.3
      })
    });

    if (!response.ok) {
      const error = await response.text();
      throw new Error(`自定义API错误 (${response.status}): ${error}`);
    }

    const data = await response.json();
    
    // 支持多种响应格式
    return data.choices?.[0]?.message?.content || 
           data.choices?.[0]?.text ||
           data.message?.content ||
           data.text ||
           data.output ||
           data.result ||
           '（总结生成失败）';
  }
}
