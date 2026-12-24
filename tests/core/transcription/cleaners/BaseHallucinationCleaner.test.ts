import { getModelCleaningStrategy } from '../../../../src/config/ModelCleaningConfig';
import { BaseHallucinationCleaner } from '../../../../src/core/transcription/cleaners/BaseHallucinationCleaner';

describe('BaseHallucinationCleaner', () => {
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

  it('keeps the repeated phrase out of detailed diagnostics', async () => {
    const phrase = 'canaryWord';
    const strategy = getModelCleaningStrategy('gpt-transcribe');
    const thresholds = strategy.repetitionThresholds;
    if (!thresholds) { throw new Error('Missing repetition thresholds'); }
    const range = { min: phrase.length, max: phrase.length, threshold: 3 };
    const cleaner = new BaseHallucinationCleaner(undefined, {
      ...strategy,
      repetitionThresholds: { ...thresholds, mediumLengthRanges: [range] }
    });
    const result = await cleaner.clean(phrase.repeat(range.threshold), 'en', { enableDetailedLogging: true });
    expect(result.cleanedText).toBe(phrase);
    expect(JSON.stringify(result.metadata)).not.toContain(phrase);
  });

  describe.each(['gpt-transcribe', 'whisper-1'])('Japanese particles in %s', model => {
    const before = '私 は 東京へ行き、 兄 は 大阪へ向かいます。猫 は 眠り、犬 は 走り、鳥 は 鳴いています。';
    const after = '明日 は 晴れ、夜 は 雪になるでしょう。はがきも届きました。';

    it('preserves separate particles and words under the model defaults', async () => {
      const cleaner = new BaseHallucinationCleaner(undefined, getModelCleaningStrategy(model));
      const text = before + ' ' + after;
      expect((await cleaner.clean(text, 'ja')).cleanedText).toBe(text);
    });

    it.each([2, 4])('limits only the consecutive run to the configured %i particles', async limit => {
      const strategy = getModelCleaningStrategy(model);
      const thresholds = strategy.repetitionThresholds;
      if (!thresholds) { throw new Error('Missing repetition thresholds'); }
      const cleaner = new BaseHallucinationCleaner(undefined, {
        ...strategy,
        repetitionThresholds: { ...thresholds, particleReductionMode: 'limit', maxConsecutiveParticles: limit }
      });
      const speech = (count: number) => before + ' は'.repeat(count) + ' ' + after;
      const result = await cleaner.clean(speech(limit + 1), 'ja');
      expect(result.cleanedText).toBe(speech(limit));
    });
  });

  it('removes Korean artifacts when language is ko', async () => {
    const strategy = getModelCleaningStrategy('gpt-4o-transcribe');
    const cleaner = new BaseHallucinationCleaner(undefined, strategy);

    const longText = `[음악] ${'a'.repeat(200)}`;
    const result = await cleaner.clean(longText, 'ko');
    expect(result.cleanedText).not.toContain('[음악]');
  });

  it('removes Korean artifacts when language is auto', async () => {
    const strategy = getModelCleaningStrategy('gpt-4o-transcribe');
    const cleaner = new BaseHallucinationCleaner(undefined, strategy);

    const longText = `[음악] ${'a'.repeat(200)}`;
    const result = await cleaner.clean(longText, 'auto');
    expect(result.cleanedText).not.toContain('[음악]');
  });

  it('removes Chinese artifacts when language is zh', async () => {
    const strategy = getModelCleaningStrategy('gpt-4o-transcribe');
    const cleaner = new BaseHallucinationCleaner(undefined, strategy);

    const longText = `[音乐] ${'a'.repeat(200)}`;
    const result = await cleaner.clean(longText, 'zh');
    expect(result.cleanedText).not.toContain('[音乐]');
  });

  it('removes Chinese artifacts when language is auto', async () => {
    const strategy = getModelCleaningStrategy('gpt-4o-transcribe');
    const cleaner = new BaseHallucinationCleaner(undefined, strategy);

    const longText = `[音乐] ${'a'.repeat(200)}`;
    const result = await cleaner.clean(longText, 'auto');
    expect(result.cleanedText).not.toContain('[音乐]');
  });
});
