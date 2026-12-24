import { getLanguage } from 'obsidian';

import { UI_CONSTANTS } from '../config/constants';
import { TranscriptionBusyError } from '../core/transcription/TranscriptionJob';
import { t } from '../i18n';
import { Logger } from '../utils/Logger';

import type { PluginStateRepository } from '../infrastructure/storage/PluginStateRepository';
import type { TFile } from 'obsidian';

export interface TranscriptionTask {
	id: string;
	inputFileName: string;
	inputFilePath: string;
	outputFileName?: string; // 文字起こし後のテキストファイル名
	outputFilePath?: string; // 生成された文字起こしファイルのパス
	startTime: number;
	endTime?: number;
	totalChunks: number;
	completedChunks: number;
	status: 'idle' | 'processing' | 'completed' | 'error' | 'partial' | 'cancelled';
	result?: string;
	characterCount?: number;
	error?: string;
	provider?: string;
	estimatedCost?: number;
	unifiedPercentage?: number; // 統一された進捗パーセンテージ
	transcriptionTimestamp?: string; // 文字起こし実行日時（ファイル検索用）
	preview?: string; // 文字起こし結果の冒頭部分（履歴表示用）
}

export interface TranscriptionHistory {
	tasks: TranscriptionTask[];
	maxItems: number;
}

export type ProgressListener = (task: TranscriptionTask | null) => void;
export class ProgressTracker {
	private phase: 'preparingAudio' | 'transcribing' | 'postProcessing' | 'savingResults' = 'preparingAudio';
	private partialResult = false;
	private currentTask: TranscriptionTask | null = null;
	private history: TranscriptionTask[] = [];
	private listeners: ProgressListener[] = [];
	private readonly maxHistoryItems = UI_CONSTANTS.MAX_HISTORY_ITEMS; // Fixed at 50
	private logger: Logger;
	private stateRepo: PluginStateRepository;

	constructor(stateRepo: PluginStateRepository) {
		this.stateRepo = stateRepo;
		this.logger = Logger.getLogger('ProgressTracker');
		this.history = this.stateRepo.getHistory();
		this.notifyListeners();
	}

	/**
	 * Start a new transcription task
	 */
	startTask(file: TFile, totalChunks: number, provider: string, estimatedCost?: number): string {
		if (this.currentTask?.status === 'processing') {
			throw new TranscriptionBusyError();
		}

		const taskId = this.generateTaskId();

		const task: TranscriptionTask = {
			id: taskId,
			inputFileName: file.name,
			inputFilePath: file.path,
			startTime: Date.now(),
			totalChunks,
			completedChunks: 0,
			status: 'processing',
			provider
		};
		if (estimatedCost !== undefined) {
			task.estimatedCost = estimatedCost;
		}
		this.phase = 'preparingAudio';
		this.partialResult = false;
		this.currentTask = task;

		this.logger.info('Transcription task started', {
			taskId,
			fileName: file.name,
			totalChunks,
			provider
		});

		this.notifyListeners();
		return taskId;
	}

	/**
	 * Update progress of current task
	 */
	updateProgress(taskId: string, completedChunks: number, message?: string, unifiedPercentage?: number): void {
		if (this.currentTask?.id !== taskId || this.currentTask.status !== 'processing') {
			this.logger.warn(`No active task with ID: ${taskId}`);
			return;
		}

		const task = this.currentTask;
		if (!Number.isSafeInteger(completedChunks) || completedChunks < task.completedChunks
			|| completedChunks > task.totalChunks || (unifiedPercentage !== undefined
				&& (!Number.isFinite(unifiedPercentage) || unifiedPercentage > 95 || unifiedPercentage < this.getProgressPercentage()))) {
			return;
		}

		task.completedChunks = completedChunks;
		const percentage = unifiedPercentage ?? (task.totalChunks > 0 ? 90 * completedChunks / task.totalChunks : 0);
		task.unifiedPercentage = Math.max(task.unifiedPercentage ?? 0, Math.floor(percentage));

		// Only display known localized phases. Strategy messages may include raw
		// batch details or announce completion before the note has been saved.
		if (message === t('modal.transcription.partialResult')) {
			this.partialResult = true;
		}
		if ((message === undefined && (unifiedPercentage === 90 || unifiedPercentage === 95))
			|| (message === t('modal.transcription.savingResults') && percentage >= 90)) {
			this.phase = 'savingResults';
		} else if (message === t('modal.transcription.postProcessing') || (message === undefined && unifiedPercentage === 80)) {
			this.phase = 'postProcessing';
		} else if (this.phase === 'preparingAudio' && message !== t('modal.transcription.preparingAudio')) {
			this.phase = 'transcribing';
		}
		this.notifyListeners();
	}

	/**
	 * Update total chunks of current task
	 */
	updateTotalChunks(taskId: string, totalChunks: number): void {
		if (this.currentTask?.id !== taskId || this.currentTask.status !== 'processing') {
			this.logger.warn(`No active task with ID: ${taskId}`);
			return;
		}

		if (Number.isSafeInteger(totalChunks) && totalChunks > 0 && totalChunks >= this.currentTask.completedChunks
			&& this.currentTask.totalChunks !== totalChunks) {
			this.currentTask.totalChunks = totalChunks;
			this.notifyListeners();
		}
	}

	/**
	 * Complete the current task successfully
	 */
	completeTask(taskId: string, result: string): void {
		if (this.currentTask?.id !== taskId || this.currentTask.status !== 'processing') {
			this.logger.warn(`No active task with ID: ${taskId}`);
			return;
		}

		this.currentTask.status = 'completed';
		this.currentTask.characterCount = result.length;
		this.currentTask.unifiedPercentage = 100;
		// 履歴には結果を保存しない（ファイルパスのみで十分）
		this.currentTask.endTime = Date.now();
		this.currentTask.completedChunks = this.currentTask.totalChunks;
		// 文字起こし実行日時を記録（ファイル検索用）
		this.currentTask.transcriptionTimestamp = new Date().toLocaleString(getLanguage());

		// プレビュー用に最初の50文字を保存（改行を除去）
		if (result) {
			const cleanResult = result.replace(/\n/g, ' ').trim();
			this.currentTask.preview = cleanResult.substring(0, 50) + (cleanResult.length > 50 ? '...' : '');
		}

		this.addToHistory(this.currentTask);
		this.notifyListeners();

		// Clear current task after a delay
		this.getTimerWindow().setTimeout(() => {
			if (this.currentTask?.id === taskId) {
				this.currentTask = null;
				this.notifyListeners();
			}
		}, 5000);
	}

	/**
	 * Mark task as partially completed
	 */
	partialCompleteTask(taskId: string, result: string, completedChunks?: number): void {
		if (this.currentTask?.id !== taskId || this.currentTask.status !== 'processing') {
			this.logger.warn(`No active task with ID: ${taskId}`);
			return;
		}

		this.currentTask.status = 'partial';
		this.currentTask.characterCount = result.length;
		// 履歴には結果を保存しない
		this.currentTask.endTime = Date.now();
		this.currentTask.completedChunks = completedChunks ?? this.currentTask.completedChunks;

		// プレビュー用に最初の50文字を保存（改行を除去）
		if (result) {
			const cleanResult = result.replace(/\n/g, ' ').trim();
			this.currentTask.preview = cleanResult.substring(0, 50) + (cleanResult.length > 50 ? '...' : '');
		}

		this.addToHistory(this.currentTask);
		this.notifyListeners();

		// Clear current task after a delay
		this.getTimerWindow().setTimeout(() => {
			if (this.currentTask?.id === taskId) {
				this.currentTask = null;
				this.notifyListeners();
			}
		}, 5000);
	}

	/**
	 * Mark task as failed
	 */
	failTask(taskId: string, error: string): void {
		if (this.currentTask?.id !== taskId || this.currentTask.status !== 'processing') {
			this.logger.warn(`No active task with ID: ${taskId}`);
			return;
		}

		this.currentTask.status = 'error';
		this.currentTask.error = error;
		this.currentTask.endTime = Date.now();

		this.addToHistory(this.currentTask);
		this.notifyListeners();

		// Clear current task after a delay
		this.getTimerWindow().setTimeout(() => {
			if (this.currentTask?.id === taskId) {
				this.currentTask = null;
				this.notifyListeners();
			}
		}, 5000);
	}

	/**
	 * Cancel the current task
	 */
	cancelTask(taskId: string): void {
		if (this.currentTask?.id !== taskId || this.currentTask.status !== 'processing') {
			this.logger.warn(`No active task with ID: ${taskId}`);
			return;
		}

		this.currentTask.status = 'cancelled';
		this.currentTask.endTime = Date.now();

		this.addToHistory(this.currentTask);
		this.notifyListeners();

		this.currentTask = null;
		this.notifyListeners();
	}

	/**
	 * Set the output file path for the current task
	 */
	setOutputFilePath(taskId: string, filePath: string): void {
		if (this.currentTask?.id !== taskId || this.currentTask.status !== 'processing') {
			this.logger.warn(`No active task with ID: ${taskId}`);
			return;
		}

		this.currentTask.outputFilePath = filePath;
		// outputFileNameも設定（クロスプラットフォーム対応）
		this.currentTask.outputFileName = this.getFileNameFromPath(filePath);
		this.notifyListeners();
	}

	/**
	 * Update task status without completing it
	 */
	updateTaskStatus(taskId: string, status: 'idle' | 'processing' | 'completed' | 'error' | 'partial' | 'cancelled'): void {
		if (this.currentTask?.id !== taskId || this.currentTask.status !== 'processing') {
			this.logger.warn(`No active task with ID: ${taskId}`);
			return;
		}

		if (status === 'completed') {
			// Only completeTask can confirm a successful save.
			return;
		}
		this.currentTask.status = status;
		this.notifyListeners();
	}

	/**
	 * Get current task state
	 */
	getCurrentTask(): TranscriptionTask | null {
		return this.currentTask;
	}

	/**
	 * Get task history
	 */
	getHistory(): TranscriptionTask[] {
		return [...this.history];
	}

	/**
	 * Subscribe to progress updates
	 */
	subscribe(listener: ProgressListener): () => void {
		this.listeners.push(listener);

		// Immediately notify with current state
		listener(this.currentTask);

		// Return unsubscribe function
		return () => {
			const index = this.listeners.indexOf(listener);
			if (index > -1) {
				this.listeners.splice(index, 1);
			}
		};
	}

	/**
	 * Add a listener for progress updates (alias for subscribe)
	 */
	addListener(listener: ProgressListener): () => void {
		return this.subscribe(listener);
	}

	/**
	 * Clear all history
	 */
	clearHistory(): void {
		this.history = [];
		this.saveHistory();
	}

	/**
	 * Get progress percentage
	 */
	getProgressPercentage(): number {
		if (!this.currentTask) {
			return 0;
		}

		return this.currentTask.unifiedPercentage ?? 0;
	}

	getProgressText(dots = ''): string {
		const task = this.currentTask;
		if (!task) {
			return '';
		}
		if (task.status !== 'processing' && task.status !== 'completed') {
			return t(`common.${task.status}`);
		}

		// The initial total is a placeholder. A partial result may include failed attempts.
		const showCounts = task.status === 'completed' || (this.phase !== 'preparingAudio' && !this.partialResult);
		const counts = showCounts && task.totalChunks > 0
			? ` (${task.completedChunks}/${task.totalChunks})` : '';
		const phase = task.status === 'completed' ? t('statusBar.completed') : t(`modal.transcription.${this.phase}`);
		return `${phase}${dots} ${this.getProgressPercentage()}%${counts}`;
	}

	/**
	 * Get elapsed time for current task
	 */
	getElapsedTime(): string {
		if (!this.currentTask) {
			return '0:00';
		}

		const elapsed = (this.currentTask.endTime ?? Date.now()) - this.currentTask.startTime;
		const minutes = Math.floor(elapsed / 60000);
		const seconds = Math.floor((elapsed % 60000) / 1000);

		return `${minutes}:${seconds.toString().padStart(2, '0')}`;
	}

	/**
	 * Get estimated remaining time
	 */
	getEstimatedRemainingTime(): string {
		if (!this.currentTask || this.currentTask.completedChunks === 0) {
			return '--:--';
		}

		const elapsed = (this.currentTask.endTime ?? Date.now()) - this.currentTask.startTime;
		const perChunk = elapsed / this.currentTask.completedChunks;
		const remaining = (this.currentTask.totalChunks - this.currentTask.completedChunks) * perChunk;

		const minutes = Math.floor(remaining / 60000);
		const seconds = Math.floor((remaining % 60000) / 1000);

		return `${minutes}:${seconds.toString().padStart(2, '0')}`;
	}

	private notifyListeners(): void {
		this.listeners.forEach(listener => {
			try {
				listener(this.currentTask);
			} catch (error) {
				this.logger.error('Error in listener', error);
			}
		});
	}

	private addToHistory(task: TranscriptionTask): void {
		// 履歴に保存する際、不要なデータを削除
		const historyTask = { ...task };
		delete historyTask.result; // 結果の全文は保存しない

		// Add to beginning of history
		this.history.unshift(historyTask);

		// Trim history to max items
		if (this.history.length > this.maxHistoryItems) {
			this.history = this.history.slice(0, this.maxHistoryItems);
		}

		this.saveHistory();
	}

	private generateTaskId(): string {
		return `task-${Date.now()}-${Math.random().toString(36).slice(2, 11)}`;
	}

	/**
	 * Extract file name from path (cross-platform)
	 */
	private getFileNameFromPath(filePath: string): string {
		// Use regex to handle both / and \ as path separators
		const parts = filePath.split(/[/\\]/);
		return parts[parts.length - 1] || '';
	}

	private saveHistory(): void {
		this.stateRepo.saveHistory(this.history).catch(error => {
			this.logger.error('Failed to save history', error);
		});
	}

	private getTimerWindow(): Pick<Window, 'setTimeout'> {
		return activeWindow;
	}

	// setMaxHistoryItems removed - using fixed constant from UI_CONSTANTS

	/**
	 * Update a specific history item
	 */
	async updateHistoryItem(index: number, updatedTask: TranscriptionTask): Promise<void> {
		if (index >= 0 && index < this.history.length) {
			// 結果は保存しない
			const taskToSave = { ...updatedTask };
			delete taskToSave.result;

			this.history[index] = taskToSave;
			await this.stateRepo.saveHistory(this.history);
		}
	}
}
