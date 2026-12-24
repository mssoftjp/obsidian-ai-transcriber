/**
 * Translation utilities for external plugins
 * Provides chunking and optimization functions for large transcriptions
 */

import { estimateTokenCount as tokenEstimateTokenCount, estimateCharCount } from '../../config/TokenConstants';

// Advisory metadata for external consumers. No translation request is made here.
const DEFAULT_TRANSLATION_MODEL = 'gpt-6-luna';

export interface TranslationChunk {
	text: string;
	index: number;
	estimatedTokens: number;
	boundaries: {
		start: number;
		end: number;
	};
}

export interface ChunkingOptions {
	maxTokens?: number;
	preserveParagraphs?: boolean;
	preserveSentences?: boolean;
	overlapSize?: number;
	language?: string;
}

/**
 * Split large transcription text into translation-friendly chunks
 * Respects paragraph and sentence boundaries to maintain context
 */
export function getRecommendedTranslationChunks(
	text: string,
	options: ChunkingOptions = {}
): TranslationChunk[] {
	const {
		maxTokens = 3000,
		preserveParagraphs = true,
		preserveSentences = true,
		overlapSize = 0,
		language = 'auto'
	} = options;

	if (!Number.isSafeInteger(maxTokens) || maxTokens < 1 || !Number.isSafeInteger(overlapSize) || overlapSize < 0) {
		throw new RangeError('Invalid translation chunk limits');
	}
	const estimatedTokens = tokenEstimateTokenCount(text, language);

	// If text is small enough, return as single chunk
	if (estimatedTokens <= maxTokens) {
		return [{
			text,
			index: 0,
			estimatedTokens,
			boundaries: { start: 0, end: text.length }
		}];
	}

	const chunks: TranslationChunk[] = [];
	let currentPosition = 0;
	const splitsPair = (index: number) => {
		const previous = text.charCodeAt(index - 1);
		const next = text.charCodeAt(index);
		return previous >= 0xd800 && previous <= 0xdbff && next >= 0xdc00 && next <= 0xdfff;
	};

	while (currentPosition < text.length) {
		const targetChunkSize = estimateCharCount(maxTokens, language);

		let chunkEnd = Math.min(currentPosition + targetChunkSize, text.length);
		if (splitsPair(chunkEnd)) {
			chunkEnd += chunkEnd === currentPosition + 1 ? 1 : -1;
		}
		let chunkText = text.slice(currentPosition, chunkEnd);

		// If not at the end and we want to preserve boundaries
		if (chunkEnd < text.length) {
			// Try to break at paragraph boundary first
			if (preserveParagraphs) {
				const lastParagraph = chunkText.lastIndexOf('\n\n');
				if (lastParagraph > targetChunkSize * 0.7) { // Don't make chunks too small
					chunkEnd = currentPosition + lastParagraph + 2;
					chunkText = text.slice(currentPosition, chunkEnd);
				}
			}

			// If no good paragraph break, try sentence boundary
			if (preserveSentences && chunkEnd === currentPosition + targetChunkSize) {
				const sentenceEnders = /[.!?。！？]\s+/g;
				let lastSentence = -1;
				let match;

				while ((match = sentenceEnders.exec(chunkText)) !== null) {
					if (match.index < targetChunkSize * 0.7) {
						continue;
					}
					lastSentence = match.index + match[0].length;
				}

				if (lastSentence > 0) {
					chunkEnd = currentPosition + lastSentence;
					chunkText = text.slice(currentPosition, chunkEnd);
				}
			}
		}

		// Create chunk
		chunks.push({
			text: chunkText.trim(),
			index: chunks.length,
			estimatedTokens: tokenEstimateTokenCount(chunkText, language),
			boundaries: {
				start: currentPosition,
				end: chunkEnd
			}
		});

		if (chunkEnd >= text.length) {
			break;
		}
		const next = chunkEnd - overlapSize;
		currentPosition = next > currentPosition ? next + (splitsPair(next) ? 1 : 0) : chunkEnd;
	}

	return chunks;
}

/**
 * Estimate token count for text (rough approximation)
 */
export function estimateTokenCount(text: string, language = 'auto'): number {
	// Use centralized token constants
	return tokenEstimateTokenCount(text, language);
}

/**
 * Check if transcription needs chunking for translation
 */
export function needsChunking(
	text: string,
	maxTokens = 3000,
	language = 'auto'
): boolean {
	const estimatedTokens = estimateTokenCount(text, language);
	return estimatedTokens > maxTokens;
}

/**
 * Get optimal chunk size based on target model and language
 */
export function getOptimalChunkSize(
	_totalLength: number,
	targetModel = DEFAULT_TRANSLATION_MODEL,
	language = 'auto'
): number {
	// Model-specific token limits (conservative estimates)
	const modelLimits: Record<string, number> = {
		[DEFAULT_TRANSLATION_MODEL]: 3000,
		'claude-3-haiku': 3500,
		'claude-3-sonnet': 4000,
		'gemini-pro': 3000
	};

	const baseLimit = modelLimits[targetModel] ?? 3000;

	// Adjust for language density
	const languageAdjustments: Record<string, number> = {
		'ja': 0.8, // Japanese is denser, use smaller chunks
		'zh': 0.85,
		'ko': 0.9,
		'en': 1.0,
		'auto': 0.9 // Conservative default
	};

	const adjustment = languageAdjustments[language] ?? 0.9;
	return Math.floor(baseLimit * adjustment);
}

/**
 * Merge translated chunks back into coherent text
 */
export function mergeTranslatedChunks(
	translatedChunks: Array<{ index: number; text: string }>,
	_originalChunks: TranslationChunk[]
): string {
	// Sort by index to ensure correct order
	const sortedChunks = translatedChunks.sort((a, b) => a.index - b.index);

	// Simple concatenation with paragraph breaks
	// TODO: Could be enhanced with overlap detection and smart merging
	return sortedChunks
		.map(chunk => chunk.text.trim())
		.filter(text => text.length > 0)
		.join('\n\n');
}

/**
 * Create translation metadata for external plugins
 */
export function createTranslationMetadata(
	originalText: string,
	language: string,
	targetModel?: string
) {
	const chunks = getRecommendedTranslationChunks(originalText, {
		language,
		maxTokens: getOptimalChunkSize(originalText.length, targetModel, language)
	});

	return {
		totalLength: originalText.length,
		estimatedTokens: estimateTokenCount(originalText, language),
		recommendedChunkCount: chunks.length,
		needsChunking: chunks.length > 1,
		optimalChunkSize: getOptimalChunkSize(originalText.length, targetModel, language),
		language,
		targetModel: targetModel || DEFAULT_TRANSLATION_MODEL,
		chunks: chunks.map(chunk => ({
			index: chunk.index,
			length: chunk.text.length,
			estimatedTokens: chunk.estimatedTokens,
			boundaries: chunk.boundaries
		}))
	};
}
