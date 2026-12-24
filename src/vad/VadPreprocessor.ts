import { Notice } from 'obsidian';

import { AUDIO_CONSTANTS } from '../config/constants';
import { getTranscriptionConfig } from '../config/ModelProcessingConfig';
import { AudioDecodingError } from '../core/audio/AudioPreparationError';
import { MediaWorkBudgetError } from '../core/audio/MediaWorkBudget';
import { isAbortError } from '../core/utils/CooperativeTask';
import { t } from '../i18n';
import { Logger } from '../utils/Logger';

import { WebRTCVADProcessor } from './processors/WebrtcVadProcessor';
import { speechTimeline, type SourceTime } from './SpeechTimeline';
import { AudioConverter } from './utils/AudioConverter';

import type {
	VADConfig,
	VADProcessor,
	VADResult
} from './VadTypes';
import type { ProcessedAudio } from '../core/audio/AudioTypes';
import type { App, TFile } from 'obsidian';

export interface VADProcessOptions {
	sourceBuffer?: ArrayBuffer;
	onTimeline?: (map: SourceTime) => void;
	/** Return the source buffer with PCM delivered separately instead of rendering an intermediate WAV. */
	reusePcm?: boolean;
	/** Retain the original compressed recording when VAD kept the entire source. */
	preserveUnchanged?: boolean;
	/** The selected range is already applied, and onTimeline uses the same clock. */
	onProcessedAudio?: (audio: ProcessedAudio) => void;
	signal?: AbortSignal;
}

export type VADFallbackMode = 'none' | 'disabled';

/**
 * VADプリプロセッサー
 * 音声ファイルから無音を除去するメインクラス
 */
export class VADPreprocessor {
	private processor: VADProcessor | null = null;
	private config: VADConfig;
	private audioConverter: AudioConverter;
	private logger: Logger;
	private fallbackMode: VADFallbackMode = 'none';
	private initialized = false;

	constructor(
		private app: App,
		config: Partial<VADConfig> = {}
	) {
		// model-processing.configからデフォルト設定を取得
		const defaultConfig = getTranscriptionConfig().vad;
		const baseConfig: VADConfig = {
			enabled: false,
			processor: 'auto',
			sensitivity: defaultConfig.sensitivity,
			minSpeechDuration: defaultConfig.minSpeechDuration,
			maxSilenceDuration: defaultConfig.maxSilenceDuration,
			speechPadding: defaultConfig.speechPadding,
			debug: false
		};

		this.config = { ...baseConfig, ...config };
		this.audioConverter = new AudioConverter();
		this.logger = Logger.getLogger('VADPreprocessor');
		this.logger.debug('VADPreprocessor initialized', {
			enabled: this.config.enabled,
			processor: this.config.processor,
			sensitivity: this.config.sensitivity,
			minSpeechDuration: this.config.minSpeechDuration,
			maxSilenceDuration: this.config.maxSilenceDuration
		});
	}

	/**
   * Get the current VAD processor instance
   */
	getProcessor(): VADProcessor | null {
		return this.processor;
	}

	getFallbackMode(): VADFallbackMode {
		return this.fallbackMode;
	}
	private isDisabledFallback(): boolean {
		return this.fallbackMode === 'disabled';
	}

	/**
   * VADプリプロセッサーを初期化
   */
	async initialize(): Promise<void> {
		if (this.initialized && (this.processor !== null || this.isDisabledFallback())) {
			this.logger.debug('VAD preprocessor already initialized', {
				fallbackMode: this.fallbackMode
			});
			return;
		}

		this.logger.debug('Initializing VAD preprocessor');

		this.fallbackMode = 'none';

		try {
			// プロセッサーの選択と初期化
			this.processor = await this.createProcessor();

			if (this.processor) {
				this.logger.info('VAD processor initialized successfully', {
					processorType: this.processor.constructor.name
				});
			} else if (this.isDisabledFallback()) {
				this.logger.warn('Local VAD unavailable. Continuing without silence removal.');
				new Notice(t('notices.vadDisabledFallback'), 5000);
				this.config.enabled = false;
			} else {
				if (this.config.enabled) {
					this.logger.error('VAD is enabled but processor is null');
					throw new Error(t('notices.vadInitError'));
				}
				this.logger.debug('VAD is disabled, skipping processor initialization');
			}
		} catch (error) {
			this.logger.error('Failed to initialize VAD preprocessor', error);
			if (!this.isDisabledFallback()) {
				this.processor = null;

				// VADが有効なのに初期化に失敗した場合は、エラーを再スロー
				if (this.config.enabled) {
					throw error;
				}
			}
		} finally {
			this.initialized = true;
		}
	}

	/**
   * 音声ファイルを処理して無音を除去
   * @param audioFile - 処理する音声ファイル
   * @param startTime - 開始時間（秒）、nullの場合は全体
   * @param endTime - 終了時間（秒）、nullの場合は全体
   */
	async processFile(
		audioFile: TFile,
		rangeStart?: number | null,
		rangeEnd?: number | null,
		options: VADProcessOptions = {}
	): Promise<ArrayBuffer> {
		const processingStartTime = performance.now();
		const hasRequestedRange = rangeStart !== null && rangeStart !== undefined
			|| rangeEnd !== null && rangeEnd !== undefined;
		this.logger.debug('Processing audio file with VAD', {
			fileName: audioFile.name,
			rangeStart,
			rangeEnd,
			enabled: this.config.enabled,
			fallbackMode: this.fallbackMode
		});

		let audioBuffer: ArrayBuffer | null = null;

		try {
			audioBuffer = options.sourceBuffer ?? await this.app.vault.readBinary(audioFile);
			if (options.signal?.aborted) {
				throw new DOMException('VAD processing was cancelled', 'AbortError');
			}

				let useDisabledFallback = this.isDisabledFallback();

				// プロセッサーが未初期化の場合、初期化を試みる
				if (this.config.enabled && this.getProcessor() === null && !useDisabledFallback) {
					await this.initialize();
					useDisabledFallback = this.isDisabledFallback();

					// 初期化が失敗した場合は、エラーをスロー
					const processorAfterInit = this.getProcessor();
					if (processorAfterInit === null && !useDisabledFallback) {
						this.logger.error('Failed to initialize VAD processor');
						throw new Error(t('notices.vadInitError'));
					}
				}
				if (useDisabledFallback && !hasRequestedRange) {
					this.logger.info('Local VAD unavailable, returning the original audio without silence removal');
					return audioBuffer;
				}

			// オーディオデータをデコード
			this.logger.debug('Decoding audio file');
			const decodedAudio = await this.audioConverter.decodeAudioFile(
				audioBuffer,
				audioFile.extension,
				{
					...(options.signal ? { signal: options.signal } : {}),
					...(rangeStart !== null && rangeStart !== undefined ? { rangeStart } : {}),
					...(rangeEnd !== null && rangeEnd !== undefined ? { rangeEnd } : {}),
					targetSampleRate: AUDIO_CONSTANTS.SAMPLE_RATE
				}
			);
			const { audioData, sampleRate } = decodedAudio;
			this.logger.debug('Audio decoded', {
				sampleRate,
				duration: `${(audioData.length / sampleRate).toFixed(2)}s`,
				samples: audioData.length
			});

			// 時間範囲が指定されている場合は、効率的に処理
			const processedAudioData = audioData;
			const actualRangeStart = decodedAudio.rangeStart;
			const actualRangeEnd = decodedAudio.rangeEnd;
			const rangeApplied = decodedAudio.rangeApplied;

			// ローカルVADが利用可能な場合はそのまま実行
			if (this.processor) {
				this.logger.debug('Starting VAD processing', {
					audioLength: processedAudioData.length,
					duration: `${(processedAudioData.length / sampleRate).toFixed(2)}s`
				});

				const result = await this.processor.processAudio(processedAudioData, sampleRate, options.signal);

				// 統計情報をログ（範囲情報を含む）
				this.logStatistics(result, performance.now() - processingStartTime, actualRangeStart, actualRangeEnd);

				if (options.preserveUnchanged && !hasRequestedRange && result.processedAudio === audioData) {
					return audioBuffer;
				}
				const output = options.reusePcm && options.onProcessedAudio
					? audioBuffer
					: await this.audioConverter.encodeToWAV(result.processedAudio, sampleRate, options.signal);

				const totalTime = performance.now() - processingStartTime;
				this.logger.info('VAD processing completed', {
					originalDuration: `${(audioData.length / sampleRate).toFixed(2)}s`,
					processedDuration: `${(result.processedAudio.length / sampleRate).toFixed(2)}s`,
					totalTime: `${totalTime.toFixed(2)}ms`,
					speechSegments: result.segments.length
				});

				options.onTimeline?.(speechTimeline(result.segments, sampleRate, audioData.length, actualRangeStart));
				options.onProcessedAudio?.(this.toProcessedAudio(result.processedAudio, sampleRate));
				return output;
			}

			// ローカルVADが利用できない場合のフォールバック処理
			this.logger.info('Local VAD unavailable, using fallback audio path', {
				useDisabledFallback,
				rangeApplied
			});

			// 範囲が適用されている場合は結果をWAVにエンコードして返す
			if (rangeApplied) {
				this.logger.debug('Encoding trimmed audio to WAV for fallback path');
				const trimmedWav = options.reusePcm && options.onProcessedAudio
					? audioBuffer
					: await this.audioConverter.encodeToWAV(processedAudioData, sampleRate, options.signal);
				options.onProcessedAudio?.(this.toProcessedAudio(processedAudioData, sampleRate));
				return trimmedWav;
			}

			// それ以外の場合は元のバッファを返す
			return audioBuffer;
		} catch (error) {
			if (isAbortError(error, options.signal)) {
				throw error;
			}
			if (error instanceof MediaWorkBudgetError || error instanceof AudioDecodingError) {
				throw error;
			}
			this.logger.error('Error processing file with VAD', error);

			// VADが有効化されているのにエラーが発生した場合は、エラーを再スロー
			if (this.config.enabled && !this.isDisabledFallback()) {
				throw new Error(t('notices.vadProcessingError', { error: error instanceof Error ? error.message : 'Unknown error' }));
			}
			if (hasRequestedRange) {
				throw error;
			}

			// フォールバック時は元のバッファを返す
			return audioBuffer ?? new ArrayBuffer(0);
		}
	}

	private toProcessedAudio(pcmData: Float32Array, sampleRate: number): ProcessedAudio {
		return { pcmData, sampleRate, duration: pcmData.length / sampleRate, channels: 1 };
	}

	/**
   * 設定を更新
   */
	updateConfig(config: Partial<VADConfig>): void {
		this.config = { ...this.config, ...config };
		this.logger.debug('VAD config updated', {
			changed: Object.keys(config),
			newConfig: this.config
		});
	}

	/**
   * クリーンアップ
   */
	async cleanup(): Promise<void> {
		const processor = this.processor;
		this.processor = null;
		if (processor) {
			try {
				await processor.cleanup();
			} catch (error) {
				this.logger.warn('Failed to clean up VAD processor', error);
			}
		}
		this.initialized = false;
		this.fallbackMode = 'none';

		// AudioConverterのクリーンアップ
		await this.audioConverter.cleanup();
	}

	/**
   * プロセッサーを作成
   */
	private async createProcessor(): Promise<VADProcessor | null> {
			// WebRTC VADを最優先（高精度、軽量、実績あり）
			try {
				const webrtcProcessor = new WebRTCVADProcessor(this.app, this.config);
				await webrtcProcessor.initialize();

				if (webrtcProcessor.isAvailable()) {
					return webrtcProcessor;
				}
			} catch (error) {
				this.logger.warn('Failed to initialize WebRTC VAD', error);
				this.fallbackMode = 'disabled';
				return null;
			}

		this.logger.warn('WebRTC VAD initialized without becoming available');
		this.fallbackMode = 'disabled';
		return null;
	}

	/**
   * 統計情報をログ
   */
	private logStatistics(result: VADResult, totalTimeMs: number, rangeStart?: number, rangeEnd?: number): void {
		const stats = result.statistics;

		const logData: Record<string, string | number> = {
			totalSegments: stats.totalSegments,
			speechRatio: `${(stats.speechRatio * 100).toFixed(1)}%`,
			processingTime: `${totalTimeMs.toFixed(2)}ms`
		};

		// 範囲情報を表示
		if (rangeStart !== undefined && rangeEnd !== undefined) {
			logData['range'] = `${rangeStart}s - ${rangeEnd}s`;
		}

		this.logger.debug('VAD Statistics', logData);
	}
}
