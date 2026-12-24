import { DEFAULT_API_SETTINGS } from '../../../src/ApiSettings';
import { PostProcessingService } from '../../../src/application/services/PostProcessingService';

import type { ContextualCorrection } from '../../../src/ApiSettings';
import type { TranscriptionMetaInfo } from '../../../src/core/transcription/TranscriptionTypes';
import type { PostProcessingClient } from '../../../src/infrastructure/api/openai/PostProcessingClient';

describe('PostProcessingService dictionary guidance', () => {
	it('selects guidance per segment and falls back only the failed segment', async () => {
		const prefix = '開発でこーでっくすを使います。';
		const firstSegment = `${prefix}${'あ'.repeat(15000 - prefix.length)}`;
		const secondSegment = 'APIでおーぷんえーあいを使います。';
		const transcription = firstSegment + secondSegment;
		const processTranscription = jest
			.fn()
			.mockResolvedValueOnce({
				processedText: firstSegment.replace('こーでっくす', 'Codex'),
				modelUsed: 'gpt-6.1-terra'
			})
			.mockRejectedValueOnce(new Error('temporary failure'));
		const client = { processTranscription } as unknown as PostProcessingClient;
		const settings = structuredClone(DEFAULT_API_SETTINGS);
		settings.postProcessingEnabled = true;
		const service = new PostProcessingService(settings, client);
		const metaInfo: TranscriptionMetaInfo = {
			rawContent: '',
			language: 'ja',
			enablePostProcessing: true
		};
		const contextualCorrections: ContextualCorrection[] = [
			{
				from: ['こーでっくす'],
				to: 'Codex',
				priority: 5,
				contextKeywords: ['開発']
			},
			{
				from: ['おーぷんえーあい'],
				to: 'OpenAI',
				priority: 4,
				contextKeywords: ['API']
			}
		];

		const result = await service.processTranscription(
			transcription,
			metaInfo,
			contextualCorrections
		);

		expect(processTranscription).toHaveBeenCalledTimes(2);
		expect(processTranscription.mock.calls[0]?.[3]).toContain('こーでっくす → Codex');
		expect(processTranscription.mock.calls[0]?.[3]).not.toContain('おーぷんえーあい → OpenAI');
		expect(processTranscription.mock.calls[1]?.[3]).toContain('おーぷんえーあい → OpenAI');
		expect(processTranscription.mock.calls[1]?.[3]).not.toContain('こーでっくす → Codex');
		expect(result.processingResult).toMatchObject({ fallbackCount: 1, modelUsed: 'gpt-6.1-terra' });
		expect(result.processedText).toBe(
			firstSegment.replace('こーでっくす', 'Codex') + secondSegment
		);
	});
});

describe('PostProcessingService recovery', () => {
	const metaInfo = { rawContent: 'Keywords: Alpha\n' + 'Example '.repeat(500), language: 'en', enablePostProcessing: true };

	it('preserves all segments on full fallback, including a surrogate pair at the limit', async () => {
		const source = 'あ'.repeat(14999) + '😀\n  末尾  ';
		const processTranscription = jest.fn().mockResolvedValue({ processedText: 'ignored', modelUsed: 'none' });
		const client = { processTranscription } as unknown as PostProcessingClient;
		const service = new PostProcessingService(DEFAULT_API_SETTINGS, client);
		const result = await service.processTranscription(source, { ...metaInfo, rawContent: '' });
		expect(processTranscription.mock.calls[1]?.[0]).toBe('😀\n  末尾  ');
		expect(result.processedText).toBe(source);
		expect(result.processingResult).toMatchObject({ fallbackCount: 2, modelUsed: 'none' });
	});

	it('uses local metadata after a reduction failure', async () => {
		const reduceMetaInfo = jest.fn().mockRejectedValue(new Error('Invalid metadata'));
		const processTranscription = jest.fn().mockResolvedValue({ processedText: 'Example', modelUsed: 'gpt-6.1-terra' });
		const client = { reduceMetaInfo, processTranscription } as unknown as PostProcessingClient;
		const result = await new PostProcessingService(DEFAULT_API_SETTINGS, client).processTranscription('Example', metaInfo);
		expect(reduceMetaInfo).toHaveBeenCalledTimes(1);
		expect(processTranscription.mock.calls[0]?.[2]).toEqual(['Alpha']);
		expect(result.processingResult.fallbackCount).toBe(0);
	});

	it('propagates metadata cancellation without starting proofreading', async () => {
		const error = new DOMException('Cancelled', 'AbortError');
		const reduceMetaInfo = jest.fn().mockRejectedValue(error);
		const processTranscription = jest.fn();
		const client = { reduceMetaInfo, processTranscription } as unknown as PostProcessingClient;
		const service = new PostProcessingService(DEFAULT_API_SETTINGS, client);
		await expect(service.processTranscription('Example', metaInfo)).rejects.toBe(error);
		expect(processTranscription).not.toHaveBeenCalled();
	});

	it('propagates cancellation during the final segment', async () => {
		const controller = new AbortController();
		const processTranscription = jest.fn().mockImplementation(() => {
			controller.abort();
			return Promise.resolve({ processedText: 'Example', modelUsed: 'gpt-6.1-terra' });
		});
		const client = { processTranscription } as unknown as PostProcessingClient;
		const service = new PostProcessingService(DEFAULT_API_SETTINGS, client);
		await expect(service.processTranscription('Example', { ...metaInfo, rawContent: '' }, [], controller.signal))
			.rejects.toMatchObject({ name: 'AbortError' });
	});
});

describe('post-processing prompt language', () => {
	it.each([
		['auto', '这是中文测试内容。', 'auto'],
		['auto', '開発計画を確認します。', 'auto'],
		['ja', '東京都議会', 'ja'],
		['ko', 'API', 'ko']
	])('resolves %s for %s', async (language, text, expected) => {
		const processTranscription = jest.fn().mockResolvedValue({ processedText: text, modelUsed: 'gpt-6.1-terra' });
		const client = { processTranscription } as unknown as PostProcessingClient;
		const service = new PostProcessingService({ ...DEFAULT_API_SETTINGS, language }, client);
		await service.processTranscription(text, { rawContent: '', language, enablePostProcessing: true });
		expect(processTranscription.mock.calls[0]?.[5]).toBe(expected);
	});
});

it.each([true, false])('bounds metadata reused across mixed-language segments (local fallback %s)', async local => {
	const context = 'A'.repeat(9000);
	const reduceMetaInfo = local ? jest.fn().mockRejectedValue(new Error('bad JSON'))
		: jest.fn().mockResolvedValue({ context, keywords: [] });
	const processTranscription = jest.fn((text: string, _context: string, _keywords: string[],
		_guidance: string, _signal: AbortSignal | undefined, _language: string) =>
		Promise.resolve({ processedText: text, modelUsed: 'gpt-6.1-terra' }));
	const client = { processTranscription, reduceMetaInfo } as unknown as PostProcessingClient;
	const text = 'English words. '.repeat(3000) + '日本語の発話。';
	const service = new PostProcessingService({ ...DEFAULT_API_SETTINGS, language: 'auto' }, client);
	const result = await service.processTranscription(text, { rawContent: context, language: 'en', enablePostProcessing: true });
	expect(result.processedText).toBe(text);
	expect(processTranscription.mock.calls.length).toBeGreaterThan(1);
	for (const call of processTranscription.mock.calls) {
		expect(call[1]).toHaveLength(600);
		expect(call[5]).toBe('auto');
	}
});
