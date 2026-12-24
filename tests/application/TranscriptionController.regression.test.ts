import { App, TFile } from 'obsidian';

import { DEFAULT_API_SETTINGS } from '../../src/ApiSettings';
import { TranscriptionController } from '../../src/application/TranscriptionController';
import { AudioDecodingError } from '../../src/core/audio/AudioPreparationError';
import { MediaWorkBudgetError } from '../../src/core/audio/MediaWorkBudget';

// Replace I/O at the controller's boundaries, retaining its production routing.
interface ControllerHarness {
	initialize(): Promise<void>;
	vadPreprocessor: { processFile: jest.Mock; cleanup: jest.Mock } | null;
	transcribeDirectFile: jest.Mock;
	createWorkflow: jest.Mock;
}

function setup(extension = 'mp4', model = DEFAULT_API_SETTINGS.model) {
	const body = new ArrayBuffer(417);
	if (extension === 'mp3') {
		new Uint8Array(body).set([0xff, 0xfb, 0x90, 0]);
	}
	const app = new App();
	Object.assign(app.vault, { readBinary: jest.fn().mockResolvedValue(body) });
	const file = new TFile();
	Object.assign(file, { name: `video.${extension}`, basename: 'video', extension, stat: { size: body.byteLength } });
	const settings = structuredClone(DEFAULT_API_SETTINGS);
	settings.vadMode = 'local';
	settings.model = model;
	const controller = new TranscriptionController(app, settings);
	const harness = controller as unknown as ControllerHarness;
	const processFile = jest.fn();
	const cleanup = jest.fn().mockResolvedValue(undefined);
	jest.spyOn(harness, 'initialize').mockImplementation(async () => {
		harness.vadPreprocessor = { processFile, cleanup };
	});
	const direct = jest.spyOn(harness, 'transcribeDirectFile').mockResolvedValue('direct');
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
		fixture.processFile.mockResolvedValue(fixture.body);
		await fixture.controller.transcribe(fixture.file, 600, 720);
		expect(fixture.createWorkflow.mock.calls[0]?.[0](2, 'start')).toBe(602);
		expect(fixture.execute).toHaveBeenCalledWith(fixture.file, fixture.body, expect.objectContaining({ startTime: 600, endTime: 720 }));
	});

	it('never uploads the whole original when a selected range cannot decode', async () => {
		const fixture = setup();
		fixture.processFile.mockRejectedValue(new AudioDecodingError('Unsupported codec'));
		await expect(fixture.controller.transcribe(fixture.file, 10, 20)).rejects.toBeInstanceOf(AudioDecodingError);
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
		const fixture = setup();
		fixture.processFile.mockRejectedValue(error);
		await expect(fixture.controller.transcribe(fixture.file)).rejects.toBe(error);
		expect(fixture.direct).not.toHaveBeenCalled();
	});

	it('falls back exactly once for eligible untrimmed MP3 after decoding fails', async () => {
		const fixture = setup('mp3');
		fixture.processFile.mockRejectedValue(new AudioDecodingError('Unsupported codec'));
		await expect(fixture.controller.transcribe(fixture.file)).resolves.toBe('direct');
		expect(fixture.direct).toHaveBeenCalledTimes(1);
		expect(fixture.direct).toHaveBeenCalledWith(fixture.file, fixture.body, undefined, 'mp3');
		expect(fixture.cleanup).toHaveBeenCalledTimes(1);
	});

	it('preserves a directly eligible source if VAD kept the entire recording', async () => {
		const fixture = setup('mp3');
		fixture.processFile.mockResolvedValue(fixture.body);
		await fixture.controller.transcribe(fixture.file);
		expect(fixture.direct).toHaveBeenCalledWith(fixture.file, fixture.body, undefined, 'mp3');
		expect(fixture.execute).not.toHaveBeenCalled();
	});

	it('sends preprocessed PCM down the local route when the buffer itself is unchanged', async () => {
		const fixture = setup('mp3');
		const pcm = { pcmData: new Float32Array(16000), sampleRate: 16000, channels: 1, duration: 1 };
		fixture.processFile.mockImplementation(async (_file, _start, _end, options) => {
			expect(options.reusePcm).toBe(true);
			options.onProcessedAudio(pcm);
			return fixture.body;
		});
		await fixture.controller.transcribe(fixture.file, 2, 3);
		expect(fixture.direct).not.toHaveBeenCalled();
		const options = fixture.execute.mock.calls[0]?.[2];
		expect(options.processedAudio).toBe(pcm);
		expect(options.startTime).toBeUndefined();
		expect(options.endTime).toBeUndefined();
	});

	it('labels VAD output as WAV and does not trim the already-trimmed data twice', async () => {
		const fixture = setup('wma');
		const wav = new ArrayBuffer(256);
		fixture.processFile.mockResolvedValue(wav);
		await fixture.controller.transcribe(fixture.file, 1, 2);
		expect(fixture.direct).not.toHaveBeenCalled();
		const [file, audio, options] = fixture.execute.mock.calls[0] ?? [];
		expect(file).toBe(fixture.file);
		expect(audio).toBe(wav);
		expect(options).toMatchObject({ sourceExtension: 'wav', sourceFileName: 'video.wav' });
		expect(options.startTime).toBeUndefined();
		expect(options.endTime).toBeUndefined();
	});
});
