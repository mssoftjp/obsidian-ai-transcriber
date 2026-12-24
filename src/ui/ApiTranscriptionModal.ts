import { Modal, Notice, TFolder, Platform, Setting, getLanguage, ButtonComponent, normalizePath, type App, type Component, type TFile, type TextComponent } from 'obsidian';

import { PostProcessingService } from '../application/services/PostProcessingService';
import { APP_LIMITS, FileTypeUtils } from '../config/constants';
import { MODEL_OPTIONS, getModelOption } from '../config/ModelOptions';
import { getTranscriptionModelProfile } from '../config/TranscriptionModelProfiles';
import { CLIENT_MEDIA_BUDGET } from '../core/audio/MediaWorkBudget';
import { pcmWaveInfo } from '../core/audio/UploadPolicy';
import { TranscriptionBusyError } from '../core/transcription/TranscriptionJob';
import { createTranscriptionJobPlan, estimateUploadMinutes, type UploadSourceInfo } from '../core/transcription/TranscriptionJobPlan';
import { createTranslationMetadata } from '../core/transcription/TranslationUtils';
import { ErrorHandler } from '../ErrorHandler';
import { t } from '../i18n';
import { readMediaDuration } from '../infrastructure/audio/MediaDuration';
import { prepareUploadSource } from '../infrastructure/audio/VideoAudio';
import { TempFileManager } from '../infrastructure/storage/TempFileManager';
import { TranscriptionNoteWriter } from '../infrastructure/storage/TranscriptionNoteWriter';
import { Logger } from '../utils/Logger';
import { PathUtils } from '../utils/PathUtils';

import { AudioWaveformSelector } from './AudioWaveformSelector';
import { getDictionaryCorrectionDescriptionKey } from './DictionaryCorrectionDescription';
import { DictionaryManagementModal } from './DictionaryManagementModal';
import { FolderInputSuggest } from './FolderInputSuggest';
import { PostProcessingModal } from './PostProcessingModal';
import { shouldAutoAdvanceTimeInput } from './TimeInputNavigation';

import type { ProgressTracker } from './ProgressTracker';
import type { APITranscriptionSettings, ContextualCorrection } from '../ApiSettings';
import type { APITranscriber } from '../ApiTranscriber';
import type { TranscriptionMetaInfo } from '../core/transcription/TranscriptionTypes';
import type { WakeLockSentinel } from '../types/global';

// The preview needs an amplitude envelope, not playback-quality PCM.
const WAVEFORM_PREVIEW_SAMPLE_RATE = 8000;

export class APITranscriptionModal extends Modal {
	private transcriber: APITranscriber;
	private audioFile: TFile;
	private settings: APITranscriptionSettings;
	private isTranscribing = false;
	private costEl!: HTMLElement;
	private timeRangeEl!: HTMLElement;
	// Keep media precision independently of the whole seconds displayed in the fields.
	private rangeStart = 0;
	private rangeEnd: number | undefined;
	private startHourInput!: HTMLInputElement;
	private startMinInput!: HTMLInputElement;
	private startSecInput!: HTMLInputElement;
	private endHourInput!: HTMLInputElement;
	private endMinInput!: HTMLInputElement;
	private endSecInput!: HTMLInputElement;
	private enableTimeRange = false;
	private audioDuration = 0;
	private uploadEstimate?: UploadSourceInfo;
	private progressTracker: ProgressTracker | null;
	private processInBackground = false;
	private waveformSelector: AudioWaveformSelector | null = null;
	private wakeLock: WakeLockSentinel | null = null;
	private normalCancelBtn: HTMLButtonElement | null = null;
	private cancelBtn: HTMLButtonElement | null = null;
	private transcribeBtn?: ButtonComponent;
	private metaInfoBtn: HTMLButtonElement | null = null;
	private modalAudioContext: AudioContext | null = null;
	private timeRangeLoadGeneration = 0;
	private metadataAbortController: AbortController | null = null;
	private metaInfo: TranscriptionMetaInfo | null = null;
	private saveSettings: (() => Promise<void>) | null = null;
	private logger: Logger;
	private tempSessionId: string | null;
	private tempCleanupStarted = false;

	constructor(
		app: App,
		_parentComponent: Component,
		transcriber: APITranscriber,
		audioFile: TFile,
		settings: APITranscriptionSettings,
		progressTracker?: ProgressTracker,
		saveSettings?: () => Promise<void>,
		tempSessionId?: string
	) {
		super(app);
		this.transcriber = transcriber;
		this.audioFile = audioFile;
		this.settings = settings;
		this.progressTracker = progressTracker ?? null;
		this.saveSettings = saveSettings ?? null;
		this.tempSessionId = tempSessionId ?? null;
		this.logger = Logger.getLogger('APITranscriptionModal');
					this.logger.debug('APITranscriptionModal created', {
						fileName: audioFile.name,
						model: settings.model
			});
	}

	override onOpen() {
		const { contentEl } = this;
		contentEl.empty();
		this.logger.debug('Opening transcription modal');
		this.modalEl.addClass('ai-transcriber-modal');

		this.setTitle(t('modal.transcription.title'));

		// Provider info with model selection
		const providerInfo = contentEl.createDiv({ cls: 'transcription-provider-info' });
		const providerRow = providerInfo.createDiv({ cls: 'ai-transcriber-provider-row' });

		// Label
		providerRow.createSpan({
			text: t('modal.transcription.modelLabel') + ': ',
			cls: 'ai-transcriber-provider-label'
		});

		// Model dropdown
		const modelSelect = providerRow.createEl('select', { cls: 'model-select' });
		MODEL_OPTIONS.forEach(opt => {
			const profile = getTranscriptionModelProfile(opt.model);
			modelSelect.add(new Option(t(profile.ui.optionLabelKey), opt.value));
		});

		// Set current value
		modelSelect.value = this.settings.model;

		// Handle model change
		modelSelect.addEventListener('change', () => {
			void this.handleModelChange(modelSelect.value);
		});

		// File info with integrated cost estimation
		const fileInfo = contentEl.createDiv({ cls: 'transcription-file-info' });

		// First row: File name only
		const fileNameRow = fileInfo.createDiv({ cls: 'file-info-row' });
		fileNameRow.createSpan({
			text: `${t('modal.transcription.fileInfo')}: ${this.audioFile.name}`,
			cls: 'file-name',
			attr: { title: this.audioFile.path }
		});

		// Second row: File type and size
		const fileDetailsRow = fileInfo.createDiv({ cls: 'file-info-row' });
		const fileExt = this.audioFile.extension.toLowerCase();
		const isVideo = FileTypeUtils.isVideoFile(fileExt);
		const fileTypeText = isVideo ? t('modal.transcription.videoFile') : t('modal.transcription.audioFile');
		// Display as "Audio File | 27.32 MB" format
		fileDetailsRow.createSpan({
			text: `${fileTypeText} | ${this.formatFileSize(this.audioFile.stat.size)}`,
			cls: 'file-details'
		});

		// Third row: Cost estimation (integrated)
		const costRow = fileInfo.createDiv({ cls: 'file-info-row cost-row' });
		this.costEl = costRow.createDiv({ cls: 'cost-info' });
		void this.displayCostEstimate();

		// Show warning for large files
		const sizeMB = this.audioFile.stat.size / (1024 * 1024);
		if (sizeMB > APP_LIMITS.LARGE_FILE_WARNING_SIZE_MB) {
			fileInfo.createDiv({
				text: t('modal.transcription.largeFileWarning', { size: sizeMB.toFixed(1) }),
				cls: 'file-size-warning'
			});
		}

		// Processing Options
		this.createProcessingOptions(contentEl);

		// Time range selection with pre-allocated space
		this.timeRangeEl = contentEl.createDiv({ cls: 'ait-transcription-time-range' });
		// Pre-allocate space to prevent layout shift
		this.timeRangeEl.classList.add('ait-min-height-280');
		// Add loading indicator
		const loadingEl = this.timeRangeEl.createDiv({
			cls: 'ait-time-range-loading',
			text: t('common.loading')
		});
		// Load time range controls asynchronously
		void this.loadTimeRangeControls(loadingEl);

		// Always process in background on desktop
		if (!Platform.isMobile && this.progressTracker) {
			this.processInBackground = true; // Always true on desktop
		}

		// Buttons
		const buttonContainer = contentEl.createDiv({ cls: 'transcription-buttons' });

		// キャンセルボタン（左側）
		this.normalCancelBtn = buttonContainer.createEl('button', {
			text: t('modal.button.cancel')
		});
		this.normalCancelBtn.onclick = () => this.close();

		if (Platform.isMobile) {
			this.cancelBtn = buttonContainer.createEl('button', {
				text: t('common.cancel'),
				cls: 'mod-warning ait-hidden'
			});
			this.cancelBtn.onclick = () => this.close();
		}

		// 文字起こし開始ボタン（右側）
		this.transcribeBtn = new ButtonComponent(buttonContainer)
			.setButtonText(t('modal.transcription.startButton'))
			.setCta()
			.onClick(() => this.startTranscription());
	}

	private async displayCostEstimate() {
		try {
			const profile = getTranscriptionModelProfile(this.settings.model);
			const pricePerMinute = profile.pricing.costPerMinute;
			// If we have actual audio duration, use it for accurate estimation
			let actualMinutes: number;
			if (this.audioDuration > 0) {
				// Use actual audio duration (in seconds) converted to minutes
				actualMinutes = this.audioDuration / 60;
			} else {
				// Fallback to file size estimate
				const estimate = await this.transcriber.estimateCost(this.audioFile);
				if (estimate.details && typeof estimate.details === 'object' && 'minutes' in estimate.details) {
					actualMinutes = (estimate.details as { minutes: number }).minutes;
				} else {
					// Ultimate fallback based on cost
					actualMinutes = estimate.cost / pricePerMinute;
				}
			}

			const { startTime, endTime } = this.getUploadRange();
			const plan = {
				model: profile.id,
				vadMode: this.settings.vadMode,
				extension: this.audioFile.extension,
				fileSizeBytes: this.audioFile.stat.size,
				...this.uploadEstimate,
				...(startTime !== undefined ? { startTime } : {}),
				...(endTime !== undefined ? { endTime } : {})
			};
			const adjustedMinutes = estimateUploadMinutes(plan, (endTime ?? actualMinutes * 60) - (startTime ?? 0));

			// Calculate cost
			const adjustedCost = Math.round(adjustedMinutes * pricePerMinute * 1_000_000) / 1_000_000;
			const costPrecision = adjustedCost === 0 || adjustedCost >= 0.01
				? 2
				: adjustedCost >= 0.001
					? 4
					: 6;

			// Build details string
			const adjustedDetails = t('modal.transcription.costEstimateSummary', {
				minutes: adjustedMinutes.toFixed(1),
				rate: `$${pricePerMinute}`
			});

			// Clear and rebuild cost element
			this.costEl.empty();

			const labelSpan = this.costEl.createSpan({ cls: 'cost-label' });
			labelSpan.setText(t('modal.transcription.costEstimate') + ':');

			const valueSpan = this.costEl.createSpan({ cls: 'cost-value' });
			valueSpan.setText(`$${adjustedCost.toFixed(costPrecision)} USD`);

			const detailsEl = this.costEl.createEl('small', { cls: 'cost-details' });
			const audioSize = this.uploadEstimate?.audioOnly && createTranscriptionJobPlan(plan).mode === 'direct'
				? ' · ' + t('modal.transcription.audioUploadSize', { size: this.formatFileSize(plan.fileSizeBytes) })
				: '';
			detailsEl.setText(`${adjustedDetails} (${profile.displayName})${audioSize}`);
			if (this.settings.postProcessingEnabled && !profile.capabilities.timestamps) {
				const extraCostEl = this.costEl.createEl('small', { cls: 'cost-details' });
				extraCostEl.setText(t('modal.transcription.additionalProcessingCostNote'));
			}
		} catch (error) {
			const err = error instanceof Error ? error : new Error(this.formatUnknownError(error));
			this.logger.error('Failed to calculate cost estimate', err);
			// Clear and rebuild cost element for error case
			this.costEl.empty();

			const labelSpan = this.costEl.createSpan({ cls: 'cost-label' });
			labelSpan.setText(t('modal.transcription.costEstimate') + ':');

			const valueSpan = this.costEl.createSpan({ cls: 'cost-value' });
			valueSpan.setText('--');
		}
	}

	private async handleModelChange(selectedValue: string): Promise<void> {
		const option = getModelOption(selectedValue);
		if (!option) {
			return;
		}

		this.settings.model = option.model;
		this.transcriber.updateSettings(this.settings);
		this.updateRelatedInfoButton();

		try {
			if (this.saveSettings) {
				await this.saveSettings();
			} else {
				this.logger.warn('Unable to save settings because no save callback was provided');
			}
		} catch (error) {
			this.logger.error('Failed to persist model change', error);
		}

		void this.displayCostEstimate();
	}

	private async requestWakeLock() {
		if (!Platform.isMobile) {
			return;
		}
		try {
			const lock = await navigator.wakeLock.request('screen');
			if (this.isTranscribing && this.modalEl.isConnected) {
				this.wakeLock = lock;
			} else {
				await lock.release();
			}
		} catch (err) {
			this.logger.warn('Failed to acquire wake lock', err);
		}
	}

	private releaseWakeLock() {
		if (!this.wakeLock) {
			return;
		}
		const releasePromise = this.wakeLock.release();
		releasePromise.catch(err => {
			this.logger.warn('Failed to release wake lock', err);
		});
		this.wakeLock = null;
	}

	private async cleanupTemporarySession(): Promise<void> {
		if (!this.tempSessionId || this.tempCleanupStarted) {
			return;
		}
		this.tempCleanupStarted = true;
		const sessionId = this.tempSessionId;
		await new TempFileManager(this.app).cleanupSession(sessionId);
		this.tempSessionId = null;
	}

	private showBusyNotice(): void {
		const task = this.progressTracker?.getCurrentTask();
		const file = task?.status === 'processing' ? task.inputFileName : undefined;
		new Notice([t('statusBar.processing'), file].filter(Boolean).join(': '));
	}

	private async startTranscription(): Promise<void> {
		if (this.isTranscribing) {
			return;
		}
		if (this.transcriber.isTranscribing()) {
			this.showBusyNotice();
			return;
		}

		try {
			const { startTime, endTime } = this.getUploadRange();
			if (this.audioDuration > CLIENT_MEDIA_BUDGET.maxDurationSeconds
				&& !FileTypeUtils.isVideoFile(this.audioFile.extension)
				&& (startTime !== undefined || endTime !== undefined
					|| !getTranscriptionModelProfile(this.settings.model).capabilities.originalDirectUpload)) {
				new Notice(t('errors.messages.mediaWorkBudgetExceeded'));
				return;
			}
			this.isTranscribing = true;
			this.transcribeBtn?.setDisabled(true);
			this.transcribeBtn?.buttonEl.addClass('ait-hidden');
			if (this.cancelBtn) {
				this.normalCancelBtn?.classList.add('ait-hidden');
			}
			this.cancelBtn?.classList.remove('ait-hidden');

			// Claim the job before closing the modal or awaiting a wake lock.
			const operation = this.transcribeAndInsert(startTime, endTime);
			if (this.processInBackground) {
				new Notice(t('notices.backgroundProcessingStarted'));
				this.close();
			} else {
				void this.requestWakeLock();
			}
			const notice = await operation;
			this.isTranscribing = false;
			if (notice) {
				new Notice(notice, 5000);
			}
			if (!this.processInBackground && this.modalEl.isConnected) {
				this.close();
			}
		} catch (error) {
			if (error instanceof TranscriptionBusyError) {
				this.showBusyNotice();
			} else {
				ErrorHandler.displayError(ErrorHandler.handleError(error as Error, 'API transcription'));
			}
		} finally {
			this.isTranscribing = false;
			this.releaseWakeLock();
			if (this.modalEl.isConnected) {
				this.transcribeBtn?.setDisabled(false);
				this.transcribeBtn?.buttonEl.removeClass('ait-hidden');
				this.normalCancelBtn?.classList.remove('ait-hidden');
				this.cancelBtn?.classList.add('ait-hidden');
			} else {
				await this.cleanupTemporarySession();
			}
		}
	}

	private async transcribeAndInsert(
		startTime: number | undefined,
		endTime: number | undefined
	): Promise<string | null> {
		const metaInfo = this.settings.postProcessingEnabled && this.metaInfo?.enablePostProcessing === true
			? { ...this.metaInfo, language: this.settings.language }
			: null;
		let notice: string | null = null;
		const outcome = await this.transcriber.transcribe(
			this.audioFile,
			startTime,
			endTime,
			async (result, signal, taskId, settings, beginSave) => {
				const text = typeof result === 'string' ? result : result.text;
				const model = typeof result === 'string' ? settings.model : result.modelUsed;
				const partial = typeof result !== 'string' && result.partial === true;
				if (!text.trim()) {
					throw new Error(t('errors.messages.noTranscriptionText'));
				}
				const saved = await this.insertTranscription(text, model, partial, signal, taskId, settings, metaInfo, beginSave);
				const count = saved.text.length.toString();
				notice = partial
					? t('notices.partialTranscriptionComplete', { count })
					: t('notices.transcriptionCompleteDetailed', { count, details: saved.details });
				return saved.text;
			},
			this.audioDuration > 0 ? this.audioDuration : undefined,
			this.uploadEstimate
		);
		return outcome === '' ? null : notice;
	}

	private getUploadRange() {
		const range = this.getTimeRange();
		if (this.audioDuration > 0 && range.startTime === 0 && range.endTime === this.audioDuration) {
			return { startTime: undefined, endTime: undefined };
		}
		return range;
	}

	private getTimeRange(): { startTime: number | undefined, endTime: number | undefined } {
		let startTime: number | undefined;
		let endTime: number | undefined;

		if (this.enableTimeRange) {
			startTime = this.rangeStart;
			endTime = this.rangeEnd;

			if (endTime !== undefined && startTime >= endTime) {
				throw new Error(t('errors.messages.invalidTimeRange'));
			}

			if (endTime !== undefined && this.audioDuration > 0 && endTime > this.audioDuration) {
				throw new Error(t('errors.messages.endTimeExceedsDuration', {
					end: this.formatTime(endTime),
					duration: this.formatTime(this.audioDuration)
				}));
			}
		}

		return { startTime, endTime };
	}

	private async insertTranscription(
		transcription: string,
		modelUsed: string,
		isPartialResult: boolean,
		signal: AbortSignal,
		taskId: string | null,
		settings: APITranscriptionSettings,
		metaInfo: TranscriptionMetaInfo | null,
		beginSave: () => void
	): Promise<{ text: string; details: string }> {
		this.throwIfOperationAborted(signal);
		const updateProgress = (percentage: number): void => {
			const task = this.progressTracker?.getCurrentTask();
			if (task?.id === taskId) {
				this.progressTracker?.updateProgress(task.id, task.completedChunks, undefined, percentage);
			}
		};
		let details = '';
		const preserveStructure = isPartialResult || getTranscriptionModelProfile(settings.model).capabilities.timestamps
			|| modelUsed === 'whisper-1-ts';
		if (settings.postProcessingEnabled && metaInfo?.enablePostProcessing && preserveStructure) {
			new Notice(t('notices.postProcessingSkipped'));
		} else if (settings.postProcessingEnabled && metaInfo?.enablePostProcessing) {
			try {
				updateProgress(80);
				const processed = await new PostProcessingService(settings).processTranscription(
					transcription, metaInfo, this.getContextualCorrectionsForPostProcessing(settings), signal
				);
				this.throwIfOperationAborted(signal);
				const { modelUsed: postModel, fallbackCount } = processed.processingResult;
				if (postModel === 'none') {
					new Notice(t('notices.postProcessingFailed'));
				} else {
					transcription = processed.processedText;
					if ((fallbackCount ?? 0) > 0) {
						new Notice(`${t('modal.transcription.postProcessing')}: ${t('common.partial')}`);
					} else {
						details = t('notices.postProcessingSuffix', { model: postModel });
					}
				}
			} catch (error) {
				if (signal.aborted || (error instanceof Error && error.name === 'AbortError')) {
					throw error;
				}
				this.logger.warn('Post-processing failed; retaining source transcription');
				new Notice(t('notices.postProcessingFailed'));
			}
		}
		updateProgress(90);
		const fileTimestamp = this.getLocalFilenameTimestamp();
		const fileName = `AI-Transcription-${this.audioFile.basename}-${fileTimestamp}.md`;
		const outputFolder = this.getNormalizedOutputFolder(settings);
		const requestedPath = normalizePath(outputFolder ? `${outputFolder}/${fileName}` : fileName);
		const localTimestamp = this.getLocalTimestamp();
		const providerName = modelUsed ? this.getModelDisplayName(modelUsed) : this.transcriber.getProviderDisplayName();
		let formattedTranscription: string;

		switch (settings.outputFormat) {
		case 'callout':
			formattedTranscription = `\n> [!note] AI Transcription - ${this.audioFile.name}\n> Generated by: ${providerName}\n> Date: ${localTimestamp}\n>\n${transcription.split('\n').map(line => `> ${line}`).join('\n')}\n\n`;
			break;
		case 'quote':
			formattedTranscription = `\n> **AI Transcription - ${this.audioFile.name}**\n> *Generated by ${providerName} on ${localTimestamp}*\n>\n${transcription.split('\n').map(line => `> ${line}`).join('\n')}\n\n`;
			break;
		default:
			formattedTranscription = `\n## AI Transcription - ${this.audioFile.name}\n*Generated by ${providerName} on ${localTimestamp}*\n\n${transcription}\n\n`;
		}

		let targetFile: TFile;
		let filePath: string;
		try {
			this.throwIfOperationAborted(signal);
			if (outputFolder) {
				await this.ensureFolderPath(outputFolder);
			}
			this.throwIfOperationAborted(signal);
			const writer = new TranscriptionNoteWriter(this.app);
			beginSave();
			this.cancelBtn?.classList.add('ait-hidden');
			updateProgress(95);
			const result = await writer.create({
				requestedPath,
				content: formattedTranscription,
				signal,
				frontmatter: {
					transcription_status: isPartialResult ? 'partial' : 'complete',
					transcription_timestamp: localTimestamp,
					audio_source: this.audioFile.name,
					model_used: modelUsed || settings.model,
					character_count: transcription.length
				}
			});
			targetFile = result.file;
			filePath = result.path;
		} catch (writeError) {
			if (signal.aborted || (writeError instanceof DOMException && writeError.name === 'AbortError')) {
				throw writeError;
			}
			const err = writeError instanceof Error ? writeError : new Error(this.formatUnknownError(writeError));
			this.logger.error('Failed to create transcription note', { error: err.message, requestedPath });
			new TranscriptionRecoveryModal(this.app, formattedTranscription, requestedPath, err.message).open();
			new Notice(t('notices.transcriptionManualRecovery'), 10000);
			throw new Error(t('errors.messages.fileInsertionFailed'));
		}

		this.throwIfOperationAborted(signal);
		if (taskId) {
			this.progressTracker?.setOutputFilePath(taskId, filePath, localTimestamp);
		}

		try {
			const leaf = this.app.workspace.getLeaf(false);
			await leaf.openFile(targetFile);
			this.logger.info('File created and opened', { filePath, viewType: leaf.view.getViewType() });
		} catch (openError: unknown) {
			const err = openError instanceof Error ? openError : new Error(this.formatUnknownError(openError));
			this.logger.warn('Failed to open created file', { error: err.message, filePath });
		}

		this.throwIfOperationAborted(signal);
		try {
			this.app.workspace.trigger('transcription:completed', {
				file: targetFile,
				transcription,
				audioFile: this.audioFile,
				modelUsed: modelUsed || settings.model,
				timestamp: localTimestamp,
				length: transcription.length
			});

			const translationMeta = createTranslationMetadata(
				transcription,
				settings.language || 'auto'
			);
			this.app.workspace.trigger('transcription:ready-for-translation', {
				file: targetFile,
				textLength: transcription.length,
				estimatedTokens: translationMeta.estimatedTokens,
				language: settings.language || 'auto',
				recommendedChunkSize: translationMeta.needsChunking ? translationMeta.optimalChunkSize : null,
				needsChunking: translationMeta.needsChunking,
				chunkCount: translationMeta.recommendedChunkCount,
				translationMetadata: translationMeta
			});
		} catch (eventError) {
			this.logger.warn('Transcription note was saved, but a workspace event failed', {
				filePath,
				error: eventError instanceof Error ? eventError.message : this.formatUnknownError(eventError)
			});
		}

		return { text: transcription, details };
	}

	private throwIfOperationAborted(signal: AbortSignal): void {
		if (signal.aborted) {
			throw new DOMException('Transcription operation was cancelled', 'AbortError');
		}
	}

	private async ensureFolderPath(folderPath: string): Promise<void> {
		const normalizedPath = PathUtils.normalizeVaultRelativePath(folderPath);
		if (!normalizedPath) {
			return;
		}

		const existing = this.app.vault.getAbstractFileByPath(normalizedPath);
		if (existing) {
			if (existing instanceof TFolder) {
				return;
			}
			throw new Error(t('errors.createFileFailed', { error: `${normalizedPath} is not a folder` }));
		}

		await this.app.vault.createFolder(normalizedPath);
		this.logger.trace('Created folder', { path: normalizedPath });
	}

	private getNormalizedOutputFolder(settings = this.settings): string {
		const normalized = settings.transcriptionOutputFolder
			? PathUtils.normalizeVaultRelativePath(settings.transcriptionOutputFolder)
			: '';
		settings.transcriptionOutputFolder = normalized;
		return normalized;
	}

	private createProcessingOptions(containerEl: HTMLElement): void {
		const optionsSection = containerEl.createDiv({ cls: 'processing-options-section' });
		const updateOutputFolder = async (value: string) => {
			const normalized = PathUtils.normalizeUserPath(value);
			this.settings.transcriptionOutputFolder = normalized;
			this.transcriber.updateSettings(this.settings);
			if (this.saveSettings) {
				await this.saveSettings();
			}
		};

		// Header
		optionsSection.createEl('h4', { text: t('modal.transcription.processingOptions.title') });

		// Language setting - compact one-line display
		new Setting(optionsSection)
			.setName(t('settings.language.name'))
			.addDropdown(dropdown => dropdown
				.addOption('auto', t('settings.language.autoDetect'))
				.addOption('ja', t('settings.language.options.ja'))
				.addOption('en', t('settings.language.options.en'))
				.addOption('zh', t('settings.language.options.zh'))
				.addOption('ko', t('settings.language.options.ko'))
				.setValue(this.settings.language)
				.onChange(async (value) => {
					this.settings.language = value;
					this.transcriber.updateSettings(this.settings);
					if (this.saveSettings) {
						await this.saveSettings();
					}
				}));

			// Output folder - same pattern as settings tab
			const folderTextState: { component?: TextComponent } = {};
			new Setting(optionsSection)
				.setName(t('modal.transcription.processingOptions.outputFolder'))
				.addText(text => {
					folderTextState.component = text;
					new FolderInputSuggest(this.app, text.inputEl, (folderPath) => {
						const normalizedFolderPath = PathUtils.normalizeUserPath(folderPath);
						void updateOutputFolder(normalizedFolderPath);
						folderTextState.component?.setValue(normalizedFolderPath);
					});
					return text
						.setPlaceholder(t('settings.outputFolder.placeholder'))
						.setValue(this.getNormalizedOutputFolder())
						.onChange(async (value) => {
							await updateOutputFolder(value);
						});
				})
			.addExtraButton(button => button
				.setIcon('folder')
				.setTooltip(t('settings.outputFolder.select'))
				.onClick(async () => {
					const { FolderSuggestModal } = await import('./FolderSuggestModal');
					const modal = new FolderSuggestModal(this.app, this.getNormalizedOutputFolder());
					modal.onChooseFolderPath = (folderPath: string) => {
						const normalizedFolderPath = PathUtils.normalizeUserPath(folderPath);
						void updateOutputFolder(normalizedFolderPath);
						// Update the text input
						folderTextState.component?.setValue(normalizedFolderPath);
					};
						modal.open();
						}));

			const aiDependentContainer = optionsSection.createDiv();
			aiDependentContainer.detach();
		if (!this.settings.postProcessingEnabled) {
			aiDependentContainer.classList.add('ait-hidden');
		}

		let updateDictionaryDescription = (): void => undefined;

		// Post-processing toggle - updates visibility of dependent options
		new Setting(optionsSection)
			.setName(t('modal.transcription.processingOptions.enablePostProcessing'))
			.setDesc(t('modal.transcription.processingOptions.enablePostProcessingDesc'))
			.addToggle(toggle => toggle
				.setValue(this.settings.postProcessingEnabled)
				.onChange(async (value) => {
					this.settings.postProcessingEnabled = value;
					if (!value) {
						this.metaInfo = null;
					}
					this.transcriber.updateSettings(this.settings);
					if (this.saveSettings) {
						await this.saveSettings();
					}
					// Update visibility of dependent options
					if (value) {
						aiDependentContainer.classList.remove('ait-hidden');
					} else {
						aiDependentContainer.classList.add('ait-hidden');
					}
					// Update related info button visibility
					this.updateRelatedInfoButton();
					updateDictionaryDescription();
					void this.displayCostEstimate();
				}));

		// Container for AI post-processing dependent options (created after toggle for proper DOM order)
		optionsSection.appendChild(aiDependentContainer);

		// Add separator between AI post-processing and dictionary correction
		optionsSection.createDiv({ cls: 'setting-item-separator' });

		// Dictionary correction is independent from AI post-processing and must
		// remain visible so users can always disable it.
		const dictSetting = new Setting(optionsSection)
			.setName(t('modal.transcription.processingOptions.enableDictionaryCorrection'))
			.setDesc('');
		updateDictionaryDescription = () => {
			dictSetting.setDesc(t(getDictionaryCorrectionDescriptionKey(
				this.settings.dictionaryCorrectionEnabled,
				this.settings.postProcessingEnabled
			)));
		};
		updateDictionaryDescription();

		// Add manage dictionary button before the toggle
		dictSetting.addButton(button => button
			.setButtonText(t('settings.dictionary.openManager'))
			.onClick(() => {
				const pluginAdapter = {
					saveSettings: async () => {
						if (this.saveSettings) {
							await this.saveSettings();
						}
					}
				};
				const modal = new DictionaryManagementModal(this.app, this.settings, pluginAdapter);
				modal.open();
			}));

		// Add the toggle
		dictSetting.addToggle(toggle => toggle
			.setValue(this.settings.dictionaryCorrectionEnabled)
			.onChange(async (value) => {
				this.settings.dictionaryCorrectionEnabled = value;
				this.transcriber.updateSettings(this.settings);
				updateDictionaryDescription();
				if (this.saveSettings) {
					await this.saveSettings();
				}
				void this.displayCostEstimate();
			}));

		// Related info row - inside dependent container
		const relatedInfoContainer = aiDependentContainer.createDiv({ cls: 'setting-item' });
		const relatedInfoLeft = relatedInfoContainer.createDiv({ cls: 'setting-item-info' });
		relatedInfoLeft.createDiv({
			text: t('modal.transcription.processingOptions.relatedInfo'),
			cls: 'setting-item-name'
		});

		const relatedInfoControl = relatedInfoContainer.createDiv({ cls: 'setting-item-control' });
		// Store button reference for visibility updates
		this.createRelatedInfoButton(relatedInfoControl);

		// Initialize visibility based on current settings
		if (!this.settings.postProcessingEnabled) {
			aiDependentContainer.classList.add('ait-hidden');
		}
	}

	private getContextualCorrectionsForPostProcessing(settings = this.settings): ContextualCorrection[] {
		if (!settings.dictionaryCorrectionEnabled || !settings.postProcessingEnabled) {
			return [];
		}

		let languages: ('ja' | 'en' | 'zh' | 'ko')[] = [];
		if (settings.language === 'auto') {
			languages = ['ja', 'en', 'zh', 'ko'];
		} else if (
			settings.language === 'ja' ||
			settings.language === 'en' ||
			settings.language === 'zh' ||
			settings.language === 'ko'
		) {
			languages = [settings.language];
		}

		return languages.flatMap(language => (
			settings.userDictionaries[language].contextualCorrections ?? []
		)).map(entry => ({
			...entry,
			from: [...entry.from],
			contextKeywords: [...(entry.contextKeywords ?? [])]
		}));
	}

	private createRelatedInfoButton(container: HTMLElement): void {
		this.metaInfoBtn = container.createEl('button', { cls: 'mod-info' });
		this.updateRelatedInfoButton();
		this.metaInfoBtn.addEventListener('click', () => {
			const modal = new PostProcessingModal(this.app, '', this.settings, (metaInfo) => {
				this.metaInfo = metaInfo;
				this.updateRelatedInfoButton();
			}, this.metaInfo?.rawContent);
			modal.open();
		});
	}

	private updateRelatedInfoButton(): void {
		if (!this.metaInfoBtn) {
			return;
		}
		this.metaInfoBtn.classList.toggle('ait-hidden', !this.settings.postProcessingEnabled);
		const timestamps = getTranscriptionModelProfile(this.settings.model).capabilities.timestamps;
		this.metaInfoBtn.disabled = timestamps;
		if (timestamps) {
			this.metaInfo = null;
			this.metaInfoBtn.setText(t('modal.transcription.timestampsNoEditing'));
			this.metaInfoBtn.classList.remove('has-info');
			return;
		}
		const enabled = this.metaInfo?.enablePostProcessing === true;
		this.metaInfoBtn.setText(t(enabled ? 'modal.transcription.metaInfoButtonFilled' : 'modal.transcription.metaInfoButton'));
		this.metaInfoBtn.classList.toggle('has-info', enabled);
	}


	private async createTimeRangeControls(loadGeneration: number) {
		const headerEl = this.timeRangeEl.createDiv();
		headerEl.createEl('h4', { text: t('audioRange.title') });

		// Metadata remains available even when waveform decoding fails.
		const controller = new AbortController();
		this.metadataAbortController?.abort();
		this.metadataAbortController = controller;
		try {
			const duration = await readMediaDuration(this.app.vault.getResourcePath(this.audioFile), controller.signal);
			if (!this.isTimeRangeLoadCurrent(loadGeneration)) {
				return;
			}
			this.audioDuration = duration;
		} catch (error) {
			this.logger.debug('Media metadata unavailable; trying audio preview', error);
		} finally {
			if (this.metadataAbortController === controller) {
				this.metadataAbortController = null;
			}
		}
		if (!this.isTimeRangeLoadCurrent(loadGeneration)) {
			return;
		}

		const waveformContainer = this.timeRangeEl.createDiv({ cls: 'waveform-container' });
		const hasMetadata = this.audioDuration > 0;
		if (hasMetadata) {
			this.renderTimeFields(headerEl);
		}
		if (this.audioFile.stat.size <= CLIENT_MEDIA_BUDGET.maxEncodedBytes
			&& this.audioDuration <= CLIENT_MEDIA_BUDGET.maxDurationSeconds) {
			await this.loadWaveform(loadGeneration, waveformContainer);
		}
		if (!hasMetadata && this.isTimeRangeLoadCurrent(loadGeneration)) {
			this.renderTimeFields(headerEl);
		}
	}

	private async loadWaveform(loadGeneration: number, waveformContainer: HTMLElement) {
		try {
			this.logger.trace('Reading audio file for waveform', { audioFile: this.audioFile.name });
			let audioBuffer = await this.app.vault.readBinary(this.audioFile);
			if (!this.isTimeRangeLoadCurrent(loadGeneration)) {
				return;
			}
			if (audioBuffer.byteLength > CLIENT_MEDIA_BUDGET.maxEncodedBytes) {
				return;
			}
			const extension = this.audioFile.extension.toLowerCase();
			if (FileTypeUtils.isVideoFile(extension) || extension === 'm4a' || extension === 'ogg') {
				// Decode the audio track for preview. Retain only the size and format
				// for estimates; the controller always verifies the file again.
				const prepared = prepareUploadSource(audioBuffer, extension);
				if (prepared.audioOnly) {
					audioBuffer = prepared.data;
				}
				this.uploadEstimate = {
					extension: prepared.extension,
					audioOnly: prepared.audioOnly,
					fileSizeBytes: audioBuffer.byteLength
				};
				if (this.audioDuration) {
					void this.displayCostEstimate();
				}
			}
			const wave = extension === 'wav' ? pcmWaveInfo(audioBuffer) : undefined;
			if (wave?.bits === 16) {
				// Read the first PCM channel directly, without allocating a second decoded recording.
				const view = new DataView(audioBuffer);
				const stride = Math.ceil(wave.frames / 1_000_000);
				const samples = new Float32Array(Math.ceil(wave.frames / stride));
				for (let i = 0; i < samples.length; i++) {
					samples[i] = view.getInt16(wave.dataOffset + i * stride * wave.channels * 2, true) / 32768;
				}
				this.attachWaveform(waveformContainer, samples, wave.duration);
				return;
			}
			const modalAudioContext = new AudioContext({ sampleRate: WAVEFORM_PREVIEW_SAMPLE_RATE });
			this.modalAudioContext = modalAudioContext;
			try {
				const decodedAudio = await modalAudioContext.decodeAudioData(audioBuffer);
				if (this.isTimeRangeLoadCurrent(loadGeneration)) {
					this.attachWaveform(waveformContainer, decodedAudio.getChannelData(0), decodedAudio.duration);
				}
			} finally {
				try {
					if (modalAudioContext.state !== 'closed') {
						await modalAudioContext.close();
					}
				} catch (closeError) {
					this.logger.warn('Failed to close waveform AudioContext', closeError);
				} finally {
					if (this.modalAudioContext === modalAudioContext) {
						this.modalAudioContext = null;
					}
				}
			}
		} catch (error) {
			if (!this.isTimeRangeLoadCurrent(loadGeneration)) {
				return;
			}
			this.logger.debug('Waveform preview unavailable', error);
		}
	}

	private attachWaveform(container: HTMLElement, data: Float32Array, duration: number) {
		if (!this.audioDuration) {
			this.audioDuration = duration;
		}
		const width = Math.min((this.contentEl.offsetWidth || 600) - 40, 560);
		this.waveformSelector = new AudioWaveformSelector(container, width, 100);
		this.waveformSelector.loadSamples(data, this.audioDuration);
		this.waveformSelector.setTimeRange(this.rangeStart, this.rangeEnd ?? this.audioDuration);
		this.waveformSelector.setSelectionActive(this.enableTimeRange);
		this.waveformSelector.setOnRangeChange((start, end) => {
			this.rangeStart = start;
			this.rangeEnd = end;
			this.writeTimeFields(true);
			this.writeTimeFields(false);

			this.enableTimeRange = true;
			const checkbox = this.timeRangeEl.querySelector<HTMLInputElement>('.ait-enable-time-range');
			if (checkbox) {
				checkbox.checked = true;
			}
			this.updateTimeRangeControls();
			void this.displayCostEstimate();
		});
	}

	private renderTimeFields(headerEl: HTMLElement) {
		headerEl.createEl('p', {
			text: this.audioDuration > 0
				? `${t('audioRange.audioDuration')}: ${this.formatTime(this.audioDuration)}`
				: t('modal.transcription.duration', { duration: 'Unknown' }),
			cls: 'audio-duration'
		});
		void this.displayCostEstimate();

		// Enable checkbox
		const checkboxContainer = this.timeRangeEl.createDiv({ cls: 'ait-time-range-checkbox-container' });
		const checkboxLabel = checkboxContainer.createEl('label', { cls: 'checkbox-label' });
		const enableCheckbox = checkboxLabel.createEl('input', {
			type: 'checkbox',
			cls: 'ait-enable-time-range'
		});
		checkboxLabel.createSpan({ text: t('audioRange.enableSelection') });

		enableCheckbox.addEventListener('change', (e) => {
			this.enableTimeRange = (e.target as HTMLInputElement).checked;
			this.updateTimeRangeControls();
			// Update cost estimate when range is enabled/disabled
			void this.displayCostEstimate();
		});

		// Time inputs with separate fields for better UX
		const timeContainer = this.timeRangeEl.createDiv({ cls: 'ait-time-range-controls' });

		// Start time inputs
		const startContainer = timeContainer.createDiv({ cls: 'ait-time-input-group' });
		startContainer.createEl('label', { text: t('modal.transcription.startTime') + ':' });

		const startInputs = startContainer.createDiv({ cls: 'ait-time-inputs' });
		this.startHourInput = this.createTimeInput(startInputs, 'H', 2, true);
		startInputs.createSpan({ text: ':', cls: 'ait-time-separator' });
		this.startMinInput = this.createTimeInput(startInputs, 'M', 2);
		startInputs.createSpan({ text: ':', cls: 'ait-time-separator' });
		this.startSecInput = this.createTimeInput(startInputs, 'S', 2);

		// End time inputs
		const endContainer = timeContainer.createDiv({ cls: 'ait-time-input-group' });
		endContainer.createEl('label', { text: t('modal.transcription.endTime') + ':' });

		const endInputs = endContainer.createDiv({ cls: 'ait-time-inputs' });
		this.endHourInput = this.createTimeInput(endInputs, 'H', 2, true);
		endInputs.createSpan({ text: ':', cls: 'ait-time-separator' });
		this.endMinInput = this.createTimeInput(endInputs, 'M', 2);
		endInputs.createSpan({ text: ':', cls: 'ait-time-separator' });
		this.endSecInput = this.createTimeInput(endInputs, 'S', 2);

		this.rangeStart = 0;
		this.rangeEnd = this.audioDuration > 0 ? this.audioDuration : undefined;
		this.writeTimeFields(true);
		this.writeTimeFields(false);
		this.updateTimeRangeControls();
	}

	private createTimeInput(container: HTMLElement, placeholder: string, maxLength: number, optional = false): HTMLInputElement {
		const input = container.createEl('input', {
			type: 'text',
			cls: 'ait-time-field',
			placeholder: optional ? '' : placeholder,
			attr: {
				'maxlength': maxLength.toString(),
				'autocomplete': 'off',
				'inputmode': 'numeric',
				'pattern': '[0-9]*'
			}
		});

		// Handle input to allow only numbers (both half-width and full-width)
		input.addEventListener('input', (e) => {
			const target = e.target as HTMLInputElement;
			// Convert full-width to half-width
			let value = target.value.replace(/[０-９]/g, (char) => String.fromCharCode(char.charCodeAt(0) - 0xFEE0));
			// Remove non-digits
			value = value.replace(/[^0-9]/g, '');
			target.value = value;

			this.updateTimeFromFields(target);

			// Automatically enable time range when user edits fields
			if (!this.enableTimeRange) {
				this.enableTimeRange = true;
				const checkbox = this.timeRangeEl.querySelector<HTMLInputElement>('.ait-enable-time-range');
				if (checkbox) {
					checkbox.checked = true;
				}
				this.updateTimeRangeControls();
			}

			// Auto-advance to next field when maxLength reached
			if (shouldAutoAdvanceTimeInput(e, value.length, maxLength)) {
				const nextInput = this.getNextTimeInput(target);
				if (nextInput) {
					nextInput.focus();
					nextInput.select();
				}
			}
		});

		// Handle key navigation
		input.addEventListener('keydown', (e) => {
			if (e.key === 'Enter' || e.key === 'Tab' && !e.shiftKey) {
				e.preventDefault();
				const nextInput = this.getNextTimeInput(e.target as HTMLInputElement);
				if (nextInput) {
					nextInput.focus();
					nextInput.select();
				} else {
					// Focus transcribe button
					this.transcribeBtn?.buttonEl.focus();
				}
			} else if (e.key === 'Tab' && e.shiftKey) {
				const prevInput = this.getPrevTimeInput(e.target as HTMLInputElement);
				if (prevInput) {
					e.preventDefault();
					prevInput.focus();
					prevInput.select();
				}
			}
		});

		// Show carried values such as 75 seconds as 1:15 once editing leaves the group
		input.addEventListener('blur', (e) => {
			const isStart = this.getTimeFields(true).includes(input);
			if (!this.getTimeFields(isStart).some(field => field === e.relatedTarget)) {
				this.writeTimeFields(isStart);
			}
		});

		// Select all on focus
		input.addEventListener('focus', (e) => {
			(e.target as HTMLInputElement).select();
		});

		return input;
	}

		private getNextTimeInput(current: HTMLInputElement): HTMLInputElement | null {
			const inputs = [
				this.startHourInput, this.startMinInput, this.startSecInput,
				this.endHourInput, this.endMinInput, this.endSecInput
			];
			const currentIndex = inputs.indexOf(current);
			if (currentIndex >= 0 && currentIndex < inputs.length - 1) {
				return inputs[currentIndex + 1] ?? null;
			}
			return null;
		}

		private getPrevTimeInput(current: HTMLInputElement): HTMLInputElement | null {
		const inputs = [
			this.startHourInput, this.startMinInput, this.startSecInput,
			this.endHourInput, this.endMinInput, this.endSecInput
			];
			const currentIndex = inputs.indexOf(current);
			if (currentIndex > 0) {
				return inputs[currentIndex - 1] ?? null;
			}
			return null;
		}

	private getTimeFields(isStart: boolean): HTMLInputElement[] {
		return isStart
			? [this.startHourInput, this.startMinInput, this.startSecInput]
			: [this.endHourInput, this.endMinInput, this.endSecInput];
	}

	/** Show the stored time without parsing it back, so an unedited end keeps its fraction. */
	private writeTimeFields(isStart: boolean): void {
		const time = isStart ? this.rangeStart : this.rangeEnd;
		const values = time === undefined
			? []
			: [Math.floor(time / 3600), Math.floor((time % 3600) / 60), Math.floor(time % 60)];
		this.getTimeFields(isStart).forEach((input, index) => {
			input.value = values[index]?.toString() ?? '';
		});
	}

	private updateTimeFromFields(edited: HTMLInputElement): void {
		const isStart = this.getTimeFields(true).includes(edited);
		const fields = this.getTimeFields(isStart);
		const [hours, minutes, seconds] = fields.map(input => Number(input.value) || 0);
		const value = (hours ?? 0) * 3600 + (minutes ?? 0) * 60 + (seconds ?? 0);
		if (isStart) {
			this.rangeStart = value;
		} else if (fields.every(input => input.value === '')) {
			// A blank end means the end of the media.
			this.rangeEnd = this.audioDuration > 0 ? this.audioDuration : undefined;
		} else {
			this.rangeEnd = value;
		}
		void this.displayCostEstimate();
		this.waveformSelector?.setTimeRange(this.rangeStart, this.rangeEnd ?? this.audioDuration);
	}

	private updateTimeRangeControls() {
		this.waveformSelector?.setSelectionActive(this.enableTimeRange);
		const timeInputs = this.timeRangeEl.querySelectorAll('.ait-time-field');
		timeInputs.forEach(input => {
			(input as HTMLInputElement).disabled = !this.enableTimeRange;
			if (this.enableTimeRange) {
				(input as HTMLElement).classList.remove('ait-opacity-50');
				(input as HTMLElement).classList.add('ait-opacity-100');
			} else {
				(input as HTMLElement).classList.remove('ait-opacity-100');
				(input as HTMLElement).classList.add('ait-opacity-50');
			}
		});
	}

	private formatTime(seconds: number): string {
		const hours = Math.floor(seconds / 3600);
		const mins = Math.floor((seconds % 3600) / 60);
		const secs = Math.floor(seconds % 60);

		if (hours > 0) {
			return `${hours}:${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
		} else {
			return `${mins}:${secs.toString().padStart(2, '0')}`;
		}
	}

	private formatFileSize(bytes: number): string {
		if (bytes === 0) {
			return t('common.fileSize.zero');
		}
		const units = [
			t('common.fileSize.units.bytes'),
			t('common.fileSize.units.kb'),
			t('common.fileSize.units.mb'),
			t('common.fileSize.units.gb')
		];
			const index = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
			const value = Math.round((bytes / Math.pow(1024, index)) * 100) / 100;
			const unit = units[index] ?? t('common.fileSize.units.bytes');
			return `${value} ${unit}`;
		}

	/**
	 * Get display name for a specific model
	 */
	private getModelDisplayName(model: string): string {
		const profile = getTranscriptionModelProfile(model);
		return t(profile.ui.providerKey);
	}

	private formatUnknownError(error: unknown): string {
		if (error instanceof Error) {
			return error.message;
		}
		if (typeof error === 'string') {
			return error;
		}
			try {
				const serialized = JSON.stringify(error);
				return serialized;
			} catch {
				return 'Unknown error';
			}
		}

	/**
	 * Get localized timestamp
	 */
	private getLocalTimestamp(): string {
		const userLocale = getLanguage();
		return new Date().toLocaleString(userLocale || 'en');
	}

	private getLocalFilenameTimestamp(date = new Date()): string {
		const pad = (value: number) => value.toString().padStart(2, '0');
		const year = date.getFullYear();
		const month = pad(date.getMonth() + 1);
		const day = pad(date.getDate());
		const hours = pad(date.getHours());
		const minutes = pad(date.getMinutes());
		const seconds = pad(date.getSeconds());
		return `${year}-${month}-${day}-${hours}-${minutes}-${seconds}`;
	}

	private async loadTimeRangeControls(loadingEl: HTMLElement) {
		const loadGeneration = ++this.timeRangeLoadGeneration;
		try {
			await this.createTimeRangeControls(loadGeneration);
			if (!this.isTimeRangeLoadCurrent(loadGeneration)) {
				return;
			}
			loadingEl.remove();
			this.timeRangeEl.classList.remove('ait-min-height-280');
			this.timeRangeEl.classList.add('ait-min-height-auto'); // Remove min-height after loaded
		} catch (error) {
			this.logger.warn('Failed to create time range controls', error);
			loadingEl.setText(t('errors.audioLoad'));
		}
	}

	private isTimeRangeLoadCurrent(loadGeneration: number): boolean {
		return loadGeneration === this.timeRangeLoadGeneration;
	}

	override onClose() {
		this.timeRangeLoadGeneration++;
		this.metadataAbortController?.abort();
		this.metadataAbortController = null;
		const { contentEl } = this;
		contentEl.empty();

		if (this.isTranscribing && !this.processInBackground) {
			void this.transcriber.cancelTranscription();
		}

		// Clean up waveform selector
		if (this.waveformSelector) {
			this.waveformSelector.destroy();
			this.waveformSelector = null;
		}
		// Clean up audio context if still open
		if (this.modalAudioContext && this.modalAudioContext.state !== 'closed') {
			const closePromise = this.modalAudioContext.close();
			closePromise.catch(error => {
				this.logger.error('Failed to close AudioContext on modal close', error);
			});
			this.modalAudioContext = null;
		}
		// Release wake lock if still held
		this.releaseWakeLock();
		if (!this.isTranscribing) {
			void this.cleanupTemporarySession();
		}
	}
}

class TranscriptionRecoveryModal extends Modal {
	private readonly transcriptionContent: string;
	private readonly targetFilePath: string;
	private readonly failureMessage: string;
	private recoveryTextEl!: HTMLTextAreaElement;

	constructor(app: App, transcriptionContent: string, targetFilePath: string, failureMessage: string) {
		super(app);
		this.transcriptionContent = transcriptionContent;
		this.targetFilePath = targetFilePath;
		this.failureMessage = failureMessage;
	}

	override onOpen(): void {
		const { contentEl } = this;
		contentEl.empty();
		this.modalEl.addClass('ai-transcriber-modal');
		contentEl.addClass('transcription-meta-modal');

		this.setTitle(t('modal.transcription.manualRecoveryTitle'));
		contentEl.createEl('p', {
			text: t('modal.transcription.manualRecoveryDescription'),
			cls: 'setting-item-description'
		});
		contentEl.createEl('p', {
			text: t('modal.transcription.manualRecoveryTarget', { path: this.targetFilePath }),
			cls: 'setting-item-description'
		});
		contentEl.createEl('p', {
			text: t('modal.transcription.manualRecoveryError', { error: this.failureMessage }),
			cls: 'setting-item-description'
		});

		this.recoveryTextEl = contentEl.createEl('textarea', {
			cls: 'ait-meta-input-textarea',
			attr: {
				readonly: 'true',
				rows: '16',
				spellcheck: 'false'
			}
		});
		this.recoveryTextEl.value = this.transcriptionContent;

		const buttonContainer = contentEl.createDiv({ cls: 'ai-transcriber-modal-buttons' });
		new ButtonComponent(buttonContainer)
			.setButtonText(t('modal.transcription.manualRecoverySelectText'))
			.onClick(() => {
				this.recoveryTextEl.focus();
				this.recoveryTextEl.select();
			});
		new ButtonComponent(buttonContainer)
			.setButtonText(t('modal.button.ok'))
			.setCta()
			.onClick(() => this.close());
	}
}
