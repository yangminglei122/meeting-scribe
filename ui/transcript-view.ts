import { ItemView, WorkspaceLeaf, Notice, App, Plugin, Component } from 'obsidian';
import { MeetingScribeSettings } from '../settings';

export const TRANSCRIPT_VIEW_TYPE = 'meeting-scribe-view';

// 使用接口替代直接导入，避免循环依赖
interface MeetingScribePluginInterface extends Plugin {
  settings: MeetingScribeSettings;
  currentTopic: string;
  transcriber: {
    isTranscribing: boolean;
  } | null;
  promptAndStartMeeting(): Promise<void>;
  stopMeeting(): Promise<void>;
  forceGenerateSummary(): Promise<void>;
  app: App;
}

export class TranscriptView extends ItemView {
  plugin: MeetingScribePluginInterface;
  private transcriptEl: HTMLTextAreaElement;
  private summaryEl: HTMLTextAreaElement;
  private controlEl: HTMLElement;

  constructor(leaf: WorkspaceLeaf, plugin: MeetingScribePluginInterface) {
    super(leaf);
    this.plugin = plugin;
  }

  getViewType(): string {
    return TRANSCRIPT_VIEW_TYPE;
  }

  getDisplayText(): string {
    return '会议转录';
  }

  getIcon(): string {
    return 'mic';
  }

  async onOpen(): Promise<void> {
    const content = this.contentEl;
    content.empty();
    content.style.padding = '10px';
    content.style.display = 'flex';
    content.style.flexDirection = 'column';
    content.style.height = '100%';

    // 控制栏
    this.controlEl = content.createEl('div');
    this.controlEl.style.marginBottom = '10px';
    this.renderControls();

    // 创建可调整大小的容器
    const splitterContainer = content.createEl('div');
    splitterContainer.style.display = 'flex';
    splitterContainer.style.flexDirection = 'column';
    splitterContainer.style.flex = '1';
    splitterContainer.style.minHeight = '0'; // 重要：防止溢出
    splitterContainer.style.position = 'relative';
    splitterContainer.style.overflow = 'hidden';

    // 转录区域标题
    const transcriptTitle = splitterContainer.createEl('div', { text: '📝 实时转录' });
    transcriptTitle.style.fontWeight = 'bold';
    transcriptTitle.style.marginBottom = '5px';

    // 转录区域 - 可编辑的textarea
    const transcriptContainer = splitterContainer.createEl('div');
    transcriptContainer.style.flex = '1';
    transcriptContainer.style.minHeight = '100px';
    transcriptContainer.style.overflow = 'hidden';
    transcriptContainer.style.display = 'flex';
    transcriptContainer.style.flexDirection = 'column';
    transcriptContainer.style.marginBottom = '5px';

    this.transcriptEl = transcriptContainer.createEl('textarea');
    this.transcriptEl.style.flex = '1';
    this.transcriptEl.style.overflow = 'auto';
    this.transcriptEl.style.padding = '10px';
    this.transcriptEl.style.border = '1px solid var(--background-modifier-border)';
    this.transcriptEl.style.borderRadius = '6px';
    this.transcriptEl.style.whiteSpace = 'pre-wrap';
    this.transcriptEl.style.resize = 'none'; // 禁用textarea的resize，使用splitter
    this.transcriptEl.style.fontFamily = 'var(--font-family-monospace, monospace)';
    this.transcriptEl.style.fontSize = '14px';
    this.transcriptEl.style.lineHeight = '1.6';
    this.transcriptEl.style.backgroundColor = 'var(--background-primary-alt)';
    this.transcriptEl.style.color = 'var(--text-normal)';
    this.transcriptEl.style.width = '100%';
    this.transcriptEl.placeholder = '暂无转录内容\n\n可选择、复制、编辑此文本';
    this.transcriptEl.value = '暂无转录内容\n\n可选择、复制、编辑此文本';

    // 可拖动分割器
    const splitter = splitterContainer.createEl('div');
    splitter.style.height = '8px';
    splitter.style.cursor = 'row-resize';
    splitter.style.backgroundColor = 'var(--background-modifier-border)';
    splitter.style.borderRadius = '2px';
    splitter.style.margin = '5px 0';
    splitter.style.flexShrink = '0'; // 防止压缩

    // 总结区域标题
    const summaryTitle = splitterContainer.createEl('div', { text: '🤖 AI会议总结' });
    summaryTitle.style.fontWeight = 'bold';
    summaryTitle.style.marginBottom = '5px';

    // 总结区域 - 可编辑的textarea
    const summaryContainer = splitterContainer.createEl('div');
    summaryContainer.style.flex = '1';
    summaryContainer.style.minHeight = '80px';
    summaryContainer.style.overflow = 'hidden';
    summaryContainer.style.display = 'flex';
    summaryContainer.style.flexDirection = 'column';

    this.summaryEl = summaryContainer.createEl('textarea');
    this.summaryEl.style.flex = '1';
    this.summaryEl.style.overflow = 'auto';
    this.summaryEl.style.padding = '10px';
    this.summaryEl.style.border = '1px solid var(--background-modifier-border)';
    this.summaryEl.style.borderRadius = '6px';
    this.summaryEl.style.whiteSpace = 'pre-wrap';
    this.summaryEl.style.resize = 'none'; // 禁用textarea的resize，使用splitter
    this.summaryEl.style.fontFamily = 'var(--font-family-monospace, monospace)';
    this.summaryEl.style.fontSize = '14px';
    this.summaryEl.style.lineHeight = '1.6';
    this.summaryEl.style.backgroundColor = 'var(--background-secondary-alt)';
    this.summaryEl.style.color = 'var(--text-normal)';
    this.summaryEl.style.width = '100%';
    this.summaryEl.placeholder = '点击"生成总结"按钮手动生成会议总结\n\n可选择、复制、编辑此文本';
    this.summaryEl.value = '点击"生成总结"按钮手动生成会议总结\n\n可选择、复制、编辑此文本';

    // 分割器拖动逻辑
    this.initSplitter(splitter, transcriptContainer, summaryContainer);
  }

  private initSplitter(splitter: HTMLElement, topEl: HTMLElement, bottomEl: HTMLElement): void {
    let startY = 0;
    let startTopHeight = 0;
    let startBottomHeight = 0;
    const container = splitter.parentElement;
    const containerRect = container?.getBoundingClientRect();

    const onMouseDown = (e: MouseEvent) => {
      e.preventDefault();
      startY = e.clientY;
      
      const topRect = topEl.getBoundingClientRect();
      const bottomRect = bottomEl.getBoundingClientRect();
      startTopHeight = topRect.height;
      startBottomHeight = bottomRect.height;
      
      document.addEventListener('mousemove', onMouseMove);
      document.addEventListener('mouseup', onMouseUp);
      
      // 添加拖动时的样式
      splitter.style.backgroundColor = 'var(--interactive-accent)';
      splitter.style.opacity = '0.8';
    };

    const onMouseMove = (e: MouseEvent) => {
      e.preventDefault();
      const deltaY = e.clientY - startY;
      const newTopHeight = Math.max(80, Math.min(startTopHeight + deltaY, (startTopHeight + startBottomHeight) - 80));
      
      topEl.style.flex = 'none';
      topEl.style.height = `${newTopHeight}px`;
      bottomEl.style.flex = '1';
    };

    const onMouseUp = () => {
      document.removeEventListener('mousemove', onMouseMove);
      document.removeEventListener('mouseup', onMouseUp);
      
      // 恢复样式
      splitter.style.backgroundColor = '';
      splitter.style.opacity = '';
    };

    splitter.addEventListener('mousedown', onMouseDown);
  }

  private renderControls(): void {
    this.controlEl.empty();

    // 会议主题显示
    const topicEl = this.controlEl.createEl('div');
    topicEl.style.fontWeight = 'bold';
    topicEl.style.marginBottom = '10px';
    topicEl.style.padding = '5px';
    topicEl.style.backgroundColor = 'var(--background-secondary)';
    topicEl.style.borderRadius = '4px';
    topicEl.textContent = `主题: ${this.plugin.currentTopic || '未命名会议'}`;

    // 按钮组容器
    const btnGroup = this.controlEl.createEl('div');
    btnGroup.style.display = 'flex';
    btnGroup.style.gap = '8px';
    btnGroup.style.flexWrap = 'wrap';

    // 开始/停止按钮
    const toggleBtn = btnGroup.createEl('button');
    toggleBtn.style.flex = '1';
    toggleBtn.style.minWidth = '100px';
    toggleBtn.style.padding = '8px 12px';
    toggleBtn.style.fontSize = '14px';
    toggleBtn.style.borderRadius = '4px';
    toggleBtn.style.border = 'none';
    toggleBtn.style.cursor = 'pointer';
    toggleBtn.style.transition = 'all 0.2s';

    const updateButtonState = () => {
      const isTranscribing = this.plugin.transcriber?.isTranscribing ?? false;
      if (isTranscribing) {
        toggleBtn.textContent = '⏹️ 停止转录';
        toggleBtn.style.backgroundColor = 'var(--color-red)' || '#dc3545';
        toggleBtn.style.color = 'white';
      } else {
        toggleBtn.textContent = '🎤 开始转录';
        toggleBtn.style.backgroundColor = 'var(--color-green)' || '#28a745';
        toggleBtn.style.color = 'white';
      }
    };

    updateButtonState();

    // 使用onclick而不是addEventListener
    toggleBtn.onclick = async (e) => {
      e.preventDefault();
      e.stopPropagation();
      
      try {
        console.log('Toggle button clicked');
        const isTranscribing = this.plugin.transcriber?.isTranscribing ?? false;
        
        if (isTranscribing) {
          console.log('Stopping meeting...');
          await this.plugin.stopMeeting();
          new Notice('⏹️ 会议已停止', 2000);
        } else {
          console.log('Starting meeting...');
          await this.plugin.promptAndStartMeeting();
          new Notice('🎤 会议转录已开始', 2000);
        }
        
        // 延迟更新按钮状态
        setTimeout(() => {
          updateButtonState();
          // 更新主题显示
          topicEl.textContent = `主题: ${this.plugin.currentTopic || '未命名会议'}`;
        }, 300);
        
      } catch (err) {
        console.error('Toggle button error:', err);
        new Notice('❌ 操作失败: ' + (err as Error).message, 3000);
      }
    };

    // 手动总结按钮
    const summaryBtn = btnGroup.createEl('button', { text: '✨ 生成总结' });
    summaryBtn.style.padding = '8px 12px';
    summaryBtn.style.fontSize = '14px';
    summaryBtn.style.borderRadius = '4px';
    summaryBtn.style.border = 'none';
    summaryBtn.style.cursor = 'pointer';
    summaryBtn.style.backgroundColor = 'var(--interactive-accent)' || '#007bff';
    summaryBtn.style.color = 'white';
    summaryBtn.style.transition = 'all 0.2s';

    summaryBtn.onclick = async (e) => {
      e.preventDefault();
      e.stopPropagation();
      
      try {
        console.log('Summary button clicked');
        // 检查文本框里是否有内容
        const transcriptContent = this.transcriptEl?.value || '';
        const hasContent = transcriptContent.trim().length > 0 && 
                          !transcriptContent.includes('暂无转录内容');
        
        if (!hasContent) {
          new Notice('⚠️ 转录内容为空，请先开始转录或手动输入内容', 2000);
          return;
        }
        
        new Notice('🧠 正在生成总结...', 2000);
        await this.plugin.forceGenerateSummary();
      } catch (err) {
        console.error('Summary button error:', err);
        new Notice('❌ 生成总结失败: ' + (err as Error).message, 3000);
      }
    };

    // 设置按钮
    const settingsBtn = btnGroup.createEl('button', { text: '⚙️ 设置' });
    settingsBtn.style.padding = '8px 12px';
    settingsBtn.style.fontSize = '14px';
    settingsBtn.style.borderRadius = '4px';
    settingsBtn.style.border = 'none';
    settingsBtn.style.cursor = 'pointer';
    settingsBtn.style.backgroundColor = 'var(--background-modifier-border)' || '#6c757d';
    settingsBtn.style.color = 'var(--text-normal)';
    settingsBtn.style.transition = 'all 0.2s';

    settingsBtn.onclick = async (e) => {
      e.preventDefault();
      e.stopPropagation();
      
      try {
        console.log('Settings button clicked');
        // @ts-ignore
        if (this.plugin.app.setting) {
          // @ts-ignore
          this.plugin.app.setting.open();
          // @ts-ignore
          this.plugin.app.setting.openTabById('meeting-scribe');
          new Notice('⚙️ 已打开设置', 2000);
        } else {
          new Notice('❌ 无法打开设置', 2000);
        }
      } catch (err) {
        console.error('Settings button error:', err);
        new Notice('❌ 打开设置失败', 2000);
      }
    };

    // 导出按钮组
    const exportGroup = this.controlEl.createEl('div');
    exportGroup.style.marginTop = '10px';
    exportGroup.style.display = 'flex';
    exportGroup.style.gap = '8px';
    exportGroup.style.alignItems = 'center';
    
    const exportLabel = exportGroup.createEl('span', { text: '导出:' });
    exportLabel.style.fontSize = '13px';
    exportLabel.style.color = 'var(--text-muted)';

    // MD 导出按钮
    const exportMdBtn = exportGroup.createEl('button', { text: '📄 MD' });
    exportMdBtn.style.padding = '6px 10px';
    exportMdBtn.style.fontSize = '12px';
    exportMdBtn.style.borderRadius = '4px';
    exportMdBtn.style.border = '1px solid var(--background-modifier-border)';
    exportMdBtn.style.cursor = 'pointer';
    exportMdBtn.style.backgroundColor = 'var(--background-secondary)';
    exportMdBtn.style.color = 'var(--text-normal)';
    exportMdBtn.style.transition = 'all 0.2s';

    exportMdBtn.onclick = async (e) => {
      e.preventDefault();
      e.stopPropagation();
      await this.exportToMarkdown();
    };

    // Word 导出按钮
    const exportWordBtn = exportGroup.createEl('button', { text: '📝 Word' });
    exportWordBtn.style.padding = '6px 10px';
    exportWordBtn.style.fontSize = '12px';
    exportWordBtn.style.borderRadius = '4px';
    exportWordBtn.style.border = '1px solid var(--background-modifier-border)';
    exportWordBtn.style.cursor = 'pointer';
    exportWordBtn.style.backgroundColor = 'var(--background-secondary)';
    exportWordBtn.style.color = 'var(--text-normal)';
    exportWordBtn.style.transition = 'all 0.2s';

    exportWordBtn.onclick = async (e) => {
      e.preventDefault();
      e.stopPropagation();
      await this.exportToWord();
    };

    // 清除按钮组
    const clearGroup = this.controlEl.createEl('div');
    clearGroup.style.marginTop = '10px';
    clearGroup.style.display = 'flex';
    clearGroup.style.gap = '8px';
    clearGroup.style.alignItems = 'center';
    
    const clearLabel = clearGroup.createEl('span', { text: '清除:' });
    clearLabel.style.fontSize = '13px';
    clearLabel.style.color = 'var(--text-muted)';

    // 清除转录记录按钮
    const clearTranscriptBtn = clearGroup.createEl('button', { text: '🗑️ 转录' });
    clearTranscriptBtn.style.padding = '6px 10px';
    clearTranscriptBtn.style.fontSize = '12px';
    clearTranscriptBtn.style.borderRadius = '4px';
    clearTranscriptBtn.style.border = '1px solid var(--background-modifier-border)';
    clearTranscriptBtn.style.cursor = 'pointer';
    clearTranscriptBtn.style.backgroundColor = 'var(--background-secondary)';
    clearTranscriptBtn.style.color = 'var(--text-normal)';
    clearTranscriptBtn.style.transition = 'all 0.2s';

    clearTranscriptBtn.onclick = (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.transcriptEl.value = '暂无转录内容\n\n可选择、复制、编辑此文本';
      this.transcriptEl.style.color = 'var(--text-muted)';
      new Notice('🗑️ 转录记录已清除', 1500);
    };

    // 清除会议总结按钮
    const clearSummaryBtn = clearGroup.createEl('button', { text: '🗑️ 总结' });
    clearSummaryBtn.style.padding = '6px 10px';
    clearSummaryBtn.style.fontSize = '12px';
    clearSummaryBtn.style.borderRadius = '4px';
    clearSummaryBtn.style.border = '1px solid var(--background-modifier-border)';
    clearSummaryBtn.style.cursor = 'pointer';
    clearSummaryBtn.style.backgroundColor = 'var(--background-secondary)';
    clearSummaryBtn.style.color = 'var(--text-normal)';
    clearSummaryBtn.style.transition = 'all 0.2s';

    clearSummaryBtn.onclick = (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.summaryEl.value = '点击"生成总结"按钮手动生成会议总结\n\n可选择、复制、编辑此文本';
      this.summaryEl.style.color = 'var(--text-muted)';
      new Notice('🗑️ 会议总结已清除', 1500);
    };

    // 进度动画容器
    const progressContainer = this.controlEl.createEl('div');
    progressContainer.style.marginTop = '8px';
    progressContainer.style.display = 'none';
    progressContainer.setAttribute('data-progress-container', 'true');
    
    const progressBar = progressContainer.createEl('div');
    progressBar.style.width = '100%';
    progressBar.style.height = '4px';
    progressBar.style.backgroundColor = 'var(--background-modifier-border)';
    progressBar.style.borderRadius = '2px';
    progressBar.style.overflow = 'hidden';
    
    const progressFill = progressBar.createEl('div');
    progressFill.style.height = '100%';
    progressFill.style.width = '0%';
    progressFill.style.backgroundColor = 'var(--interactive-accent)' || '#007bff';
    progressFill.style.transition = 'width 0.3s ease';
    progressFill.setAttribute('data-progress-fill', 'true');
    
    const progressText = progressContainer.createEl('div');
    progressText.style.marginTop = '4px';
    progressText.style.fontSize = '12px';
    progressText.style.color = 'var(--text-muted)';
    progressText.setAttribute('data-progress-text', 'true');

    // 添加进度动画样式
    const style = document.createElement('style');
    style.textContent = `
      @keyframes progressPulse {
        0% { opacity: 0.6; }
        50% { opacity: 1; }
        100% { opacity: 0.6; }
      }
      @keyframes recordingPulse {
        0% { transform: scale(1); opacity: 1; }
        50% { transform: scale(1.2); opacity: 0.8; }
        100% { transform: scale(1); opacity: 1; }
      }
    `;
    this.contentEl.appendChild(style);

    // 状态指示器
    const statusEl = this.controlEl.createEl('div');
    statusEl.style.marginTop = '8px';
    statusEl.style.fontSize = '12px';
    statusEl.style.color = 'var(--text-muted)';
    statusEl.style.display = 'flex';
    statusEl.style.alignItems = 'center';
    statusEl.style.gap = '6px';
    
    // 录音指示灯
    const recordingDot = statusEl.createEl('span');
    recordingDot.style.width = '8px';
    recordingDot.style.height = '8px';
    recordingDot.style.borderRadius = '50%';
    recordingDot.style.backgroundColor = 'var(--text-muted)';
    recordingDot.style.transition = 'all 0.3s ease';
    
    const statusText = statusEl.createEl('span');
    
    // 总结进度指示器
    const summaryProgressEl = this.controlEl.createEl('div');
    summaryProgressEl.style.marginTop = '6px';
    summaryProgressEl.style.fontSize = '12px';
    summaryProgressEl.style.color = 'var(--interactive-accent)';
    summaryProgressEl.style.display = 'none';
    
    const updateStatus = () => {
      const isTranscribing = this.plugin.transcriber?.isTranscribing ?? false;
      if (isTranscribing) {
        statusText.textContent = '正在录音转录中...';
        recordingDot.style.backgroundColor = 'var(--color-red)' || '#dc3545';
        recordingDot.style.animation = 'recordingPulse 1s ease-in-out infinite';
        recordingDot.style.boxShadow = '0 0 8px rgba(220, 53, 69, 0.5)';
      } else {
        statusText.textContent = '准备就绪';
        recordingDot.style.backgroundColor = 'var(--text-muted)';
        recordingDot.style.animation = 'none';
        recordingDot.style.boxShadow = 'none';
      }
    };
    
    // 更新总结进度
    const updateSummaryProgress = (message: string, show: boolean) => {
      if (show) {
        summaryProgressEl.textContent = '🧠 ' + message;
        summaryProgressEl.style.display = 'block';
      } else {
        summaryProgressEl.style.display = 'none';
      }
    };
    
    updateStatus();
    
    // 定期更新状态
    setInterval(() => {
      updateStatus();
      updateButtonState();
    }, 1000);
    
    // 将进度更新函数暴露给外部
    (this as any).updateSummaryProgress = updateSummaryProgress;
  }

  updateTranscript(content: string): void {
    if (!this.transcriptEl) return;
    
    // 如果内容为空或只有空白，显示占位提示
    if (!content || content.trim() === '') {
      this.transcriptEl.value = '暂无转录内容\n\n可选择、复制、编辑此文本';
      this.transcriptEl.style.color = 'var(--text-muted)';
    } else {
      // 追加新内容（保留用户编辑的内容）
      const currentValue = this.transcriptEl.value;
      const isPlaceholder = currentValue.includes('暂无转录内容');
      
      if (isPlaceholder) {
        this.transcriptEl.value = content;
      } else {
        // 检查是否需要追加（避免重复）
        if (!currentValue.includes(content)) {
          this.transcriptEl.value = currentValue + '\n' + content;
        }
      }
      this.transcriptEl.style.color = 'var(--text-normal)';
      // 滚动到底部
      this.transcriptEl.scrollTop = this.transcriptEl.scrollHeight;
    }
  }

  updateSummary(content: string): void {
    if (!this.summaryEl) return;
    
    // 如果内容为空或只有空白，显示占位提示
    if (!content || content.trim() === '') {
      this.summaryEl.value = '点击"生成总结"按钮手动生成会议总结\n\n可选择、复制、编辑此文本';
      this.summaryEl.style.color = 'var(--text-muted)';
    } else {
      this.summaryEl.value = content;
      this.summaryEl.style.color = 'var(--text-normal)';
    }
  }

  async onClose(): Promise<void> {
    // 清理工作
  }

  // 导出为 Markdown 文件
  private async exportToMarkdown(): Promise<void> {
    const transcriptContent = this.transcriptEl?.value || '';
    const summaryContent = this.summaryEl?.value || '';
    
    // 检查是否有内容
    const hasTranscript = transcriptContent.trim().length > 0 && 
                          !transcriptContent.includes('暂无转录内容');
    const hasSummary = summaryContent.trim().length > 0 && 
                      !summaryContent.includes('点击"生成总结"按钮');
    
    if (!hasTranscript && !hasSummary) {
      new Notice('⚠️ 没有可导出的内容', 2000);
      return;
    }

    try {
      // 构建 Markdown 内容
      const topic = this.plugin.currentTopic || '未命名会议';
      const date = new Date().toLocaleString('zh-CN');
      
      let mdContent = '# 会议记录\n\n';
      mdContent += `**主题**: ${topic}\n`;
      mdContent += `**时间**: ${date}\n\n`;
      mdContent += '---\n\n';
      
      if (hasTranscript) {
        mdContent += '## 📝 会议转录\n\n';
        mdContent += transcriptContent + '\n\n';
      }
      
      if (hasSummary) {
        mdContent += '## 🤖 AI 会议总结\n\n';
        mdContent += summaryContent + '\n';
      }
      
      // 生成文件名
      const safeTopic = topic.replace(/[<>:"/\\|?*]/g, '_').slice(0, 50);
      const fileName = `会议记录_${safeTopic}_${new Date().toISOString().slice(0, 10)}.md`;
      
      // 使用 Obsidian 的 vault API 创建文件
      // @ts-ignore
      const filePath = await this.plugin.app.vault.create(fileName, mdContent);
      
      new Notice(`✅ 已导出: ${fileName}`, 3000);
      
      // 打开新创建的文件
      // @ts-ignore
      await this.plugin.app.workspace.getLeaf(true).openFile(filePath);
      
    } catch (err) {
      console.error('Export MD error:', err);
      new Notice('❌ 导出 MD 失败: ' + (err as Error).message, 3000);
    }
  }

  // 导出为 Word 文档
  private async exportToWord(): Promise<void> {
    const transcriptContent = this.transcriptEl?.value || '';
    const summaryContent = this.summaryEl?.value || '';
    
    // 检查是否有内容
    const hasTranscript = transcriptContent.trim().length > 0 && 
                          !transcriptContent.includes('暂无转录内容');
    const hasSummary = summaryContent.trim().length > 0 && 
                      !summaryContent.includes('点击"生成总结"按钮');
    
    if (!hasTranscript && !hasSummary) {
      new Notice('⚠️ 没有可导出的内容', 2000);
      return;
    }

    try {
      // 构建 HTML 内容（可被 Word 打开）
      const topic = this.plugin.currentTopic || '未命名会议';
      const date = new Date().toLocaleString('zh-CN');
      
      let htmlContent = `
<!DOCTYPE html>
<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word">
<head>
  <meta charset="utf-8">
  <title>${topic}</title>
  <!--[if gte mso 9]>
  <xml>
    <w:WordDocument>
      <w:View>Print</w:View>
    </w:WordDocument>
  </xml>
  <![endif]-->
  <style>
    body { font-family: 'Microsoft YaHei', Arial, sans-serif; font-size: 11pt; line-height: 1.5; }
    h1 { font-size: 18pt; color: #333; }
    h2 { font-size: 14pt; color: #444; margin-top: 20px; }
    .meta { color: #666; font-size: 10pt; margin-bottom: 20px; }
    .divider { border-bottom: 1px solid #ccc; margin: 20px 0; }
    .transcript { white-space: pre-wrap; }
    .summary { white-space: pre-wrap; }
  </style>
</head>
<body>
  <h1>📋 会议记录</h1>
  <p class="meta"><strong>主题:</strong> ${topic}<br><strong>时间:</strong> ${date}</p>
  <div class="divider"></div>
`;

      if (hasTranscript) {
        htmlContent += `
  <h2>📝 会议转录</h2>
  <p class="transcript">${this.escapeHtml(transcriptContent)}</p>
`;
      }
      
      if (hasSummary) {
        htmlContent += `
  <h2>🤖 AI 会议总结</h2>
  <p class="summary">${this.escapeHtml(summaryContent)}</p>
`;
      }
      
      htmlContent += `
</body>
</html>
`;

      // 生成文件名
      const safeTopic = topic.replace(/[<>:"/\\|?*]/g, '_').slice(0, 50);
      const fileName = `会议记录_${safeTopic}_${new Date().toISOString().slice(0, 10)}.doc`;
      
      // 使用 Obsidian 的 vault API 创建文件
      // @ts-ignore
      const filePath = await this.plugin.app.vault.create(fileName, htmlContent);
      
      new Notice(`✅ 已导出: ${fileName}`, 3000);
      
      // 打开新创建的文件（Word 可以打开 HTML 文件）
      // @ts-ignore
      await this.plugin.app.workspace.getLeaf(true).openFile(filePath);
      
    } catch (err) {
      console.error('Export Word error:', err);
      new Notice('❌ 导出 Word 失败: ' + (err as Error).message, 3000);
    }
  }

  // HTML 转义辅助方法
  private escapeHtml(text: string): string {
    return text
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;')
      .replace(/\n/g, '<br>');
  }

  // 显示进度动画
  private showProgress(message: string): void {
    const progressContainer = this.contentEl.querySelector('[data-progress-container]') as HTMLElement;
    const progressFill = this.contentEl.querySelector('[data-progress-fill]') as HTMLElement;
    const progressText = this.contentEl.querySelector('[data-progress-text]') as HTMLElement;
    
    if (progressContainer && progressFill && progressText) {
      progressContainer.style.display = 'block';
      progressFill.style.width = '0%';
      progressFill.style.animation = 'progressPulse 1.5s ease-in-out infinite';
      progressText.textContent = message;
    }
  }

  // 更新进度
  private updateProgress(message: string, percent: number): void {
    const progressContainer = this.contentEl.querySelector('[data-progress-container]') as HTMLElement;
    const progressFill = this.contentEl.querySelector('[data-progress-fill]') as HTMLElement;
    const progressText = this.contentEl.querySelector('[data-progress-text]') as HTMLElement;
    
    if (progressContainer && progressFill && progressText) {
      progressContainer.style.display = 'block';
      progressFill.style.width = `${percent}%`;
      progressText.textContent = message;
    }
  }

  // 隐藏进度动画
  private hideProgress(): void {
    const progressContainer = this.contentEl.querySelector('[data-progress-container]') as HTMLElement;
    
    if (progressContainer) {
      progressContainer.style.display = 'none';
    }
  }

  // 更新转录状态显示
  public updateTranscriptionStatus(isTranscribing: boolean): void {
    const statusEl = this.contentEl.querySelector('div[style*="marginTop: 8px"][style*="fontSize: 12px"]') as HTMLElement;
    if (statusEl) {
      const recordingDot = statusEl.querySelector('span') as HTMLElement;
      const statusText = statusEl.querySelectorAll('span')[1] as HTMLElement;
      
      if (isTranscribing) {
        statusText.textContent = '正在录音转录中...';
        recordingDot.style.backgroundColor = 'var(--color-red)' || '#dc3545';
        recordingDot.style.animation = 'recordingPulse 1s ease-in-out infinite';
        recordingDot.style.boxShadow = '0 0 8px rgba(220, 53, 69, 0.5)';
      } else {
        statusText.textContent = '转录完成';
        recordingDot.style.backgroundColor = 'var(--color-green)' || '#28a745';
        recordingDot.style.animation = 'none';
        recordingDot.style.boxShadow = 'none';
      }
    }
  }

  // 更新总结进度
  public updateSummaryProgress(percent: number, message?: string): void {
    const progressEl = this.contentEl.querySelector('div[style*="marginTop: 6px"][style*="fontSize: 12px"]') as HTMLElement;
    if (progressEl) {
      if (message) {
        progressEl.textContent = `🧠 ${message} (${percent}%)`;
        progressEl.style.display = 'block';
        
        // 添加脉冲动画效果
        progressEl.style.animation = 'progressPulse 1s ease-in-out infinite';
      } else {
        progressEl.style.display = 'none';
        progressEl.style.animation = 'none';
      }
    }
  }

  // 显示录音状态动画
  public showRecordingIndicator(show: boolean): void {
    const statusEl = this.contentEl.querySelector('div[style*="marginTop: 8px"][style*="fontSize: 12px"]') as HTMLElement;
    if (statusEl) {
      const recordingDot = statusEl.querySelector('span') as HTMLElement;
      const statusText = statusEl.querySelectorAll('span')[1] as HTMLElement;
      
      if (show) {
        statusText.textContent = '🎤 正在录音...';
        recordingDot.style.backgroundColor = 'var(--color-red)' || '#dc3545';
        recordingDot.style.animation = 'recordingPulse 0.8s ease-in-out infinite';
        recordingDot.style.boxShadow = '0 0 10px rgba(220, 53, 69, 0.6)';
      } else {
        statusText.textContent = '准备就绪';
        recordingDot.style.backgroundColor = '';
        recordingDot.style.animation = '';
        recordingDot.style.boxShadow = '';
      }
    }
  }
}
