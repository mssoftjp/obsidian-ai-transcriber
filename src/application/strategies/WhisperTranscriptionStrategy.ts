/**
 * Whisper-specific transcription strategy
 * Implements parallel processing with timestamp-based merging
 */

import { getModelConfig } from '../../config/ModelProcessingConfig';
import { getTranscriptionModelProfile } from '../../config/TranscriptionModelProfiles';
import { ConsecutiveBlockRepeatCleaner } from '../../core/transcription/cleaners';
import { TranscriptionMerger } from '../../core/transcription/TranscriptionMerger';
import { TranscriptionStrategy } from '../../core/transcription/TranscriptionStrategy';
import { t } from '../../i18n';
import { Logger } from '../../utils/Logger';

import type { AudioChunk } from '../../core/audio/AudioTypes';
import type { TranscriptionService } from '../../core/transcription/TranscriptionService';
import type { TranscriptionResult, TranscriptionOptions, TranscriptionProgress } from '../../core/transcription/TranscriptionTypes';


export class WhisperTranscriptionStrategy extends TranscriptionStrategy {
	readonly strategyName = 'Whisper Parallel Processing';
	readonly processingMode = 'parallel' as const;
	readonly maxConcurrency = 2; // Process 2 chunks in parallel

	private merger: TranscriptionMerger;
	private rateLimitDelay: number;
	private workflowLanguage: string = 'auto';
	private readonly mergedRepeatCleaner = new ConsecutiveBlockRepeatCleaner({
		enabled: true,
		minBlockNormalizedChars: 80,
		maxUnitSentences: 20,
		allowSingleSentence: true
	});

	constructor(
		transcriptionService: TranscriptionService,
		onProgress?: (progress: TranscriptionProgress) => void,
		sourceTime?: (time: number, edge: 'start' | 'end') => number
	) {
		super(transcriptionService, onProgress);
		// Pass model name to merger for model-specific merge config
		this.merger = new TranscriptionMerger(transcriptionService.modelId, sourceTime);
		this.logger = Logger.getLogger('WhisperTranscriptionStrategy');

		// Get rate limit delay from config based on model
		const config = getModelConfig(transcriptionService.modelId);
		this.rateLimitDelay = config.rateLimitDelayMs;
	}

	/**
	 * Process chunks in parallel batches
	 */
	async processChunks(
		chunks: AudioChunk[],
		options: TranscriptionOptions
	): Promise<TranscriptionResult[]> {
		this.workflowLanguage = options.language;

		const results: TranscriptionResult[] = [];
		const startTime = Date.now();

		// Process in batches to respect rate limits
		for (let i = 0; i < chunks.length; i += this.maxConcurrency) {
			try {
				// Check for cancellation
				this.checkAborted();

				const batch = chunks.slice(i, i + this.maxConcurrency);
				const batchNumber = Math.floor(i / this.maxConcurrency) + 1;
				const totalBatches = Math.ceil(chunks.length / this.maxConcurrency);

				// Report batch progress
				this.reportProgress({
					currentChunk: i,
					totalChunks: chunks.length,
					percentage: (i / chunks.length) * 90, // Reserve 10% for merging
					operation: `Processing batch ${batchNumber}/${totalBatches} (${batch.length} chunks)`,
					estimatedTimeRemaining: this.calculateTimeRemaining(i, chunks.length, startTime),
					cancellable: true
				});

				// Process batch in parallel
				const batchPromises = batch.map((chunk) => {
					return this.processSingleChunk(chunk, options);
				});

				const batchResults = await Promise.all(batchPromises);
				results.push(...batchResults);
				this.reportProgress({
					currentChunk: results.length,
					totalChunks: chunks.length,
					percentage: (results.length / chunks.length) * 90,
					operation: t('modal.transcription.processing'),
					estimatedTimeRemaining: this.calculateTimeRemaining(results.length, chunks.length, startTime),
					cancellable: true
				});

				// Apply rate limiting between batches
				if (i + this.maxConcurrency < chunks.length) {
					await this.delay(this.rateLimitDelay);
				}
			} catch (error) {
				// If cancelled or aborted, return current results
				if (error instanceof Error && (error.message.includes('cancelled') || error.message.includes('aborted'))) {
					break; // Exit the loop but keep the results we have
				}
				// For other errors, log and continue with next batch
				this.logger.error(`Failed to process batch starting at chunk ${i + 1}:`, error);
				// Add failed results for this batch
				const batch = chunks.slice(i, i + this.maxConcurrency);
				const errorMessage = error instanceof Error ? error.message : t('errors.general');
				batch.forEach((chunk, idx) => {
					results.push({
						id: chunk.id,
						text: t('modal.transcription.chunkFailure', { index: (i + idx + 1).toString(), error: errorMessage }),
						startTime: chunk.startTime,
						endTime: chunk.endTime,
						success: false,
						error: errorMessage
					});
				});
			}
		}

		return results;
	}


	/**
	 * Merge results using timestamp-based algorithm
	 */
	async mergeResults(results: TranscriptionResult[]): Promise<string> {
		const { valid, failed } = this.filterResults(results);

		if (valid.length === 0 && failed.length === 0) {
			return '';
		}

		// Log statistics
		if (failed.length > 0) {
			const failedIds = failed.map(chunk => chunk.id).join(', ');
			this.logger.warn(`Whisper merge encountered failed chunks: ${failedIds}`);
		} else {
			this.logger.debug('All Whisper chunks processed successfully before merging');
		}

		// If no valid results but we have failed results, return error information
		if (valid.length === 0) {
			const errorInfo = failed.map(f =>
				t('modal.transcription.chunkFailureSummary', {
					id: (f.id + 1).toString(),
					error: f.error || t('errors.general')
				})
			).join('\n');
			const failedChunks = failed.map(f => f.id + 1).join(', ') || failed.length.toString();
			const notice = t('modal.transcription.partialFailedChunks', { chunks: failedChunks });
			return `${notice}\n${errorInfo}`;
		}

		let mergedText: string;
		const isTimestampModel = getTranscriptionModelProfile(
			this.transcriptionService.modelId
		).capabilities.timestamps;
		if (isTimestampModel) {
			mergedText = this.merger.mergeWithTimestampsFormatted(results, {
				includeFailures: true,
				useTimestamps: true
			});
		} else {
			const mergeConfig = getModelConfig(this.transcriptionService.modelId).merging;
			// Legacy plain text can lack segments. Do not discard text on timing alone.
			mergedText = this.merger.mergeWithOverlapRemoval(results, {
				removeOverlaps: true,
				minMatchLength: mergeConfig.minMatchLength ?? 20,
				separator: '\n\n',
				includeFailures: true
			});
		}

		const repeatResult = this.mergedRepeatCleaner.clean(mergedText, this.workflowLanguage);
		if ((repeatResult.metadata?.patternsMatched?.length ?? 0) > 0) {
			mergedText = repeatResult.cleanedText;
		}
		mergedText = await this.postProcessMergedText(mergedText, results, this.workflowLanguage);

		// If we have partial results, prepend a notice
		if (failed.length > 0) {
			const failedChunks = failed.map(f => f.id + 1).join(', ') || failed.length.toString();
			const notice = t('modal.transcription.partialFailedChunks', { chunks: failedChunks });
			return `${notice}\n\n${mergedText}`;
		}

		return mergedText;
	}

	protected override collectSegments(results: TranscriptionResult[]) {
		return this.merger.mergeSegments(results);
	}

	/**
	 * Get optimal settings for Whisper
	 */
	getOptimalSettings(): {
		chunkDuration: number;
		overlapDuration: number;
		responseFormat: string;
		} {
		// Get chunk duration from model configuration instead of hardcoding
		const modelConfig = getModelConfig(this.transcriptionService.modelId);

		return {
			chunkDuration: modelConfig.chunkDurationSeconds,
			overlapDuration: modelConfig.vadChunking.overlapDurationSeconds,
			responseFormat: 'verbose_json' // For timestamps
		};
	}

	/**
	 * Estimate processing time for Whisper
	 */
	estimateProcessingTime(chunks: AudioChunk[]): number {
		// Whisper typically processes at ~10-20x realtime speed
		const totalDuration = chunks.reduce((sum, chunk) =>
			sum + (chunk.endTime - chunk.startTime), 0
		);

		const processingSpeed = 15; // 15x realtime (conservative estimate)
		const baseTime = totalDuration / processingSpeed;

		// Add overhead for batching and rate limiting
		const batches = Math.ceil(chunks.length / this.maxConcurrency);
		const rateLimitOverhead = (batches - 1) * (this.rateLimitDelay / 1000);

		return baseTime + rateLimitOverhead;
	}
}
