/**
 * API Transcriber - Facade for backward compatibility
 * Delegates to the new TranscriptionController architecture
 */

import { Notice } from 'obsidian';

import { TranscriptionController } from './application/TranscriptionController';
import { SUPPORTED_FORMATS } from './config/constants';
import { getModelConfig } from './config/ModelProcessingConfig';
import { getTranscriptionModelProfile } from './config/TranscriptionModelProfiles';
import { TranscriptionBusyError } from './core/transcription/TranscriptionJob';
import { estimateUploadMinutes, type UploadSourceInfo } from './core/transcription/TranscriptionJobPlan';
import { ErrorHandler } from './ErrorHandler';
import { t } from './i18n';
import { Logger } from './utils/Logger';

import type { APITranscriptionSettings } from './ApiSettings';
import type { ActiveTranscriptionJob } from './core/transcription/TranscriptionJob';
import type { TranscriptionOutcome } from './core/transcription/TranscriptionTypes';
import type { ProgressTracker } from './ui/ProgressTracker';
import type { App, TFile } from 'obsidian';

type TranscriptionResult = string | TranscriptionOutcome;
type TranscriptionContinuation = (
	result: TranscriptionResult,
	signal: AbortSignal,
	taskId: string | null,
	settings: APITranscriptionSettings,
	beginSave: () => void
) => Promise<string | void>;

/**
 * Legacy APITranscriber class maintained for backward compatibility
 * All functionality is delegated to the new TranscriptionController
 */
export class APITranscriber {
	private settings: APITranscriptionSettings;
	private controller: TranscriptionController;
	private progressTracker: ProgressTracker | null = null;
	private logger = Logger.getLogger('APITranscriber');

	private activeJob: ActiveTranscriptionJob | null = null;

	constructor(app: App, settings: APITranscriptionSettings, progressTracker?: ProgressTracker) {
		this.settings = settings;
		this.progressTracker = progressTracker ?? null;

		// Create new controller
		this.controller = new TranscriptionController(app, settings, progressTracker);

	}

	/**
	 * Main transcription method
	 * Delegates to TranscriptionController
	 */
	async transcribe(
		audioFile: TFile,
		startTime?: number,
		endTime?: number,
		onTranscribed?: TranscriptionContinuation,
		mediaDurationSeconds?: number,
		uploadEstimate?: UploadSourceInfo
	): Promise<TranscriptionResult> {
		if (this.activeJob) {
			throw new TranscriptionBusyError();
		}

		const job: ActiveTranscriptionJob = {
			id: this.generateJobId(),
			abortController: new AbortController(),
			taskId: null,
			saving: false
		};
		this.activeJob = job;

		try {
			const settings = structuredClone(this.settings);
			this.controller.updateSettings(settings);
			// Progress setup belongs to this job and must release ownership if it fails.
			if (this.progressTracker) {
				const provider = this.getProviderDisplayName();
				// Duration informs the estimate only. Passing it as a selected range to
				// the controller would unnecessarily disable direct upload.
				const costEstimate = await this.estimateCost(audioFile, startTime, endTime, mediaDurationSeconds, uploadEstimate);

				this.throwIfAborted(job);
				job.taskId = this.progressTracker.startTask(
					audioFile,
					1, // We don't know chunk count yet
					provider,
					costEstimate.cost
				);
			}

			const transcriptionStartTime = performance.now();

			// Validate audio file
			this.validateAudioFile(audioFile);

			// Delegate to new controller with abort signal
			this.logger.debug('Delegating to TranscriptionController');
			const result = await this.controller.transcribe(
				audioFile,
				startTime,
				endTime,
				job.abortController.signal,
				mediaDurationSeconds
			);
			this.throwIfAborted(job);

			// Finalize only the task owned by this job, using the text actually saved.
			const savedText = await onTranscribed?.(result, job.abortController.signal, job.taskId, settings, () => {
				// Vault.create cannot be cancelled once the write has started.
				this.throwIfAborted(job);
				job.saving = true;
			});
			this.throwIfAborted(job);
			const resultText = savedText ?? (typeof result === 'string' ? result : result.text);
			if (this.progressTracker && job.taskId) {
				if (typeof result !== 'string' && result.partial) {
					this.progressTracker.partialCompleteTask(job.taskId, resultText, result.successfulChunks);
				} else {
					this.progressTracker.completeTask(job.taskId, resultText);
				}
			}

			const elapsedTime = performance.now() - transcriptionStartTime;
			this.logger.info('Transcription completed', {
				file: audioFile.name,
				elapsedTime: `${(elapsedTime / 1000).toFixed(2)}s`,
				textLength: resultText.length
			});

			return result;

		} catch (error) {
			// Handle cancellation
			const isAbortError = job.abortController.signal.aborted
				|| (error instanceof DOMException && error.name === 'AbortError');
			if (isAbortError) {
				new Notice(t('notices.transcriptionCancelled'));

				// Mark task as cancelled in progress tracker
				if (this.progressTracker && job.taskId) {
					this.progressTracker.cancelTask(job.taskId);
					job.taskId = null;
				}

				return '';
			}

			if (this.progressTracker && job.taskId) {
				this.progressTracker.failTask(job.taskId, ErrorHandler.getMediaErrorMessage(error) ?? t('errors.general'));
			}
			throw error;

		} finally {
			// Clean up
			if (this.activeJob === job) {
				this.activeJob = null;
				this.controller.updateSettings(this.settings);
			}
		}
	}

	/**
	 * Cancel ongoing transcription
	 */
	cancelTranscription(): Promise<boolean> {
		const job = this.activeJob;
		if (!job || job.saving || job.abortController.signal.aborted) {
			return Promise.resolve(false);
		}
		job.abortController.abort();

		// Cancel current task in progress tracker
		if (this.progressTracker && job.taskId) {
			this.progressTracker.cancelTask(job.taskId);
			job.taskId = null;
		}
		return Promise.resolve(true);
	}

	canCancelTranscription(): boolean {
		return this.activeJob !== null && !this.activeJob.saving && !this.activeJob.abortController.signal.aborted;
	}

	isTranscribing(): boolean {
		return this.activeJob !== null;
	}

	/**
	 * Update settings
	 */
	updateSettings(settings: APITranscriptionSettings): void {
		this.settings = settings;
		if (!this.activeJob) {
			this.controller.updateSettings(settings);
		}
	}

	/**
	 * Clean up resources
	 */
	async cleanup(): Promise<void> {
		try {
			// Cancel any ongoing operations
			await this.cancelTranscription();

			// Controller handles its own cleanup internally
		} catch (error) {
			this.logger.warn('Cleanup error', error);
		}
	}

	/**
	 * Test API connection
	 */
	async testConnection(): Promise<boolean> {
		try {
			return await this.controller.testConnection();
		} catch (error) {
			this.logger.error('Connection test failed', error);
			return false;
		}
	}

	/**
	 * Validate audio file
	 */
	private validateAudioFile(audioFile: TFile): void {
		const supportedExtensions = SUPPORTED_FORMATS.EXTENSIONS;
		const fileExtension = audioFile.extension.toLowerCase();

		if (!supportedExtensions.includes(fileExtension)) {
			throw new Error(t('errors.unsupportedAudioFormat', {
				extension: fileExtension,
				formats: supportedExtensions.join(', ')
			}));
		}
	}

	// ===== Compatibility methods for gradual migration =====

	/**
	 * Get transcriber instance (for compatibility)
	 * @deprecated Use TranscriptionController directly
	 */
	getTranscriber(): unknown {
		this.logger.warn('getTranscriber() is deprecated');
		return this.controller;
	}

	/**
	 * Get chunk processor (for compatibility)
	 * @deprecated Chunk processing is handled internally
	 */
	getChunkProcessor(): unknown {
		this.logger.warn('getChunkProcessor() is deprecated');
		return null;
	}

	/**
	 * Get current model (for compatibility)
	 */
	getCurrentModel(): string {
		return this.settings.model;
	}

	/**
	 * Check if using GPT-4o model
	 */
	isGPT4oModel(): boolean {
		return getTranscriptionModelProfile(this.settings.model).workflow === 'openai-file';
	}

	/**
	 * Get provider display name
	 */
	getProviderDisplayName(): string {
		const profile = getTranscriptionModelProfile(this.settings.model);
		return t(profile.ui.providerKey);
	}

	/**
	 * Get provider-specific limits
	 */
	getProviderLimits(): { maxFileSize: number; supportedFormats: string[] } {
		const supportedFormats = SUPPORTED_FORMATS.EXTENSIONS;
		const modelConfig = getModelConfig(this.settings.model);

		return {
			maxFileSize: modelConfig.maxFileSizeMB,
			supportedFormats
		};
	}

	/**
	 * Estimate transcription cost
	 * Returns both old format (for backward compatibility) and new format
	 */
	estimateCost(
		audioFile: TFile,
		startTime?: number,
		endTime?: number,
		mediaDurationSeconds?: number,
		uploadEstimate?: UploadSourceInfo
	): Promise<{ cost: number; currency: string; details: unknown }> {
		try {
			// Estimate from metadata without loading the audio body into memory.
			const sizeMB = audioFile.stat.size / (1024 * 1024);
			const approximateMinutes = audioFile.extension.toLowerCase() === 'wav'
				? audioFile.stat.size / (16_000 * 2 * 60)
				: sizeMB * 1.2;

			// Rough estimate: 1MB ≈ 1 minute for compressed audio
			const rangeDurationSeconds = Math.max(0, (endTime ?? mediaDurationSeconds ?? 0) - (startTime ?? 0));
			const estimatedMinutes = rangeDurationSeconds > 0
				? rangeDurationSeconds / 60
				: approximateMinutes;

			// Cost per minute based on model configuration
			const modelConfig = getModelConfig(this.settings.model);
			const costPerMinute = modelConfig.pricing.costPerMinute;
			const currency = modelConfig.pricing.currency;
			const uploadMinutes = estimateUploadMinutes({
				model: this.settings.model,
				vadMode: this.settings.vadMode,
				extension: audioFile.extension,
				fileSizeBytes: audioFile.stat.size,
				...uploadEstimate,
				...(startTime !== undefined ? { startTime } : {}),
				...(endTime !== undefined ? { endTime } : {})
			}, estimatedMinutes * 60);
			const totalCost = uploadMinutes * costPerMinute;
			const roundedCost = totalCost >= 0.01
				? Math.round(totalCost * 100) / 100
				: Math.round(totalCost * 1_000_000) / 1_000_000;
			const rateDisplay = this.formatCostRate(currency, costPerMinute);

			// Return format that supports both old and new interface
			return Promise.resolve({
				cost: roundedCost,
				currency,
				details: {
					minutes: estimatedMinutes,
					uploadMinutes,
					costPerMinute,
					toString: () => t('modal.transcription.costEstimateSummary', {
						minutes: uploadMinutes.toFixed(1),
						rate: rateDisplay
					})
				}
			});
		} catch (error) {
			this.logger.error('Error estimating cost', error);
			return Promise.resolve({
				cost: 0,
				currency: 'USD',
				details: {
					minutes: 0,
					costPerMinute: 0,
					toString: () => t('errors.costEstimateUnavailable')
				}
			});
		}
	}

	/**
	 * Check API connection
	 */
	async checkApiConnection(): Promise<boolean> {
		return await this.testConnection();
	}

	/**
	 * Set progress callback (for compatibility)
	 */
	setProgressCallback(_callback: (current: number, total: number, message: string) => void): void {
		// This is now handled internally by TranscriptionController
	}

	private generateJobId(): string {
		return `job-${Date.now()}-${Math.random().toString(36).slice(2, 11)}`;
	}

	private throwIfAborted(job: ActiveTranscriptionJob): void {
		if (job.abortController.signal.aborted) {
			throw new DOMException('Transcription cancelled', 'AbortError');
		}
	}

	private formatCostRate(currency: string, amount: number): string {
		const precision = amount >= 0.01 ? 2 : amount >= 0.001 ? 4 : 6;
		const formatted = amount.toFixed(precision).replace(/0+$/, '').replace(/\.$/, '');
		if (currency === 'USD') {
			return `$${formatted}`;
		}
		return `${currency} ${formatted}`;
	}
}
