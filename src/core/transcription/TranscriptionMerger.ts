/**
 * Handles merging of transcription results
 * Provides different strategies for combining chunk results
 */

import { getModelConfig } from '../../config/ModelProcessingConfig';
import { Logger } from '../../utils/Logger';
import { OverlapAnalyzer } from '../utils/OverlapAnalyzer';
import { OverlapDebugger } from '../utils/OverlapDebugger';

import {
	buildNGramIndex,
	findPotentialMatches,
	getOptimalNGramSize,
	calculateNormalizedNGramSimilarity
} from './utils/TextSimilarity';

import type { TranscriptionResult, TranscriptionSegment } from './TranscriptionTypes';
import type { ModelConfig } from '../../config/ModelProcessingConfig';

interface BoundaryMatch {
	trimmedText: string;
	connector: string;
	previousSuffix?: { length: number; replacement: string };
}

export interface MergeOptions {
	/** Remove duplicate content from overlaps */
	removeOverlaps: boolean;
	/** Minimum characters to consider as duplicate */
	minMatchLength: number;
	/** Use timestamps for alignment */
	useTimestamps: boolean;
	/** Separator for simple concatenation */
	separator: string;
	/** Include failed chunk information */
	includeFailures: boolean;
}

export class TranscriptionMerger {
	private defaultOptions: MergeOptions;
	private mergingConfig: ModelConfig['merging'];
	private modelConfig: ModelConfig;
	private logger: Logger;

	constructor(modelName: string, private readonly sourceTime?: (time: number, edge: 'start' | 'end') => number) {
		this.logger = Logger.getLogger('TranscriptionMerger');

		// Get model-specific merging config
		const modelConfig = getModelConfig(modelName);
		this.modelConfig = modelConfig;
		this.mergingConfig = modelConfig.merging;

		const minMatchLength = this.mergingConfig.minMatchLength ?? 20;
		this.defaultOptions = {
			removeOverlaps: true,
			minMatchLength,
			useTimestamps: true,
			separator: '\n\n',
			includeFailures: true
		};

		const overlapDetection = this.mergingConfig.overlapDetection;
		this.logger.debug('TranscriptionMerger initialized', {
			modelName,
			fuzzyMatchSimilarity: this.mergingConfig.fuzzyMatchSimilarity ?? 0.8,
			minMatchLength: this.mergingConfig.minMatchLength,
			useNGramScreening: this.mergingConfig.useNGramScreening !== false,
			overlapDetection: overlapDetection
				? {
						minOverlapLength: overlapDetection.minOverlapLength,
						maxOverlapLength: overlapDetection.maxOverlapLength,
						searchRangeInNext: overlapDetection.searchRangeInNext,
						candidateStepSize: overlapDetection.candidateStepSize,
						similarityThreshold: overlapDetection.similarityThreshold
					}
				: null
		});
	}

	/**
	 * Merge transcription results with simple concatenation
	 */
	simpleMerge(
		results: TranscriptionResult[],
		separator: string = '\n\n'
	): string {
		const validResults = results.filter(r => r.success);
		return validResults.map(r => r.text).join(separator);
	}

	/**
	 * Merge with overlap removal (for Whisper-style processing)
	 */
	mergeWithOverlapRemoval(
		results: TranscriptionResult[],
		options: Partial<MergeOptions> = {}
	): string {
		return this.mergeOverlapSections(results, options).join(options.separator ?? this.defaultOptions.separator);
	}

	/** Keep ambiguous repetitions separate so later paragraph cleaning cannot undo the decision. */
	mergeOverlapSections(
		results: TranscriptionResult[],
		options: Partial<MergeOptions> = {}
	): string[] {
		const startTime = performance.now();
		const opts = { ...this.defaultOptions, ...options };

		this.logger.debug('Starting overlap removal merge', {
			resultCount: results.length,
			removeOverlaps: opts.removeOverlaps
		});

		// Separate valid and failed results
		const validResults = results.filter(r => r.success);
		const failedResults = results.filter(r => !r.success);

		if (validResults.length === 0) {
			return [this.formatFailures(failedResults)];
		}

		// Sort by start time
		validResults.sort((a, b) => a.startTime - b.startTime);

		// Merge with overlap detection
		const firstResult = validResults[0];
		if (!firstResult) {
			return [this.formatFailures(failedResults)];
		}
		const sections: string[] = [];
		let parts = [firstResult.text];
		const tailLimit = Math.max(500, this.mergingConfig.overlapDetection?.maxOverlapLength ?? 500) * 2;
		let tail = firstResult.text.slice(-tailLimit);

		for (let i = 1; i < validResults.length; i++) {
			const previous = validResults[i - 1];
			const current = validResults[i];
			if (!previous || !current) {
				continue;
			}

			// Analyze the overlap problem
			OverlapAnalyzer.analyzeOverlapProblem(
				previous.endTime,
				current.startTime,
				tail,
				current.text,
				this.modelConfig
			);

			// Calculate overlap duration
			const overlapStart = Math.max(previous.startTime, current.startTime);
			const overlapEnd = Math.min(previous.endTime, current.endTime);
			const overlapDuration = Math.max(0, overlapEnd - overlapStart);

			let addition = current.text;
			let connector = opts.separator;
			let ambiguous = false;
			if (overlapDuration > 0 && opts.removeOverlaps && tail && current.text) {
				// Find and remove overlap
				const overlap = this.findOverlap(
					tail,
					current.text,
					overlapDuration,
					opts.minMatchLength
				);

				// Without segment times, all the words in a mostly non-overlapping
				// upload could be a later repetition separated by long silence.
				ambiguous = !overlap.trimmedText.trim() &&
					current.endTime - current.startTime > 2 * overlapDuration;
				if (overlap.matchFound && !ambiguous) {
					const suffix = overlap.previousSuffix;
					if (suffix) {
						const last = parts.length - 1;
						parts[last] = (parts[last] ?? '').slice(0, -suffix.length) + suffix.replacement;
					}
					connector = overlap.connector;
					addition = overlap.trimmedText;
				}
				if (!overlap.matchFound) {
					this.logger.warn('Overlap expected but no match found; keeping separator', {
						overlapDuration,
						previousTextLength: tail.length,
						currentTextLength: current.text.length,
						minMatchLength: opts.minMatchLength
					});
				}
			}
			if (ambiguous) {
				sections.push(parts.join('').trim(), addition.trim());
				parts = [];
			} else if (addition.trim()) {
				parts.push(connector + addition);
			}
			// Only adjacent uploads share audio. A sparse chunk must not carry
			// earlier speech (or an already matched span) into the next comparison.
			tail = ambiguous ? '' : addition.slice(-tailLimit);
		}
		const lastSection = parts.join('').trim();
		if (lastSection || !sections.length) {
			sections.push(lastSection);
		}

		// Add failure information if requested
		if (opts.includeFailures && failedResults.length > 0) {
			sections.push('---\n' + this.formatFailures(failedResults));
		}

		// Apply duplicate removal if enabled
		// Note: For GPT-4o, this is disabled as overlap removal in findOverlap handles 150-500 char duplicates
		if (this.mergingConfig.duplicateRemoval?.enabled) {
			const minLength = this.mergingConfig.duplicateRemoval.minDuplicateLength || 150;
			for (const [index, section] of sections.entries()) {
				sections[index] = this.detectAndRemoveAllDuplicates(section, minLength);
			}
		}

		const elapsedTime = performance.now() - startTime;
		this.logger.info('Overlap removal merge completed', {
			elapsedTime: `${elapsedTime.toFixed(2)}ms`,
			validResults: validResults.length,
			failedResults: failedResults.length,
			finalTextLength: sections.reduce((length, section) => length + section.length, 0)
		});

		return sections;
	}

	/**
	 * Merge using timestamp alignment (for precise segment-based merging)
	 */
	mergeWithTimestamps(
		results: TranscriptionResult[],
		options: Partial<MergeOptions> = {}
	): string {
		const opts = { ...this.defaultOptions, ...options };
		const validResults = results.filter(r => r.success && r.segments);

		if (validResults.length === 0) {
			return this.simpleMerge(results, opts.separator);
		}

		const mergedSegments = this.mergeSegments(results);

		// Join segment texts
		let mergedText = mergedSegments.map(s => s.text).join(' ').trim();

		// Apply duplicate removal if enabled
		// Note: For GPT-4o, this is disabled as overlap removal in findOverlap handles 150-500 char duplicates
		if (this.mergingConfig.duplicateRemoval?.enabled) {
			const minLength = this.mergingConfig.duplicateRemoval.minDuplicateLength || 150;


			mergedText = this.detectAndRemoveAllDuplicates(mergedText, minLength);
		}

		return mergedText;
	}

	/**
	 * Find overlapping content between two texts
	 */
	private findOverlap(
		previousText: string,
		currentText: string,
		overlapDuration: number,
		minMatchLength: number
	): BoundaryMatch & { matchFound: boolean } {
		// Get overlap detection settings from config
		const overlapConfig = this.mergingConfig.overlapDetection ?? {
			minOverlapLength: 150,
			maxOverlapLength: 500,
			searchRangeInNext: 2000,
			candidateStepSize: 10,
			similarityThreshold: 0.85
		};

		const MIN_OVERLAP = overlapConfig.minOverlapLength;
		const MAX_OVERLAP = overlapConfig.maxOverlapLength;
		const SEARCH_RANGE = overlapConfig.searchRangeInNext;
		const STEP_SIZE = overlapConfig.candidateStepSize;
		const SIMILARITY_THRESHOLD = overlapConfig.similarityThreshold;
		// Reconcile a single overlap. A second copy may be intentional speech.

			// Validate inputs
			if (!previousText || !currentText) {
				this.logger.warn('Empty text provided to findOverlap');
				return { trimmedText: currentText || '', connector: ' ', matchFound: false };
			}

		// Debug logging using OverlapDebugger
		OverlapDebugger.logOverlapDetection(
			previousText,
			currentText,
			overlapDuration,
			this.mergingConfig.estimatedCharsPerSecond ?? 15,
			minMatchLength
		);

		// Prefer a strict suffix-to-prefix match before wider window searches. This
		// safely handles short Whisper overlaps after punctuation/spacing normalization
		// without allowing a later repeated phrase to consume intervening text.
		const strictBoundaryMin = Math.max(12, Math.min(minMatchLength, 20));
		const strictNormalizedOverlap = this.findNormalizedExactOverlapFallback(
			previousText,
			currentText,
			strictBoundaryMin,
			MAX_OVERLAP,
			SEARCH_RANGE,
			{
				maxLeadingGapInCurrent: 0,
				maxTrailingGapInPrevious: 0
			}
		);
		if (strictNormalizedOverlap) {
			return {
				trimmedText: strictNormalizedOverlap.trimmedText,
				connector: strictNormalizedOverlap.connector,
				matchFound: true
			};
		}

		const fuzzyBoundaryMin = minMatchLength < 20 ? strictBoundaryMin : MIN_OVERLAP;
		const fuzzyBoundaryMax = minMatchLength < 20
			? Math.min(
				MAX_OVERLAP,
				Math.ceil(overlapDuration * (this.mergingConfig.estimatedCharsPerSecond ?? 15) * 1.5)
			)
			: MAX_OVERLAP;
		const fuzzyBoundaryThreshold = minMatchLength < 20
			? (this.mergingConfig.fuzzyMatchSimilarity ?? 0.85)
			: Math.min(
				this.mergingConfig.fuzzyMatchSimilarity ?? 0.85,
				SIMILARITY_THRESHOLD
			);
		const fuzzyBoundaryOverlap = this.findFuzzyBoundaryOverlap(
			previousText,
			currentText,
			strictBoundaryMin,
			fuzzyBoundaryMax,
			fuzzyBoundaryThreshold,
			fuzzyBoundaryMin
		);
		if (fuzzyBoundaryOverlap === 'conflict') {
			return { trimmedText: currentText, connector: '', matchFound: false };
		}
		if (fuzzyBoundaryOverlap) {
			return { ...fuzzyBoundaryOverlap, matchFound: true };
		}

		// A later verbatim repetition must not displace an earlier boundary
		// that differs only in punctuation. Compare offsets in the original text.
		const softMinOverlap = Math.max(20, minMatchLength);
		let earliest: { trimmedText: string; connector: string; positionInCurrent: number } | null = null;
		for (const minimum of new Set([MIN_OVERLAP, Math.min(MIN_OVERLAP, softMinOverlap)])) {
			const limits = minimum === MIN_OVERLAP ? undefined : {
				maxLeadingGapInCurrent: 250,
				maxTrailingGapInPrevious: 200
			};
			const exact = this.findExactOverlapFallback(
				previousText, currentText, minimum, MAX_OVERLAP, SEARCH_RANGE, limits
			);
			const normalized = exact?.positionInCurrent === 0 ? null : this.findNormalizedExactOverlapFallback(
				previousText, currentText, minimum, MAX_OVERLAP, SEARCH_RANGE, limits
			);
			const match = normalized && (!exact || normalized.positionInCurrent < exact.positionInCurrent)
				? normalized : exact;
			if (match && (!earliest || match.positionInCurrent < earliest.positionInCurrent)) {
				earliest = match;
				if (earliest.positionInCurrent === 0) {
					break;
				}
			}
		}
		if (earliest) {
			return { trimmedText: earliest.trimmedText, connector: earliest.connector, matchFound: true };
		}

			// 長い候補から短い候補へ順に試す（より多くの重複を除去するため）
			for (let candidateLength = MAX_OVERLAP; candidateLength >= MIN_OVERLAP; candidateLength -= STEP_SIZE) {
				// 前のチャンクの末尾から候補テキストを抽出
				const candidateStart = Math.max(0, previousText.length - candidateLength);
			const candidateText = previousText.slice(candidateStart);

			// 候補が短すぎる場合はスキップ
			if (candidateText.length < MIN_OVERLAP || this.splitsValue(previousText, candidateStart)) {
				continue;
			}

			// 次のチャンクの最初の1000文字内ですべての一致を検索
			const matches = this.findAllMatchesInRange(
				candidateText,
				currentText,
				0,  // 検索開始位置
				Math.min(SEARCH_RANGE, currentText.length),  // 検索終了位置
				SIMILARITY_THRESHOLD
			);

			if (matches.length > 0) {
				// Log match details
				// The overlap belongs at the head of the current chunk. Choosing a later
				// repeated phrase can silently discard valid text between the two matches.
				const boundaryMatch = matches[0];
				if (!boundaryMatch) {
					continue;
				}
					OverlapDebugger.logMatchFound({
						kind: 'ngram',
						matchLength: boundaryMatch.length,
						matchPositionInPrevious: previousText.length - candidateLength, // previous start position
						matchPositionInCurrent: boundaryMatch.position,
						similarity: boundaryMatch.similarity
					});

				if (matches.length > 1) {
					this.logger.debug('Multiple overlap matches detected', {
						matchCount: matches.length,
						candidateLength
					});
				}

				const matchEndInCurrent = boundaryMatch.position + boundaryMatch.length;
				const rawAfterMatch = this.removeMatchedSpan(currentText, boundaryMatch.position, matchEndInCurrent);
				const trimmedText = rawAfterMatch.trimStart();
				const connector = this.determineInlineConnector(previousText, rawAfterMatch);

				OverlapDebugger.logFinalResult(trimmedText, connector);
				return { trimmedText, connector, matchFound: true };
			}
		}

			OverlapDebugger.logNoMatchFound();
			return {
				trimmedText: currentText,
				connector: ' ',
				matchFound: false
			};
		}

		// すべての一致を検索するヘルパーメソッド
		private findAllMatchesInRange(
			candidateText: string,
			searchText: string,
		searchStart: number,
		searchEnd: number,
		similarityThreshold: number
	): Array<{ position: number; length: number; similarity: number }> {
		const matches: Array<{ position: number; length: number; similarity: number }> = [];
		const candidateLength = candidateText.length;

		// n-gramサイズを動的に決定（短いテキストには小さいn-gram）
		const nGramSize = getOptimalNGramSize(candidateLength, 'overlap');

		const anchor = candidateText.slice(0, 4);
		const values = this.protectedValues(candidateText);
		// スライディングウィンドウで検索
		for (let pos = searchStart; pos <= searchEnd - candidateLength; pos++) {
			if (!searchText.startsWith(anchor, pos) || this.splitsValue(searchText, pos) ||
				this.splitsValue(searchText, pos + candidateLength)) {
				continue;
			}
			const targetText = searchText.slice(pos, pos + candidateLength);
			if (values !== this.protectedValues(targetText) || this.comparableSpeech(candidateText) !== this.comparableSpeech(targetText)) {
				continue;
			}

			// 正規化してn-gram類似度を計算
				const similarity = calculateNormalizedNGramSimilarity(
					candidateText,
					targetText,
					nGramSize,
					{
						removeSpaces: true,
						removePunctuation: true,
						unifyKana: true,
						toLowerCase: true
						}
				);

			if (similarity >= similarityThreshold) {
				matches.push({ position: pos, length: candidateLength, similarity });

				// 次の検索は現在の一致の後から開始（重複を避ける）
				// Skip forward by a configurable ratio to avoid overlapping matches
				const skipRatio = this.mergingConfig.overlapDetection?.matchSkipRatio ?? 0.5;
				pos += Math.floor(candidateLength * skipRatio);
			}
		}

		return matches;
	}

	// A later match only proves the matched span overlaps. Earlier speech may be unique.
	private removeMatchedSpan(text: string, start: number, end: number): string {
		let prefix = text.slice(0, start);
		const suffix = text.slice(end);
		if (!/[\p{L}\p{N}\p{S}_-]/u.test(prefix)) {
			return suffix;
		}
		// A shared sentence ending may belong to a new correction before the overlap.
		if (!/[。！？.!?]\s*$/u.test(prefix)) {
			const ending = text.slice(start, end).match(/^[^。！？.!?]*[。！？.!?]/u)?.[0];
			if (ending && ending.length < 12 && end - start - ending.length >= 12) {
				prefix += ending;
			}
		}
		const left = prefix.trimEnd();
		const right = suffix.trimStart();
		const separator = /[A-Za-z0-9.,!?]$/.test(left) && /^[A-Za-z0-9]/.test(right) ? ' ' : '';
		return ' ' + left + separator + right;
	}

		private determineInlineConnector(previousText: string, nextTextRaw: string): string {
			const previousTrimmed = previousText.trimEnd();
			if (!previousTrimmed) {
				return '';
			}
			if (/[\s\u3000]$/.test(previousText)) {
				return '';
			}
			if (!nextTextRaw) {
				return '';
			}

			const nextTrimmed = nextTextRaw.trimStart();
			if (nextTrimmed.length === 0) {
				return '';
			}

			const hadLeadingWhitespace = nextTextRaw.length !== nextTrimmed.length;
			if (!hadLeadingWhitespace) {
				return '';
			}

			// Preserve a single space between ASCII-ish tokens when the model emitted whitespace.
			const previousLastSignificant = this.getLastSignificantChar(previousTrimmed);
			const nextFirst = nextTrimmed[0];
			if (!previousLastSignificant || !nextFirst) {
				return '';
			}

			const nextStartsAsciiWord = /[A-Za-z0-9]/.test(nextFirst);
			if (!nextStartsAsciiWord) {
				return '';
			}

			const previousAsciiWordOrPunct = /[A-Za-z0-9.,!?;:]/.test(previousLastSignificant);
			return previousAsciiWordOrPunct ? ' ' : '';
		}

		private getLastSignificantChar(text: string): string | null {
			let index = text.length - 1;
			while (index >= 0) {
				const char = text[index];
				if (!char) {
					index--;
					continue;
				}
				if (/[\s\u3000]/.test(char)) {
					index--;
					continue;
				}
				break;
			}

			while (index >= 0) {
				const char = text[index];
				if (!char) {
					index--;
					continue;
				}
				if (/[」』”’"'）)\]】〉》〕］}]/.test(char)) {
					index--;
					continue;
				}
				break;
			}

			if (index < 0) {
				return null;
			}
			return text[index] ?? null;
		}

		private findExactOverlapFallback(
			previousText: string,
			currentText: string,
			minOverlapLength: number,
			maxOverlapLength: number,
			searchRangeInNext: number,
			options?: {
				maxLeadingGapInCurrent?: number;
				maxTrailingGapInPrevious?: number;
			}
		): { trimmedText: string; connector: string; positionInCurrent: number } | null {
		// If the fuzzy suffix-based match fails, try an exact longest-common-substring match
		// within the previous tail and current head windows. This helps when the overlap exists
		// but does not reach the very end of the previous chunk due to transcription drift.
		// Keep this threshold configurable (via overlapDetection.minOverlapLength).
		// We also apply strict positional constraints to reduce false positives.
			const minExactLength = Math.max(12, minOverlapLength);
			const tailWindow = Math.min(previousText.length, Math.max(500, maxOverlapLength));
			const headWindow = Math.min(currentText.length, Math.max(500, searchRangeInNext));

		const previousTailStart = Math.max(0, previousText.length - tailWindow);
		const previousTail = previousText.slice(previousTailStart);
		const currentHead = currentText.slice(0, headWindow);

		// Guardrails to reduce false positives:
		// - The match must be near the beginning of the current chunk text
		// - The match must be near the end of the previous chunk text
			const maxLeadingGapInCurrent = options?.maxLeadingGapInCurrent ?? Math.max(60, Math.floor(headWindow * 0.25));
			const maxTrailingGapInPrevious = options?.maxTrailingGapInPrevious ?? Math.max(200, Math.floor(tailWindow * 0.8));

		const match = this.findLongestCommonSubstringWithConstraints(previousTail, currentHead, {
			minLength: minExactLength,
			maxStartInText2: maxLeadingGapInCurrent,
			minEndInText1: Math.max(0, previousTail.length - maxTrailingGapInPrevious)
		});
		if (!match) {
			return null;
		}

		const positionInPrevious = previousTailStart + match.positionInText1;
		const positionInCurrent = match.positionInText2;
		const matchEndInPrevious = positionInPrevious + match.length;
		const trailingGapInPrevious = previousText.length - matchEndInPrevious;

			OverlapDebugger.logMatchFound({
				kind: 'exact',
				matchLength: match.length,
				matchPositionInPrevious: positionInPrevious,
				matchPositionInCurrent: positionInCurrent
			});

		const matchEndInCurrent = positionInCurrent + match.length;
		if (this.splitsValue(previousText, positionInPrevious) || this.splitsValue(currentText, positionInCurrent) ||
			this.splitsValue(previousText, matchEndInPrevious) || this.splitsValue(currentText, matchEndInCurrent)) {
			return null;
		}
		const rawAfterMatch = this.removeMatchedSpan(currentText, positionInCurrent, matchEndInCurrent);
		const trimmedText = rawAfterMatch.trimStart();
		const connector = this.determineInlineConnector(previousText, rawAfterMatch);
		this.logger.debug('Exact overlap match used', {
			matchLength: match.length,
			positionInPrevious,
			positionInCurrent,
			trailingGapInPrevious,
			tailWindow,
			headWindow,
			trimAdvance: 0
		});
		OverlapDebugger.logFinalResult(trimmedText, connector);
		return { trimmedText, connector, positionInCurrent };
	}

		private findNormalizedExactOverlapFallback(
			previousText: string,
			currentText: string,
			minOverlapLength: number,
			maxOverlapLength: number,
			searchRangeInNext: number,
			options?: {
				maxLeadingGapInCurrent?: number;
				maxTrailingGapInPrevious?: number;
			}
		): { trimmedText: string; connector: string; positionInCurrent: number } | null {
			const minExactLength = Math.max(12, minOverlapLength);
			const tailWindow = Math.min(previousText.length, Math.max(500, maxOverlapLength));
			const headWindow = Math.min(currentText.length, Math.max(500, searchRangeInNext));

		const previousTailStart = Math.max(0, previousText.length - tailWindow);
		const previousTail = previousText.slice(previousTailStart);
		const currentHead = currentText.slice(0, headWindow);

		const normalization = {
			removeSpaces: true,
			removePunctuation: true,
			unifyKana: true,
			toLowerCase: true
		} as const;

		const previousNormalized = this.normalizeTextWithIndexMap(previousTail, normalization);
		const currentNormalized = this.normalizeTextWithIndexMap(currentHead, normalization);
		if (previousNormalized.normalized.length === 0 || currentNormalized.normalized.length === 0) {
			return null;
		}

			const maxLeadingGapInCurrent = options?.maxLeadingGapInCurrent ?? Math.max(60, Math.floor(headWindow * 0.25));
			const maxTrailingGapInPrevious = options?.maxTrailingGapInPrevious ?? Math.max(200, Math.floor(tailWindow * 0.8));

		const match = this.findLongestCommonSubstringWithConstraints(
			previousNormalized.normalized,
			currentNormalized.normalized,
			{
				minLength: minExactLength,
				maxStartInText2: maxLeadingGapInCurrent,
				minEndInText1: Math.max(0, previousNormalized.normalized.length - maxTrailingGapInPrevious)
			}
		);
		if (!match) {
			return null;
		}

		const originalMatchStartInCurrent = currentNormalized.indexMap[match.positionInText2];
		const originalMatchEndInCurrent = currentNormalized.indexMap[match.positionInText2 + match.length - 1];
		const originalMatchStartInPrevious = previousNormalized.indexMap[match.positionInText1];
		const originalMatchEndInPrevious = previousNormalized.indexMap[match.positionInText1 + match.length - 1];
		if (
			originalMatchStartInCurrent === undefined ||
			originalMatchEndInCurrent === undefined ||
			originalMatchStartInPrevious === undefined ||
			originalMatchEndInPrevious === undefined
		) {
			return null;
		}

		const positionInPrevious = previousTailStart + originalMatchStartInPrevious;
		const positionInCurrent = originalMatchStartInCurrent;
		const matchEndInPrevious = previousTailStart + originalMatchEndInPrevious + 1;
		const trailingGapInPrevious = previousText.length - matchEndInPrevious;

			OverlapDebugger.logMatchFound({
				kind: 'normalizedExact',
				matchLength: match.length,
				matchPositionInPrevious: positionInPrevious,
				matchPositionInCurrent: positionInCurrent
			});

		if (this.splitsValue(previousText, positionInPrevious) || this.splitsValue(currentText, positionInCurrent) ||
			this.splitsValue(previousText, matchEndInPrevious) || this.splitsValue(currentText, originalMatchEndInCurrent + 1)) {
			return null;
		}
		const left = previousText.slice(positionInPrevious, matchEndInPrevious);
		const right = currentText.slice(positionInCurrent, originalMatchEndInCurrent + 1);
		if (this.comparableSpeech(left) !== this.comparableSpeech(right) ||
			this.protectedValues(left) !== this.protectedValues(right)) {
			return null;
		}
		const rawMatchEndInCurrentExclusive = this.advancePastSkippableChars(
			currentText,
			originalMatchEndInCurrent + 1,
			normalization
		);
		const rawAfterMatch = this.removeMatchedSpan(currentText, positionInCurrent, rawMatchEndInCurrentExclusive);
		const trimmedText = rawAfterMatch.trimStart();
		const connector = this.determineInlineConnector(previousText, rawAfterMatch);

		this.logger.debug('Normalized exact overlap match used', {
			matchLength: match.length,
			positionInPrevious,
			positionInCurrent,
			trailingGapInPrevious,
			tailWindow,
			headWindow,
			trimAdvance: rawMatchEndInCurrentExclusive - (originalMatchEndInCurrent + 1)
		});
		OverlapDebugger.logFinalResult(trimmedText, connector);
		return { trimmedText, connector, positionInCurrent };
	}

	private isNumericSeparator(text: string, index: number): boolean {
		return /[.,:/，．：／]/.test(text[index] ?? '') &&
			/\p{N}/u.test(text[index - 1] ?? '') && /\p{N}/u.test(text[index + 1] ?? '');
	}

	// A matching suffix of an identifier or signed amount is not a standalone overlap.
	private splitsValue(text: string, index: number): boolean {
		const adjacent = text.slice(Math.max(0, index - 1), index + 1).normalize('NFKC');
		return this.isNumericSeparator(text, index) || this.isNumericSeparator(text, index - 1) ||
			/^[A-Za-z0-9_+−-]{2}$/.test(adjacent) || /^[〇零一二三四五六七八九十百千万億兆]{2}$/.test(adjacent);
	}

	// Compare only standalone yen amounts. Reject positional kanji strings,
	// leading zeros, malformed units and fragments of identifiers or decimals.
	private normalizeYen(text: string): string {
		return text.replace(/[0-9〇零一二三四五六七八九十百千万億兆][0-9,〇零一二三四五六七八九十百千万億兆]*円/gu, (raw: string, offset: number) => {
			if (/[A-Za-z0-9_+−.,:/-]/u.test(text[offset - 1] ?? '')) {
				return raw;
			}
			if (/^[1-9]\d{0,2}(?:,\d{3})+円$/u.test(raw)) {
				return raw.replace(/,/gu, '');
			}
			const digits = raw.slice(0, -1);
			const arabicDigits = (part: string) => part.replace(/[一二三四五六七八九]/gu,
				char => String('〇一二三四五六七八九'.indexOf(char)));
			if (/^[1-9]\d*円$/u.test(raw)) {
				return raw;
			}
			const groups = digits.split('万');
			if (groups.length > 2 || !groups[0]) {
				return raw;
			}
			let value = 0;
			for (const group of groups) {
				if (/^[1-9]\d{0,3}$/u.test(group)) {
					value = value * 10000 + Number(group);
					continue;
				}
				const match = /^(?:([1-9]?)千)?(?:([1-9]?)百)?(?:([1-9]?)十)?([1-9]?)$/u.exec(arabicDigits(group));
				if (!match) {
					return raw;
				}
				const [, thousands, hundreds, tens, ones] = match;
				const coefficient = (digit?: string) => digit === undefined ? 0 : Number(digit || 1);
				value = value * 10000 + coefficient(thousands) * 1000 +
					coefficient(hundreds) * 100 + coefficient(tens) * 10 + Number(ones);
			}
			return String(value) + '円';
		});
	}

	// Similarity alone cannot distinguish a correction from recognition drift.
	private protectedValues(text: string): string {
		return (this.normalizeYen(text.normalize('NFKC')).match(/[A-Za-z0-9_+−-]+(?:[.,:/][0-9]+)*|[〇零一二三四五六七八九十百千万億兆]+|円|ない|なく|なかった|ません|訂正|取り消し|\p{S}/gu) ?? []).join(' ');
	}

	private comparableSpeech(text: string): string {
		return this.normalizeYen(text.normalize('NFKC')).replace(/[\s。、！？!?]/gu, '');
	}

	private hasChangedRepetition(left: string, right: string): boolean {
		const counts = (text: string) => {
			const result = new Map<string, number>();
			for (const sentence of text.match(/[^。！？]+[。！？]+/gu) ?? []) {
				const key = sentence.trim();
				result.set(key, (result.get(key) ?? 0) + 1);
			}
			return result;
		};
		const prior = counts(left);
		const incoming = counts(right);
		for (const key of new Set([...prior.keys(), ...incoming.keys()])) {
			const a = prior.get(key) ?? 0;
			const b = incoming.get(key) ?? 0;
			if (a !== b && Math.max(a, b) > 1) {
				return true;
			}
		}
		return false;
	}

	// Insert disputed readings immediately before the next shared sentence.
	// Leave the unmatched tail on each side intact, including cut-off speech.
	private reconcileConflict(previous: string, current: string, start: number, end: number): BoundaryMatch | 'conflict' {
		if (start && !/[。！？]\s*$/u.test(previous.slice(0, start))) {
			return 'conflict';
		}
		const left = previous.slice(start);
		const right = current.slice(0, end);
		const sentences = (text: string) => Array.from(text.matchAll(/[^。！？]+[。！？]+/gu));
		const prior = sentences(left);
		const incoming = new Map(sentences(right).map(match => [match[0], match.index]));
		let replacement = '';
		let copied = 0;
		let consumed = 0;
		let sharedLength = 0;
		for (const [index, match] of prior.entries()) {
			const sentence = match[0];
			const position = incoming.get(sentence);
			if (position === undefined || position < consumed || (!index && position !== 0) ||
				left.indexOf(sentence) !== left.lastIndexOf(sentence) ||
				right.indexOf(sentence) !== right.lastIndexOf(sentence)) {
				if (!index) {
					return 'conflict';
				}
				continue;
			}
			replacement += left.slice(copied, match.index) + right.slice(consumed, position) + sentence;
			copied = match.index + sentence.length;
			consumed = position + sentence.length;
			sharedLength += sentence.trim().length;
		}
		if (sharedLength < 12) {
			return 'conflict';
		}
		return {
			previousSuffix: { length: left.length, replacement: replacement + left.slice(copied) },
			trimmedText: current.slice(consumed),
			connector: ''
		};
	}

	private findFuzzyBoundaryOverlap(
		previousText: string,
		currentText: string,
		minOverlapLength: number,
		maxOverlapLength: number,
		similarityThreshold: number,
		minimumForFullTrim: number
	): BoundaryMatch | 'conflict' | null {
		const normalization = {
			removeSpaces: true,
			removePunctuation: true,
			unifyKana: true,
			toLowerCase: true
		} as const;
		const previousNormalized = this.normalizeTextWithIndexMap(previousText, normalization);
		const currentNormalized = this.normalizeTextWithIndexMap(currentText.slice(0, 2 * maxOverlapLength + 64), normalization);
		const previousTailLength = Math.min(
			maxOverlapLength,
			previousNormalized.normalized.length
		);
		const currentHeadLength = Math.min(
			currentNormalized.normalized.length,
			Math.max(maxOverlapLength + 32, Math.ceil(maxOverlapLength * 1.5))
		);
		if (previousTailLength < minOverlapLength || currentHeadLength < minOverlapLength) {
			return null;
		}

		const previousTail = previousNormalized.normalized.slice(-previousTailLength);
		const currentHead = currentNormalized.normalized.slice(0, currentHeadLength);
		// Only align suffixes anchored at the first spoken characters. A shifted
		// match must use span removal so speech before it survives.
		const anchor = currentHead.slice(0, 4);
		let best: {
			previousLength: number;
			currentPrefixLength: number;
			similarity: number;
		} | null = null;

		for (
			let start = previousTail.indexOf(anchor);
			start >= 0 && start <= previousTail.length - minOverlapLength;
			start = previousTail.indexOf(anchor, start + 1)
		) {
			const previousLength = previousTail.length - start;
			const previousSuffix = previousTail.slice(-previousLength);
			const minPrefixLength = Math.max(
				minOverlapLength,
				Math.floor(previousLength * 0.65)
			);
			const maxPrefixLength = Math.min(
				currentHead.length,
				Math.ceil(previousLength * 1.35) + 16
			);
			if (minPrefixLength > maxPrefixLength) {
				continue;
			}

			const alignment = this.findBestPrefixEditAlignment(
				previousSuffix,
				currentHead,
				minPrefixLength,
				maxPrefixLength
			);
			if (!alignment) {
				continue;
			}

			const isBetter = !best ||
				alignment.similarity > best.similarity + 0.001 ||
				(
					Math.abs(alignment.similarity - best.similarity) <= 0.001 &&
					previousLength > best.previousLength
				);
			if (isBetter) {
				best = {
					previousLength,
					currentPrefixLength: alignment.prefixLength,
					similarity: alignment.similarity
				};
			}
		}

		if (!best || best.similarity < similarityThreshold) {
			return null;
		}

		const originalMatchEnd = currentNormalized.indexMap[best.currentPrefixLength - 1];
		if (originalMatchEnd === undefined) {
			return null;
		}
		const originalStart = previousNormalized.indexMap[previousNormalized.normalized.length - best.previousLength];
		if (originalStart === undefined || this.splitsValue(previousText, originalStart) ||
			this.splitsValue(currentText, originalMatchEnd + 1)) {
			return 'conflict';
		}
		const rawMatchEndExclusive = this.advancePastSkippableChars(
			currentText,
			originalMatchEnd + 1,
			normalization
		);
		const previousSpan = previousText.slice(originalStart);
		const currentSpan = currentText.slice(0, rawMatchEndExclusive);
		if (this.comparableSpeech(previousSpan) !== this.comparableSpeech(currentSpan) ||
			this.protectedValues(previousSpan) !== this.protectedValues(currentSpan) ||
			this.hasChangedRepetition(previousSpan, currentSpan)) {
			return this.reconcileConflict(previousText, currentText, originalStart, rawMatchEndExclusive);
		}
		if (Math.min(best.previousLength, best.currentPrefixLength) < minimumForFullTrim) {
			return null;
		}
		const rawAfterMatch = currentText.slice(rawMatchEndExclusive);
		this.logger.debug('Fuzzy boundary overlap match used', {
			previousLength: best.previousLength,
			currentPrefixLength: best.currentPrefixLength,
			similarity: best.similarity,
			similarityThreshold
		});
		return {
			trimmedText: rawAfterMatch.trimStart(),
			connector: this.determineInlineConnector(previousText, rawAfterMatch)
		};
	}

	private findBestPrefixEditAlignment(
		left: string,
		right: string,
		minPrefixLength: number,
		maxPrefixLength: number
	): { prefixLength: number; similarity: number } | null {
		if (!left || !right || minPrefixLength > maxPrefixLength) {
			return null;
		}

		const boundedRight = right.slice(0, maxPrefixLength);
		let previousRow = Array.from({ length: boundedRight.length + 1 }, (_, index) => index);
		for (let leftIndex = 1; leftIndex <= left.length; leftIndex++) {
			const currentRow = new Array<number>(boundedRight.length + 1).fill(0);
			currentRow[0] = leftIndex;
			for (let rightIndex = 1; rightIndex <= boundedRight.length; rightIndex++) {
				const substitutionCost = left[leftIndex - 1] === boundedRight[rightIndex - 1] ? 0 : 1;
				currentRow[rightIndex] = Math.min(
					(previousRow[rightIndex] ?? 0) + 1,
					(currentRow[rightIndex - 1] ?? 0) + 1,
					(previousRow[rightIndex - 1] ?? 0) + substitutionCost
				);
			}
			previousRow = currentRow;
		}

		let best: { prefixLength: number; similarity: number } | null = null;
		for (let prefixLength = minPrefixLength; prefixLength <= boundedRight.length; prefixLength++) {
			const distance = previousRow[prefixLength];
			if (distance === undefined) {
				continue;
			}
			const similarity = 1 - distance / Math.max(left.length, prefixLength);
			if (
				!best ||
				similarity > best.similarity + 0.001 ||
				(Math.abs(similarity - best.similarity) <= 0.001 && prefixLength > best.prefixLength)
			) {
				best = { prefixLength, similarity };
			}
		}

		return best;
	}

		private normalizeTextWithIndexMap(
			text: string,
			options: {
				removeSpaces: boolean;
				removePunctuation: boolean;
				unifyKana: boolean;
				toLowerCase: boolean;
			}
		): { normalized: string; indexMap: number[] } {
			const indexMap: number[] = [];
			const punctuationRegex = /[。、！？「」『』（）｛｝［］【】〈〉《》・…ー，．：；‐‑‒–—―.,!?"'’‘“”(){}[\]<>:;]/;
			const whitespaceRegex = /[\s\u3000]/;
			const formatCharRegex = /\p{Cf}/u;

			let normalized = '';
			for (let i = 0; i < text.length; i++) {
				const originalChar = text[i];
				if (!originalChar) {
					continue;
				}

				const nfkc = originalChar.normalize('NFKC');
				for (const rawChar of nfkc) {
					let char = rawChar;
					if (!char) {
						continue;
					}

					if (formatCharRegex.test(char)) {
						continue;
					}

					if (options.toLowerCase) {
						char = char.toLowerCase();
					}

					if (options.removePunctuation && punctuationRegex.test(char) &&
						!this.isNumericSeparator(text, i)) {
						continue;
					}

					if (options.removeSpaces && whitespaceRegex.test(char)) {
						continue;
					}

					if (options.unifyKana) {
						const charCode = char.charCodeAt(0);
						if (charCode >= 0x30A1 && charCode <= 0x30F6) {
							char = String.fromCharCode(charCode - 0x60);
						}
					}

					normalized += char;
					indexMap.push(i);
				}
			}

			return { normalized, indexMap };
		}

		private advancePastSkippableChars(
			text: string,
			startIndex: number,
			options: {
				removeSpaces: boolean;
				removePunctuation: boolean;
			}
		): number {
			const punctuationRegex = /[。、！？「」『』（）｛｝［］【】〈〉《》・…ー，．：；‐‑‒–—―.,!?"'’‘“”(){}[\]<>:;]/;
			const whitespaceRegex = /[\s\u3000]/;
			const formatCharRegex = /\p{Cf}/u;

			let index = startIndex;
			while (index < text.length) {
				const char = text[index];
				if (!char) {
					index++;
					continue;
				}

				if (formatCharRegex.test(char)) {
					index++;
					continue;
				}

				if (options.removeSpaces && whitespaceRegex.test(char)) {
					index++;
					continue;
				}

			if (options.removePunctuation && punctuationRegex.test(char) && !this.isNumericSeparator(text, index)) {
				index++;
				continue;
			}

			break;
		}

		return index;
	}

	private findLongestCommonSubstringWithConstraints(
		text1: string,
		text2: string,
		constraints: {
			minLength: number;
			maxStartInText2: number;
			minEndInText1: number;
		}
	): { length: number; positionInText1: number; positionInText2: number } | null {
		if (text1.length === 0 || text2.length === 0) {
			return null;
		}

		if (constraints.maxStartInText2 === 0 && constraints.minEndInText1 === text1.length) {
			for (let length = Math.min(text1.length, text2.length); length >= constraints.minLength; length--) {
				if (text1.endsWith(text2.slice(0, length))) {
					return { length, positionInText1: text1.length - length, positionInText2: 0 };
				}
			}
			return null;
		}

		// Dynamic programming approach (O(n*m)) to find the longest common substring
		// that satisfies the constraints (helps avoid picking a long but irrelevant match).
		const dp = new Array<number>(text2.length + 1).fill(0);
		let bestLength = 0;
		let bestEndPosInText1 = 0;
		let bestEndPosInText2 = 0;
		let bestStartPosInText2 = Number.POSITIVE_INFINITY;

		for (let i = 1; i <= text1.length; i++) {
			let prevDiagonal = 0;
			for (let j = 1; j <= text2.length; j++) {
				const temp = dp[j] ?? 0;
				if (text1[i - 1] === text2[j - 1]) {
					const newValue = prevDiagonal + 1;
					dp[j] = newValue;

					if (newValue >= constraints.minLength) {
						const startInText2 = j - newValue;
						const endsNearText1Tail = i >= constraints.minEndInText1;
						const startsNearText2Head = startInText2 <= constraints.maxStartInText2;

						if (endsNearText1Tail && startsNearText2Head) {
							// A later, slightly longer repeated phrase is not a safer boundary:
							// trimming through it would delete everything before that repetition.
							const isBetter =
								startInText2 < bestStartPosInText2 ||
								(startInText2 === bestStartPosInText2 && i > bestEndPosInText1) ||
								(startInText2 === bestStartPosInText2 && i === bestEndPosInText1 && newValue > bestLength);

							if (isBetter) {
								bestLength = newValue;
								bestEndPosInText1 = i;
								bestEndPosInText2 = j;
								bestStartPosInText2 = startInText2;
							}
						}
					}
				} else {
					dp[j] = 0;
				}
				prevDiagonal = temp;
			}
		}

		if (bestLength < constraints.minLength) {
			return null;
		}

		return {
			length: bestLength,
			positionInText1: bestEndPosInText1 - bestLength,
			positionInText2: bestEndPosInText2 - bestLength
		};
	}

	/** Reconcile only speech actually returned by adjacent overlapping uploads. */
	mergeSegments(results: TranscriptionResult[]): TranscriptionSegment[] {
		const merged: TranscriptionSegment[] = [];
		let previous: TranscriptionSegment[] = [];
		let previousEnd = 0;
		const threshold = this.mergingConfig.overlapThreshold ?? 0.5;
		const edgeTolerance = 0.5;
		const key = (text: string) => text.normalize('NFKC').trim().replace(/[。！？.!?]+$/u, '');

		for (const result of [...results].sort((a, b) => a.startTime - b.startTime)) {
			const cut = previousEnd;
			const candidates = cut > result.startTime
				? previous.filter(segment => segment.end > result.startTime)
				: [];
			previous = [];
			previousEnd = result.endTime;
			if (!result.success) {
				continue;
			}
			for (const segment of result.segments ?? []) {
				const text = key(segment.text);
				const match = candidates.findIndex(other => {
					const overlap = Math.min(segment.end, other.end) - Math.max(segment.start, other.start);
					const shorter = Math.min(segment.end - segment.start, other.end - other.start);
					if (!text || overlap <= 0 || overlap < shorter * threshold) {
						return false;
					}
					const prior = key(other.text);
					const startsAlign = Math.abs(segment.start - other.start) <= edgeTolerance;
					if (text === prior) {
						return startsAlign && Math.abs(segment.end - other.end) <= edgeTolerance;
					}
					// A chunk can end mid-sentence. Prefer a complete continuation
					// only when it starts at the same time and extends the cut.
					return startsAlign && Math.abs(other.end - cut) <= edgeTolerance &&
						segment.end > cut && segment.end > other.end && prior.length >= 4 &&
						text.startsWith(prior) && prior === other.text.trim().normalize('NFKC') &&
						(!this.splitsValue(text, prior.length) || /^[万億兆]/u.test(text.slice(prior.length)));
				});
				const duplicate = candidates[match];
				if (duplicate) {
					candidates.splice(match, 1);
					if (segment.end > duplicate.end) {
						Object.assign(duplicate, segment, { start: Math.min(duplicate.start, segment.start) });
					}
				} else {
					const copy = { ...segment };
					merged.push(copy);
					previous.push(copy);
				}
			}
		}
		merged.sort((a, b) => a.start - b.start);
		const sourceTime = this.sourceTime;
		if (sourceTime) {
			for (const segment of merged) {
				segment.start = sourceTime(segment.start, 'start');
				segment.end = Math.max(segment.start, sourceTime(segment.end, 'end'));
			}
		}
		return merged;
	}

	/**
	 * Format failed chunk information
	 */
	private formatFailures(failures: TranscriptionResult[]): string {
		if (failures.length === 0) {
			return '';
		}

		const header = failures.length === 1
			? '**処理に失敗したチャンク:**'
			: `**処理に失敗した${failures.length}個のチャンク:**`;

		const details = failures.map(f =>
			`- チャンク ${f.id + 1} (${this.formatTime(this.sourceTime?.(f.startTime, 'start') ?? f.startTime)} - ${this.formatTime(this.sourceTime?.(f.endTime, 'end') ?? f.endTime)}): ${f.error ?? 'Unknown error'}`
		).join('\n');

		return `${header}\n${details}`;
	}

	/**
	 * Format time in MM:SS format
	 */
	private formatTime(seconds: number): string {
		const mins = Math.floor(seconds / 60);
		const secs = Math.floor(seconds % 60);
		return `${mins}:${secs.toString().padStart(2, '0')}`;
	}

	/**
	 * Detect and remove all duplicates in the merged text
	 * This handles cases where the same text appears multiple times,
	 * regardless of chunk boundaries
	 */
	private detectAndRemoveAllDuplicates(text: string, minDuplicateLength: number = 150): string {
		// Get duplicate removal settings from config
		const duplicateRemovalConfig = this.mergingConfig.duplicateRemoval;
		if (!duplicateRemovalConfig?.enabled) {
			return text;
		}

		const duplicateSimilarity = duplicateRemovalConfig.duplicateSimilarityThreshold || 0.9;
		const useFuzzyMatching = duplicateRemovalConfig.useFuzzyMatching !== false;
		let processedText = text;

		// Track processed regions to avoid finding overlapping duplicates
		const processedRegions: Array<{start: number, end: number}> = [];

		// Use sliding window to detect duplicates
		const windowSize = minDuplicateLength; // Use exact minimum length for precision

		// Collect all duplicates first, then remove them in reverse order
		const duplicatesToRemove: Array<{start: number, end: number}> = [];

		// Early exit for texts shorter than 2x minimum duplicate length
		if (processedText.length < minDuplicateLength * 2) {
			return text;
		}

		// Build n-gram index for fast searching if using fuzzy matching
		const nGramSize = getOptimalNGramSize(minDuplicateLength, 'duplicate');
		const nGramIndex = useFuzzyMatching ? buildNGramIndex(processedText, nGramSize, 0) : null;


		// Only search within a reasonable range for performance
		const searchRange = 1000; // Search within 1000 characters as suggested

		for (let i = 0; i < processedText.length - windowSize; i++) {
			// Skip if this position is already part of a found duplicate
			if (processedRegions.some(r => i >= r.start && i < r.end)) {
				continue;
			}

			const candidateText = processedText.slice(i, i + windowSize);

			// Use n-gram index to find potential matches within search range
			const searchStartPos = Math.max(i - searchRange, i + windowSize);
			const searchEndPos = Math.min(i + searchRange, processedText.length);

			let potentialMatches = useFuzzyMatching && nGramIndex ?
				findPotentialMatches(candidateText, nGramIndex, nGramSize, searchStartPos) :
				[{ position: searchStartPos, endPosition: searchEndPos, score: 0 }];

			// Filter matches to stay within search range
			potentialMatches = potentialMatches.filter(m =>
				m.position >= searchStartPos && m.position <= searchEndPos
			);

			// If fuzzy matching found no matches, fall back to checking within range
			if (potentialMatches.length === 0) {
				potentialMatches = [{ position: searchStartPos, endPosition: searchEndPos, score: 0 }];
			}


			for (const match of potentialMatches) {
				let searchStart = match.position;
				const searchEnd = Math.min(match.endPosition, processedText.length);

				while (searchStart <= searchEnd - windowSize) {
					// Skip if this search position overlaps with a found duplicate
					if (processedRegions.some(r => searchStart >= r.start && searchStart < r.end)) {
						const nextRegion = processedRegions.find(r => searchStart >= r.start && searchStart < r.end);
						searchStart = nextRegion ? nextRegion.end : searchStart + 1;
						continue;
					}

					const compareText = processedText.slice(searchStart, searchStart + windowSize);
					let similarity: number;

					if (useFuzzyMatching) {
						// Use normalized n-gram similarity for better speech recognition handling
						similarity = calculateNormalizedNGramSimilarity(
							candidateText,
							compareText,
							nGramSize,
							{
								removeSpaces: true,
								removePunctuation: true,
								unifyKana: true, // Helps match drift between hiragana/katakana across chunks
								toLowerCase: true
							}
						);
					} else {
						// Exact match only
						similarity = candidateText === compareText ? 1.0 : 0.0;
					}


					if (similarity >= duplicateSimilarity) {
						// Found a potential duplicate, try to extend it
						let matchEnd = searchStart + windowSize;

						// Extend while characters match
						while (matchEnd < processedText.length &&
						       i + (matchEnd - searchStart) < processedText.length &&
						       processedText[i + (matchEnd - searchStart)] === processedText[matchEnd]) {
							matchEnd++;
						}

						const fullMatchLength = matchEnd - searchStart;

						if (fullMatchLength >= minDuplicateLength) {
							// Verify the full match still has high similarity
							const fullOrigText = processedText.slice(i, i + fullMatchLength);
							const fullDupText = processedText.slice(searchStart, matchEnd);
							let fullSimilarity: number;

							if (useFuzzyMatching) {
								// Re-calculate with normalized n-gram similarity for the full text
								fullSimilarity = calculateNormalizedNGramSimilarity(
									fullOrigText,
									fullDupText,
									nGramSize,
									{
										removeSpaces: true,
										removePunctuation: true,
										unifyKana: true,
										toLowerCase: true
									}
								);
							} else {
								fullSimilarity = fullOrigText === fullDupText ? 1.0 : 0.0;
							}

							if (fullSimilarity >= duplicateSimilarity) {


								// Add to removal list
								duplicatesToRemove.push({
									start: searchStart,
									end: matchEnd
								});

								// Mark this region as processed
								processedRegions.push({ start: searchStart, end: matchEnd });

								// Skip this entire matched region
								searchStart = matchEnd;
								continue;
							}
						}
					}

					searchStart++;
				}
			}

			// Skip ahead if we found a match starting at position i
			if (processedRegions.some(r => r.start === i)) {
				i += windowSize - 1;
			}
		}

		// Remove duplicates in reverse order to maintain correct positions
		if (duplicatesToRemove.length > 0) {
			// Sort by start position descending
			duplicatesToRemove.sort((a, b) => b.start - a.start);

			let totalRemoved = 0;
			for (const range of duplicatesToRemove) {
				processedText = processedText.slice(0, range.start) + processedText.slice(range.end);
				totalRemoved += range.end - range.start;
			}
			this.logger.info('Removed duplicate text segments', {
				segmentsRemoved: duplicatesToRemove.length,
				totalCharacters: totalRemoved
			});
		} else {
			this.logger.debug('No duplicates detected during merge');
		}

		return processedText;
	}


	/**
	 * Merge with timestamps included in the output text
	 */
	mergeWithTimestampsFormatted(
		results: TranscriptionResult[],
		options: Partial<MergeOptions> = {}
	): string {
		const opts = { ...this.defaultOptions, ...options };
		const validResults = results.filter(r => r.success && r.segments);

		if (validResults.length === 0) {
			return this.simpleMerge(results, opts.separator);
		}

		const mergedSegments = this.mergeSegments(results);

		// Format segments with timestamps
		const formattedSegments = mergedSegments.map(segment => {
			const startTime = this.formatTime(segment.start);
			const endTime = this.formatTime(segment.end);
			const sanitizedText = segment.text
				.replace(/\r\n/g, '\n')
				.replace(/\r/g, '\n')
				.replace(/\s+/g, ' ')
				.trim();
			return `[${startTime} → ${endTime}] ${sanitizedText}`;
		});

		// Join with line breaks (one timestamp per line)
		let output = formattedSegments.join('\n');

		// Apply duplicate removal to the formatted output if enabled
		// Note: For GPT-4o, this is disabled as overlap removal is handled during merge
		if (this.mergingConfig.duplicateRemoval?.enabled) {
			const minLength = this.mergingConfig.duplicateRemoval.minDuplicateLength || 150;


			// Apply duplicate removal to the formatted text
			// This will remove duplicate segments including their timestamps
			output = this.detectAndRemoveAllDuplicates(output, minLength);
		}

		// Add failure information if requested
		const failedResults = results.filter(r => !r.success);
		if (opts.includeFailures && failedResults.length > 0) {
			output += '\n\n---\n' + this.formatFailures(failedResults);
		}

		return output.trim();
	}
}
