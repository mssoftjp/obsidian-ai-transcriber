/**
 * Post-processing service for transcription enhancement
 * Coordinates the post-processing workflow
 */

import { POST_PROCESSING_CONFIG, estimateTokenCount } from '../../config/openai/PostProcessingConfig';
import { estimateCharCount } from '../../config/TokenConstants';
import { throwIfAborted } from '../../core/utils/CooperativeTask';
import { LanguageDetector } from '../../core/utils/LanguageDetector';
import { PostProcessingClient, rethrowCancellation } from '../../infrastructure/api/openai/PostProcessingClient';
import { Logger } from '../../utils/Logger';

import { formatContextualGuidance, selectContextualGuidance } from './ContextualDictionaryGuidance';
import {
	restoreSegmentBoundaryWhitespace,
	segmentTranscriptionPreservingSeparators
} from './PostProcessingSegments';

import type { APITranscriptionSettings, ContextualCorrection } from '../../ApiSettings';
import type { TranscriptionMetaInfo } from '../../core/transcription/TranscriptionTypes';
import type { PostProcessingResult } from '../../infrastructure/api/openai/PostProcessingClient';

function truncateAtCharacterBoundary(text: string, limit: number): string {
	return text.slice(0, limit).replace(/[\uD800-\uDBFF]$/, '');
}

export interface ProcessedTranscription {
	originalText: string;
	processedText: string;
	metaInfo: TranscriptionMetaInfo;
	processingResult: PostProcessingResult;
	duration: number;
}

export class PostProcessingService {
	private client: PostProcessingClient;
	private settings: APITranscriptionSettings;
	private logger: Logger;

	constructor(settings: APITranscriptionSettings, client?: PostProcessingClient) {
		this.settings = settings;
		this.client = client ?? new PostProcessingClient(settings);
		this.logger = Logger.getLogger('PostProcessingService');
		this.logger.debug('PostProcessingService initialized', {
			postProcessingModel: POST_PROCESSING_CONFIG.model
		});
	}

	/**
	 * Process transcription with meta information
	 */
	async processTranscription(
		transcription: string,
		metaInfo: TranscriptionMetaInfo,
		contextualCorrections: ContextualCorrection[] = [],
		signal?: AbortSignal
	): Promise<ProcessedTranscription> {
		throwIfAborted(signal);
		const startTime = Date.now();
		this.logger.info('Starting post-processing', {
			textLength: transcription.length,
			hasMetaInfo: Boolean(metaInfo)
		});

		try {

			// Step 1: Extract and reduce meta information
			this.logger.debug('Step 1: Reducing meta information');
			const reducedMeta = await this.reduceMetaInfo(metaInfo, signal);
			// Bound both local fallback and model output before reusing it for every segment.
			const limits = POST_PROCESSING_CONFIG.limitations;
			const context = truncateAtCharacterBoundary(reducedMeta.context,
				estimateCharCount(limits.contextTokenLimit, metaInfo.language));
			const keywords = reducedMeta.keywords.slice(0, limits.maxKeywords)
				.map(keyword => truncateAtCharacterBoundary(keyword, 80));
			throwIfAborted(signal);

			// Step 2: Check if segmentation is needed
			this.logger.debug('Step 2: Checking segmentation requirements');
			const language = this.detectLanguage(transcription);
			const maxChars = POST_PROCESSING_CONFIG.segmentation.maxSegmentChars[language] ||
			                POST_PROCESSING_CONFIG.segmentation.maxSegmentChars.ja;
			this.logger.debug('Segmentation check', {
				language,
				textLength: transcription.length,
				maxChars,
				needsSegmentation: transcription.length > maxChars
			});


			const segments = segmentTranscriptionPreservingSeparators(transcription, maxChars);
			this.logger.debug('Text segmented', { segmentCount: segments.length });
			const processedSegments: string[] = [];
			let fallbackCount = 0;

			for (let index = 0; index < segments.length; index++) {
				throwIfAborted(signal);
				let segment = segments[index];
				if (!segment) {
					continue;
				}
				// A forced UTF-16 split can leave half an emoji in each request.
				const next = segments[index + 1];
				if (next && /[\uD800-\uDBFF]$/.test(segment) && /^[\uDC00-\uDFFF]/.test(next)) {
					segments[index + 1] = segment.slice(-1) + next;
					segment = segment.slice(0, -1);
				}
				const guidanceEntries = selectContextualGuidance(
					contextualCorrections,
					segment,
					language
				);
				const contextualGuidance = formatContextualGuidance(guidanceEntries, language);
				let processedSegment = segment;
				let usedFallback = false;
				try {
					const segmentResult = await this.client.processTranscription(
						segment,
						context,
						keywords,
						contextualGuidance,
						signal,
						this.settings.language === language ? language : 'auto'
					);
					throwIfAborted(signal);
					usedFallback = segmentResult.modelUsed === 'none';
					if (!usedFallback) {
						processedSegment = restoreSegmentBoundaryWhitespace(segment, segmentResult.processedText);
					}
				} catch (error) {
					rethrowCancellation(error, signal);
					usedFallback = true;
					this.logger.warn('Post-processing segment failed; retaining source segment', {
						segmentIndex: index + 1,
						segmentCount: segments.length
					});
				}
				if (usedFallback) {
					fallbackCount++;
				}
				processedSegments.push(processedSegment);
				this.logger.debug('Post-processing segment completed', {
					segmentIndex: index + 1,
					segmentCount: segments.length,
					inputLength: segment.length,
					outputLength: processedSegment.length,
					fallback: usedFallback,
					contextualGuidanceCount: guidanceEntries.length
				});
			}

			const processedText = processedSegments.join('');
			const duration = (Date.now() - startTime) / 1000;
			this.logger.info('Post-processing completed', {
				duration: `${duration.toFixed(2)}s`,
				segmentCount: segments.length,
				fallbackCount,
				originalLength: transcription.length,
				processedLength: processedText.length
			});

			return {
				originalText: transcription,
				processedText,
				metaInfo,
				processingResult: {
					processedText,
					fallbackCount,
					modelUsed: fallbackCount === segments.length ? 'none' : POST_PROCESSING_CONFIG.model,
					confidence: fallbackCount === 0 ? 0.9 : 0
				},
				duration
			};

		} catch (error) {
			rethrowCancellation(error, signal);
			this.logger.warn('Post-processing failed; retaining source transcription');

			// Return original transcription on error
			return {
				originalText: transcription,
				processedText: transcription,
				metaInfo,
				processingResult: {
					processedText: transcription,
					modelUsed: 'none',
					fallbackCount: 1,
					confidence: 0
				},
				duration: (Date.now() - startTime) / 1000
			};
		}
	}

	/**
	 * Reduce meta information to fit within token limits
	 */
	private async reduceMetaInfo(
		metaInfo: TranscriptionMetaInfo,
		signal?: AbortSignal
	): Promise<{
		keywords: string[];
		context: string;
	}> {
		try {
			// If meta info is already small enough, parse it directly
			const estimatedTokens = estimateTokenCount(metaInfo.rawContent, metaInfo.language);
			if (estimatedTokens <= POST_PROCESSING_CONFIG.limitations.targetPromptTokens) {
				const parsed = this.parseMetaInfo(metaInfo.rawContent);
				return parsed;
			}

			return await this.client.reduceMetaInfo(metaInfo.rawContent, metaInfo.language, signal);
		} catch (error) {
			rethrowCancellation(error, signal);
			this.logger.warn('Meta reduction failed; using local metadata');
			// Fallback to simple parsing
			return this.parseMetaInfo(metaInfo.rawContent);
		}
	}

	/**
	 * Simple parser for meta information
	 */
	private parseMetaInfo(rawContent: string): {
		keywords: string[];
		context: string;
	} {
		const lines = rawContent.split('\n');
		const keywords: string[] = [];
		const contextParts: string[] = [];
		const parsedInfo: { [key: string]: string } = {};

		// Define label patterns for multiple languages
		const labelPatterns = {
			speakers: /^(話者|発言者|参加者|Speakers?|发言人|參加者|화자|발언자)[：:：]?\s*/i,
			topic: /^(トピック・議題|トピック|議題|主題|Topics?|Agenda|主题|议题|議題|주제|안건|의제)[：:：]?\s*/i,
			datetime: /^(日時|日付|時間|Date\/Time|Date|Time|日期时间|日期時間|일시|날짜|시간)[：:：]?\s*/i,
			location: /^(場所|会場|Location|Place|地点|地點|장소|회장)[：:：]?\s*/i,
			keywords: /^(キーワード|Keywords?|关键词|關鍵詞|키워드)[：:：]?\s*/i,
			summary: /^(要約|概要|Summary|概要|摘要|개요|요약)[：:：]?\s*/i,
			notes: /^(その他|備考|メモ|Notes?|Other|备注|備註|기타|비고|메모)[：:：]?\s*/i
		};

		let currentKey: string | null = null;
		let currentValue: string[] = [];

		// Parse each line
		for (const line of lines) {
			const trimmedLine = line.trim();
			if (!trimmedLine) {
				continue;
			}

			// Check if line matches any label pattern
			let matched = false;
			for (const [key, pattern] of Object.entries(labelPatterns)) {
				if (pattern.test(trimmedLine)) {
					// Save previous key-value pair
					if (currentKey && currentValue.length > 0) {
						parsedInfo[currentKey] = currentValue.join('\n').trim();
					}

					// Start new key-value pair
					currentKey = key;
					currentValue = [trimmedLine.replace(pattern, '').trim()];
					matched = true;
					break;
				}
			}

			// If no label matched, add to current value
			if (!matched) {
				if (currentKey) {
					// Special handling for keywords - they should be single line
					if (currentKey === 'keywords') {
						// If we have a keyword line and encounter non-label text, save keywords and start new context
						if (currentValue.length > 0 && currentValue[0]) {
							parsedInfo[currentKey] = currentValue.join('\n').trim();
							currentKey = null;
							currentValue = [];
						}
						contextParts.push(trimmedLine);
					} else {
						// For other fields, allow multi-line values
						currentValue.push(trimmedLine);
					}
				} else {
					// If no current key, treat as general context
					contextParts.push(trimmedLine);
				}
			}
		}

		// Save last key-value pair
		if (currentKey && currentValue.length > 0) {
			parsedInfo[currentKey] = currentValue.join('\n').trim();
		}

		// Extract keywords
		if (parsedInfo['keywords']) {
			const keywordText = parsedInfo['keywords'];
			keywords.push(...keywordText.split(/[,、，]/).map(k => k.trim()).filter(k => k));
			delete parsedInfo['keywords'];
		}

		// Build context from parsed information
		const contextElements: string[] = [];

		// Add structured information to context
		if (parsedInfo['speakers']) {
			contextElements.push(`話者: ${parsedInfo['speakers']}`);
		}
		if (parsedInfo['topic']) {
			contextElements.push(`議題: ${parsedInfo['topic']}`);
		}
		if (parsedInfo['datetime']) {
			contextElements.push(`日時: ${parsedInfo['datetime']}`);
		}
		if (parsedInfo['location']) {
			contextElements.push(`場所: ${parsedInfo['location']}`);
		}
		if (parsedInfo['summary']) {
			contextElements.push(`要約: ${parsedInfo['summary']}`);
		}
		if (parsedInfo['notes']) {
			contextElements.push(`備考: ${parsedInfo['notes']}`);
		}

		// Add any unmatched context
		if (contextParts.length > 0) {
			contextElements.push(...contextParts);
		}

		const context = contextElements.join('\n');

		// Limit keywords to configured maximum
		const maxKeywords = POST_PROCESSING_CONFIG.limitations.maxKeywords;
		if (keywords.length > maxKeywords) {
			keywords.splice(maxKeywords);
		}

		return { keywords, context };
	}

	/**
	 * Validate service configuration
	 */
	async validateConfiguration(): Promise<{
		isValid: boolean;
		error?: string;
		model: string;
	}> {
		return await this.client.validateConfiguration();
	}

	/**
	 * Get service information
	 */
	getServiceInfo(): {
		model: string;
		enabled: boolean;
		maxInputTokens: number;
		maxOutputTokens: number;
		} {
			return {
				model: POST_PROCESSING_CONFIG.model,
				enabled: this.settings.postProcessingEnabled,
				maxInputTokens: POST_PROCESSING_CONFIG.limitations.maxInputTokens,
				maxOutputTokens: POST_PROCESSING_CONFIG.limitations.maxOutputTokens
			};
		}

	/**
	 * Detect language from text
	 */
	private detectLanguage(text: string): 'ja' | 'en' | 'zh' | 'ko' {
		const { language } = this.settings;
		return language === 'ja' || language === 'en' || language === 'zh' || language === 'ko'
			? language : LanguageDetector.detectLanguage(text);
	}

}
