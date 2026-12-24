import { GPT4oTranscriptionService } from '../../../../src/application/services/GPT4oTranscriptionService';
import { WhisperTranscriptionService } from '../../../../src/application/services/WhisperTranscriptionService';
import { TailRepeatCleaner } from '../../../../src/core/transcription/cleaners/TailRepeatCleaner';
import { TimestampsTailRepeatCleaner } from '../../../../src/core/transcription/cleaners/TimestampsTailRepeatCleaner';

const JA_CONTEXT = '本日は設備更新の計画について話し合います。最初に倉庫の温度管理を担当者が報告しました。冷蔵庫は春に交換する予定です。配送車両については見積もりを三社から取りました。燃費と積載量を比べた結果、中型車が候補に残っています。安全講習は毎月開催し、欠席者には録画を配布します。';
const EN_CONTEXT = 'Welcome everyone. Rain delayed our trip to Boston. My brother fixed the old kitchen window before lunch while I painted a fence behind the garage. Budget? We have six hundred dollars left. ';
const JA_END = '最後に昼食の案内です。';

describe('GPT Transcribe cleaning content preservation', () => {
	beforeEach(() => {
		jest.spyOn(console, 'debug').mockImplementation(() => undefined);
		jest.spyOn(console, 'warn').mockImplementation(() => undefined);
		jest.spyOn(console, 'error').mockImplementation(() => undefined);
	});

	afterEach(() => {
		jest.restoreAllMocks();
	});

	const clean = (text: string, language: string): Promise<string> =>
		new GPT4oTranscriptionService('synthetic-key', 'gpt-transcribe')
			.cleanText(text, language, { audioDuration: 120 });

	it.each(['en', 'auto'])('keeps different sentences that share most letters (%s)', async (language) => {
		const speech = 'The first report covers sales in northern regions. The other section details finance and marketing. The third one describes operations in the south.';

		expect(await clean(EN_CONTEXT + speech, language)).toContain(speech);
	});

	it.each([
		['a reference to a past meeting', '前回の内容を振り返ると、予算は三百万円に決まりました。'],
		['two numbered results', '検査番号12の測定結果は正常範囲内でした。検査番号21の測定結果は正常範囲内でした。'],
		['three numbered results', '検査番号12の測定結果は正常範囲内でした。検査番号21の測定結果は正常範囲内でした。検査番号11の測定結果は正常範囲内でした。'],
		['swapped speakers', '田中さんが佐藤さんに資料を渡しました。佐藤さんが田中さんに資料を渡しました。'],
		['a phrase spoken twice', '確認します。確認します。'],
		['a longer request spoken twice', 'よろしくお願いいたします。よろしくお願いいたします。'],
		['a request spoken three times', '折り返しご連絡をお願いいたします。'.repeat(3)],
		['a number with many zeros', '総額は10000000000円です。'],
		['repeated digit groups', '番号は 12345 12345 12345 です。']
	])('keeps %s', async (_name, speech) => {
		expect(await clean(JA_CONTEXT + speech + JA_END, 'ja')).toBe(JA_CONTEXT + speech + JA_END);
	});

	it.each([
		['−5', '+5', '5'],
		['1.25', '12.5', '125'],
		['5 mW', '5 MW', '5 W']
	])('preserves distinct measurements %s, %s and %s', (...values) => {
		const text = [JA_CONTEXT, ...values.map(value => `測定値は${value}です。`)].join('\n\n');
		expect(new TailRepeatCleaner().clean(text, 'ja').cleanedText).toBe(text);
	});

	it('preserves quoted phrases within a discussion', async () => {
		const speech = 'We heard "Thanks for watching" and "Please subscribe" in the video.';
		expect(await clean(EN_CONTEXT + speech, 'en')).toContain(speech);
	});

	it('keeps repeated short replies to different questions', async () => {
		const text = `${JA_CONTEXT}\n\n賛成の方は。\n\nはい。\n\n反対の方は。\n\nはい。\n\n${JA_END}`;

		const cleaned = await clean(text, 'ja');

		expect(cleaned.match(/はい。/g)).toHaveLength(2);
	});

	it('does not strip characters from words when limiting standalone tokens', async () => {
		const items = Array.from({ length: 6 }, (_, index) => `品${index} は 値${index}`).join(' ');
		const text = `${JA_CONTEXT}${items} これは母の本です。`;

		expect(await clean(text, 'ja')).toBe(text);
	});

	it('still limits a consecutive standalone token loop', async () => {
		const cleaned = await clean(`${JA_CONTEXT} ${'は '.repeat(12)}${JA_END}`, 'ja');

		expect(cleaned).toContain(`${'は '.repeat(5)}${JA_END}`);
		expect(cleaned).not.toContain('は '.repeat(6));
		expect(cleaned).toContain('冷蔵庫は春に交換する予定です。');
	});

	it.each([
		['sentence', '次の資料を確認してください。'],
		['short phrase', '確認します。'],
		['long sentence', '次の会議では保管場所の変更と担当者の引き継ぎについて順番に説明します。']
	])('still compresses a repeated %s loop', async (_name, phrase) => {
		const cleaned = await clean(JA_CONTEXT + phrase.repeat(6) + JA_END, 'ja');

		expect(cleaned).toBe(JA_CONTEXT + phrase + JA_END);
	});

	it('still removes an adjacent copy of a long paragraph', async () => {
		const paragraph = '次の会議では保管場所の変更と担当者の引き継ぎについて順番に説明します。';

		const cleaned = await clean(`${JA_CONTEXT}\n\n${paragraph}\n\n${paragraph}\n\n${JA_END}`, 'ja');

		expect(cleaned.split(paragraph)).toHaveLength(2);
	});

	it('keeps three timestamped replies at the end of a recording', async () => {
		const text = ['[0:00 → 0:03]', '[0:18 → 0:21]', '[0:25 → 0:28]']
			.map(time => time + ' 折り返しご連絡をお願いいたします。').join('\n');
		const service = new WhisperTranscriptionService('synthetic-key', 'whisper-1-ts');
		expect(await service.cleanText(text, 'ja')).toBe(text);
	});

	it('keeps distinct numbered sentences at the transcript tail', () => {
		const lines = [12, 21, 11].map(id => `検査番号${id}の測定結果は正常範囲内でした。`);
		const timestamped = lines.map((line, index) => `[0:0${index} → 0:0${index + 1}] ${line}`).join('\n');

		expect(new TailRepeatCleaner().clean(lines.join(''), 'ja').cleanedText).toBe(lines.join(''));
		expect(new TimestampsTailRepeatCleaner().clean(timestamped, 'ja').cleanedText).toBe(timestamped);
	});
});
