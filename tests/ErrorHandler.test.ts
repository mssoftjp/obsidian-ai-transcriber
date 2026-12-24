import { Notice } from 'obsidian';

import { ErrorHandler } from '../src/ErrorHandler';
import { initializeTranslations, setLocale } from '../src/i18n';
import en from '../src/i18n/translations/en';
import ja from '../src/i18n/translations/ja';
import ko from '../src/i18n/translations/ko';
import zh from '../src/i18n/translations/zh';

jest.mock('obsidian', () => ({ ...jest.requireActual('obsidian'), Notice: jest.fn() }));
jest.mock('../src/utils/Logger', () => ({ Logger: { getLogger: () => ({ error: jest.fn() }) } }));

describe('media error notices', () => {
	const translations = { en, ja, ko, zh };
	beforeAll(() => initializeTranslations(translations));

	it.each(['en', 'ja', 'ko', 'zh'] as const)('prioritizes media codes over format errors in %s', locale => {
		setLocale(locale);
		const { titles, messages } = translations[locale].errors;
		for (const [code, message] of [
			['MULTIPLE_AUDIO_TRACKS', messages.multipleAudioTracks],
			['MEDIA_WORK_BUDGET_EXCEEDED', messages.mediaWorkBudgetExceeded]
		]) {
			const error = Object.assign(new Error('Unsupported format: media audio'), { code });
			ErrorHandler.handleAndDisplay(error);
			expect(Notice).toHaveBeenLastCalledWith(`${titles.audioProcessError}: ${message}`, expect.any(Number));
		}
	});

	it('retains normal classification for other error codes', () => {
		setLocale('en');
		const error = Object.assign(new Error('Unsupported format'), { code: 'OTHER' });
		expect(ErrorHandler.getMediaErrorMessage(error)).toBeUndefined();
		expect(ErrorHandler.handleError(error).message).toBe(en.errors.messages.fileLoadFailed);
	});
});
