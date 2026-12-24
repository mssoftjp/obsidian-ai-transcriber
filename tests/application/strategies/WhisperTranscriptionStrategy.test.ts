import { WhisperTranscriptionStrategy } from '../../../src/application/strategies/WhisperTranscriptionStrategy';

import { speechTimeline } from '../../../src/vad/SpeechTimeline';

import type { TranscriptionService } from '../../../src/core/transcription/TranscriptionService';
import type { TranscriptionResult } from '../../../src/core/transcription/TranscriptionTypes';

describe('WhisperTranscriptionStrategy', () => {
	const timestampStrategy = () => new WhisperTranscriptionStrategy({
		modelId: 'whisper-1-ts', cleanText: async (text: string) => text
	} as unknown as TranscriptionService);

	it('restores recording times in text and segments after range selection and silence removal', async () => {
		const result = { ...createResult(0, '前。後。', 0, 7), segments: [
			{ start: 0, end: 3, text: '前。' }, { start: 3, end: 7, text: '後。' }
		] };
		const map = speechTimeline([{ start: 60, end: 63 }, { start: 80, end: 85 }], 16000, 84 * 16000, 600);
		const strategy = new WhisperTranscriptionStrategy({
			modelId: 'whisper-1-ts', transcribe: async () => result, cleanText: async (text: string) => text
		} as unknown as TranscriptionService, undefined, map);
		const output = await strategy.execute([{
			id: 0, data: new ArrayBuffer(8), startTime: 0, endTime: 7, hasOverlap: false, overlapDuration: 0
		}], { language: 'ja', timestamps: true });
		expect(output.text).toBe('[11:00 → 11:03] 前。\n[11:20 → 11:24] 後。');
		expect(output.segments).toEqual([
			{ start: 660, end: 663, text: '前。' }, { start: 680, end: 684, text: '後。' }
		]);
	});

	it('keeps speech missing from a previous upload, including gaps between segments', async () => {
		const first = { ...createResult(0, '前です。後です。', 0, 25), segments: [
			{ start: 0, end: 20, text: '前です。' }, { start: 21, end: 22, text: '後です。' }
		] };
		const next = { ...createResult(1, '次です。', 20, 45), segments: [
			{ start: 20, end: 21, text: '補足です。' },
			{ start: 22, end: 24.8, text: '予算は300万円。' },
			{ start: 25, end: 45, text: '次です。' }
		] };
		expect(await timestampStrategy().mergeResults([next, first])).toBe(
			'[0:00 → 0:20] 前です。\n[0:20 → 0:21] 補足です。\n[0:21 → 0:22] 後です。\n[0:22 → 0:24] 予算は300万円。\n[0:25 → 0:45] 次です。'
		);
	});

	it('keeps separate replies and uses the complete boundary sentence without mutating inputs', async () => {
		const first = { ...createResult(0, 'はい。はい。予算は三百', 0, 25), segments: [
			{ start: 5, end: 6, text: 'はい。' }, { start: 12, end: 13, text: 'はい。' },
			{ start: 20, end: 25, text: '予算は三百' }
		] };
		const second = createResult(1, '予算は三百万円です。', 20, 26);
		const snapshot = structuredClone(first);
		expect(await timestampStrategy().mergeResults([first, second])).toBe(
			'[0:05 → 0:06] はい。\n[0:12 → 0:13] はい。\n[0:20 → 0:26] 予算は三百万円です。'
		);
		expect(first).toEqual(snapshot);
	});

	it('matches one copy per overlap, preserving further replies in the same upload', async () => {
		const second = { ...createResult(1, 'はい。はい。', 20, 45), segments: [
			{ start: 20, end: 21, text: 'はい' }, { start: 21, end: 22, text: 'はい。' }
		] };
		const merged = await timestampStrategy().mergeResults([createResult(0, 'はい。', 20, 21), second]);
		expect(merged).toBe('[0:20 → 0:21] はい。\n[0:21 → 0:22] はい。');
	});

	it.each([
		['確認します', 22, 23, '確認しますか。', 22.3, 24],
		['はい。', 22, 23.2, 'はい。', 22.9, 23.4]
	] as const)('keeps separate utterances during an upload overlap: %s', async (a, startA, endA, b, startB, endB) => {
		const merged = await timestampStrategy().mergeResults([
			{ ...createResult(0, a, 0, 25), segments: [{ text: a, start: startA, end: endA }] },
			{ ...createResult(1, b, 20, 45), segments: [{ text: b, start: startB, end: endB }] }
		]);
		expect(merged.split('\n').map(line => line.split('] ')[1])).toEqual([a, b]);
	});

	it('keeps a changed amount even at identical timestamps', async () => {
		const merged = await timestampStrategy().mergeResults([
			createResult(0, '予算は300万円。', 20, 25), createResult(1, '予算は350万円。', 20, 25)
		]);
		expect(merged).toContain('予算は300万円。');
		expect(merged).toContain('予算は350万円。');
	});

	it('does not count a batch before its results arrive', async () => {
		const counts: number[] = [];
		const service = {
			modelId: 'whisper-1',
			transcribe: jest.fn(async () => createResult(0, 'Hello', 0, 1))
		} as unknown as TranscriptionService;
		const strategy = new WhisperTranscriptionStrategy(service, progress => counts.push(progress.currentChunk));
		const run = strategy.processChunks([{
			id: 0, data: new ArrayBuffer(8), startTime: 0, endTime: 1, hasOverlap: false, overlapDuration: 0
		}], { language: 'en' });
		expect(counts).toEqual([0]);
		await run;
		expect(counts).toEqual([0, 1]);
	});

	it('removes a punctuation and spacing variant repeated at a chunk boundary', async () => {
		const service = {
			modelId: 'whisper-1',
			cleanText: jest.fn(async (text: string) => text)
		} as unknown as TranscriptionService;
		const strategy = new WhisperTranscriptionStrategy(service);
		const results: TranscriptionResult[] = [
			createResult(
				0,
				'第一章、識別番号は101です。第一章の結論は、順序を守って次へ進むことです。',
				0,
				25
			),
			createResult(
				1,
				'の結論は順序を守って次へ進む ことです 第二章、識別番号は202です。',
				20,
				45
			)
		];

		const merged = await strategy.mergeResults(results);

		expect(merged).toBe(
			'第一章、識別番号は101です。第一章の結論は、順序を守って次へ進むことです。第二章、識別番号は202です。'
		);
	});

	it('keeps distinct verbs even when the rest of the sentence matches', async () => {
		const service = {
			modelId: 'whisper-1',
			cleanText: jest.fn(async (text: string) => text)
		} as unknown as TranscriptionService;
		const strategy = new WhisperTranscriptionStrategy(service);
		const results: TranscriptionResult[] = [
			createResult(
				0,
				'第三章です。ここでも同じ言い回しをもう一度使います。',
				40,
				65
			),
			createResult(
				1,
				'ここでも同じ言い回しをもう一度作ります。次の文章へ進みます。',
				60,
				85
			)
		];

		const merged = await strategy.mergeResults(results);

		expect(merged).toBe('第三章です。ここでも同じ言い回しをもう一度使います。\n\nここでも同じ言い回しをもう一度作ります。次の文章へ進みます。');
	});

	it('preserves a similar but distinct sentence when its beginning differs', async () => {
		const service = {
			modelId: 'whisper-1',
			cleanText: jest.fn(async (text: string) => text)
		} as unknown as TranscriptionService;
		const strategy = new WhisperTranscriptionStrategy(service);
		const results: TranscriptionResult[] = [
			createResult(0, '青い資料と丸い時計について確認しました。', 80, 105),
			createResult(1, '赤い資料と三角の時計について確認しました。次へ進みます。', 100, 125)
		];

		const merged = await strategy.mergeResults(results);

		expect(merged).toBe(
			'青い資料と丸い時計について確認しました。\n\n赤い資料と三角の時計について確認しました。次へ進みます。'
		);
	});

	it('retains different words despite overlapping segment times in legacy text', async () => {
		const service = {
			modelId: 'whisper-1',
			cleanText: jest.fn(async (text: string) => text)
		} as unknown as TranscriptionService;
		const strategy = new WhisperTranscriptionStrategy(service);
		const results: TranscriptionResult[] = [
			{
				...createResult(0, '第一章の本文です。境界の文章です。', 0, 25),
				segments: [
					{ text: '第一章の本文です。', start: 0, end: 20 },
					{ text: '境界の文章です。', start: 20, end: 25 }
				]
			},
			{
				...createResult(1, '表記が大きく異なる境界文です。第二章の本文です。', 20, 45),
				segments: [
					{ text: '表記が大きく異なる境界文です。', start: 20, end: 24.8 },
					{ text: '第二章の本文です。', start: 24.8, end: 45 }
				]
			}
		];

		const merged = await strategy.mergeResults(results);

		expect(merged).toBe('第一章の本文です。境界の文章です。\n\n表記が大きく異なる境界文です。第二章の本文です。');
	});

	it('retains different words during the same interval in timestamped output', async () => {
		const service = {
			modelId: 'whisper-1-ts',
			cleanText: jest.fn(async (text: string) => text)
		} as unknown as TranscriptionService;
		const strategy = new WhisperTranscriptionStrategy(service);
		const results: TranscriptionResult[] = [
			{
				...createResult(0, '第一章です。境界文です。', 0, 25),
				segments: [
					{ text: '第一章です。', start: 0, end: 20 },
					{ text: '境界文です。', start: 20, end: 25 }
				]
			},
			{
				...createResult(1, '異なる表記の境界文です。第二章です。', 20, 45),
				segments: [
					{ text: '異なる表記の境界文です。', start: 20, end: 24.8 },
					{ text: '第二章です。', start: 25, end: 45 }
				]
			}
		];

		const merged = await strategy.mergeResults(results);

		expect(merged).toContain('[0:00 → 0:20] 第一章です。');
		expect(merged).toContain('[0:25 → 0:45] 第二章です。');
		expect(merged).toContain('[0:20 → 0:24] 異なる表記の境界文です。');
	});

	it('compresses a long consecutive block repeated three times in merged text', async () => {
		const service = {
			modelId: 'whisper-1',
			cleanText: jest.fn(async (text: string) => text)
		} as unknown as TranscriptionService;
		const strategy = new WhisperTranscriptionStrategy(service);
		const repeatedBlock = [
			'緑の資料と四角い時計について確認しました。',
			'次の文章は境界付近の欠落を見つけるため固有語アルファと番号五六七八を含みます。',
			'ただしこの直後にある第二章固有の本文は消えてはいけません。'
		].join('');
		const result = createResult(
			0,
			`第二章です。${repeatedBlock}${repeatedBlock}${repeatedBlock}第二章の結論です。`,
			0,
			25
		);

		const merged = await strategy.mergeResults([result]);

		expect(merged).toBe(`第二章です。${repeatedBlock}第二章の結論です。`);
	});
});

function createResult(
	id: number,
	text: string,
	startTime: number,
	endTime: number
): TranscriptionResult {
	return {
		id,
		text,
		startTime,
		endTime,
		success: true,
		segments: [{
			text,
			start: startTime,
			end: endTime
		}]
	};
}
