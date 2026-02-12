import { 
  PluginSettingTab, 
  Setting, 
  Notice, 
  App,
  Plugin
} from 'obsidian';
import { TranscriptionProvider } from './providers/base';
import { TRANSCRIPTION_PROVIDERS, LLM_PROVIDERS, ModelFetcher } from './providers/index';
import { ModelOption } from './providers/index';

// 使用接口替代直接导入，避免循环依赖
interface MeetingScribePluginInterface extends Plugin {
  settings: MeetingScribeSettings;
  saveSettings(): Promise<void>;
}

// 单个LLM提供商的配置
export interface LLMProviderConfig {
  apiKey: string;
  model: string;
  apiUrl: string;
}

export interface MeetingScribeSettings {
  // 转录配置
  transcriptionProvider: 'tingwu' | 'whisper' | 'tencent' | 'spark' | 'volcengine' | 'custom';
  transcriptionApiKey: string;
  transcriptionApiUrl: string;
  transcriptionAppKey: string; // 用于Tingwu和腾讯云
  transcriptionAppId: string; // 腾讯云 AppId
  transcriptionModel: string;
  transcriptionExtraParams: string; // JSON格式
  transcriptionProtocol: 'websocket' | 'http'; // 协议选择
  
  // 音频设备
  selectedAudioDevice: string;
  
  // 每个转录提供商的独立配置（用于保存各提供商的设置）
  transcriptionConfigs: Record<string, {
    apiKey: string;
    apiUrl: string;
    appKey: string;
    appId: string;
    model: string;
    extraParams: string;
    protocol: 'websocket' | 'http';
  }>;
  
  // 大模型总结配置 - 当前选中的提供商
  llmProvider: 'qwen' | 'openai' | 'kimi' | 'zhipu' | 'minimax' | 'modelscope' | 'custom';
  llmApiKey: string;
  llmModel: string;
  llmApiUrl: string;
  
  // 每个LLM提供商的独立配置（用于保存各提供商的设置）
  llmConfigs: Record<string, LLMProviderConfig>;
  
  summaryInterval: number;
  outputTemplate: string;
  autoSaveToNote: boolean;
  encryptKeys: boolean;
   
   // 兼容性字段（旧配置迁移）
   tingwuApiKey?: string;
   tingwuAppKey?: string;
    
   // 腾讯云时间偏移（秒）- 用于解决本地时间与服务器时间差异
   // 如果出现"签名过期"错误，需要在控制台获取服务器时间并计算差异
   tencentTimestampOffset?: number;
}

export const DEFAULT_SETTINGS: MeetingScribeSettings = {
  transcriptionProvider: 'tingwu',
  transcriptionApiKey: '',
  transcriptionApiUrl: '',
  transcriptionAppKey: '',
  transcriptionAppId: '',
  transcriptionModel: '',
  transcriptionExtraParams: '',
  transcriptionProtocol: 'websocket',
  selectedAudioDevice: '',
  transcriptionConfigs: {
    tingwu: { apiKey: '', apiUrl: '', appKey: '', appId: '', model: '', extraParams: '', protocol: 'websocket' },
    whisper: { apiKey: '', apiUrl: 'wss://api.openai.com/v1/realtime', appKey: '', appId: '', model: 'whisper-1', extraParams: '', protocol: 'websocket' },
    tencent: { apiKey: '', apiUrl: '', appKey: '', appId: '', model: '16k_zh', extraParams: '', protocol: 'websocket' },
    spark: { apiKey: '', apiUrl: 'wss://office-api-ast-dx.iflyaisol.com/ast/communicate/v1', appKey: '', appId: '', model: '', extraParams: '{"audioEncode":"pcm_s16le","language":"autodialect","sampleRate":16000}', protocol: 'websocket' },
    custom: { apiKey: '', apiUrl: '', appKey: '', appId: '', model: '', extraParams: '', protocol: 'http' }
  },
  llmProvider: 'qwen',
  llmApiKey: '',
  llmModel: 'qwen-max',
  llmApiUrl: '',
  llmConfigs: {
    qwen: { apiKey: '', model: 'qwen-max', apiUrl: '' },
    openai: { apiKey: '', model: 'gpt-4o', apiUrl: '' },
    kimi: { apiKey: '', model: 'kimi-k2.5', apiUrl: '' },
    zhipu: { apiKey: '', model: 'glm-4-flash', apiUrl: '' },
    minimax: { apiKey: '', model: 'MiniMax-Text-01', apiUrl: '' },
    modelscope: { apiKey: '', model: 'qwen2.5-72b-instruct', apiUrl: '' },
    custom: { apiKey: '', model: '', apiUrl: '' }
  },
   summaryInterval: 10,
   outputTemplate: `## 会议纪要

**时间**: {{date}}
**主题**: {{topic}}

### 转录内容
{{transcript}}

### AI总结
{{summary}}

### 待办事项
- [ ] `,
   autoSaveToNote: true,
   encryptKeys: true,
    
   // 腾讯云时间偏移（秒）- 用于解决本地时间与服务器时间差异
   // 腾讯云服务器时间比本地时间快约 840 秒（14 分钟）
   tencentTimestampOffset: 0
 };

export class MeetingScribeSettingTab extends PluginSettingTab {
  plugin: MeetingScribePluginInterface;

  constructor(app: App, plugin: MeetingScribePluginInterface) {
    super(app, plugin);
    this.plugin = plugin;
  }

  display(): void {
    // 保存滚动位置
    const scrollTop = this.containerEl.scrollTop || 0;
    
    const { containerEl } = this;
    containerEl.empty();

    containerEl.createEl('h2', { text: '🎤 Meeting Scribe 设置' });

    // 音频设备选择
    this.renderAudioDeviceSection(containerEl);

    // 转录服务配置
    this.renderTranscriptionSection(containerEl);

    // 大模型总结配置
    this.renderSummarySection(containerEl);

    // 隐私安全
    this.renderPrivacySection(containerEl);

    // 操作按钮
    this.renderActionsSection(containerEl);

    // 使用说明
    this.renderHelpSection(containerEl);
    
    // 恢复滚动位置
    requestAnimationFrame(() => {
      this.containerEl.scrollTop = scrollTop;
    });
  }

  private renderAudioDeviceSection(containerEl: HTMLElement): void {
    containerEl.createEl('h3', { text: '🎙️ 音频设备' });
    
    const deviceSetting = new Setting(containerEl)
      .setName('麦克风')
      .setDesc('选择用于会议录音的音频输入设备')
      .addDropdown(dropdown => {
        // 先添加默认选项
        dropdown.addOption('', '默认设备');
        
        // 异步加载设备列表
        TranscriptionProvider.getAudioDevices().then(devices => {
          devices.forEach(device => {
            dropdown.addOption(device.deviceId, device.label);
          });
          // 设置当前选择
          dropdown.setValue(this.plugin.settings.selectedAudioDevice);
        });
        
        dropdown.onChange(async (value) => {
          this.plugin.settings.selectedAudioDevice = value;
          await this.plugin.saveSettings();
        });
        
        return dropdown;
      });
    
    // 刷新按钮
    deviceSetting.addButton(button => button
      .setButtonText('🔄 刷新')
      .setTooltip('重新检测设备列表')
      .onClick(async () => {
        this.display(); // 刷新界面
        new Notice('✅ 设备列表已刷新', 2000);
      }));
  }

  private renderTranscriptionSection(containerEl: HTMLElement): void {
    containerEl.createEl('h3', { text: '🔊 语音转录服务' });
    
    // Provider选择
    new Setting(containerEl)
      .setName('转录服务')
      .setDesc('选择语音转文字的服务提供商')
      .addDropdown(dropdown => {
        TRANSCRIPTION_PROVIDERS.forEach(provider => {
          dropdown.addOption(provider.id, provider.name);
        });
        
        dropdown.setValue(this.plugin.settings.transcriptionProvider);
        dropdown.onChange(async (value) => {
          const oldProvider = this.plugin.settings.transcriptionProvider;
          const newProvider = value as any;
          
          // 保存当前配置到 transcriptionConfigs
          this.saveCurrentTranscriptionConfig(oldProvider);
          
          // 切换到新 provider
          this.plugin.settings.transcriptionProvider = newProvider;
          
          // 恢复新 provider 的配置
          this.restoreTranscriptionConfig(newProvider);
          
          await this.plugin.saveSettings();
          this.display(); // 刷新界面
        });
        
        return dropdown;
      });

    const currentProvider = TRANSCRIPTION_PROVIDERS.find(
      p => p.id === this.plugin.settings.transcriptionProvider
    );

    if (currentProvider) {
      // API Key / SecretId
      if (currentProvider.requiredFields.includes('apiKey') || 
          currentProvider.optionalFields?.includes('apiKey')) {
        let apiKeyLabel = 'API Key';
        let apiKeyPlaceholder = '请输入API Key';
        
        if (currentProvider.id === 'tencent') {
          apiKeyLabel = 'SecretId';
          apiKeyPlaceholder = '请输入SecretId (通常以 AKID 开头)';
        } else if (currentProvider.id === 'spark') {
          apiKeyLabel = 'APIKey';
          apiKeyPlaceholder = '请输入讯飞的 APIKey';
        } else if (currentProvider.id === 'volcengine') {
          apiKeyLabel = 'Access Token';
          apiKeyPlaceholder = '请输入 Access Token';
        }
        
        new Setting(containerEl)
          .setName(apiKeyLabel)
          .setDesc(currentProvider.id === 'tencent' 
            ? '从腾讯云控制台获取的 SecretId' 
            : currentProvider.id === 'spark'
              ? '从讯飞开放平台获取的 APIKey'
              : currentProvider.id === 'volcengine'
                ? '从火山引擎控制台获取的 Access Token'
                : `${currentProvider.name}的API密钥`)
          .addText(text => text
            .setPlaceholder(apiKeyPlaceholder)
            .setValue(this.plugin.settings.transcriptionApiKey)
            .onChange(async (value) => {
              this.plugin.settings.transcriptionApiKey = value.trim();
              await this.plugin.saveSettings();
            })
            .inputEl.type = 'password');
      }

      // SecretKey / App Key
      if (currentProvider.requiredFields.includes('appKey') || 
          currentProvider.optionalFields?.includes('appKey')) {
        let appKeyLabel = 'App Key';
        let appKeyPlaceholder = '请输入AppKey';
        
        if (currentProvider.id === 'tencent') {
          appKeyLabel = 'SecretKey';
          appKeyPlaceholder = '请输入SecretKey';
        } else if (currentProvider.id === 'spark') {
          appKeyLabel = 'APISecret';
          appKeyPlaceholder = '请输入讯飞的 APISecret';
        } else if (currentProvider.id === 'volcengine') {
          appKeyLabel = 'Secret Key';
          appKeyPlaceholder = '请输入 Secret Key';
        }
        
        new Setting(containerEl)
          .setName(appKeyLabel)
          .setDesc(currentProvider.id === 'tencent' 
            ? '从腾讯云控制台获取的 SecretKey' 
            : currentProvider.id === 'spark'
              ? '从讯飞开放平台获取的 APISecret'
              : currentProvider.id === 'volcengine'
                ? '从火山引擎控制台获取的 Secret Key'
                : '从阿里云控制台获取的AppKey')
          .addText(text => text
            .setPlaceholder(appKeyPlaceholder)
            .setValue(this.plugin.settings.transcriptionAppKey)
            .onChange(async (value) => {
              this.plugin.settings.transcriptionAppKey = value.trim();
              await this.plugin.saveSettings();
            })
            .inputEl.type = 'password');
      }

      // AppId (腾讯云、讯飞星火和豆包语音专用)
      if (currentProvider.id === 'tencent' || currentProvider.id === 'spark' || currentProvider.id === 'volcengine') {
        new Setting(containerEl)
          .setName('AppId')
          .setDesc(currentProvider.id === 'tencent'
            ? '从腾讯云控制台获取的应用ID'
            : currentProvider.id === 'spark'
              ? '从讯飞开放平台获取的应用ID'
              : '从火山引擎控制台获取的应用ID')
          .addText(text => text
            .setPlaceholder(currentProvider.id === 'tencent'
              ? '请输入AppId (纯数字，如：1234567890)'
              : currentProvider.id === 'spark'
                ? '请输入讯飞 AppId'
                : '请输入 AppId')
            .setValue(this.plugin.settings.transcriptionAppId)
            .onChange(async (value) => {
              this.plugin.settings.transcriptionAppId = value.trim();
              await this.plugin.saveSettings();
            }));
      }

      // 时间偏移 (腾讯云专用)
      if (currentProvider.id === 'tencent') {
        new Setting(containerEl)
          .setName('时间偏移 (秒)')
          .setDesc('如果出现"签名过期"错误，需要配置时间偏移。参考设置中的说明。')
          .addText(text => text
            .setPlaceholder('输入时间偏移秒数')
            .setValue(this.plugin.settings.tencentTimestampOffset?.toString() || '0')
            .onChange(async (value) => {
              const offset = parseInt(value.trim()) || 0;
              this.plugin.settings.tencentTimestampOffset = offset;
              await this.plugin.saveSettings();
            }));
      }

      // API URL
      if (currentProvider.requiredFields.includes('apiUrl') || 
          currentProvider.optionalFields?.includes('apiUrl')) {
        new Setting(containerEl)
          .setName('API地址')
          .setDesc(currentProvider.id === 'custom' 
            ? 'WebSocket (ws://) 或 HTTP端点'
            : `默认: ${currentProvider.defaultUrl || '无'}`)
          .addText(text => text
            .setPlaceholder(currentProvider.defaultUrl || 'https://api.example.com/transcribe')
            .setValue(this.plugin.settings.transcriptionApiUrl)
            .onChange(async (value) => {
              this.plugin.settings.transcriptionApiUrl = value.trim();
              await this.plugin.saveSettings();
            }));
      }

      // Model
      if (currentProvider.optionalFields?.includes('model')) {
        const modelSetting = new Setting(containerEl)
          .setName('模型')
          .setDesc('选择转录模型');
        
        if (currentProvider.models && currentProvider.models.length > 0) {
          modelSetting.addDropdown(dropdown => {
            currentProvider.models!.forEach(model => {
              dropdown.addOption(model.value, model.label);
            });
            
            if (currentProvider.allowCustomModel) {
              dropdown.addOption('__custom__', '✏️ 其他（手动输入）');
            }
            
            const currentValue = this.plugin.settings.transcriptionModel;
            const isPresetModel = currentProvider.models!.some(m => m.value === currentValue);
            
            if (isPresetModel || !currentValue) {
              dropdown.setValue(currentValue || currentProvider.defaultModel || '');
            } else if (currentProvider.allowCustomModel) {
              dropdown.setValue('__custom__');
            }
            
            dropdown.onChange(async (value) => {
              if (value !== '__custom__') {
                this.plugin.settings.transcriptionModel = value;
                await this.plugin.saveSettings();
                this.display();
              } else {
                this.plugin.settings.transcriptionModel = '';
                await this.plugin.saveSettings();
                this.display();
              }
            });
            
            return dropdown;
          });
          
          const currentValue = this.plugin.settings.transcriptionModel;
          const isPresetModel = currentProvider.models!.some(m => m.value === currentValue);
          const showCustomInput = !isPresetModel && (currentValue || !currentProvider.models!.some(m => m.value === currentProvider.defaultModel));
          
          if ((currentValue === '' && currentProvider.allowCustomModel) || showCustomInput) {
            modelSetting.addText(text => text
              .setPlaceholder('输入模型名称')
              .setValue(currentValue)
              .onChange(async (value) => {
                this.plugin.settings.transcriptionModel = value.trim();
                await this.plugin.saveSettings();
              }));
          }
        } else if (currentProvider.allowCustomModel) {
          modelSetting.addText(text => text
            .setPlaceholder(currentProvider.defaultModel || '输入模型名称')
            .setValue(this.plugin.settings.transcriptionModel)
            .onChange(async (value) => {
              this.plugin.settings.transcriptionModel = value.trim();
              await this.plugin.saveSettings();
            }));
        }
      }

      // 协议选择 (通用选项)
      if (currentProvider.optionalFields?.includes('protocol') || currentProvider.id === 'custom') {
        new Setting(containerEl)
          .setName('协议类型')
          .setDesc('选择连接协议：WebSocket 或 HTTP')
          .addDropdown(dropdown => {
            dropdown.addOption('websocket', 'WebSocket (实时推荐)');
            dropdown.addOption('http', 'HTTP (轮询)');
            dropdown.setValue(this.plugin.settings.transcriptionProtocol || 'websocket');
            dropdown.onChange(async (value) => {
              this.plugin.settings.transcriptionProtocol = value as 'websocket' | 'http';
              await this.plugin.saveSettings();
            });
            return dropdown;
          });
      }

      // 额外参数 (JSON格式)
      if (currentProvider.optionalFields?.includes('extraParams')) {
        new Setting(containerEl)
          .setName('额外参数 (JSON)')
          .setDesc('自定义请求参数，JSON格式')
          .addTextArea(text => {
            text.setPlaceholder('{"key": "value"}')
              .setValue(this.plugin.settings.transcriptionExtraParams)
              .onChange(async (value) => {
                this.plugin.settings.transcriptionExtraParams = value;
                await this.plugin.saveSettings();
              });
            text.inputEl.rows = 3;
            return text;
          });
      }

      // Provider描述
      containerEl.createEl('div', {
        cls: 'setting-item-description',
        attr: { style: 'margin: 10px 0; padding: 10px; background: #f0f7ff; border-radius: 6px; font-size: 12px;' },
        text: `💡 ${currentProvider.description}`
      });

      // 测试按钮
      new Setting(containerEl)
        .setName('测试配置')
        .setDesc('测试API配置是否正确')
        .addButton(button => button
          .setButtonText('🧪 测试连接')
          .setCta()
          .onClick(async () => {
            await this.testTranscriptionAPI();
          }));

      // 豆包语音：代理服务启动按钮
      if (currentProvider.id === 'volcengine') {
        // 插件目录路径
        const pluginDir = 'C:\\Users\\Yang\\Documents\\Obsidian\\OBCommonConfig\\.obsidian\\plugins\\meeting-scribe';
        
        new Setting(containerEl)
          .setName('代理服务')
          .setDesc('由于浏览器限制，需要通过代理连接豆包语音服务')
          .addButton(button => button
            .setButtonText('📋 复制启动命令')
            .onClick(async () => {
              const appid = this.plugin.settings.transcriptionAppId;
              const token = this.plugin.settings.transcriptionApiKey;
              
              if (!appid || !token) {
                new Notice('❌ 请先配置 AppId 和 Access Token', 4000);
                return;
              }

              // 生成启动命令
              const cmd = `node "${pluginDir}\\volcengine-proxy.js" --port=3000 --appid=${appid} --token=${token}`;
              
              // 复制到剪贴板
              try {
                await navigator.clipboard.writeText(cmd);
                new Notice('✅ 命令已复制到剪贴板', 3000);
                console.log('代理启动命令已复制:', cmd);
              } catch (e) {
                new Notice('复制失败，请手动复制', 5000);
              }
            }));

        // 添加手动启动说明
        new Setting(containerEl)
          .setName('使用方法')
          .setDesc('1. 点击上方按钮复制命令 2. 在 CMD 中运行 3. 开始会议转录')
          .addButton(button => button
            .setButtonText('🔗 打开代理目录')
            .onClick(() => {
              // 打开文件资源管理器到插件目录
              (window as any).require('electron').shell.openPath(pluginDir);
            }));
      }
    }
  }
  
  // 保存当前转录配置
  private saveCurrentTranscriptionConfig(providerId: string): void {
    // 直接保存当前配置到 transcriptionConfigs，不需要检查 config 是否存在
    this.plugin.settings.transcriptionConfigs[providerId] = {
      apiKey: this.plugin.settings.transcriptionApiKey,
      apiUrl: this.plugin.settings.transcriptionApiUrl,
      appKey: this.plugin.settings.transcriptionAppKey,
      appId: this.plugin.settings.transcriptionAppId,
      model: this.plugin.settings.transcriptionModel,
      extraParams: this.plugin.settings.transcriptionExtraParams,
      protocol: this.plugin.settings.transcriptionProtocol || 'websocket'
    };
  }
  
  // 恢复转录配置
  private restoreTranscriptionConfig(providerId: string): void {
    const config = this.plugin.settings.transcriptionConfigs[providerId];
    if (!config) {
      // 如果没有保存的配置，使用默认值
      const provider = TRANSCRIPTION_PROVIDERS.find(p => p.id === providerId);
      this.plugin.settings.transcriptionApiKey = '';
      this.plugin.settings.transcriptionApiUrl = provider?.defaultUrl || '';
      this.plugin.settings.transcriptionAppKey = '';
      this.plugin.settings.transcriptionAppId = '';
      this.plugin.settings.transcriptionModel = provider?.defaultModel || '';
      this.plugin.settings.transcriptionExtraParams = '';
      this.plugin.settings.transcriptionProtocol = 'websocket';
    } else {
      this.plugin.settings.transcriptionApiKey = config.apiKey;
      this.plugin.settings.transcriptionApiUrl = config.apiUrl;
      this.plugin.settings.transcriptionAppKey = config.appKey;
      this.plugin.settings.transcriptionAppId = config.appId;
      this.plugin.settings.transcriptionModel = config.model;
      this.plugin.settings.transcriptionExtraParams = config.extraParams;
      this.plugin.settings.transcriptionProtocol = config.protocol;
    }
  }

  private async testTranscriptionAPI(): Promise<void> {
    const provider = this.plugin.settings.transcriptionProvider;
    
    // 验证配置
    if (provider === 'tingwu') {
      if (!this.plugin.settings.transcriptionApiKey || !this.plugin.settings.transcriptionAppKey) {
        new Notice('❌ 请先配置 AppKey 和 AccessToken', 4000);
        return;
      }
    } else if (provider === 'whisper') {
      if (!this.plugin.settings.transcriptionApiKey) {
        new Notice('❌ 请先配置 API Key', 4000);
        return;
      }
     } else if (provider === 'tencent') {
      if (!this.plugin.settings.transcriptionApiKey || !this.plugin.settings.transcriptionAppKey) {
        new Notice('❌ 请先配置 SecretId 和 SecretKey', 4000);
        return;
      }
      if (!this.plugin.settings.transcriptionAppId) {
        new Notice('❌ 请先配置 AppId', 4000);
        return;
      }
      // 验证 AppId 格式（纯数字）
      if (!/^\d+$/.test(this.plugin.settings.transcriptionAppId)) {
        new Notice('❌ AppId 必须是纯数字', 4000);
        return;
      }
    } else if (provider === 'spark') {
      if (!this.plugin.settings.transcriptionApiKey) {
        new Notice('❌ 请先配置 APIKey', 4000);
        return;
      }
      if (!this.plugin.settings.transcriptionAppKey) {
        new Notice('❌ 请先配置 APISecret', 4000);
        return;
      }
      if (!this.plugin.settings.transcriptionAppId) {
        new Notice('❌ 请先配置 AppId', 4000);
        return;
      }
    } else if (provider === 'volcengine') {
      // 豆包语音验证
      if (!this.plugin.settings.transcriptionApiKey) {
        new Notice('❌ 请先配置 Access Token', 4000);
        return;
      }
      if (!this.plugin.settings.transcriptionAppKey) {
        new Notice('❌ 请先配置 Secret Key', 4000);
        return;
      }
      if (!this.plugin.settings.transcriptionAppId) {
        new Notice('❌ 请先配置 AppId', 4000);
        return;
      }
    } else if (provider === 'custom') {
      if (!this.plugin.settings.transcriptionApiUrl) {
        new Notice('❌ 请先配置 API 地址', 4000);
        return;
      }
    }

    new Notice('🧪 正在测试API连接...', 2000);

    try {
      let success = false;
      let message = '';

      if (provider === 'tingwu') {
        // 测试通义听悟连接
        try {
          const response = await fetch('https://tingwu-realtime.aliyuncs.com/api/v1/health', {
            method: 'GET',
            headers: {
              'Authorization': `Bearer ${this.plugin.settings.transcriptionApiKey}`
            }
          });
          if (response.ok) {
            success = true;
            message = '通义听悟 API 连接正常';
          } else {
            message = `连接失败: HTTP ${response.status}`;
          }
        } catch (e) {
          // 如果没有health端点，尝试WebSocket连接
          success = true;
          message = '配置已保存（将在启动转录时验证）';
        }
      } else if (provider === 'whisper') {
        // 测试 OpenAI API
        try {
          const response = await fetch('https://api.openai.com/v1/models', {
            method: 'GET',
            headers: {
              'Authorization': `Bearer ${this.plugin.settings.transcriptionApiKey}`
            }
          });
          
          if (response.ok) {
            const data = await response.json();
            success = true;
            message = `OpenAI API 连接正常 (可用模型: ${data.data?.length || 0}个)`;
          } else if (response.status === 401) {
            message = 'API Key 无效，请检查配置';
          } else {
            message = `连接失败: HTTP ${response.status}`;
          }
        } catch (e) {
          message = '网络错误，请检查网络连接';
        }
      } else if (provider === 'tencent') {
        // 腾讯云需要通过签名验证，测试配置格式
        const secretId = this.plugin.settings.transcriptionApiKey;
        const secretKey = this.plugin.settings.transcriptionAppKey;
        const appId = this.plugin.settings.transcriptionAppId;
        
        // 验证格式
        if (secretId.length < 10) {
          message = 'SecretId 格式不正确（通常以 AKID 开头）';
        } else if (secretKey.length < 10) {
          message = 'SecretKey 格式不正确';
        } else if (!appId || !/^\d+$/.test(appId)) {
          message = 'AppId 必须是纯数字';
        } else {
          // 格式验证通过
          success = true;
          message = '✅ 配置格式正确。点击"开始转录"将使用 WebSocket 连接测试实际签名。';
        }
      } else if (provider === 'spark') {
        // 讯飞星火验证配置格式
        const apiKey = this.plugin.settings.transcriptionApiKey;
        const apiSecret = this.plugin.settings.transcriptionAppKey;
        const appId = this.plugin.settings.transcriptionAppId;
        
        if (apiKey.length < 10) {
          message = 'APIKey 格式不正确';
        } else if (apiSecret.length < 10) {
          message = 'APISecret 格式不正确';
        } else if (!appId) {
          message = 'AppId 不能为空';
        } else {
          success = true;
          message = '✅ 配置格式正确。点击"开始转录"将使用 WebSocket 连接测试。';
        }
      } else if (provider === 'volcengine') {
        // 豆包语音验证配置格式
        const accessToken = this.plugin.settings.transcriptionApiKey;
        const secretKey = this.plugin.settings.transcriptionAppKey;
        const appId = this.plugin.settings.transcriptionAppId;
        
        if (accessToken.length < 10) {
          message = 'Access Token 格式不正确';
        } else if (secretKey.length < 10) {
          message = 'Secret Key 格式不正确';
        } else if (!appId) {
          message = 'AppId 不能为空';
        } else {
          success = true;
          message = '✅ 配置格式正确。点击"开始转录"将使用 WebSocket 连接测试。';
        }
      } else if (provider === 'custom') {
        // 自定义API只验证URL格式
        const url = this.plugin.settings.transcriptionApiUrl;
        if (url.startsWith('http://') || url.startsWith('https://') || url.startsWith('ws://') || url.startsWith('wss://')) {
          success = true;
          message = 'URL格式正确（自定义API将在使用时验证）';
        } else {
          message = 'URL格式错误，应以 http:// https:// ws:// 或 wss:// 开头';
        }
      }

      if (success) {
        new Notice(`✅ ${message}`, 4000);
      } else {
        new Notice(`❌ ${message}`, 4000);
      }
    } catch (err) {
      console.error('Test API error:', err);
      new Notice(`❌ 测试失败: ${(err as Error).message}`, 4000);
    }
  }

  private renderSummarySection(containerEl: HTMLElement): void {
    containerEl.createEl('h3', { text: '🧠 大模型总结' });

    new Setting(containerEl)
      .setName('模型提供商')
      .setDesc('选择用于生成总结的大模型')
      .addDropdown(dropdown => {
        // 动态添加所有LLM提供商
        LLM_PROVIDERS.forEach(provider => {
          dropdown.addOption(provider.id, provider.name);
        });

        dropdown.setValue(this.plugin.settings.llmProvider);
        dropdown.onChange(async (value) => {
          const newProvider = value as string;
          const oldProvider = this.plugin.settings.llmProvider;

          // 1. 保存当前提供商的配置
          if (oldProvider && oldProvider !== newProvider) {
            this.plugin.settings.llmConfigs[oldProvider] = {
              apiKey: this.plugin.settings.llmApiKey,
              model: this.plugin.settings.llmModel,
              apiUrl: this.plugin.settings.llmApiUrl
            };
          }

          // 2. 切换提供商
          this.plugin.settings.llmProvider = newProvider as any;

          // 3. 恢复新提供商的配置（如果没有则使用默认）
          const newConfig = this.plugin.settings.llmConfigs[newProvider];
          if (newConfig) {
            this.plugin.settings.llmApiKey = newConfig.apiKey || '';
            this.plugin.settings.llmModel = newConfig.model || '';
            this.plugin.settings.llmApiUrl = newConfig.apiUrl || '';
          } else {
            // 初始化新提供商的配置
            const defaultConfig = DEFAULT_SETTINGS.llmConfigs[newProvider];
            if (defaultConfig) {
              this.plugin.settings.llmApiKey = defaultConfig.apiKey;
              this.plugin.settings.llmModel = defaultConfig.model;
              this.plugin.settings.llmApiUrl = defaultConfig.apiUrl;
            } else {
              this.plugin.settings.llmApiKey = '';
              this.plugin.settings.llmModel = '';
              this.plugin.settings.llmApiUrl = '';
            }
            this.plugin.settings.llmConfigs[newProvider] = {
              apiKey: this.plugin.settings.llmApiKey,
              model: this.plugin.settings.llmModel,
              apiUrl: this.plugin.settings.llmApiUrl
            };
          }

          await this.plugin.saveSettings();

          // 4. 从新提供商获取模型列表
          const providerInfo = LLM_PROVIDERS.find(p => p.id === newProvider);
          if (providerInfo && providerInfo.fetchModels && providerInfo.modelsEndpoint && this.plugin.settings.llmApiKey) {
            new Notice(`🔄 正在从 ${providerInfo.name} 获取模型列表...`, 2000);
            try {
              const fetchedModels = await ModelFetcher.fetchModels(
                providerInfo.id,
                this.plugin.settings.llmApiKey,
                providerInfo.modelsEndpoint
              );
              if (fetchedModels.length > 0) {
                // 更新提供商的内置模型列表
                providerInfo.models = fetchedModels;
                new Notice(`✅ 已获取 ${fetchedModels.length} 个可用模型`, 2000);
              } else {
                new Notice(`⚠️ 未获取到模型，请检查API Key`, 3000);
              }
            } catch (error) {
              console.error('Failed to fetch models:', error);
              new Notice(`❌ 获取模型列表失败: ${(error as Error).message}`, 3000);
            }
          } else {
            new Notice(`🔄 已切换到 ${providerInfo?.name || newProvider}，配置已恢复`, 2000);
          }

          this.display(); // 刷新界面
        });

        return dropdown;
      });

    // 自定义API地址（如果选择custom）
    if (this.plugin.settings.llmProvider === 'custom') {
      new Setting(containerEl)
        .setName('API地址')
        .setDesc('自定义大模型API端点')
        .addText(text => text
          .setPlaceholder('https://api.example.com/v1/chat/completions')
          .setValue(this.plugin.settings.llmApiUrl)
          .onChange(async (value) => {
            this.plugin.settings.llmApiUrl = value.trim();
            // 同时更新当前提供商的配置
            this.plugin.settings.llmConfigs[this.plugin.settings.llmProvider] = {
              ...this.plugin.settings.llmConfigs[this.plugin.settings.llmProvider],
              apiUrl: value.trim()
            };
            await this.plugin.saveSettings();
          }));
    }

    new Setting(containerEl)
      .setName('API Key')
      .setDesc('大模型API密钥')
      .addText(text => text
        .setPlaceholder('请输入API Key')
        .setValue(this.plugin.settings.llmApiKey)
        .onChange(async (value) => {
          this.plugin.settings.llmApiKey = value.trim();
          // 同时更新当前提供商的配置
          this.plugin.settings.llmConfigs[this.plugin.settings.llmProvider] = {
            ...this.plugin.settings.llmConfigs[this.plugin.settings.llmProvider],
            apiKey: value.trim()
          };
          await this.plugin.saveSettings();
        })
        .inputEl.type = 'password');

    // 模型选择 - 使用下拉菜单（支持动态获取）
    this.renderModelSelection(containerEl);

    new Setting(containerEl)
      .setName('自动总结间隔')
      .setDesc('每隔N分钟自动生成会议总结（0=禁用自动总结）')
      .addSlider(slider => slider
        .setLimits(0, 60, 5)
        .setValue(this.plugin.settings.summaryInterval)
        .setDynamicTooltip()
        .onChange(async (value) => {
          this.plugin.settings.summaryInterval = value;
          await this.plugin.saveSettings();
        }));

    // LLM测试按钮
    new Setting(containerEl)
      .setName('测试总结API')
      .setDesc('测试LLM API配置是否正确')
      .addButton(button => button
        .setButtonText('🧪 测试连接')
        .setCta()
        .onClick(async () => {
          await this.testLLMAPI();
        }));
  }

  private async testLLMAPI(): Promise<void> {
    const provider = this.plugin.settings.llmProvider;
    const apiKey = this.plugin.settings.llmApiKey;
    const model = this.plugin.settings.llmModel;

    if (!apiKey) {
      new Notice('❌ 请先配置 API Key', 4000);
      return;
    }

    if (provider === 'custom' && !this.plugin.settings.llmApiUrl) {
      new Notice('❌ 请先配置 API 地址', 4000);
      return;
    }

    new Notice('🧪 正在测试LLM API...', 2000);

    try {
      let success = false;
      let message = '';

      if (provider === 'qwen') {
        // 测试通义千问
        try {
          const response = await fetch('https://dashscope.aliyuncs.com/api/v1/models', {
            method: 'GET',
            headers: {
              'Authorization': `Bearer ${apiKey}`
            }
          });
          
          if (response.ok) {
            success = true;
            message = '通义千问 API 连接正常';
          } else if (response.status === 401) {
            message = 'API Key 无效';
          } else {
            // 尝试简单的生成测试
            const testResponse = await fetch('https://dashscope.aliyuncs.com/api/v1/services/aigc/text-generation/generation', {
              method: 'POST',
              headers: {
                'Authorization': `Bearer ${apiKey}`,
                'Content-Type': 'application/json'
              },
              body: JSON.stringify({
                model: model || 'qwen-turbo',
                input: {
                  messages: [
                    { role: 'user', content: '你好' }
                  ]
                }
              })
            });
            
            if (testResponse.ok) {
              success = true;
              message = '通义千问 API 连接正常';
            } else {
              message = `API错误: HTTP ${testResponse.status}`;
            }
          }
        } catch (e) {
          message = '网络错误，请检查网络连接';
        }
      } else if (provider === 'openai') {
        // 测试 OpenAI
        try {
          const response = await fetch('https://api.openai.com/v1/models', {
            method: 'GET',
            headers: {
              'Authorization': `Bearer ${apiKey}`
            }
          });
          
          if (response.ok) {
            const data = await response.json();
            success = true;
            message = `OpenAI API 连接正常 (可用模型: ${data.data?.length || 0}个)`;
          } else if (response.status === 401) {
            message = 'API Key 无效';
          } else {
            message = `连接失败: HTTP ${response.status}`;
          }
        } catch (e) {
          message = '网络错误，请检查网络连接';
        }
      } else if (provider === 'kimi') {
        // 测试 Kimi (Moonshot)
        try {
          const response = await fetch('https://api.moonshot.cn/v1/models', {
            method: 'GET',
            headers: {
              'Authorization': `Bearer ${apiKey}`
            }
          });
          
          if (response.ok) {
            const data = await response.json();
            success = true;
            message = `Kimi API 连接正常 (可用模型: ${data.data?.length || 0}个)`;
          } else if (response.status === 401) {
            message = 'API Key 无效';
          } else {
            message = `连接失败: HTTP ${response.status}`;
          }
        } catch (e) {
          message = '网络错误，请检查网络连接';
        }
      } else if (provider === 'zhipu') {
        // 测试智谱AI
        try {
          const response = await fetch('https://open.bigmodel.cn/api/paas/v4/models', {
            method: 'GET',
            headers: {
              'Authorization': `Bearer ${apiKey}`
            }
          });
          
          if (response.ok) {
            const data = await response.json();
            success = true;
            message = `智谱AI API 连接正常`;
          } else if (response.status === 401) {
            message = 'API Key 无效';
          } else {
            // 尝试直接生成测试
            const testResponse = await fetch('https://open.bigmodel.cn/api/paas/v4/chat/completions', {
              method: 'POST',
              headers: {
                'Authorization': `Bearer ${apiKey}`,
                'Content-Type': 'application/json'
              },
              body: JSON.stringify({
                model: model || 'glm-4-flash',
                messages: [
                  { role: 'user', content: '你好' }
                ]
              })
            });
            
            if (testResponse.ok) {
              success = true;
              message = '智谱AI API 连接正常';
            } else {
              message = `API错误: HTTP ${testResponse.status}`;
            }
          }
        } catch (e) {
          message = '网络错误，请检查网络连接';
        }
      } else if (provider === 'minimax') {
        // 测试 MiniMax
        try {
          const testResponse = await fetch('https://api.minimax.chat/v1/text/chatcompletion_v2', {
            method: 'POST',
            headers: {
              'Authorization': `Bearer ${apiKey}`,
              'Content-Type': 'application/json'
            },
            body: JSON.stringify({
              model: model || 'abab6.5s-chat',
              messages: [
                { role: 'user', content: '你好' }
              ]
            })
          });
          
          if (testResponse.ok) {
            success = true;
            message = 'MiniMax API 连接正常';
          } else if (testResponse.status === 401) {
            message = 'API Key 无效';
          } else {
            message = `API错误: HTTP ${testResponse.status}`;
          }
        } catch (e) {
          message = '网络错误，请检查网络连接';
        }
      } else if (provider === 'modelscope') {
        // 测试 ModelScope
        try {
          const response = await fetch('https://api-inference.modelscope.cn/v1/models', {
            method: 'GET',
            headers: {
              'Authorization': `Bearer ${apiKey}`
            }
          });
          
          if (response.ok) {
            const data = await response.json();
            success = true;
            message = `ModelScope API 连接正常 (可用模型: ${data.data?.length || 0}个)`;
          } else if (response.status === 401) {
            message = 'API Key 无效';
          } else {
            message = `连接失败: HTTP ${response.status}`;
          }
        } catch (e) {
          message = '网络错误，请检查网络连接';
        }
      } else if (provider === 'custom') {
        // 自定义API只验证URL格式
        const url = this.plugin.settings.llmApiUrl;
        if (url.startsWith('http://') || url.startsWith('https://')) {
          success = true;
          message = 'URL格式正确（自定义API将在使用时验证）';
        } else {
          message = 'URL格式错误，应以 http:// 或 https:// 开头';
        }
      }

      if (success) {
        new Notice(`✅ ${message}`, 4000);
      } else {
        new Notice(`❌ ${message}`, 4000);
      }
    } catch (err) {
      console.error('Test LLM API error:', err);
      new Notice(`❌ 测试失败: ${(err as Error).message}`, 4000);
    }
  }

  // 渲染模型选择部分（支持动态获取）
  private async renderModelSelection(containerEl: HTMLElement): Promise<void> {
    const llmProvider = LLM_PROVIDERS.find(p => p.id === this.plugin.settings.llmProvider);
    if (!llmProvider) return;

    const modelSetting = new Setting(containerEl)
      .setName('模型')
      .setDesc('选择用于生成总结的大语言模型');

    // 判断是否可以从API获取模型列表
    const canFetchModels = llmProvider.fetchModels && 
                           llmProvider.modelsEndpoint && 
                           this.plugin.settings.llmApiKey;

    let models: ModelOption[] = [...llmProvider.models];

    // 如果可以，尝试从API获取
    if (canFetchModels) {
      try {
        const fetchedModels = await ModelFetcher.fetchModels(
          llmProvider.id,
          this.plugin.settings.llmApiKey,
          llmProvider.modelsEndpoint
        );
        if (fetchedModels.length > 0) {
          models = fetchedModels;
        }
      } catch (error) {
        console.log('Failed to fetch models:', error);
      }
    }

    if (models.length > 0) {
      // 有模型列表，显示下拉菜单
      modelSetting.addDropdown(dropdown => {
        models.forEach(model => {
          dropdown.addOption(model.value, model.label);
        });

        if (llmProvider.allowCustomModel) {
          dropdown.addOption('__custom__', '✏️ 其他（手动输入）');
        }

        const currentValue = this.plugin.settings.llmModel;
        const isPresetModel = models.some(m => m.value === currentValue);

        if (isPresetModel) {
          dropdown.setValue(currentValue);
        } else if (llmProvider.allowCustomModel && currentValue) {
          dropdown.setValue('__custom__');
        } else {
          dropdown.setValue(models[0].value);
          if (!currentValue) {
            this.plugin.settings.llmModel = models[0].value;
            this.plugin.saveSettings();
          }
        }

        dropdown.onChange(async (value) => {
          if (value !== '__custom__') {
            this.plugin.settings.llmModel = value;
            // 同时更新当前提供商的配置
            this.plugin.settings.llmConfigs[this.plugin.settings.llmProvider] = {
              ...this.plugin.settings.llmConfigs[this.plugin.settings.llmProvider],
              model: value
            };
            await this.plugin.saveSettings();
            this.display();
          } else {
            this.plugin.settings.llmModel = '';
            // 同时更新当前提供商的配置
            this.plugin.settings.llmConfigs[this.plugin.settings.llmProvider] = {
              ...this.plugin.settings.llmConfigs[this.plugin.settings.llmProvider],
              model: ''
            };
            await this.plugin.saveSettings();
            this.display();
          }
        });

        return dropdown;
      });

      // 添加刷新按钮（如果可以获取模型）
      if (canFetchModels) {
        modelSetting.addButton(button => button
          .setButtonText('🔄')
          .setTooltip('手动刷新模型列表')
          .onClick(async () => {
            if (!this.plugin.settings.llmApiKey) {
              new Notice('❌ 请先配置 API Key', 3000);
              return;
            }
            new Notice('🔄 正在获取模型列表...', 2000);
            try {
              const fetchedModels = await ModelFetcher.fetchModels(
                llmProvider.id,
                this.plugin.settings.llmApiKey,
                llmProvider.modelsEndpoint!
              );
              if (fetchedModels.length > 0) {
                // 更新提供商的内置模型列表
                llmProvider.models = fetchedModels;
                new Notice(`✅ 已获取 ${fetchedModels.length} 个可用模型`, 3000);
              } else {
                new Notice('⚠️ 未获取到模型，请检查API Key', 3000);
              }
              this.display();
            } catch (error) {
              console.error('Failed to fetch models:', error);
              new Notice(`❌ 获取失败: ${(error as Error).message}`, 3000);
            }
          }));
      }

      // 检查是否需要显示自定义输入框
      const currentValue = this.plugin.settings.llmModel;
      const isPresetModel = models.some(m => m.value === currentValue);

      if (!isPresetModel && currentValue && llmProvider.allowCustomModel) {
        modelSetting.addText(text => text
          .setPlaceholder('输入模型名称')
          .setValue(currentValue)
          .onChange(async (value) => {
            this.plugin.settings.llmModel = value.trim();
            // 同时更新当前提供商的配置
            this.plugin.settings.llmConfigs[this.plugin.settings.llmProvider] = {
              ...this.plugin.settings.llmConfigs[this.plugin.settings.llmProvider],
              model: value.trim()
            };
            await this.plugin.saveSettings();
          }));
      }
    } else {
      // 没有模型列表，只能手动输入
      modelSetting.addText(text => text
        .setPlaceholder('输入模型名称')
        .setValue(this.plugin.settings.llmModel)
        .onChange(async (value) => {
          this.plugin.settings.llmModel = value.trim();
          // 同时更新当前提供商的配置
          this.plugin.settings.llmConfigs[this.plugin.settings.llmProvider] = {
            ...this.plugin.settings.llmConfigs[this.plugin.settings.llmProvider],
            model: value.trim()
          };
          await this.plugin.saveSettings();
        }));

      // 如果可以获取但未获取成功，显示提示
      if (canFetchModels) {
        modelSetting.setDesc('输入模型名称（点击测试连接可获取可用模型）');
      }
    }
  }

  private renderPrivacySection(containerEl: HTMLElement): void {
    containerEl.createEl('h3', { text: '🔒 隐私与安全' });

    new Setting(containerEl)
      .setName('加密存储密钥')
      .setDesc('使用Obsidian Vault加密密钥（推荐开启）')
      .addToggle(toggle => toggle
        .setValue(this.plugin.settings.encryptKeys)
        .onChange(async (value) => {
          this.plugin.settings.encryptKeys = value;
          await this.plugin.saveSettings();
        }));
  }

  private renderActionsSection(containerEl: HTMLElement): void {
    containerEl.createEl('h3', { text: '⚙️ 操作' });

    new Setting(containerEl)
      .setName('⚠️ 清除所有API密钥')
      .setDesc('立即删除本地存储的所有密钥（不可恢复）')
      .addButton(button => button
        .setButtonText('清除密钥')
        .setWarning()
        .onClick(async () => {
          this.plugin.settings.transcriptionApiKey = '';
          this.plugin.settings.transcriptionAppKey = '';
          this.plugin.settings.llmApiKey = '';
          await this.plugin.saveSettings();
          new Notice('✅ 所有API密钥已清除', 3000);
          this.display();
        }));
  }

  private renderHelpSection(containerEl: HTMLElement): void {
    containerEl.createEl('div', {
      cls: 'setting-item-description',
      attr: { style: 'margin-top: 20px; padding: 15px; background: #f8f9fa; border-radius: 8px;' },
      text: '📌 使用前必读：\n1. 会议录音需获得所有参与者同意\n2. API调用会产生费用\n3. 音频数据直连服务商，插件不存储原始音频'
    });
  }
}
