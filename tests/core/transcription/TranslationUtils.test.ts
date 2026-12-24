import { createTranslationMetadata, getRecommendedTranslationChunks } from '../../../src/core/transcription/TranslationUtils';

describe('translation handoff', () => {
	it('uses the transcript language when estimating each chunk', () => {
		const text = '長い会話。'.repeat(1000);
		const meta = createTranslationMetadata(text, 'ja');
		expect(meta.targetModel).toBe('gpt-6-luna');
		expect(meta.needsChunking).toBe(true);
		expect(meta.chunks.every(chunk => chunk.estimatedTokens <= meta.optimalChunkSize)).toBe(true);
		expect(meta.chunks.map(({ boundaries }) => text.slice(boundaries.start, boundaries.end)).join('')).toBe(text);
	});

	it('keeps supplementary characters intact at split and overlap boundaries', () => {
		const text = 'a🔊音楽🎵b';
		for (const overlapSize of [0, 1]) {
			const chunks = getRecommendedTranslationChunks(text, { maxTokens: 1, overlapSize });
			expect(chunks.every(chunk => decodeURIComponent(encodeURIComponent(chunk.text)) === chunk.text)).toBe(true);
			if (!overlapSize) {
				expect(chunks.map(chunk => chunk.text).join('')).toBe(text);
			}
		}
	});

	it('advances for tiny limits and rejects invalid budgets', () => {
		const text = 'abcdefghij';
		const chunks = getRecommendedTranslationChunks(text, { maxTokens: 2, overlapSize: 1 });
		expect(chunks.map(chunk => chunk.text)).toEqual(['abcde', 'efghi', 'ij']);
		expect(() => getRecommendedTranslationChunks(text, { maxTokens: 0 })).toThrow(RangeError);
	});
});
