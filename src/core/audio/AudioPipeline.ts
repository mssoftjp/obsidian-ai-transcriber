/**
 * Audio processing pipeline orchestrator
 * Coordinates the flow from raw audio input to transcription-ready chunks
 */

import { AUDIO_CONSTANTS } from '../../config/constants';
import { Logger } from '../../utils/Logger';
import { throwIfAborted } from '../utils/CooperativeTask';

import { calculatePcmWavBytes } from './PcmWavEncoder';
import { encodePcmForTranscription } from './TranscriptionAudioEncoder';
import { fitsSingleLocalUpload, UPLOAD_LIMIT_BYTES } from './UploadPolicy';

import type { AudioProcessor } from './AudioProcessor';
import type { AudioInput, ProcessedAudio, AudioChunk, AudioProcessingConfig } from './AudioTypes';
import type { ChunkingService } from '../chunking/ChunkingService';
import type { ChunkStrategy } from '../chunking/ChunkingTypes';



export interface AudioPipelineConfig {
	model?: string;
	audioProcessor: AudioProcessor;
	chunkingService: ChunkingService;
	audioConfig: AudioProcessingConfig;
}

export class AudioPipeline {
	private audioProcessor: AudioProcessor;
	private chunkingService: ChunkingService;
	private config: AudioProcessingConfig;
	private readonly model: string;
	private logger: Logger;

	constructor(config: AudioPipelineConfig) {
		this.audioProcessor = config.audioProcessor;
		this.chunkingService = config.chunkingService;
		this.config = config.audioConfig;
		this.model = config.model ?? '';
		this.logger = Logger.getLogger('AudioPipeline');
		this.logger.debug('AudioPipeline initialized', {
			audioConfig: {
				sampleRate: config.audioConfig.sampleRate,
				channels: config.audioConfig.channels,
				format: config.audioConfig.format
			}
		});
	}

	/**
	 * Process audio from input to chunks ready for transcription
	 */
	async process(
		input: AudioInput,
		startTime?: number,
		endTime?: number,
		signal?: AbortSignal
	): Promise<{
		chunks: AudioChunk[];
		strategy: ChunkStrategy;
		processedAudio: ProcessedAudio;
	}> {
		throwIfAborted(signal);
		if (input.processedAudio && (startTime !== undefined || endTime !== undefined)) {
			// Silence removal can change the timeline. Only the original recording can be sliced.
			throw new RangeError('Cannot select a source range on preprocessed audio');
		}
		const startTimestamp = performance.now();
		this.logger.debug('Starting audio pipeline processing', {
			inputSize: input.data.byteLength,
			fileType: input.fileType,
			startTime,
			endTime
		});

		// Step 1: Process audio to standardized format
		this.logger.debug('Step 1: Processing audio to standardized format');
		const processedAudio = input.processedAudio ?? await this.audioProcessor.process(input, {
			...(startTime !== undefined ? { startTime } : {}),
			...(endTime !== undefined ? { endTime } : {}),
			...(signal ? { signal } : {})
		});

		throwIfAborted(signal);
		if (input.processedAudio) {
			const { pcmData, channels, sampleRate, duration } = processedAudio;
			if (channels !== AUDIO_CONSTANTS.CHANNELS || sampleRate !== this.config.targetSampleRate ||
				!Number.isSafeInteger(sampleRate) || sampleRate <= 0 ||
				!pcmData.length || !Number.isFinite(duration) || duration <= 0 ||
				Math.abs(duration * sampleRate - pcmData.length) > 1) {
				throw new RangeError('Invalid preprocessed mono PCM or duration');
			}
		}

		// Step 2: Calculate chunking strategy
		this.logger.debug('Step 2: Calculating chunking strategy');
		const duration = processedAudio.duration;
		const strategy: ChunkStrategy = fitsSingleLocalUpload(this.model, duration)
			&& calculatePcmWavBytes(processedAudio.pcmData.length) <= UPLOAD_LIMIT_BYTES
			? { needsChunking: false, totalChunks: 1, chunkCount: 1, chunkDuration: duration, overlapDuration: 0, totalDuration: duration }
			: this.chunkingService.calculateStrategy(processedAudio);
		this.logger.debug('Chunking strategy determined', {
			strategyType: strategy.type,
			needsChunking: strategy.needsChunking,
			chunkCount: strategy.chunkCount
		});

		// Step 3: Create chunks if needed
		this.logger.debug('Step 3: Creating chunks');
		let chunks: AudioChunk[];
		if (strategy.needsChunking) {
			this.logger.debug('Creating multiple chunks', { chunkCount: strategy.chunkCount });
			chunks = await this.chunkingService.createChunks(processedAudio, strategy, signal);
		} else {
			this.logger.debug('Creating single chunk (no chunking needed)');
			chunks = [await this.createSingleChunk(processedAudio, signal)];
		}

		throwIfAborted(signal);
		const processingTime = performance.now() - startTimestamp;
		this.logger.info('Audio pipeline processing completed', {
			chunksCreated: chunks.length,
			totalDuration: processedAudio.duration,
			processingTime: `${processingTime.toFixed(2)}ms`
		});

		return {
			chunks,
			strategy,
			processedAudio
		};
	}

	/**
	 * Create a single chunk from processed audio
	 */
	private async createSingleChunk(audio: ProcessedAudio, signal?: AbortSignal): Promise<AudioChunk> {
		this.logger.trace('Creating single chunk from audio');

		const encoding = await encodePcmForTranscription(audio.pcmData, audio.sampleRate, signal);

		const chunk: AudioChunk = {
			id: 0,
			data: encoding.data,
			fileExtension: encoding.fileExtension,
			mimeType: encoding.mimeType,
			codec: encoding.codec,
			startTime: 0,
			endTime: audio.duration,
			hasOverlap: false,
			overlapDuration: 0
		};

		this.logger.trace('Single chunk created', {
			chunkSize: encoding.data.byteLength,
			codec: encoding.codec,
			duration: `${audio.duration.toFixed(2)}s`
		});

		return chunk;
	}

	/**
	 * Validate pipeline configuration
	 */
	validateConfiguration(): void {
		// Validate audio processing config
		if (this.config.targetSampleRate !== AUDIO_CONSTANTS.SAMPLE_RATE) {
			this.logger.warn('Target sample rate is not 16kHz, which is optimal for transcription APIs');
		}

		if (this.config.targetChannels !== AUDIO_CONSTANTS.CHANNELS) {
			this.logger.warn('Target channels is not mono, which is required for transcription APIs');
		}

		if (this.config.targetBitDepth !== AUDIO_CONSTANTS.BIT_DEPTH) {
			this.logger.warn('Target bit depth is not 16-bit, which is standard for transcription APIs');
		}
	}

	/**
	 * Dispose processor and chunker independently. Cleanup failures are logged so
	 * they cannot mask a completed transcription or the original job failure.
	 */
	async dispose(): Promise<void> {
		const resources = [this.audioProcessor, this.chunkingService];
		const results = await Promise.allSettled(resources.map(async resource => resource.cleanup()));
		const labels = ['audio processor', 'chunking service'] as const;
		results.forEach((result, index) => {
			if (result.status === 'rejected') {
				this.logger.error(`Failed to clean up ${labels[index] ?? 'audio resource'}`, result.reason);
			}
		});
	}

	/**
	 * Get pipeline statistics
	 */
	getStatistics(
		input: AudioInput,
		processedAudio: ProcessedAudio,
		chunks: AudioChunk[]
	): {
		inputSize: number;
		processedSize: number;
		compressionRatio: number;
		totalChunks: number;
		averageChunkDuration: number;
		processingGain: string;
	} {
		const processedSize = calculatePcmWavBytes(processedAudio.pcmData.length);
		const compressionRatio = input.size / processedSize;
		const totalDuration = chunks.reduce((sum, chunk) => sum + (chunk.endTime - chunk.startTime), 0);
		const averageChunkDuration = totalDuration / chunks.length;

		return {
			inputSize: input.size,
			processedSize,
			compressionRatio,
			totalChunks: chunks.length,
			averageChunkDuration,
			processingGain: compressionRatio > 1 ? 'compression' : 'expansion'
		};
	}
}
