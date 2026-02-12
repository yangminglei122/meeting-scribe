import { 
  Plugin, 
  Notice, 
  WorkspaceLeaf, 
  TFile, 
  moment,
  Modal,
  Setting
} from 'obsidian';
import { 
  MeetingScribeSettings, 
  DEFAULT_SETTINGS, 
  MeetingScribeSettingTab 
} from './settings';
import { 
  TranscriptionProvider, 
  TranscriptionProviderFactory,
  TranscriptionConfig,
  TingwuProvider,
  WhisperProvider,
  CustomProvider
} from './providers/index';
import { AISummarizer } from './summarizer';
import { TranscriptView, TRANSCRIPT_VIEW_TYPE } from './ui/transcript-view';

// 注册转录Provider
TranscriptionProviderFactory.register('tingwu', TingwuProvider);
TranscriptionProviderFactory.register('whisper', WhisperProvider);
TranscriptionProviderFactory.register('custom', CustomProvider);

export default class MeetingScribePlugin extends Plugin {
  settings: MeetingScribeSettings;
  transcriber: TranscriptionProvider | null = null;
  summarizer: AISummarizer;
  currentTranscript = '';
  currentSummary = '';
  currentTopic = '未命名会议';
  lastSummaryTimestamp = 0;
  summaryTimer: number | null = null;
  activeNote: TFile | null = null;

  async onload() {
    await this.loadSettings();
    
    // 迁移旧配置
    this.migrateOldSettings();
    
    this.summarizer = new AISummarizer(this);

    // 注册视图
    this.registerView(TRANSCRIPT_VIEW_TYPE, (leaf: WorkspaceLeaf) => 
      new TranscriptView(leaf, this)
    );

    // 添加功能区图标
    this.addRibbonIcon('mic', '会议转录', async () => {
      try {
        await this.activateTranscriptView();
        new Notice('🎤 转录面板已打开。点击"开始转录"按钮开始会议记录', 4000);
      } catch (err) {
        console.error('Failed to open transcript view:', err);
        new Notice('❌ 打开转录面板失败', 3000);
      }
    });

    // 添加命令
    this.addCommand({
      id: 'start-meeting',
      name: '🚀 开始新会议转录',
      callback: () => this.promptAndStartMeeting()
    });

    this.addCommand({
      id: 'stop-meeting',
      name: '⏹️ 停止当前转录',
      callback: () => this.stopMeeting()
    });

    this.addCommand({
      id: 'generate-summary',
      name: '📝 手动生成会议总结',
      callback: () => this.forceGenerateSummary()
    });

    // 设置
    this.addSettingTab(new MeetingScribeSettingTab(this.app, this));

    console.log('Meeting Scribe loaded');
  }

  // 迁移旧配置
  private migrateOldSettings(): void {
    let needsSave = false;
    
    // 迁移旧的Tingwu配置
    if (this.settings.tingwuApiKey && !this.settings.transcriptionApiKey) {
      this.settings.transcriptionApiKey = this.settings.tingwuApiKey;
      this.settings.transcriptionProvider = 'tingwu';
      needsSave = true;
    }
    
    if (this.settings.tingwuAppKey && !this.settings.transcriptionAppKey) {
      this.settings.transcriptionAppKey = this.settings.tingwuAppKey;
      needsSave = true;
    }
    
    // 迁移LLM配置到新的llmConfigs结构
    if (!this.settings.llmConfigs) {
      this.settings.llmConfigs = {};
    }
    
    // 将当前提供商的配置保存到llmConfigs
    const currentProvider = this.settings.llmProvider || 'qwen';
    if (!this.settings.llmConfigs[currentProvider]) {
      this.settings.llmConfigs[currentProvider] = {
        apiKey: this.settings.llmApiKey || '',
        model: this.settings.llmModel || '',
        apiUrl: this.settings.llmApiUrl || ''
      };
      needsSave = true;
    }
    
    // 为其他提供商初始化默认配置
    const providers = ['qwen', 'openai', 'kimi', 'zhipu', 'minimax', 'modelscope', 'custom'];
    providers.forEach(provider => {
      if (!this.settings.llmConfigs[provider]) {
        const defaults: Record<string, { apiKey: string; model: string; apiUrl: string }> = {
          qwen: { apiKey: '', model: 'qwen-max', apiUrl: '' },
          openai: { apiKey: '', model: 'gpt-4o', apiUrl: '' },
          kimi: { apiKey: '', model: 'kimi-k2.5', apiUrl: '' },
          zhipu: { apiKey: '', model: 'glm-4-flash', apiUrl: '' },
          minimax: { apiKey: '', model: 'MiniMax-Text-01', apiUrl: '' },
          modelscope: { apiKey: '', model: 'qwen2.5-72b-instruct', apiUrl: '' },
          custom: { apiKey: '', model: '', apiUrl: '' }
        };
        this.settings.llmConfigs[provider] = defaults[provider];
        needsSave = true;
      }
    });
    
    if (needsSave) {
      this.saveSettings();
    }
  }

  async promptAndStartMeeting() {
    // 检查转录配置
    const config = this.getTranscriptionConfig();
    if (!this.validateTranscriptionConfig(config)) {
      new Notice('❌ 请先配置转录服务（设置 → Meeting Scribe）');
      // @ts-ignore
      this.app.setting?.open?.();
      return;
    }

    // 使用简单的输入方式
    const topic = await this.showInputModal('会议主题', '输入会议名称（如：产品需求评审会）');
    
    if (!topic || topic.trim() === '') return;
    
    this.currentTopic = topic.trim();
    this.currentTranscript = '';
    this.currentSummary = '';
    this.lastSummaryTimestamp = Date.now();
    
    // 创建会议笔记
    await this.createMeetingNote();
    
    // 启动转录
    try {
      this.transcriber = TranscriptionProviderFactory.create(config);
      
      // 设置音频设备
      if (this.settings.selectedAudioDevice) {
        this.transcriber.setAudioDevice(this.settings.selectedAudioDevice);
      }
      
      await this.transcriber.startTranscribing({
        onTranscript: (text: string, isFinal: boolean, timestamp: number) => {
          const timeStr = moment(timestamp).format('HH:mm:ss');
          
          if (isFinal) {
            const formatted = `[${timeStr}] ${text}\n`;
            this.currentTranscript += formatted;
            this.appendToActiveNote(formatted);
          }
          
          // 更新视图
          this.app.workspace.getLeavesOfType(TRANSCRIPT_VIEW_TYPE).forEach(leaf => {
            (leaf.view as TranscriptView).updateTranscript(this.currentTranscript);
          });
        },
        onError: (error: Error) => {
          console.error('Transcription error:', error);
          new Notice(`❌ 转录错误: ${error.message}`, 5000);
          // 隐藏录音指示
          this.app.workspace.getLeavesOfType(TRANSCRIPT_VIEW_TYPE).forEach(leaf => {
            (leaf.view as TranscriptView).showRecordingIndicator(false);
          });
        },
        onConnected: () => {
          new Notice('🎤 已连接到转录服务', 2000);
          // 显示录音指示
          this.app.workspace.getLeavesOfType(TRANSCRIPT_VIEW_TYPE).forEach(leaf => {
            (leaf.view as TranscriptView).showRecordingIndicator(true);
          });
        },
        onDisconnected: () => {
          console.log('Transcription service disconnected');
          // 隐藏录音指示
          this.app.workspace.getLeavesOfType(TRANSCRIPT_VIEW_TYPE).forEach(leaf => {
            (leaf.view as TranscriptView).showRecordingIndicator(false);
          });
        }
      });

      // 启动定时总结
      if (this.settings.summaryInterval > 0) {
        this.summaryTimer = window.setInterval(() => {
          if (this.transcriber?.isTranscribing && this.currentTranscript.trim()) {
            this.generatePeriodicSummary(this.currentTranscript);
          }
        }, this.settings.summaryInterval * 60 * 1000);
      }

      new Notice(`🎤 会议"${this.currentTopic}"转录已开始`, 3000);
      this.activateTranscriptView();
      
    } catch (err: any) {
      console.error('Failed to start transcription:', err);
      new Notice(`❌ 启动转录失败: ${err.message}`, 5000);
    }
  }

  // 获取转录配置
   private getTranscriptionConfig(): TranscriptionConfig {
     let extraParams = {};
     if (this.settings.transcriptionExtraParams) {
       try {
         extraParams = JSON.parse(this.settings.transcriptionExtraParams);
       } catch (e) {
         console.warn('Failed to parse extra params:', e);
       }
     }
     
     // 腾讯云时间偏移
     const timestampOffset = this.settings.tencentTimestampOffset || 0;
     
     // 协议选择
     const protocol = this.settings.transcriptionProtocol || 'websocket';
     
     return {
       provider: this.settings.transcriptionProvider,
       apiKey: this.settings.transcriptionApiKey,
       apiUrl: this.settings.transcriptionApiUrl,
       appKey: this.settings.transcriptionAppKey,
       appId: this.settings.transcriptionAppId, // 腾讯云 AppId
       model: this.settings.transcriptionModel,
       extraParams,
       timestampOffset,
       protocol
     };
   }

   // 验证转录配置
   private validateTranscriptionConfig(config: TranscriptionConfig): boolean {
     switch (config.provider) {
       case 'tingwu':
         return !!(config.apiKey && config.appKey);
       case 'whisper':
         return !!config.apiKey;
       case 'tencent':
         // 腾讯云需要 SecretId、SecretKey 和 AppId
         return !!(config.apiKey && config.appKey && config.appId);
        case 'spark':
          // 讯飞需要 accessKeyId、accessKeySecret 和 appId
          return !!(config.apiKey && config.appKey && config.appId);
       case 'volcengine':
         // 豆包需要 Access Token、Secret Key 和 AppId
         return !!(config.apiKey && config.appKey && config.appId);
       case 'custom':
         return !!config.apiUrl;
       default:
         return false;
     }
   }

  async createMeetingNote() {
    const dateStr = moment().format('YYYY-MM-DD HH:mm');
    const content = `# ${this.currentTopic}\n\n**开始时间**: ${dateStr}\n\n## 📝 转录内容\n\n`;
    const fileName = `会议纪要/${this.currentTopic} ${moment().format('YYYYMMDD-HHmm')}.md`;
    
    // 确保目录存在
    await this.app.vault.adapter.mkdir('会议纪要');
    
    this.activeNote = await this.app.vault.create(fileName, content);
    await this.app.workspace.getLeaf(false).openFile(this.activeNote);
  }

  async appendToActiveNote(content: string) {
    if (!this.activeNote) return;
    const existing = await this.app.vault.read(this.activeNote);
    await this.app.vault.modify(this.activeNote, existing + content);
  }

  async generatePeriodicSummary(transcript: string) {
    if (!this.settings.llmApiKey) {
      console.warn('LLM API key not configured, skipping summary');
      return;
    }

    // 获取视图引用用于更新进度
    const leaves = this.app.workspace.getLeavesOfType(TRANSCRIPT_VIEW_TYPE);
    const view = leaves.length > 0 ? leaves[0].view as TranscriptView : null;

    try {
      // 显示进度动画
      if (view) {
        view.updateSummaryProgress(10, '正在分析转录内容...');
      } else {
        new Notice('🧠 正在生成会议总结...', 2000);
      }
      
      const summary = await this.summarizer.generateSummary(
        transcript,
        this.settings.llmProvider,
        this.settings.llmApiKey,
        this.settings.llmModel,
        this.currentTopic,
        this.settings.llmApiUrl
      );

      // 更新进度到 80%
      if (view) {
        view.updateSummaryProgress(80, '正在整理总结内容...');
      }

      this.currentSummary = summary;
      
      // 写入笔记
      const timeStr = moment().format('HH:mm');
      const summaryBlock = `\n## 🤖 AI总结（${timeStr}）\n\n${summary}\n`;
      await this.appendToActiveNote(summaryBlock);
      
      // 更新视图
      this.app.workspace.getLeavesOfType(TRANSCRIPT_VIEW_TYPE).forEach(leaf => {
        (leaf.view as TranscriptView).updateSummary(summary);
      });

      // 隐藏进度动画
      if (view) {
        view.updateSummaryProgress(100);
        setTimeout(() => {
          view.updateSummaryProgress(0);
        }, 500);
      }

      new Notice('✅ 会议总结已生成', 3000);
    } catch (err: any) {
      console.error('Summary generation failed:', err);
      // 隐藏进度动画
      if (view) {
        view.updateSummaryProgress(0);
      }
      new Notice(`❌ 总结生成失败: ${err.message || '未知错误'}`, 5000);
    }
  }

  async forceGenerateSummary(transcript?: string) {
    // 如果没有传入文本，尝试从视图获取
    let content = transcript;
    if (!content) {
      // 尝试从 TranscriptView 获取文本
      const leaves = this.app.workspace.getLeavesOfType('meeting-scribe-view');
      if (leaves.length > 0) {
        const view = leaves[0].view;
        if ('transcriptEl' in view) {
          const transcriptView = view as any;
          content = transcriptView.transcriptEl?.value || '';
        }
      }
    }
    
    if (!content || !content.trim() || (content.includes('暂无转录内容') && !this.transcriber?.isTranscribing)) {
      new Notice('⚠️ 转录内容为空，请先开始转录或手动输入内容', 3000);
      return;
    }
    
    await this.generatePeriodicSummary(content);
  }

  async stopMeeting() {
    if (!this.transcriber?.isTranscribing) {
      new Notice('⚠️ 当前无进行中的会议', 2000);
      return;
    }

    // 隐藏录音指示
    this.app.workspace.getLeavesOfType(TRANSCRIPT_VIEW_TYPE).forEach(leaf => {
      (leaf.view as TranscriptView).showRecordingIndicator(false);
    });

    this.transcriber.stopTranscribing();
    if (this.summaryTimer) {
      clearInterval(this.summaryTimer);
      this.summaryTimer = null;
    }

    // 生成最终总结
    if (this.currentTranscript.trim()) {
      await this.generatePeriodicSummary(this.currentTranscript);
    }

    // 写入结束时间
    if (this.activeNote) {
      const endTime = moment().format('YYYY-MM-DD HH:mm');
      await this.appendToActiveNote(`\n---\n**结束时间**: ${endTime}\n`);
    }

    new Notice(`✅ 会议"${this.currentTopic}"已结束，纪要已保存`, 5000);
  }

  async activateTranscriptView(): Promise<void> {
    const { workspace } = this.app;
    let leaf: WorkspaceLeaf | null = null;
    
    try {
      // 查找现有视图
      const leaves = workspace.getLeavesOfType(TRANSCRIPT_VIEW_TYPE);
      if (leaves.length > 0) {
        leaf = leaves[0];
      } else {
        // 创建新视图
        leaf = workspace.getRightLeaf(false);
        if (!leaf) {
          // 如果右侧没有空间，创建一个分割面板
          const activeLeaf = workspace.getLeaf();
          if (activeLeaf) {
            leaf = workspace.createLeafBySplit(activeLeaf, 'vertical', false);
          }
        }
        
        if (leaf) {
          await leaf.setViewState({ type: TRANSCRIPT_VIEW_TYPE, active: true });
        } else {
          throw new Error('无法创建视图');
        }
      }

      if (leaf) {
        workspace.revealLeaf(leaf);
      }
    } catch (err) {
      console.error('Error activating transcript view:', err);
      throw err;
    }
  }

  onunload() {
    this.transcriber?.stopTranscribing();
    if (this.summaryTimer) clearInterval(this.summaryTimer);
    console.log('Meeting Scribe unloaded');
  }

  async loadSettings() {
    this.settings = Object.assign({}, DEFAULT_SETTINGS, await this.loadData());
  }

  async saveSettings() {
    await this.saveData(this.settings);
  }

  // 简单的输入对话框
  private showInputModal(title: string, placeholder: string): Promise<string | null> {
    return new Promise((resolve) => {
      class InputModal extends Modal {
        result: string = '';
        onSubmit: (result: string) => void;
        
        constructor(app: any, onSubmit: (result: string) => void) {
          super(app);
          this.onSubmit = onSubmit;
        }
        
        onOpen() {
          const { contentEl } = this;
          contentEl.createEl('h2', { text: title });
          
          new Setting(contentEl)
            .setName(placeholder)
            .addText((text: any) => text
              .setPlaceholder('请输入...')
              .onChange((value: string) => {
                this.result = value;
              }));
          
          new Setting(contentEl)
            .addButton((btn: any) => btn
              .setButtonText('确认')
              .setCta()
              .onClick(() => {
                this.close();
                this.onSubmit(this.result);
              }));
        }
        
        onClose() {
          const { contentEl } = this;
          contentEl.empty();
        }
      }
      
      const modal = new InputModal(this.app, (result) => {
        resolve(result);
      });
      modal.open();
    });
  }
}
