/**
 * OpenAI Whisper API client implementation
 * Handles Whisper-specific API calls and response parsing
 */

import { DEFAULT_REQUEST_CONFIG } from '../../../config/openai/index';
import {
	WHISPER_CONFIG,
	buildWhisperRequest
} from '../../../config/openai/WhisperConfig';
import { Logger } from '../../../utils/Logger';
import { ApiClient, RequestCancelledError } from '../ApiClient';

import type {
	WhisperTranscriptionParams,
	WhisperRequestPayload
} from '../../../config/openai/WhisperConfig';
import type { AudioChunk } from '../../../core/audio/AudioTypes';
import type {
	TranscriptionResult,
	TranscriptionSegment,
	TranscriptionOptions,
	ModelSpecificOptions
} from '../../../core/transcription/TranscriptionTypes';


interface WhisperResponse {
	text: string;
	language?: string;
	duration?: number;
	segments?: Array<{
		id: number;
		text: string;
		start: number;
		end: number;
		words?: Array<{
			word: string;
			start: number;
			end: number;
		} | null>;
	} | null>;
}

function validInterval({ start, end }: { start: number; end: number }): boolean {
	return Number.isFinite(start) && Number.isFinite(end) && start >= 0 && end >= start;
}

export class WhisperClient extends ApiClient {

	constructor(apiKey: string) {
		const baseUrl = WHISPER_CONFIG.endpoint.transcriptions.split('/audio')[0] ?? WHISPER_CONFIG.endpoint.transcriptions;
		super({
			baseUrl, // Extract base URL
			apiKey,
			timeout: 60000, // 60 seconds for Whisper
			maxRetries: 2,
			retryMode: 'rate-limit-only',
			retryDelay: DEFAULT_REQUEST_CONFIG.retryDelayMs
		});

		this.logger = Logger.getLogger('WhisperClient');
	}

	/**
	 * Transcribe audio chunk using Whisper API
	 */
	async transcribe(
		chunk: AudioChunk,
		options: TranscriptionOptions,
		modelOptions?: ModelSpecificOptions
	): Promise<TranscriptionResult> {
		const formData = new FormData();

		// Create file from chunk data
		const fileExtension = chunk.fileExtension ?? 'wav';
		const mimeType = chunk.mimeType ?? 'audio/wav';
		const fileName = `chunk_${chunk.id}.${fileExtension}`;
		const file = new File([chunk.data], fileName, { type: mimeType });
		formData.append('file', file);

		const whisper = modelOptions?.whisper;
		const granularities = whisper?.timestampGranularities;
		// The workflow also sets timestamps for legacy profiles without segment support.
		const requireSegments = whisper ? granularities?.includes('segment') ?? false : options.timestamps === true;
		const requestInput: Partial<WhisperTranscriptionParams> = {
			response_format: requireSegments ? 'verbose_json' : whisper?.responseFormat ?? WHISPER_CONFIG.defaults.response_format
		};
		if (options.language !== 'auto') {
			requestInput.language = options.language;
		}
		if (granularities?.length) {
			requestInput.timestamp_granularities = granularities;
		} else if (requireSegments) {
			requestInput.timestamp_granularities = ['segment'];
		}
		const requestParams = buildWhisperRequest(requestInput, chunk.id === 0);

		// Append all parameters to FormData
		const requestEntries = Object.entries(requestParams) as Array<
			[keyof WhisperRequestPayload, WhisperRequestPayload[keyof WhisperRequestPayload]]
		>;
		requestEntries.forEach(([key, value]) => {
			if (value === undefined) {
				return;
			}

			if (key === 'timestamp_granularities' && Array.isArray(value)) {
				// OpenAI expects each array element as a separate form field with brackets
				value.forEach(item => {
					formData.append('timestamp_granularities[]', item);
				});
				return;
			}

			if (Array.isArray(value)) {
				// For other arrays, use JSON string format
				formData.append(key, JSON.stringify(value));
				return;
			}

			formData.append(key, String(value));
		});

		try {
			const startTime = performance.now();
			this.logger.trace('Sending request to Whisper API', {
				chunkId: chunk.id,
				requestParams: {
					model: requestParams.model,
					response_format: requestParams.response_format,
					timestamp_granularities: requestParams.timestamp_granularities,
					language: requestParams.language
				}
			});

			const response = await this.post<WhisperResponse | string | null>(
				'/audio/transcriptions',
				formData,
				{},
				options.signal
			);

			const result = this.parseResponse(response, chunk, requestParams.response_format, requireSegments);

			const elapsedTime = performance.now() - startTime;
			this.logger.debug('Whisper transcription completed', {
				chunkId: chunk.id,
				elapsedTime: `${elapsedTime.toFixed(2)}ms`,
				textLength: result.text.length,
				hasSegments: Boolean(result.segments),
				segmentsCount: result.segments?.length
			});

			return result;

		} catch (error) {
			if (error instanceof RequestCancelledError || options.signal?.aborted) {
				throw error;
			}
			this.logger.error('Whisper transcription failed', {
				chunkId: chunk.id,
				error: error instanceof Error ? error.message : 'Unknown error'
			});

			return {
				id: chunk.id,
				text: '',
				startTime: chunk.startTime,
				endTime: chunk.endTime,
				success: false,
				error: error instanceof Error ? error.message : 'Unknown error'
			};
		}
	}

	/**
	 * Parse Whisper API response
	 */
	private parseResponse(
		response: WhisperResponse | string | null,
		chunk: AudioChunk,
		format: string,
		requireSegments: boolean
	): TranscriptionResult {
		if (typeof response === 'string' && format === 'text') {
			response = { text: response };
		}
		if (typeof response !== 'object' || typeof response?.text !== 'string') {
			throw new Error('Invalid Whisper response: expected a text string');
		}
		if (response.segments !== undefined && !Array.isArray(response.segments)) {
			throw new Error('Invalid Whisper segments');
		}

		const segments = response.segments?.map((segment): TranscriptionSegment => {
			if (typeof segment?.text !== 'string' || !validInterval(segment)) {
				throw new Error('Invalid Whisper segment timestamps or text');
			}
			const mapped: TranscriptionSegment = {
				text: segment.text,
				start: segment.start + chunk.startTime,
				end: segment.end + chunk.startTime
			};
			if (segment.words !== undefined) {
				mapped.words = segment.words.map(word => {
					if (typeof word?.word !== 'string' || !validInterval(word)) {
						throw new Error('Invalid Whisper word timestamps or text');
					}
					return {
						word: word.word,
						start: word.start + chunk.startTime,
						end: word.end + chunk.startTime
					};
				});
			}
			return mapped;
		});
		if (requireSegments && response.text.trim() && !segments?.some(segment => segment.text.trim())) {
			throw new Error('Missing Whisper segment timestamps');
		}

		const result: TranscriptionResult = {
			id: chunk.id,
			text: response.text,
			startTime: chunk.startTime,
			endTime: chunk.endTime,
			success: true
		};
		if (segments?.length) {
			result.segments = segments;
		}
		if (typeof response.language === 'string' && response.language) {
			result.language = response.language;
		}
		return result;
	}

	/**
	 * Test connection to OpenAI API
	 */
	async testConnection(): Promise<boolean> {
		try {
			await this.get('/models');
			return true;
		} catch (error) {
			this.logger.error('Whisper API connection test failed', error);
			return false;
		}
	}

	/**
	 * Get supported audio formats
	 */
	static getSupportedFormats(): string[] {
		return WHISPER_CONFIG.limitations.supportedFormats;
	}

	/**
	 * Get maximum file size in bytes
	 */
	static getMaxFileSize(): number {
		// Use configured value (25MB for Whisper)
		return WHISPER_CONFIG.limitations.maxFileSizeMB * 1024 * 1024;
	}
}
