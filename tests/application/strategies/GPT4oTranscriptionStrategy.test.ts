import { requestUrl } from 'obsidian';

import { GPT4oTranscriptionService } from '../../../src/application/services/GPT4oTranscriptionService';
import { GPT4oTranscriptionStrategy } from '../../../src/application/strategies/GPT4oTranscriptionStrategy';
import { initializeTranslations } from '../../../src/i18n';
import en from '../../../src/i18n/translations/en';
import { ApiClient } from '../../../src/infrastructure/api/ApiClient';

import type { AudioChunk } from '../../../src/core/audio/AudioTypes';
import type { TranscriptionService } from '../../../src/core/transcription/TranscriptionService';
import type {
  ModelSpecificOptions,
  TranscriptionOptions,
  TranscriptionProgress,
  TranscriptionResult
} from '../../../src/core/transcription/TranscriptionTypes';

initializeTranslations({ en, ja: en, ko: en, zh: en });

describe('GPT4oTranscriptionStrategy', () => {
  const originalConsoleDebug = console.debug;
  const originalConsoleError = console.error;
  const originalConsoleWarn = console.warn;

  beforeEach(() => {
    console.debug = jest.fn();
    console.error = jest.fn();
    console.warn = jest.fn();
  });

  afterEach(() => {
    console.debug = originalConsoleDebug;
    console.error = originalConsoleError;
    console.warn = originalConsoleWarn;
  });

  it('preserves sparse repetitions through both merging and real text cleaning', async () => {
    const strategy = new GPT4oTranscriptionStrategy(new GPT4oTranscriptionService('synthetic-key', 'gpt-transcribe'));
    const phrase = '会議では配布資料の最新版を使って進捗を確認し、各部署から届いた報告をもとに次回の作業内容と担当者を決めます。';
    const texts = [phrase, phrase, phrase + '以上です。'];
    const results = texts.map((text, id) => ({
      id, text, startTime: id * 270, endTime: id * 270 + 300, success: true, language: 'ja'
    }));
    expect(await strategy.mergeResults(results.reverse())).toBe(texts.join('\n\n'));
  });

  it('keeps serial chunk processing for legacy models', () => {
    const service = {
      modelId: 'gpt-4o-transcribe'
    } as unknown as TranscriptionService;

    const strategy = new GPT4oTranscriptionStrategy(service);

    expect(strategy.maxConcurrency).toBe(1);
  });

  it('does not send previous transcript text as prompt context', async () => {
    const transcribe = jest.fn(async (
      chunk: AudioChunk,
      _options: TranscriptionOptions,
      _modelOptions?: ModelSpecificOptions
    ): Promise<TranscriptionResult> => ({
      id: chunk.id,
      text: `チャンク${chunk.id + 1}の本文と固有語です。`,
      startTime: chunk.startTime,
      endTime: chunk.endTime,
      success: true
    }));
    const service = {
      modelId: 'gpt-4o-transcribe',
      transcribe
    } as unknown as TranscriptionService;
    const chunks: AudioChunk[] = Array.from({ length: 6 }, (_, id) => ({
      id,
      data: new ArrayBuffer(8),
      startTime: id * 270,
      endTime: id * 270 + 300,
      hasOverlap: id > 0,
      overlapDuration: id > 0 ? 30 : 0
    }));

    const strategy = new GPT4oTranscriptionStrategy(service);
    await strategy.processChunks(chunks, { language: 'ja' });

    expect(transcribe).toHaveBeenCalledTimes(6);
    for (const call of transcribe.mock.calls) {
      expect(call[2]?.gpt4o?.previousContext).toBeUndefined();
    }
  });

  it('does not resend a chunk after an indeterminate local request timeout', async () => {
    const transcribe = jest.fn(async (chunk: AudioChunk): Promise<TranscriptionResult> => ({
      id: chunk.id,
      text: '',
      startTime: chunk.startTime,
      endTime: chunk.endTime,
      success: false,
      error: 'API request exceeded the local 90000ms timeout'
    }));
    const service = {
      modelId: 'gpt-4o-mini-transcribe',
      transcribe
    } as unknown as TranscriptionService;
    const chunk = createChunk();

    const results = await new GPT4oTranscriptionStrategy(service)
      .processChunks([chunk], { language: 'ja' });

    expect(transcribe).toHaveBeenCalledTimes(1);
    expect(results).toHaveLength(1);
    expect(results[0]?.success).toBe(false);
  });

  it('does not automatically resend after an explicit HTTP 408 response', async () => {
    const transcribe = jest.fn(async (chunk: AudioChunk): Promise<TranscriptionResult> => {
      if (transcribe.mock.calls.length === 1) {
        return {
          id: chunk.id,
          text: '',
          startTime: chunk.startTime,
          endTime: chunk.endTime,
          success: false,
          error: 'API Error 408: Request timeout'
        };
      }
      return createResult(chunk.id, '再試行後の結果です。', chunk.startTime, chunk.endTime);
    });
    const service = {
      modelId: 'gpt-4o-mini-transcribe',
      transcribe
    } as unknown as TranscriptionService;
    const chunk = createChunk();

    const results = await new GPT4oTranscriptionStrategy(service)
      .processChunks([chunk], { language: 'ja' });

    expect(transcribe).toHaveBeenCalledTimes(1);
    expect(results).toEqual([expect.objectContaining({
      id: chunk.id,
      success: false,
      error: 'API Error 408: Request timeout'
    })]);
  });

  it('passes requested language to cleanText when language is explicit', async () => {
    const cleanText = jest.fn(async (text: string, _language: string) => text);
    const service = {
      modelId: 'gpt-4o-transcribe',
      cleanText
    } as unknown as TranscriptionService;

    const strategy = new GPT4oTranscriptionStrategy(service);
    await strategy.processChunks([], { language: 'en' });

    const results: TranscriptionResult[] = [{
      id: 0,
      text: 'hello',
      startTime: 0,
      endTime: 1,
      success: true
    }];

    await strategy.mergeResults(results);

    expect(cleanText).toHaveBeenCalledTimes(1);
    expect((cleanText as jest.Mock).mock.calls[0][1]).toBe('en');
  });

  it('normalizes requested language codes (e.g., en-US -> en)', async () => {
    const cleanText = jest.fn(async (text: string, _language: string) => text);
    const service = {
      modelId: 'gpt-4o-transcribe',
      cleanText
    } as unknown as TranscriptionService;

    const strategy = new GPT4oTranscriptionStrategy(service);
    await strategy.processChunks([], { language: 'en-US' });

    const results: TranscriptionResult[] = [{
      id: 0,
      text: 'hello',
      startTime: 0,
      endTime: 1,
      success: true
    }];

    await strategy.mergeResults(results);

    expect(cleanText).toHaveBeenCalledTimes(1);
    expect((cleanText as jest.Mock).mock.calls[0][1]).toBe('en');
  });

  it('normalizes Chinese language codes (e.g., zh-CN -> zh)', async () => {
    const cleanText = jest.fn(async (text: string, _language: string) => text);
    const service = {
      modelId: 'gpt-4o-transcribe',
      cleanText
    } as unknown as TranscriptionService;

    const strategy = new GPT4oTranscriptionStrategy(service);
    await strategy.processChunks([], { language: 'zh-CN' });

    const results: TranscriptionResult[] = [{
      id: 0,
      text: '你好',
      startTime: 0,
      endTime: 1,
      success: true
    }];

    await strategy.mergeResults(results);

    expect(cleanText).toHaveBeenCalledTimes(1);
    expect((cleanText as jest.Mock).mock.calls[0][1]).toBe('zh');
  });

  it('uses detected language when requested language is auto', async () => {
    const cleanText = jest.fn(async (text: string, _language: string) => text);
    const service = {
      modelId: 'gpt-4o-transcribe',
      cleanText
    } as unknown as TranscriptionService;

    const strategy = new GPT4oTranscriptionStrategy(service);
    await strategy.processChunks([], { language: 'auto' });

    const results: TranscriptionResult[] = [{
      id: 0,
      text: '감사합니다',
      startTime: 0,
      endTime: 1,
      success: true,
      language: 'ko'
    }];

    await strategy.mergeResults(results);

    expect(cleanText).toHaveBeenCalledTimes(1);
    expect((cleanText as jest.Mock).mock.calls[0][1]).toBe('ko');
  });

  it('uses detected Chinese language when requested language is auto', async () => {
    const cleanText = jest.fn(async (text: string, _language: string) => text);
    const service = {
      modelId: 'gpt-4o-transcribe',
      cleanText
    } as unknown as TranscriptionService;

    const strategy = new GPT4oTranscriptionStrategy(service);
    await strategy.processChunks([], { language: 'auto' });

    const results: TranscriptionResult[] = [{
      id: 0,
      text: '你好',
      startTime: 0,
      endTime: 1,
      success: true,
      language: 'zh'
    }];

    await strategy.mergeResults(results);

    expect(cleanText).toHaveBeenCalledTimes(1);
    expect((cleanText as jest.Mock).mock.calls[0][1]).toBe('zh');
  });

  it('merges successful chunks in timeline order even when results arrive out of order', async () => {
    const overlap = 'この境界文は十分に長く、順序が乱れた場合でも一度だけ残ることを確認するための固有文章です。';
    const cleanText = jest.fn(async (text: string) => text);
    const service = {
      modelId: 'gpt-4o-transcribe',
      cleanText
    } as unknown as TranscriptionService;
    const strategy = new GPT4oTranscriptionStrategy(service);
    const results: TranscriptionResult[] = [
      createResult(2, `${overlap}第三部です。`, 540, 840),
      createResult(0, `第一部です。${overlap}`, 0, 300),
      createResult(1, `${overlap}第二部です。${overlap}`, 270, 570)
    ];

    const firstBoundary = await strategy.mergeResults([results[1]!, results[2]!]);
    const merged = await strategy.mergeResults(results);

    expect(firstBoundary).toBe(`第一部です。${overlap}第二部です。${overlap}`);
    expect(merged).toBe(`第一部です。${overlap}第二部です。${overlap}第三部です。`);
  });

  it('trims a shifted GPT-4o overlap while preserving new content', async () => {
    const left = '本日は健康づくりの話をします。大阪に行くので、今後大阪府において健康づくりを広げます。';
    const right = 'その中で大阪に行くので、今後大阪府において健康づくりを広げます。次にフレイル予防の話に進みます。';
    const strategy = createMergeStrategy();

    const merged = await strategy.mergeResults([
      createResult(0, left, 0, 60),
      createResult(1, right, 30, 90)
    ]);

    expect(countOccurrences(merged, '大阪に行くので')).toBe(1);
    expect(countOccurrences(merged, '次にフレイル予防の話に進みます')).toBe(1);
  });

  it('trims a GPT-4o overlap after a generated preamble', async () => {
    const overlap = 'フレイルというのは心身の機能が衰え始める状態を指します。';
    const left = `今日は内容を一部抜粋してお話しします。${overlap}`;
    const right = `皆様、ありがとうございます。今日こちらの内容も一部抜粋してお話しいたします。まずですね、ここだけ覚えてください。${overlap}次に予防策の話をします。`;
    const strategy = createMergeStrategy();

    const merged = await strategy.mergeResults([
      createResult(0, left, 0, 90),
      createResult(1, right, 60, 150)
    ]);

    expect(countOccurrences(merged, overlap)).toBe(1);
    expect(countOccurrences(merged, '次に予防策の話をします')).toBe(1);
  });

  it('deduplicates the shared boundary while retaining disputed readings', async () => {
    const anchor = '今回のサンプルは三種類あり、そのうち二種類はすでに使用されています。';
    const previousTail = '完全に安価品に置き換える話ではなく、もう一つ増やしても問題ないかを確認します。それにあたって、匂いを定量的に示せるか検討します。';
    const variedTail = '完全に安価品に置き換える話ではなくもう一つ増やしても問題ないか確認します。それにあたってにおいを定量的に示せるかを検討します。';
    const novelText = '次に分析装置の選定について説明します。';
    const left = `冒頭の説明です。${anchor}${previousTail}`;
    const right = `${anchor}${variedTail}${novelText}`;
    const strategy = createMergeStrategy();

    const merged = await strategy.mergeResults([
      createResult(0, left, 0, 240),
      createResult(1, right, 210, 450)
    ]);

    expect(merged).toBe(`${left}${variedTail}${novelText}`);
  });

  it('preserves a second spoken copy after reconciling the overlapping audio once', async () => {
    const anchor = '今回のサンプルは三種類あり、そのうち二種類はすでに使用されています。';
    const previousTail = '完全に安価品に置き換える話ではなく、もう一つ増やしても問題ないかを確認します。それにあたって、匂いを定量的に示せるか検討します。';
    const variedTailA = '完全に安価品に置き換える話ではなくもう一つ増やしても問題ないか確認します。それにあたってにおいを定量的に示せるかを検討します。';
    const variedTailB = '完全に安価品に置き換える話ではなく、もう一つ増やして問題ないかを確認します。それにあたって匂いを定量的に示せるか検討します。';
    const novelText = 'ここから新しい分析条件の説明に進みます。';
    const left = `冒頭の説明です。${anchor}${previousTail}`;
    const right = `${anchor}${variedTailA}${anchor}${variedTailB}${novelText}`;
    const strategy = createMergeStrategy();

    const merged = await strategy.mergeResults([
      createResult(0, left, 0, 240),
      createResult(1, right, 210, 450)
    ]);

    expect(merged).toBe(`${left}${variedTailA}${anchor}${variedTailB}${novelText}`);
  });

  it('keeps unrelated text when an audio overlap has no confident text match', async () => {
    const left = '前半では原料の調達経路と品質確認の手順について詳しく説明しました。';
    const right = '後半では分析装置の校正方法と測定結果の保存方法について説明します。';
    const strategy = createMergeStrategy();

    const merged = await strategy.mergeResults([
      createResult(0, left, 0, 240),
      createResult(1, right, 210, 450)
    ]);

    expect(merged).toBe(`${left}\n\n${right}`);
  });

  it('preserves a short phrase genuinely repeated after the reconciled boundary', async () => {
    const anchor = '今回のサンプルは三種類あり、そのうち二種類はすでに使用されています。';
    const previousTail = '完全に置き換える話ではなく、追加して問題ないかを確認します。';
    const variedTail = '完全に置き換える話ではなく追加して問題ないか確認します。';
    const repeatedSpeech = '確認します。確認します。';
    const novelText = '次に分析条件を説明します。';
    const left = `冒頭の説明です。${anchor}${previousTail}`;
    const right = `${anchor}${variedTail}${repeatedSpeech}${novelText}`;
    const strategy = createMergeStrategy();

    const merged = await strategy.mergeResults([
      createResult(0, left, 0, 240),
      createResult(1, right, 210, 450)
    ]);

    expect(merged).toBe(`${left}${variedTail}${repeatedSpeech}${novelText}`);
  });

  it('keeps a visible timeline gap when a middle chunk fails', async () => {
    const cleanText = jest.fn(async (text: string) => text);
    const service = {
      modelId: 'gpt-4o-transcribe',
      cleanText
    } as unknown as TranscriptionService;
    const strategy = new GPT4oTranscriptionStrategy(service);
    const results: TranscriptionResult[] = [
      createResult(0, '第一部です。', 0, 300),
      {
        id: 1,
        text: '',
        startTime: 270,
        endTime: 570,
        success: false,
        error: 'network unavailable'
      },
      createResult(2, '第三部です。', 540, 840)
    ];

    const merged = await strategy.mergeResults(results);

    expect(merged).toContain('第一部です。');
    expect(merged).toContain('【欠損: チャンク2 (00:04:30–00:09:30)】');
    expect(merged).toContain('network unavailable');
    expect(merged).toContain('Some chunks (2) failed.');
    expect(merged).toContain('第三部です。');
    expect(merged.indexOf('第一部です。')).toBeLessThan(merged.indexOf('【欠損:'));
    expect(merged.indexOf('【欠損:')).toBeLessThan(merged.indexOf('第三部です。'));
  });

  it.each([false, true])('keeps every gap marker for identical adjacent failures (all failed: %s)', async (allFailed) => {
    const service = new GPT4oTranscriptionService('synthetic-key', 'gpt-transcribe');
    const strategy = new GPT4oTranscriptionStrategy(service);
    const failures = [1, 2, 3].map((id): TranscriptionResult => ({
      ...createResult(id, '', id * 270, id * 270 + 300),
      success: false,
      error: 'API Error 500: The server had an error while processing your request'
    }));
    const results = allFailed
      ? failures
      : [createResult(0, '第一部です。', 0, 300), ...failures, createResult(4, '第五部です。', 1080, 1380)];

    const merged = await strategy.mergeResults(results);

    expect(countOccurrences(merged, '【欠損:')).toBe(3);
    expect(merged).toContain('【欠損: チャンク3 (00:09:00–00:14:00)】');
    expect(countOccurrences(merged, 'API Error 500')).toBe(3);
    expect(merged.split('\n')[0]).toBe('Some chunks (2, 3, 4) failed.');
    if (!allFailed) {
      expect(merged).toContain('第五部です。');
    }
  });
});

describe('GPT4oTranscriptionStrategy parallel gpt-transcribe chunks', () => {
  beforeEach(() => {
    jest.spyOn(console, 'debug').mockImplementation();
    jest.spyOn(console, 'error').mockImplementation();
    jest.spyOn(console, 'warn').mockImplementation();
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('refills two slots, reports monotonic progress and returns timeline order', async () => {
    const { service, transcribe, pending, peak } = createDeferredService('gpt-transcribe');
    const progress: TranscriptionProgress[] = [];
    const run = new GPT4oTranscriptionStrategy(service, update => { progress.push(update); })
      .processChunks(createChunks(4), { language: 'ja' });

    expect(sentIds(transcribe)).toEqual([0, 1]);
    pending.get(1)?.resolve();
    await flush();
    expect(sentIds(transcribe)).toEqual([0, 1, 2]);
    pending.get(2)?.resolve();
    await flush();
    expect(sentIds(transcribe)).toEqual([0, 1, 2, 3]);
    pending.get(3)?.resolve();
    await flush();
    pending.get(0)?.resolve();

    expect((await run).map(result => result.id)).toEqual([0, 1, 2, 3]);
    expect(peak()).toBe(2);
    expect(progress.map(update => update.currentChunk)).toEqual([1, 2, 3, 4]);
    expect(progress.map(update => update.percentage)).toEqual([22.5, 45, 67.5, 90]);
  });

  it.each(['gpt-4o-transcribe', 'gpt-4o-mini-transcribe'])('keeps %s serial with group progress', async (model) => {
    const { service, transcribe, pending, peak } = createDeferredService(model);
    const operations: string[] = [];
    const run = new GPT4oTranscriptionStrategy(service, update => { operations.push(update.operation); })
      .processChunks(createChunks(2), { language: 'ja' });

    await flush();
    expect(sentIds(transcribe)).toEqual([0]);
    pending.get(0)?.resolve();
    await flush();
    expect(sentIds(transcribe)).toEqual([0, 1]);
    pending.get(1)?.resolve();
    await run;
    expect(peak()).toBe(1);
    expect(operations[0]).toBe('Transcribing chunk 1/2 (group 1/1)');
  });

  it('stops dispatching after cancellation and keeps the finished chunk', async () => {
    const { service, transcribe, pending } = createDeferredService('gpt-transcribe');
    const controller = new AbortController();
    const run = new GPT4oTranscriptionStrategy(service)
      .execute(createChunks(5), { language: 'ja', signal: controller.signal });

    pending.get(0)?.resolve();
    await flush();
    expect(sentIds(transcribe)).toEqual([0, 1, 2]);
    controller.abort();
    pending.get(1)?.reject(new Error('Request cancelled by user'));
    pending.get(2)?.reject(new Error('Request cancelled by user'));

    const result = await run;
    expect(sentIds(transcribe)).toEqual([0, 1, 2]);
    expect(result.partial).toBe(true);
    expect(result.text).toContain('text-0');
  });

  it('continues later chunks after a thrown failure and marks the gap', async () => {
    const { service, transcribe, pending } = createDeferredService('gpt-transcribe');
    const run = new GPT4oTranscriptionStrategy(service)
      .execute(createChunks(4), { language: 'ja' });

    pending.get(1)?.reject(new Error('synthetic failure'));
    await flush();
    pending.get(2)?.resolve();
    await flush();
    pending.get(3)?.resolve();
    pending.get(0)?.resolve();

    const result = await run;
    expect(sentIds(transcribe)).toEqual([0, 1, 2, 3]);
    expect(result.partial).toBe(true);
    expect(result.successfulChunks).toBe(3);
    const positions = ['text-0', '【欠損: チャンク2', 'text-2', 'text-3'].map(text => result.text.indexOf(text));
    expect(positions).not.toContain(-1);
    expect(positions).toEqual([...positions].sort((a, b) => a - b));
  });

  it('finishes every chunk when the progress callback throws', async () => {
    const { service, transcribe, pending } = createDeferredService('gpt-transcribe');
    const run = new GPT4oTranscriptionStrategy(service, () => { throw new Error('display failed'); })
      .processChunks(createChunks(3), { language: 'ja' });

    pending.get(0)?.resolve();
    await flush();
    pending.get(1)?.resolve();
    pending.get(2)?.resolve();

    expect((await run).map(result => result.success)).toEqual([true, true, true]);
    expect(sentIds(transcribe)).toEqual([0, 1, 2]);
  });

  it('blocks a duplicate chunk ID across workers with a one-based message', async () => {
    const { service, transcribe, pending } = createDeferredService('gpt-transcribe');
    const run = new GPT4oTranscriptionStrategy(service)
      .processChunks([createChunk(), createChunk()], { language: 'ja' });

    pending.get(0)?.resolve();
    const results = await run;
    expect(transcribe).toHaveBeenCalledTimes(1);
    expect(results.find(result => !result.success)?.error).toContain('for chunk 1');
  });

  describe('shared 429 cooldown', () => {
    beforeEach(() => {
      jest.useFakeTimers();
      jest.spyOn(ApiClient.prototype as unknown as { getTimerWindow(): Window }, 'getTimerWindow')
        .mockReturnValue(globalThis as unknown as Window);
      jest.mocked(requestUrl).mockReset();
    });

    afterEach(() => {
      jest.useRealTimers();
    });

    async function startRateLimitedRun(signal?: AbortSignal): Promise<Promise<TranscriptionResult[]>[]> {
      const finish: Array<(response: ReturnType<typeof reply>) => void> = [];
      const deferredReply = () => new Promise(resolve => { finish.push(resolve); }) as ReturnType<typeof requestUrl>;
      jest.mocked(requestUrl)
        .mockImplementationOnce(deferredReply)
        .mockImplementationOnce(deferredReply)
        .mockResolvedValue(reply(200));
      const run = new GPT4oTranscriptionStrategy(new GPT4oTranscriptionService('synthetic-key', 'gpt-transcribe'))
        .processChunks(createChunks(3), { language: 'ja', ...(signal ? { signal } : {}) });
      await waitForRequests(2);
      finish[0]?.(reply(429));
      await jest.advanceTimersByTimeAsync(0);
      finish[1]?.(reply(200));
      await jest.advanceTimersByTimeAsync(1000);
      // Boxed so awaiting this helper does not also await the run.
      return [run];
    }

    it('holds the retry and the next chunk until the cooldown ends', async () => {
      const [run] = await startRateLimitedRun();
      expect(requestUrl).toHaveBeenCalledTimes(2);
      await jest.advanceTimersByTimeAsync(5000);
      expect((await run)?.map(result => [result.id, result.success])).toEqual([[0, true], [1, true], [2, true]]);
      expect(requestUrl).toHaveBeenCalledTimes(4);
    });

    it('sends nothing after cancellation during the cooldown', async () => {
      const controller = new AbortController();
      const [run] = await startRateLimitedRun(controller.signal);
      controller.abort();
      await jest.advanceTimersByTimeAsync(10_000);
      expect((await run)?.map(result => result.success)).toEqual([false, true, false]);
      expect(requestUrl).toHaveBeenCalledTimes(2);
    });
  });
});

function reply(status: number) {
  return {
    status,
    headers: { 'content-type': 'application/json', 'retry-after': '5' },
    json: status === 200 ? { text: 'ok' } : { error: { message: 'rejected', code: 'rate_limit_exceeded' } },
    text: '',
    arrayBuffer: new ArrayBuffer(0)
  };
}

async function waitForRequests(count: number): Promise<void> {
  // Multipart encoding uses real asynchronous work even with fake timers.
  for (let i = 0; i < 1000 && jest.mocked(requestUrl).mock.calls.length < count; i++) {
    await jest.advanceTimersByTimeAsync(0);
  }
  expect(requestUrl).toHaveBeenCalledTimes(count);
}

async function flush(): Promise<void> {
  await new Promise(resolve => setTimeout(resolve, 0));
}

function sentIds(transcribe: jest.Mock): number[] {
  return transcribe.mock.calls.map(([chunk]: [AudioChunk]) => chunk.id);
}

function createChunks(count: number): AudioChunk[] {
  return Array.from({ length: count }, (_, id) => ({
    ...createChunk(),
    id,
    startTime: id * 270,
    endTime: id * 270 + 300
  }));
}

function createDeferredService(modelId: string) {
  const pending = new Map<number, { resolve: () => void; reject: (error: Error) => void }>();
  let active = 0;
  let peak = 0;
  const transcribe = jest.fn((chunk: AudioChunk) => {
    active++;
    peak = Math.max(peak, active);
    return new Promise<TranscriptionResult>((resolve, reject) => {
      pending.set(chunk.id, {
        resolve: () => resolve(createResult(chunk.id, `text-${chunk.id}`, chunk.startTime, chunk.endTime)),
        reject
      });
    }).finally(() => { active--; });
  });
  const service = {
    modelId,
    transcribe,
    cleanText: async (text: string) => text
  } as unknown as TranscriptionService;
  return { service, transcribe, pending, peak: () => peak };
}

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
    success: true
  };
}

function createMergeStrategy(): GPT4oTranscriptionStrategy {
  const service = {
    modelId: 'gpt-4o-transcribe',
    cleanText: jest.fn(async (text: string) => text)
  } as unknown as TranscriptionService;
  return new GPT4oTranscriptionStrategy(service);
}

function createChunk(): AudioChunk {
  return {
    id: 0,
    data: new ArrayBuffer(8),
    startTime: 0,
    endTime: 240,
    hasOverlap: false,
    overlapDuration: 0
  };
}

function countOccurrences(text: string, needle: string): number {
  return text.split(needle).length - 1;
}
