/**
 * Post-processing client for transcription enhancement
 * Handles API communication with the configured AI model
 */

import { buildPostProcessingMetaRequest, buildPostProcessingRequest, POST_PROCESSING_CONFIG } from '../../../config/openai/PostProcessingConfig';
import { throwIfAborted } from '../../../core/utils/CooperativeTask';
import { LanguageDetector } from '../../../core/utils/LanguageDetector';
import { Logger } from '../../../utils/Logger';
import { SafeStorageService } from '../../storage/SafeStorageService';
import { ApiClient, RequestCancelledError } from '../ApiClient';

import type { ResponsesResult } from './OpenAIResponsesTypes';
import type { APITranscriptionSettings } from '../../../ApiSettings';

const MIN_OUTPUT_RETENTION_RATIO = 0.75;

export interface PostProcessingResult {
	processedText: string;
	confidence?: number;
	fallbackCount?: number;
	modelUsed: string;
}

export class PostProcessingClient extends ApiClient {

	constructor(settings: APITranscriptionSettings) {
		const apiKey = SafeStorageService.decryptFromStore(settings.openaiApiKey);
		if (!apiKey) {
			throw new Error('OpenAI API key not configured');
		}

		super({
			baseUrl: 'https://api.openai.com',
			apiKey: apiKey,
			retryMode: 'rate-limit-only',
			timeout: 180000
		});

		this.logger = Logger.getLogger('PostProcessingClient');
		this.logger.debug('PostProcessingClient initialized', { model: POST_PROCESSING_CONFIG.model });
	}

	/**
	 * Process transcription with meta information
	 */
	async processTranscription(
		transcription: string,
		context: string,
		keywords: string[],
		contextualGuidance: string = '',
		signal?: AbortSignal,
		language: string = LanguageDetector.detectLanguage(transcription)
	): Promise<PostProcessingResult> {
		throwIfAborted(signal);
		const startTime = performance.now();
		this.logger.debug('Starting post-processing', {
			textLength: transcription.length,
			hasContext: Boolean(context),
			keywordCount: keywords.length,
			contextualGuidanceLength: contextualGuidance.length
		});

		try {
			const request = buildPostProcessingRequest(
				transcription,
				context,
				keywords,
				language,
				contextualGuidance
			);

			const response = await this.post<ResponsesResult>(
				POST_PROCESSING_CONFIG.endpoint,
				request,
				{},
				signal
			);

			throwIfAborted(signal);
			const processedText = getCompletedPostProcessingText(response, transcription);

			const elapsedTime = performance.now() - startTime;
			this.logger.info('Post-processing completed', {
				elapsedTime: `${elapsedTime.toFixed(2)}ms`,
				originalLength: transcription.length,
				processedLength: processedText.length,
				tokensUsed: response.usage?.total_tokens
			});

			return { processedText, modelUsed: POST_PROCESSING_CONFIG.model };
		} catch (error) {
			rethrowCancellation(error, signal);
			this.logger.warn('Processing failed; retaining source segment');
			return { processedText: transcription, modelUsed: 'none', confidence: 0, fallbackCount: 1 };
		}
	}

	async reduceMetaInfo(rawContent: string, language: string, signal?: AbortSignal): Promise<{
		keywords: string[];
		context: string;
	}> {
		throwIfAborted(signal);
		const response = await this.post<ResponsesResult>(
			POST_PROCESSING_CONFIG.endpoint,
			buildPostProcessingMetaRequest(rawContent, language),
			{},
			signal
		);
		throwIfAborted(signal);
		const metadata: unknown = JSON.parse(completedText(response));
		if (!metadata || typeof metadata !== 'object' ||
			!('context' in metadata) || typeof metadata.context !== 'string' ||
			!('keywords' in metadata) || !Array.isArray(metadata.keywords) ||
			!metadata.keywords.every((word): word is string => typeof word === 'string')) {
			throw new Error('Invalid metadata response');
		}
		return {
			context: metadata.context,
			keywords: metadata.keywords.slice(0, POST_PROCESSING_CONFIG.limitations.maxKeywords)
		};
	}

	/**
	 * Validate post-processing is available
	 */
	async validateConfiguration(): Promise<{
		isValid: boolean;
		error?: string;
		model: string;
	}> {
		try {
			const response = await this.post<ResponsesResult>(
				POST_PROCESSING_CONFIG.endpoint,
				buildPostProcessingRequest('Hello.', '', [], 'en')
			);
			completedText(response);

			return {
				isValid: true,
				model: POST_PROCESSING_CONFIG.model
			};
		} catch (error: unknown) {
			return {
				isValid: false,
				error: this.formatUnknownError(error),
				model: POST_PROCESSING_CONFIG.model
			};
		}
	}

	/**
	 * Get current model information
	 */
	getModelInfo(): {
		name: string;
		endpoint: string;
		maxTokens: number;
		} {
		return {
			name: POST_PROCESSING_CONFIG.model,
			endpoint: POST_PROCESSING_CONFIG.endpoint,
			maxTokens: POST_PROCESSING_CONFIG.limitations.maxOutputTokens
		};
	}

	/**
	 * Test API connection
	 */
	async testConnection(): Promise<boolean> {
		const result = await this.validateConfiguration();
		return result.isValid;
	}

	/**
	 * Normalize unknown error values into a safe string
	 */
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
}

export function rethrowCancellation(error: unknown, signal?: AbortSignal): void {
	if ((signal?.aborted ?? false) || error instanceof RequestCancelledError ||
		((error instanceof Error || error instanceof DOMException) && error.name === 'AbortError')) {
		throw error;
	}
}

function completedText(response: ResponsesResult): string {
	if (response.status !== 'completed' || (response.error ?? null) !== null ||
		(response.incomplete_details ?? null) !== null || !Array.isArray(response.output)) {
		throw new Error('Post-processing response was incomplete');
	}

	const parts: string[] = [];
	for (const item of response.output) {
		if (item.type === 'reasoning' || (item.type === 'message' && item.phase === 'commentary')) {
			continue;
		}
		if ((item.phase ?? 'final_answer') !== 'final_answer' || item.type !== 'message' ||
			item.role !== 'assistant' || item.status !== 'completed' ||
			!Array.isArray(item.content) || !item.content.length) {
			throw new Error('Invalid post-processing message');
		}
		for (const part of item.content) {
			if (part.type !== 'output_text' || typeof part.text !== 'string') {
				throw new Error('Refused or invalid post-processing output');
			}
			parts.push(part.text);
		}
	}
	const text = parts.join('').trim();
	if (!text) {
		throw new Error('Empty post-processing output');
	}
	return text;
}

export function getCompletedPostProcessingText(
	response: ResponsesResult,
	originalText: string
): string {
	const processedText = completedText(response);
	const minimumLength = Math.ceil(originalText.trim().length * MIN_OUTPUT_RETENTION_RATIO);
	if (processedText.length < minimumLength) {
		throw new Error('Post-processing output was unexpectedly shorter than the transcription');
	}

	return processedText;
}
