import { TRANSCRIPTION_MODEL_PROFILES } from '../../src/config/TranscriptionModelProfiles';
import en from '../../src/i18n/translations/en';
import ja from '../../src/i18n/translations/ja';
import ko from '../../src/i18n/translations/ko';
import zh from '../../src/i18n/translations/zh';

import type { SupportedLocale, TranslationKeys } from '../../src/i18n/locales';

const translations: Record<SupportedLocale, TranslationKeys> = {
	en,
	ja,
	zh,
	ko
};

function resolveTranslation(source: unknown, path: string): unknown {
	let current = source;
	for (const key of path.split('.')) {
		if (typeof current !== 'object' || current === null || !(key in current)) {
			return undefined;
		}
		current = (current as Record<string, unknown>)[key];
	}
	return current;
}

describe('transcription model translations', () => {
	it.each(Object.entries(translations))(
		'resolves every profile UI key in %s',
		(_locale, translation) => {
			for (const profile of TRANSCRIPTION_MODEL_PROFILES) {
				expect(resolveTranslation(translation, profile.ui.optionLabelKey))
					.toEqual(expect.any(String));
				expect(resolveTranslation(translation, profile.ui.providerKey))
					.toEqual(expect.any(String));
				if (profile.ui.comparison) {
					expect(resolveTranslation(translation, profile.ui.comparison.nameKey))
						.toEqual(expect.any(String));
					expect(resolveTranslation(translation, profile.ui.comparison.descriptionKey))
						.toEqual(expect.any(String));
				}
			}
		}
	);

	it('describes upload savings and both thresholds in every language', () => {
		expect(ja.settings.saveUploadData.name).toBe('通信量を節約');
		for (const { settings } of Object.values(translations)) {
			const { name, desc } = settings.saveUploadData;
			expect(name).toBeTruthy();
			for (const term of ['GPT Transcribe', 'PCM', 'WAV', 'FLAC', 'Opus', '50%']) {
				expect(desc).toContain(term);
			}
			expect(desc).toMatch(/5 ?MB/);
		}
	});

	it('uses the approved model comparison wording', () => {
		expect({
			en: [
				en.settings.model.gptTranscribeDesc,
				en.settings.model.gpt4oDesc,
				en.settings.model.gpt4oMiniDesc,
				en.settings.model.whisperDesc
			],
			ja: [
				ja.settings.model.gptTranscribeDesc,
				ja.settings.model.gpt4oDesc,
				ja.settings.model.gpt4oMiniDesc,
				ja.settings.model.whisperDesc
			],
			zh: [
				zh.settings.model.gptTranscribeDesc,
				zh.settings.model.gpt4oDesc,
				zh.settings.model.gpt4oMiniDesc,
				zh.settings.model.whisperDesc
			],
			ko: [
				ko.settings.model.gptTranscribeDesc,
				ko.settings.model.gpt4oDesc,
				ko.settings.model.gpt4oMiniDesc,
				ko.settings.model.whisperDesc
			]
		}).toEqual({
			en: [
				'Latest high-accuracy model (recommended)',
				'Existing high-accuracy model',
				'Lowest-cost GPT transcription option',
				'Use when timestamps are needed (until 2027-02-26)'
			],
			ja: [
				'最新の高精度モデル（推奨）',
				'既存の高精度モデル',
				'GPT系で最も低コスト',
				'タイムスタンプが必要な場合（2027年2月26日提供終了）'
			],
			zh: [
				'最新高精度模型（推荐）',
				'现有的高精度模型',
				'成本最低的 GPT 转录选项',
				'需要时间戳时使用（2027年2月26日停用）'
			],
			ko: [
				'최신 고정확도 모델(권장)',
				'기존 고정확도 모델',
				'가장 저렴한 GPT 전사 옵션',
				'타임스탬프가 필요할 때 사용(2027년 2월 26일 종료)'
			]
		});
	});

	it('marks the timestamp model shutdown date in every locale', () => {
		for (const [locale, translation] of Object.entries(translations)) {
			const date = locale === 'en' ? /2027-02-26/ : /2027.*2.*26/;
			expect(translation.settings.model.whisperWithTimestamp).toMatch(date);
			expect(translation.settings.model.whisperDesc).toMatch(date);
		}
	});

	it('keeps pricing out of translated model labels', () => {
		for (const translation of Object.values(translations)) {
			for (const profile of TRANSCRIPTION_MODEL_PROFILES) {
				const label = resolveTranslation(translation, profile.ui.optionLabelKey);
				expect(label).not.toMatch(/\$\d/);
			}
		}
	});

	it('keeps size-limit recovery text model-neutral and current', () => {
		for (const translation of Object.values(translations)) {
			expect(translation.errors.notices.sizeLimit).toContain('25');
			expect(translation.errors.notices.sizeLimit).not.toMatch(/GPT-4o|Whisper/i);
		}
	});
});
