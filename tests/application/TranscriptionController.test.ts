import { App, TFile } from 'obsidian';

import { DEFAULT_API_SETTINGS } from '../../src/ApiSettings';
import { TranscriptionController } from '../../src/application/TranscriptionController';
import { GPT4oTranscriptionService } from '../../src/application/services/GPT4oTranscriptionService';
import { CLIENT_MEDIA_BUDGET } from '../../src/core/audio/MediaWorkBudget';
import { t } from '../../src/i18n';
import * as savings from '../../src/infrastructure/audio/OptionalUpload';
import * as media from '../../src/infrastructure/audio/VideoAudio';
import type { ProgressTracker } from '../../src/ui/ProgressTracker';

import { expectDirectUpload } from './expectDirectUpload';

function syntheticMp3(): ArrayBuffer {
	const frame = new Uint8Array(417);
	frame.set([0xff, 0xfb, 0x90, 0]);
	return frame.buffer;
}

describe('TranscriptionController direct upload plan', () => {
	beforeEach(() => {
		jest.restoreAllMocks();
	});

	it('applies only fixed corrections before optional AI post-processing', async () => {
		const audioBody = syntheticMp3();
		const app = new App();
		Object.assign(app.vault, { readBinary: jest.fn().mockResolvedValue(audioBody) });
		const file = new TFile();
		Object.assign(file, {
			path: 'audio/dictionary.mp3',
			name: 'dictionary.mp3',
			basename: 'dictionary',
			extension: 'mp3',
			stat: { ctime: 1, mtime: 1, size: audioBody.byteLength }
		});
		const settings = structuredClone(DEFAULT_API_SETTINGS);
		settings.openaiApiKey = `sk-${'a'.repeat(40)}`;
		settings.vadMode = 'disabled';
		settings.language = 'ja';
		settings.dictionaryCorrectionEnabled = true;
		settings.userDictionaries.ja.definiteCorrections = [{
			from: ['おーぷんえーあい'],
			to: 'OpenAI'
		}];
		settings.userDictionaries.ja.contextualCorrections = [{
			from: ['こーでっくす'],
			to: 'Codex',
			contextKeywords: ['開発']
		}];
		jest.spyOn(GPT4oTranscriptionService.prototype, 'transcribeFile').mockResolvedValue({
			id: 0,
			text: '開発では、おーぷんえーあいのこーでっくすを使います。',
			startTime: 0,
			endTime: 0,
			success: true
		});
		const controller = new TranscriptionController(app, settings);

		await expect(controller.transcribe(file)).resolves.toEqual({
			text: '開発では、OpenAIのこーでっくすを使います。',
			modelUsed: 'gpt-transcribe'
		});
	});

	it('bypasses client audio decoding for an eligible no-processing file', async () => {
		const audioBody = syntheticMp3();
		const bytes = new Uint8Array(audioBody.slice(0));
		const app = new App();
		const readBinary = jest.fn().mockResolvedValue(audioBody);
		Object.assign(app.vault, { readBinary });
		const file = new TFile();
		Object.assign(file, {
			path: 'audio/meeting-canary-41.mp3',
			name: 'meeting-canary-41.mp3',
			basename: 'meeting-canary-41',
			extension: 'mp3',
			stat: { ctime: 1, mtime: 1, size: audioBody.byteLength }
		});
		const settings = structuredClone(DEFAULT_API_SETTINGS);
		settings.openaiApiKey = `sk-${'a'.repeat(40)}`;
		settings.vadMode = 'disabled';
		const text = 'We have reviewed all the results and will discuss the next steps in the morning. Thanks for watching.';
		const directTranscription = jest
			.spyOn(GPT4oTranscriptionService.prototype, 'transcribeFile')
			.mockResolvedValue({
				id: 0,
				text,
				language: 'en',
				startTime: 0,
				endTime: 120,
				success: true
			});
		const controller = new TranscriptionController(app, settings);

		await expect(controller.transcribe(file)).resolves.toEqual({
			text,
			modelUsed: 'gpt-transcribe'
		});
		expect(readBinary).toHaveBeenCalledTimes(1);
		const options = expectDirectUpload(directTranscription, {
			bytes, sourceBasename: file.basename, extension: 'mp3', mimeType: 'audio/mpeg'
		});
		expect(options.language).toBe('auto');
	});

	it.each([false, true])('uses the chosen body and audio MIME once (savings %s)', async enabled => {
		const app = new App();
		const body = new ArrayBuffer(64);
		new Uint8Array(body).set([82, 73, 70, 70, 56, 0, 0, 0, 87, 65, 86, 69]);
		const converted = new Uint8Array(32).fill(0x42).buffer;
		const bytes = new Uint8Array((enabled ? converted : body).slice(0));
		Object.assign(app.vault, { readBinary: jest.fn().mockResolvedValue(body) });
		const file = Object.assign(new TFile(), { name: 'take-canary-37.wav', basename: 'take-canary-37', extension: 'wav', stat: { size: body.byteLength } });
		const settings = structuredClone(DEFAULT_API_SETTINGS);
		settings.openaiApiKey = 'sk-' + 'a'.repeat(40);
		settings.saveUploadData = enabled;
		const convert = jest.spyOn(savings, 'optionalOpusUpload').mockResolvedValue(converted);
		const upload = jest.spyOn(GPT4oTranscriptionService.prototype, 'transcribeFile')
			.mockRejectedValue(new Error('Remote failure'));
		await expect(new TranscriptionController(app, settings).transcribe(file)).rejects.toThrow('Remote failure');
		expect(convert).toHaveBeenCalledTimes(enabled ? 1 : 0);
		expectDirectUpload(upload, {
			bytes, sourceBasename: file.basename,
			extension: enabled ? 'webm' : 'wav', mimeType: enabled ? 'audio/webm' : 'audio/wav'
		});
	});

	it('plans against the extracted audio and never uploads the larger movie', async () => {
		const app = new App();
		const movie = new ArrayBuffer(25_000_001);
		const audio = new Uint8Array(64).fill(0x73).buffer;
		const bytes = new Uint8Array(audio.slice(0));
		Object.assign(app.vault, { readBinary: jest.fn().mockResolvedValue(movie) });
		const file = Object.assign(new TFile(), { name: 'take-canary-42.mov', basename: 'take-canary-42', extension: 'mov', stat: { size: movie.byteLength } });
		const settings = structuredClone(DEFAULT_API_SETTINGS);
		settings.openaiApiKey = 'sk-' + 'a'.repeat(40);
		jest.spyOn(media, 'prepareUploadSource').mockReturnValue({ audioOnly: true, data: audio, extension: 'm4a' });
		const upload = jest.spyOn(GPT4oTranscriptionService.prototype, 'transcribeFile')
			.mockResolvedValue({ id: 0, text: 'Hello.', success: true, startTime: 0, endTime: 10 });
		await new TranscriptionController(app, settings).transcribe(file);
		expectDirectUpload(upload, { bytes, sourceBasename: file.basename, extension: 'm4a', mimeType: 'audio/mp4' });
	});

	it('switches to transcription before a direct upload and counts it only on response', async () => {
		const app = new App();
		Object.assign(app.vault, { readBinary: jest.fn().mockResolvedValue(syntheticMp3()) });
		const file = Object.assign(new TFile(), { extension: 'mp3', name: 'sample.mp3', stat: { size: 417 } });
		const settings = { ...DEFAULT_API_SETTINGS, openaiApiKey: `sk-${'a'.repeat(40)}`, postProcessingEnabled: false };
		const tracker = {
			getCurrentTask: () => ({ id: 'direct' }),
			updateTotalChunks: jest.fn(),
			updateProgress: jest.fn()
		};
		jest.spyOn(GPT4oTranscriptionService.prototype, 'transcribeFile').mockImplementation(async () => {
			expect(tracker.updateProgress.mock.calls).toEqual([['direct', 0, t('modal.transcription.transcribing'), 10]]);
			return { id: 0, text: 'Hello', startTime: 0, endTime: 0, success: true };
		});
		await new TranscriptionController(app, settings, tracker as unknown as ProgressTracker).transcribe(file);
		expect(tracker.updateProgress).toHaveBeenLastCalledWith('direct', 1, t('modal.transcription.transcribing'), 90);
	});

	it.each([3, 4])('preserves %i closing requests on the direct upload path', async count => {
		const app = new App();
		Object.assign(app.vault, { readBinary: jest.fn().mockResolvedValue(syntheticMp3()) });
		const file = Object.assign(new TFile(), { extension: 'mp3', name: 'sample.mp3', stat: { size: 417 } });
		const settings = { ...DEFAULT_API_SETTINGS, openaiApiKey: `sk-${'a'.repeat(40)}` };
		const text = '本日の会議では報告書の提出についてお話しました。来週の金曜日までに必要な情報を整理して、各部署の責任者への連絡をお願いします。' +
			'先月の集計では問題がなかったことも必ず書き添えておいてください。' + '停止してください。'.repeat(count);
		jest.spyOn(GPT4oTranscriptionService.prototype, 'transcribeFile').mockResolvedValue({
			id: 0, text, startTime: 0, endTime: 60, success: true, language: 'ja'
		});
		await expect(new TranscriptionController(app, settings).transcribe(file)).resolves.toMatchObject({ text });
	});

	it('preserves the source when cleaning a direct upload removes most text without a duration', async () => {
		const app = new App();
		Object.assign(app.vault, { readBinary: jest.fn().mockResolvedValue(syntheticMp3()) });
		const file = Object.assign(new TFile(), { extension: 'mp3', name: 'sample.mp3', stat: { size: 417 } });
		const settings = { ...DEFAULT_API_SETTINGS, openaiApiKey: `sk-${'a'.repeat(40)}` };
		const text = '検査の結果を記録し、全件を照合してください。'.repeat(12);
		jest.spyOn(GPT4oTranscriptionService.prototype, 'transcribeFile').mockResolvedValue({
			id: 0, text, startTime: 0, endTime: 0, success: true, language: 'ja'
		});
		await expect(new TranscriptionController(app, settings).transcribe(file)).resolves.toMatchObject({ text });
	});

	it('keeps GPT Transcribe unchanged in the client-processing workflow', () => {
		const app = new App();
		const settings = structuredClone(DEFAULT_API_SETTINGS);
		settings.openaiApiKey = `sk-${'a'.repeat(40)}`;
		settings.model = 'gpt-transcribe';
		const controller = new TranscriptionController(app, settings);

		const { workflow } = (
			controller as unknown as {
				createWorkflow(): {
					workflow: {
						strategy: { getModelUsed(): string };
					};
				};
			}
		).createWorkflow();

		expect(workflow.strategy.getModelUsed()).toBe('gpt-transcribe');
	});

	it('fails closed for an unknown runtime model instead of selecting Mini', () => {
		const app = new App();
		const settings = structuredClone(DEFAULT_API_SETTINGS);
		settings.openaiApiKey = `sk-${'a'.repeat(40)}`;
		settings.model = 'unknown-model' as typeof settings.model;
		const controller = new TranscriptionController(app, settings);

		expect(() => (
			controller as unknown as { createWorkflow(): unknown }
		).createWorkflow()).toThrow(/Unknown model/);
	});

	it('rejects an oversized client job before reading it into memory', async () => {
		const app = new App();
		const readBinary = jest.fn();
		Object.assign(app.vault, { readBinary });
		const file = new TFile();
		Object.assign(file, {
			path: 'audio/oversized.mp3',
			name: 'oversized.mp3',
			basename: 'oversized',
			extension: 'mp3',
			stat: {
				ctime: 1,
				mtime: 1,
				size: CLIENT_MEDIA_BUDGET.maxEncodedBytes + 1
			}
		});
		const settings = structuredClone(DEFAULT_API_SETTINGS);
		settings.vadMode = 'local';
		const controller = new TranscriptionController(app, settings);

		await expect(controller.transcribe(file)).rejects.toMatchObject({
			code: 'MEDIA_WORK_BUDGET_EXCEEDED'
		});
		expect(readBinary).not.toHaveBeenCalled();
	});
});
