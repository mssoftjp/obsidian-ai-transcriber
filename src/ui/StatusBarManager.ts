import { getLanguage } from 'obsidian';

import { LoadingAnimation } from '../core/utils/LoadingAnimation';
import { t } from '../i18n';

import type { ProgressTracker, TranscriptionTask } from './ProgressTracker';
import type { Plugin } from 'obsidian';

export class StatusBarManager {
	private statusBarItem: HTMLElement | null = null;
	private progressTracker: ProgressTracker;
	private plugin: Plugin;
	private unsubscribe: (() => void) | null = null;
	private clickHandler: (() => void) | null = null;
	private updateInterval: number | null = null;
	private loadingAnimation: LoadingAnimation;
	private currentTask: TranscriptionTask | null = null;

	constructor(plugin: Plugin, progressTracker: ProgressTracker) {
		this.plugin = plugin;
		this.progressTracker = progressTracker;
		this.loadingAnimation = this.plugin.addChild(new LoadingAnimation());
	}

	/**
	 * Initialize status bar
	 */
	initialize(): void {
		// Create status bar item
		this.statusBarItem = this.plugin.addStatusBarItem();
		this.statusBarItem.addClass('ai-transcriber-status');

		// Subscribe to progress updates
		this.unsubscribe = this.progressTracker.subscribe((task) => {
			this.currentTask = task;
			this.updateDisplay(task);
		});

		// Add click handler
		this.statusBarItem.addEventListener('click', (_evt) => {
			if (this.clickHandler) {
				this.clickHandler();
			}
		});

		// Start update interval for elapsed time and animation
		this.updateInterval = this.plugin.registerInterval(
			this.getTimerWindow().setInterval(() => {
				if (this.currentTask?.status === 'processing') {
					this.updateDisplay(this.currentTask);
				}
			}, 1000)
		);
	}

	/**
	 * Clean up resources
	 */
	destroy(): void {
		if (this.unsubscribe) {
			this.unsubscribe();
		}

		if (this.updateInterval !== null) {
			this.getTimerWindow().clearInterval(this.updateInterval);
			this.updateInterval = null;
		}

		this.loadingAnimation.destroy();
		this.plugin.removeChild(this.loadingAnimation);

		if (this.statusBarItem) {
			this.statusBarItem.remove();
		}
	}

	/**
	 * Set click handler for status bar item
	 */
	setClickHandler(handler: () => void): void {
		this.clickHandler = handler;
	}

	/**
	 * Update status bar display based on current task
	 */
	private updateDisplay(task: TranscriptionTask | null): void {
		const statusBarItem = this.statusBarItem;
		if (!statusBarItem) {
			return;
		}

		// Clear previous content
		statusBarItem.empty();
		statusBarItem.removeClass('is-processing', 'is-error', 'is-completed', 'is-partial');

		if (!task) {
			// Idle state - hide the status bar
			this.setIdleState(statusBarItem);
		} else {
			// Show status bar when active
			statusBarItem.removeClass('ait-hidden');

			// Active task state
			switch (task.status) {
			case 'idle':
				this.setIdleState(statusBarItem);
				break;
			case 'processing':
				this.setProcessingState(statusBarItem, task);
				break;
			case 'completed':
				this.setCompletedState(statusBarItem, task);
				break;
			case 'partial':
				this.setPartialState(statusBarItem, task);
				break;
			case 'error':
				this.setErrorState(statusBarItem, task);
				break;
			case 'cancelled':
				this.setCancelledState(statusBarItem, task);
				break;
			default:
				this.setIdleState(statusBarItem);
			}
		}
	}

	private setIdleState(statusBarItem: HTMLElement): void {
		// Hide status bar when idle
		statusBarItem.addClass('ait-hidden');
		statusBarItem.setAttribute('aria-label', t('ribbon.tooltip'));
	}

	private setProcessingState(statusBarItem: HTMLElement, task: TranscriptionTask): void {
		const progress = this.progressTracker.getProgressText(this.loadingAnimation.getLoadingDots());
		const elapsed = this.progressTracker.getElapsedTime();
		const text = statusBarItem.createSpan({ cls: 'ai-transcriber-status-text' });
		text.setText(`${progress} - ${elapsed}`);
		statusBarItem.setAttribute('aria-label', `${task.inputFileName}: ${this.progressTracker.getProgressText()} - ${elapsed}`);
		statusBarItem.addClass('is-processing');
	}

	private setCompletedState(statusBarItem: HTMLElement, task: TranscriptionTask): void {
		// Stop animation when completed
		this.loadingAnimation.stop();
		const text = statusBarItem.createSpan({ cls: 'ai-transcriber-status-text' });
		const charCount = task.characterCount ?? task.result?.length ?? 0;
		text.setText(`${this.progressTracker.getProgressText()}: ${charCount.toLocaleString(getLanguage())}`);

		const fileName = task.inputFileName || '';
		statusBarItem.setAttribute('aria-label', `${t('statusBar.completed')}: ${fileName}`);
		statusBarItem.addClass('is-completed');
	}

	private setPartialState(statusBarItem: HTMLElement, task: TranscriptionTask): void {
		// Stop animation when partial
		this.loadingAnimation.stop();
		const text = statusBarItem.createSpan({ cls: 'ai-transcriber-status-text' });
		text.setText(t('modal.transcription.partialResult'));

		const fileName = task.inputFileName || '';
		statusBarItem.setAttribute('aria-label', `${t('modal.transcription.partialResult')}: ${fileName}`);
		statusBarItem.addClass('is-partial');
	}

	private setErrorState(statusBarItem: HTMLElement, task: TranscriptionTask): void {
		// Stop animation when error
		this.loadingAnimation.stop();
		const text = statusBarItem.createSpan({ cls: 'ai-transcriber-status-text' });
		const fileName = task.inputFileName || '';
		text.setText(`${t('statusBar.failed')}: ${fileName}`);

		statusBarItem.setAttribute('aria-label', `${t('statusBar.failed')}: ${task.error || t('errors.general')}`);
		statusBarItem.addClass('is-error');
	}

	private setCancelledState(statusBarItem: HTMLElement, task: TranscriptionTask): void {
		// Stop animation when cancelled
		this.loadingAnimation.stop();
		const text = statusBarItem.createSpan({ cls: 'ai-transcriber-status-text' });
		const fileName = task.inputFileName || '';
		text.setText(`${t('statusBar.cancelled')}: ${fileName}`);

		statusBarItem.setAttribute('aria-label', `${t('statusBar.cancelled')}: ${fileName}`);
	}

	private getTimerWindow(): Window {
		return this.statusBarItem?.ownerDocument.defaultView ?? activeWindow;
	}
}
