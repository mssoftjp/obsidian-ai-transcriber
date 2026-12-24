import { replacePromptParams, validatePromptParams } from '../../src/i18n/promptHelpers';

describe('prompt interpolation', () => {
	it('preserves literal transcripts, JSON examples and replacement tokens', () => {
		const transcript = '{"text":"{language}"} $& $1 $$ {unresolved}';
		const template = '{transcription}\n{"language": "{language}", "keywords": []}';
		expect(replacePromptParams(template, { transcription: transcript, language: 'ja' }))
			.toBe(transcript + '\n{"language": "ja", "keywords": []}');
		expect(replacePromptParams('{value}', transcript)).toBe(transcript);
	});

	it('applies defaults only to template placeholders and ignores inherited properties', () => {
		const template = '{language:auto} {missing} {constructor} {value}';
		expect(replacePromptParams(template, { value: 0 })).toBe('auto   0');
		expect(validatePromptParams(template, { value: 0 })).toEqual(['missing', 'constructor']);
	});
});
