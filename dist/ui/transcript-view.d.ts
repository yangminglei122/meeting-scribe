import { ItemView, WorkspaceLeaf, App, Plugin } from 'obsidian';
import { MeetingScribeSettings } from '../settings';
export declare const TRANSCRIPT_VIEW_TYPE = "meeting-scribe-view";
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
export declare class TranscriptView extends ItemView {
    plugin: MeetingScribePluginInterface;
    private transcriptEl;
    private summaryEl;
    private controlEl;
    constructor(leaf: WorkspaceLeaf, plugin: MeetingScribePluginInterface);
    getViewType(): string;
    getDisplayText(): string;
    getIcon(): string;
    onOpen(): Promise<void>;
    private initSplitter;
    private renderControls;
    updateTranscript(content: string): void;
    updateSummary(content: string): void;
    onClose(): Promise<void>;
    private exportToMarkdown;
    private exportToWord;
    private escapeHtml;
    private showProgress;
    private updateProgress;
    private hideProgress;
    updateTranscriptionStatus(isTranscribing: boolean): void;
    updateSummaryProgress(percent: number, message?: string): void;
    showRecordingIndicator(show: boolean): void;
}
export {};
