import { TranscriptionMerger } from '../../../src/core/transcription/TranscriptionMerger';
import { OverlapAnalyzer } from '../../../src/core/utils/OverlapAnalyzer';

describe('TranscriptionMerger.mergeWithOverlapRemoval', () => {
	const originalConsoleWarn = console.warn;
	const originalConsoleDebug = console.debug;

	beforeEach(() => {
		console.warn = jest.fn();
		console.debug = jest.fn();
	});

	afterEach(() => {
		console.warn = originalConsoleWarn;
		console.debug = originalConsoleDebug;
	});

	const anchor = '会議では配布資料の最新版を使って進捗を確認し、各部署から届いた報告をもとに次回の作業内容と担当者を決めます。';
	const merge = (...texts: string[]) => new TranscriptionMerger('gpt-transcribe').mergeWithOverlapRemoval(
		texts.map((text, id) => ({ id, text, startTime: id * 30, endTime: id * 30 + 60, success: true }))
	);

	const opening = '本日の見積書を全員で読み合わせます。';
	const closing = '明日の午後に発注先へ連絡します。';
	const next = '次の案件に移ります。';

	it.each(['120,000円', '十二万円', '１２００００円'])('matches 12万円 with %s', amount => {
		const left = opening + '送料は12万円です。' + closing;
		expect(merge(left, opening + '送料は' + amount + 'です。' + closing + next)).toBe(left + next);
	});

	it.each(['三万五千円', '35000円', '３万５千円'])('compares equal yen amounts without rewriting %s', amount => {
		const left = opening + '送料は3万5千円です。' + closing;
		expect(merge(left, opening + '送料は' + amount + 'です。' + closing + next)).toBe(left + next);
	});

	it.each([
		['開催地は大阪です。', '開催地は京都です。'],
		['送料は12万円です。', '送料は121,000円です。'],
		['送料は12万円です。', '送料は1,20000円です。'],
		['送料は三万五千円です。', '送料は3万6千円です。'],
		['番号は0035円です。', '番号は三十五円です。'],
		['送料は三五円です。', '送料は35円です。'],
		['送料は三百千円です。', '送料は1300円です。'],
		['送料は三万五千円です。', '送料は3万5千円ではない。'],
		['番号はA-3万5千円です。', '番号はA-三万五千円です。'],
		['一、手順を確認します。', 'い、手順を確認します。'],
		['発注します。', '発注しません。'],
		['発注します。', '訂正、発注します。']
	])('keeps both readings of %s in place between unique sentences', (left, right) => {
		expect(merge(opening + left + closing, opening + right + closing + next))
			.toBe(opening + left + right + closing + next);
	});

	it('keeps a repeated response inside the aligned overlap', () => {
		const repeated = '了解。了解。';
		const result = merge(opening + '了解。' + anchor, opening + repeated + anchor + next);
		expect(result).toContain(repeated);
		expect(result.endsWith(anchor + next)).toBe(true);
		expect(result.split(anchor)).toHaveLength(2);
	});

	it('limits uniqueness to the aligned span and preserves an earlier occurrence', () => {
		const before = opening + '休憩します。';
		const left = '納期は五月です。';
		const right = '納期は六月です。';
		expect(merge(before + opening + left + closing, opening + right + closing + next))
			.toBe(before + opening + left + right + closing + next);
	});

	it('preserves repeated speech and both trailing readings after a conflict', () => {
		const left = '費用は百円です。';
		const right = '費用は二百円です。';
		const repeat = '了解。了解。';
		expect(merge(opening + left + closing + '再確認。', opening + right + closing + repeat + next))
			.toBe(opening + left + right + closing + '再確認。' + repeat + next);
	});

	it.each(['1.5', '1,500', '1:30', '1/2', '１．５'])('preserves numeric punctuation inside %s across a cut', value => {
		const phrase = '本日の計測結果を確認して報告します。測定値は';
		const merged = merge(phrase + value[0], phrase + value + 'です。');
		expect(merged).toContain(phrase + value + 'です。');
		expect(merged).not.toContain(phrase + value.slice(0, 1) + value.slice(2) + 'です。');
	});

	it('preserves a change in the case of a unit even when normalized text matches', () => {
		const first = '今回の試験における定格出力の測定結果は120mWです。';
		const second = first.replace('mW', 'MW');
		const result = merge(first, second + next);
		expect(result).toContain(first);
		expect(result).toContain(second);
	});

	it('keeps conflicting short wording before an aligned sentence ending', () => {
		const body = anchor.repeat(2);
		const result = merge('ゆっくり着席しました。' + body, '早く着席しました。' + body + '以上です。');
		expect(result).toContain('ゆっくり着席しました。');
		expect(result).toContain('早く着席しました。');
	});

	it.each(['訂正です。', '納期は六月です。'])('keeps a short correction before a long overlap: %s', prefix => {
		const left = '前の説明です。' + anchor;
		expect(merge(left, prefix + anchor + '続きです。')).toBe(left + prefix + '続きです。');
	});

	it.each([
		['A-101', 'A-102'],
		['A-101', 'B-101'],
		['-15', '15'],
		['+15', '−15'],
		['1.5', '15'],
		['五月', '六月']
	])('keeps both statements when %s changes to %s', (before, after) => {
		const statement = (value: string) => '今回の会議で各担当者に連絡した確認対象の値は' + value + 'です。' + anchor;
		const merged = merge(statement(before), statement(after) + '以上です。');
		expect(merged).toContain('今回の会議で各担当者に連絡した確認対象の値は' + after + 'です。');
		expect(merged).toContain(statement(before));
		expect(merged.endsWith('以上です。')).toBe(true);
	});

	it.each([
		['-15', '15'],
		['15', '-15'],
		['A-101', 'B-101'],
		['101', '201']
	])('does not trim inside a leading value changing from %s to %s', (before, after) => {
		const body = 'について各部署の責任者に変更内容を連絡して確認を依頼しました。';
		expect(merge(before + body, after + body)).toBe(before + body + '\n\n' + after + body);
	});

	it('keeps a correction before a punctuation variant and an intentional repeat later', () => {
		const variant = anchor.replace('進捗を', '進捗を、');
		const continuation = '後続の発言です。'.repeat(80);
		expect(merge(anchor, '訂正です。' + variant + 'もう一度。' + anchor + continuation))
			.toBe(anchor + '訂正です。もう一度。' + anchor + continuation);
		expect(merge(anchor, '訂正です。' + variant + 'もう一度。' + anchor))
			.toBe(anchor + '訂正です。もう一度。' + anchor);
	});

	it('prefers an earlier short normalized overlap to a long verbatim restatement', () => {
		const short = '各部署から届いた報告をもとに次回の作業内容と担当者を決めます。';
		const variation = short.replace('もとに', 'もとに、');
		const restatement = 'もう一度繰り返します。' + anchor + '以上です。';
		expect(merge(anchor, '訂正です。' + variation + restatement))
			.toBe(anchor + '訂正です。' + restatement);
	});

	it('passes a bounded tail to boundary analysis while retaining the full recording', () => {
		const analyze = jest.spyOn(OverlapAnalyzer, 'analyzeOverlapProblem');
		try {
			const bodies = Array.from({ length: 8 }, (_, id) => '本文' + id + '内容。'.repeat(1200));
			const chunks = bodies.map((body, id) => (id ? anchor : '') + body + anchor);
			expect(merge(...chunks)).toBe(bodies.map(body => body + anchor).join(''));
			expect(analyze).toHaveBeenCalledTimes(chunks.length - 1);
			for (const [, , tail] of analyze.mock.calls) {
				expect(tail.length).toBeLessThanOrEqual(1000);
				expect(tail.endsWith(anchor)).toBe(true);
			}
		} finally {
			analyze.mockRestore();
		}
	});

	it('keeps a lone sentence repeated in two long uploads without segment times', () => {
		const results = [0, 270].map((startTime, id) => ({
			id, text: anchor, startTime, endTime: startTime + 300, success: true
		}));
		expect(new TranscriptionMerger('gpt-transcribe').mergeWithOverlapRemoval(results))
			.toBe(anchor + '\n\n' + anchor);
	});

	it.each(['はい。', '', anchor])('keeps a later repetition after a sparse middle chunk: %s', middle => {
		const results = [anchor, middle, anchor + '以上です。'].map((text, id) => ({
			id, text, startTime: id * 270, endTime: id * 270 + 300, success: true
		}));
		const merged = new TranscriptionMerger('gpt-transcribe').mergeWithOverlapRemoval(results);
		// A repeated full response cannot establish when the middle utterance
		// occurred, so it must not suppress speech in the third upload.
		expect(merged).toBe([anchor, middle, anchor + '以上です。'].filter(Boolean).join('\n\n'));
	});

	it('preserves intentional repetition and a signed value across three chunks', () => {
		const short = '毎週の定例会議で各部署の進捗を共有します。';
		const variant = '毎週の定例会議で、各部署の進捗を共有します。';
		expect(merge(anchor, anchor + '確認します。確認します。' + short, variant + '-15です。'))
			.toBe(anchor + '確認します。確認します。' + short + '-15です。');
	});

	it('keeps every measurement across two hours of out-of-order chunk results', () => {
		const lines = Array.from({ length: 720 }, (_, i) =>
			`記録番号は${1001 + i}です。丸い時計と四角い箱を並べ、測定した気温は${i % 40}.5度でした。`
		);
		const chunks = Array.from({ length: 27 }, (_, id) => {
			const text = lines.slice(id * 27, id * 27 + 30).join('');
			return {
				id, startTime: id * 270, endTime: Math.min(7200, id * 270 + 300), success: true,
				text: id % 2 ? text.replace(/並べ、/g, '並べ ') : text
			};
		});
		const result = new TranscriptionMerger('gpt-transcribe').mergeWithOverlapRemoval(chunks.reverse());
		const normalize = (text: string) => text.replace(/[、\s]/g, '');
		expect(normalize(result)).toBe(normalize(lines.join('')));
	});

	it.each([
		['会議では配布資料の最新版を使って進捗を確認します。', '会議では配布資料の最新版を使って進捗を確認します。'],
		['会議では配布資料の最新版を使って進捗を確認します。', '会議では、配布資料の最新版を使って、進捗を確認します。'],
		['We are going to review the results of the current production cycle.', 'We are going to review the results of the current production cycle.']
	])('keeps new speech before a repeated anchor (%s)', (left, right) => {
		const merger = new TranscriptionMerger('gpt-transcribe');
		const prefix = '重要な変更です。納期は五月から六月に延期されました。';
		const suffix = '次に担当者を決めます。';
		const merged = merger.mergeWithOverlapRemoval([
			{ id: 0, startTime: 0, endTime: 60, success: true, text: left },
			{ id: 1, startTime: 30, endTime: 90, success: true, text: prefix + right + suffix }
		]);
		expect(merged).toContain(prefix);
		expect(merged).toContain(suffix);
		expect(merged.split(left)).toHaveLength(2);
	});

	it('keeps the configured separator when overlap is expected but no match is found', () => {
		const merger = new TranscriptionMerger('gpt-4o-mini-transcribe');

		const output = merger.mergeWithOverlapRemoval(
			[
				{
					id: 0,
					startTime: 0,
					endTime: 10,
					success: true,
					text: '中途半端'
				},
				{
					id: 1,
					startTime: 8,
					endTime: 18,
					success: true,
					text: '続き'
				}
			],
			{ separator: '\n\n', includeFailures: false }
		);

		expect(output).toContain('中途半端\n\n続き');
	});
});
