import { App, TFile } from 'obsidian';

import { DEFAULT_API_SETTINGS } from '../../src/ApiSettings';
import { GPT4oTranscriptionService } from '../../src/application/services/GPT4oTranscriptionService';
import { TranscriptionController } from '../../src/application/TranscriptionController';
import { AudioDecodingError } from '../../src/core/audio/AudioPreparationError';
import { MediaWorkBudgetError } from '../../src/core/audio/MediaWorkBudget';
import { pcmWaveInfo } from '../../src/core/audio/UploadPolicy';
import { VADPreprocessor } from '../../src/vad/VadPreprocessor';

import { expectDirectUpload } from './expectDirectUpload';

// Replace I/O at the controller's boundaries, retaining its production routing.
interface ControllerHarness {
	initialize(): Promise<void>;
	vadPreprocessor: { processFile: jest.Mock; cleanup: jest.Mock } | null;
	createWorkflow: jest.Mock;
}

function createSource(extension: string, model = DEFAULT_API_SETTINGS.model) {
	const body = new ArrayBuffer(417);
	if (extension === 'mp3') {
		new Uint8Array(body).set([0xff, 0xfb, 0x90, 0]);
	}
	const app = new App();
	Object.assign(app.vault, { readBinary: jest.fn().mockResolvedValue(body) });
	const file = new TFile();
	const basename = 'source-canary-73';
	Object.assign(file, { name: `${basename}.${extension}`, basename, extension, stat: { size: body.byteLength } });
	const settings = structuredClone(DEFAULT_API_SETTINGS);
	settings.vadMode = 'local';
	settings.model = model;
	settings.openaiApiKey = 'sk-' + 'a'.repeat(40);
	const controller = new TranscriptionController(app, settings);
	const direct = jest.spyOn(GPT4oTranscriptionService.prototype, 'transcribeFile').mockResolvedValue({
		id: 0, success: true, text: 'direct', startTime: 0, endTime: 1, language: 'en'
	});
	return { controller, body, file, direct };
}

function setup(extension = 'mp4', model = DEFAULT_API_SETTINGS.model) {
	const { controller, body, file, direct } = createSource(extension, model);
	const harness = controller as unknown as ControllerHarness;
	const processFile = jest.fn();
	const cleanup = jest.fn().mockResolvedValue(undefined);
	jest.spyOn(harness, 'initialize').mockImplementation(async () => {
		harness.vadPreprocessor = { processFile, cleanup };
	});
	const execute = jest.fn().mockResolvedValue({ text: 'processed', modelUsed: 'gpt-transcribe', duration: 1, chunks: 1, strategy: { needsChunking: false } });
	jest.spyOn(harness, 'createWorkflow').mockReturnValue({
		workflow: { validate: jest.fn().mockResolvedValue({ valid: true }), execute },
		dictionaryCorrector: null
	});
	return { controller, body, file, processFile, cleanup, direct, execute, createWorkflow: harness.createWorkflow };
}

describe('0.11.1 onward controller regression boundaries', () => {
	beforeEach(() => {
		for (const method of ['debug', 'warn', 'error', 'log'] as const) {
			jest.spyOn(console, method).mockImplementation(() => {});
		}
	});
	afterEach(() => jest.restoreAllMocks());

	it('offsets timestamps when a selected range is processed without silence removal', async () => {
		const fixture = setup('mp3', 'whisper-1-ts');
		const bytes = new Uint8Array(fixture.body.slice(0));
		fixture.processFile.mockResolvedValue(fixture.body);
		await fixture.controller.transcribe(fixture.file, 600, 720);
		expect(fixture.createWorkflow.mock.calls[0]?.[0](2, 'start')).toBe(602);
		expect(fixture.execute).toHaveBeenCalledWith(fixture.file, expect.any(ArrayBuffer), expect.objectContaining({ startTime: 600, endTime: 720 }));
		expect(new Uint8Array(fixture.execute.mock.calls[0][1])).toEqual(bytes);
	});

	it.each([[10, 20], [0, undefined], [undefined, 20]])('never uploads the original MP3 when range (%s, %s) cannot decode', async (start, end) => {
		const fixture = setup('mp3');
		fixture.processFile.mockRejectedValue(new AudioDecodingError('Unsupported codec'));
		await expect(fixture.controller.transcribe(fixture.file, start, end)).rejects.toBeInstanceOf(AudioDecodingError);
		expect(fixture.direct).not.toHaveBeenCalled();
		expect(fixture.execute).not.toHaveBeenCalled();
		expect(fixture.cleanup).toHaveBeenCalledTimes(1);
	});

	it.each(['wma', 'mov', 'mkv', 'mp4', 'webm'])('does not send unsupported original %s to the direct endpoint', async extension => {
		const fixture = setup(extension);
		fixture.processFile.mockRejectedValue(new AudioDecodingError('Unsupported codec'));
		await expect(fixture.controller.transcribe(fixture.file)).rejects.toBeInstanceOf(AudioDecodingError);
		expect(fixture.direct).not.toHaveBeenCalled();
	});

	it.each([
		new MediaWorkBudgetError('too large'),
		new DOMException('cancelled', 'AbortError')
	])('does not treat budget or cancellation as permission to upload the original', async error => {
		const fixture = setup('mp3');
		fixture.processFile.mockRejectedValue(error);
		await expect(fixture.controller.transcribe(fixture.file)).rejects.toBe(error);
		expect(fixture.direct).not.toHaveBeenCalled();
	});

	it('falls back exactly once for eligible untrimmed MP3 after decoding fails', async () => {
		const fixture = setup('mp3');
		const bytes = new Uint8Array(fixture.body.slice(0));
		fixture.processFile.mockRejectedValue(new AudioDecodingError('Unsupported codec'));
		await expect(fixture.controller.transcribe(fixture.file)).resolves.toMatchObject({ text: 'direct' });
		expectDirectUpload(fixture.direct, { bytes, sourceBasename: fixture.file.basename, extension: 'mp3', mimeType: 'audio/mpeg' });
		expect(fixture.cleanup).toHaveBeenCalledTimes(1);
	});

	it('preserves a directly eligible source if VAD kept the entire recording', async () => {
		const fixture = setup('mp3');
		const bytes = new Uint8Array(fixture.body.slice(0));
		fixture.processFile.mockResolvedValue(fixture.body);
		await fixture.controller.transcribe(fixture.file);
		expectDirectUpload(fixture.direct, { bytes, sourceBasename: fixture.file.basename, extension: 'mp3', mimeType: 'audio/mpeg' });
		expect(fixture.execute).not.toHaveBeenCalled();
	});

	it('uploads only the selected PCM after VAD shortens the range and returns the original buffer', async () => {
		const fixture = createSource('mp3', 'gpt-transcribe');
		const pcm = { pcmData: new Float32Array(8000), sampleRate: 16000, channels: 1, duration: 0.5 };
		jest.spyOn(VADPreprocessor.prototype, 'initialize').mockResolvedValue(undefined);
		const preprocess = jest.spyOn(VADPreprocessor.prototype, 'processFile').mockImplementation(async (_file, _start, _end, options) => {
			options?.onProcessedAudio?.(pcm);
			return fixture.body;
		});
		const upload = jest.spyOn(GPT4oTranscriptionService.prototype, 'transcribe').mockResolvedValue({
			id: 0, success: true, text: 'Selected speech.', startTime: 0, endTime: pcm.duration
		});
		await expect(fixture.controller.transcribe(fixture.file, 2, 3)).resolves.toMatchObject({ text: 'Selected speech.' });
		expect(preprocess).toHaveBeenCalledWith(fixture.file, 2, 3, expect.objectContaining({ reusePcm: true }));
		expect(fixture.direct).not.toHaveBeenCalled();
		expect(upload).toHaveBeenCalledTimes(1);
		const chunk = upload.mock.calls[0]?.[0];
		expect(chunk).toMatchObject({ startTime: 0, endTime: pcm.duration });
		// The Node test environment uses the WAV fallback. Check the encoded audio as well as its timestamps.
		expect(chunk && pcmWaveInfo(chunk.data)).toMatchObject({ duration: pcm.duration, frames: pcm.pcmData.length });
	});

	it('labels VAD output as WAV and does not trim the already-trimmed data twice', async () => {
		const fixture = setup('wma');
		const bytes = new Uint8Array(256).fill(0x72);
		fixture.processFile.mockResolvedValue(bytes.slice().buffer);
		await fixture.controller.transcribe(fixture.file, 1, 2);
		expect(fixture.direct).not.toHaveBeenCalled();
		const [file, audio, options] = fixture.execute.mock.calls[0] ?? [];
		expect(file).toBe(fixture.file);
		expect(new Uint8Array(audio)).toEqual(bytes);
		expect(options).toMatchObject({ sourceExtension: 'wav', sourceFileName: expect.stringMatching(/\.wav$/i) });
		expect(options.startTime).toBeUndefined();
		expect(options.endTime).toBeUndefined();
	});
});
