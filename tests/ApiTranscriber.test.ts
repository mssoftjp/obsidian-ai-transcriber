import { App, TFile } from 'obsidian';

import { DEFAULT_API_SETTINGS } from '../src/ApiSettings';
import { APITranscriber } from '../src/ApiTranscriber';
import { ErrorHandler } from '../src/ErrorHandler';

import type { ProgressTracker } from '../src/ui/ProgressTracker';

function deferred<T>(): {
	promise: Promise<T>;
	resolve: (value: T) => void;
	reject: (reason?: unknown) => void;
} {
	let resolve!: (value: T) => void;
	let reject!: (reason?: unknown) => void;
	const promise = new Promise<T>((resolvePromise, rejectPromise) => {
		resolve = resolvePromise;
		reject = rejectPromise;
	});
	return { promise, resolve, reject };
}

function createFile(name: string): TFile {
	const file = new TFile();
	Object.assign(file, {
		path: `audio/${name}.mp3`,
		name: `${name}.mp3`,
		basename: name,
		extension: 'mp3'
	});
	return file;
}

describe('APITranscriber job ownership', () => {
	it('uses GPT Transcribe provider metadata and exact per-minute pricing by default', async () => {
		const app = new App();
		const transcriber = new APITranscriber(app, structuredClone(DEFAULT_API_SETTINGS));
		const file = createFile('gpt-transcribe-estimate');
		file.stat.size = 5 * 1024 * 1024;

		const estimate = await transcriber.estimateCost(file);

		expect(transcriber.isGPT4oModel()).toBe(true);
		expect(transcriber.getProviderDisplayName()).toBe('providers.gptTranscribe');
		expect(estimate.currency).toBe('USD');
		expect(estimate.details).toMatchObject({
			costPerMinute: 0.0045
		});
	});

	it('preserves sub-cent GPT Transcribe estimates instead of rounding them to zero', async () => {
		const app = new App();
		const transcriber = new APITranscriber(app, structuredClone(DEFAULT_API_SETTINGS));
		const file = createFile('one-minute-estimate');

		const estimate = await transcriber.estimateCost(file, 0, 60);

		expect(estimate.cost).toBe(0.0045);
	});

	it('includes only local upload overlaps and distinguishes metadata from an explicit end', async () => {
		const transcriber = new APITranscriber(new App(), structuredClone(DEFAULT_API_SETTINGS));
		const file = createFile('long');
		file.stat.size = 12 * 1024 * 1024;
		const direct = await transcriber.estimateCost(file, undefined, undefined, 1320);
		expect(direct.details).toMatchObject({ minutes: 22, uploadMinutes: 22 });
		expect(direct.cost).toBe(0.10);
		const video = createFile('long-video');
		video.extension = 'mp4';
		video.stat.size = 80_000_000;
		const audio = { extension: 'm4a', fileSizeBytes: 12_000_000, audioOnly: true };
		expect((await transcriber.estimateCost(video, undefined, undefined, 1320, audio)).details)
			.toMatchObject({ uploadMinutes: 22 });
		expect((await transcriber.estimateCost(video, 1, 1320, undefined, audio)).details)
			.toMatchObject({ uploadMinutes: (1319 + 120) / 60 });
		const selected = await transcriber.estimateCost(file, 0, 1320);
		expect(selected.details).toMatchObject({ minutes: 22, uploadMinutes: 24 });
		expect(selected.cost).toBe(0.11);
		file.stat.size = 42 * 1024 * 1024;
		expect((await transcriber.estimateCost(file, undefined, undefined, 1320)).cost).toBe(0.11);
		expect((await transcriber.estimateCost(file, 0, 570)).details).toMatchObject({ uploadMinutes: 9.5 });
	});

	it('estimates cost from file metadata without reading the audio body', async () => {
		const app = new App();
		const readBinary = jest.fn().mockRejectedValue(new Error('audio body should not be read'));
		Object.assign(app.vault, { readBinary });
		const transcriber = new APITranscriber(app, structuredClone(DEFAULT_API_SETTINGS));
		const file = createFile('estimate');
		file.stat.size = 10 * 1024 * 1024;

		const estimate = await transcriber.estimateCost(file);

		expect(readBinary).not.toHaveBeenCalled();
		expect(estimate.cost).toBeGreaterThan(0);
	});

	it('estimates a selected range instead of the full file size', async () => {
		const app = new App();
		const settings = structuredClone(DEFAULT_API_SETTINGS);
		settings.model = 'gpt-4o-mini-transcribe';
		const transcriber = new APITranscriber(app, settings);
		const file = createFile('range-estimate');
		file.stat.size = 100 * 1024 * 1024;

		const estimate = await transcriber.estimateCost(file, 60, 16 * 60 + 60);

		expect(estimate.cost).toBe(0.05);
		expect(estimate.details).toMatchObject({ minutes: 16 });
	});

	it('rejects a second transcription while the first job owns the facade', async () => {
		const controllerResult = deferred<string>();
		const app = new App();
		const transcriber = new APITranscriber(app, structuredClone(DEFAULT_API_SETTINGS));
		const controller = {
			updateSettings: jest.fn(),
			transcribe: jest.fn()
				.mockReturnValueOnce(controllerResult.promise)
				.mockResolvedValueOnce('second result')
		};
		(transcriber as unknown as { controller: typeof controller }).controller = controller;

		const first = transcriber.transcribe(createFile('first'));

		await expect(transcriber.transcribe(createFile('second'))).rejects.toMatchObject({
			code: 'TRANSCRIPTION_BUSY'
		});
		expect(controller.transcribe).toHaveBeenCalledTimes(1);

		controllerResult.resolve('first result');
		await expect(first).resolves.toBe('first result');
	});

	it('aborts only the active job and permits the next job after release', async () => {
		const firstResult = deferred<string>();
		const app = new App();
		const transcriber = new APITranscriber(app, structuredClone(DEFAULT_API_SETTINGS));
		const controller = {
			updateSettings: jest.fn(),
			transcribe: jest.fn()
				.mockReturnValueOnce(firstResult.promise)
				.mockResolvedValueOnce('next result')
		};
		(transcriber as unknown as { controller: typeof controller }).controller = controller;

		const first = transcriber.transcribe(createFile('first'));
		const firstSignal = controller.transcribe.mock.calls[0]?.[3] as AbortSignal;
		await transcriber.cancelTranscription();

		expect(firstSignal.aborted).toBe(true);
		firstResult.resolve('late result');
		await first;

		await expect(transcriber.transcribe(createFile('next'))).resolves.toBe('next result');
	});

	it('keeps cancellation ownership through downstream continuation', async () => {
		const continuationStarted = deferred<AbortSignal>();
		const continuationRelease = deferred<void>();
		const app = new App();
		const transcriber = new APITranscriber(app, structuredClone(DEFAULT_API_SETTINGS));
		const controller = {
			updateSettings: jest.fn(),
			transcribe: jest.fn().mockResolvedValue('primary result')
		};
		(transcriber as unknown as { controller: typeof controller }).controller = controller;

		const operation = transcriber.transcribe(
			createFile('continued'),
			undefined,
			undefined,
			async (_result, signal) => {
				continuationStarted.resolve(signal);
				await continuationRelease.promise;
				if (signal.aborted) {
					throw new DOMException('cancelled', 'AbortError');
				}
			}
		);
		const signal = await continuationStarted.promise;

		expect(transcriber.isTranscribing()).toBe(true);
		await expect(transcriber.transcribe(createFile('blocked'))).rejects.toMatchObject({
			code: 'TRANSCRIPTION_BUSY'
		});
		await expect(transcriber.cancelTranscription()).resolves.toBe(true);
		expect(signal.aborted).toBe(true);
		continuationRelease.resolve(undefined);
		await expect(operation).resolves.toBe('');
		expect(transcriber.isTranscribing()).toBe(false);
		await expect(transcriber.cancelTranscription()).resolves.toBe(false);
	});

	it('returns the primary result after a successful downstream continuation', async () => {
		const app = new App();
		const transcriber = new APITranscriber(app, structuredClone(DEFAULT_API_SETTINGS));
		const controller = {
			updateSettings: jest.fn(),
			transcribe: jest.fn().mockResolvedValue('primary result')
		};
		(transcriber as unknown as { controller: typeof controller }).controller = controller;
		const continuation = jest.fn().mockResolvedValue(undefined);

		await expect(transcriber.transcribe(
			createFile('continued'),
			undefined,
			undefined,
			continuation
		)).resolves.toBe('primary result');
		expect(continuation).toHaveBeenCalledTimes(1);
		expect((continuation.mock.calls[0]?.[1] as AbortSignal).aborted).toBe(false);
		expect(transcriber.isTranscribing()).toBe(false);
	});

	it('records only successful chunks for partial results', async () => {
		const tracker = { startTask: jest.fn(() => 'partial'), partialCompleteTask: jest.fn() };
		const transcriber = new APITranscriber(new App(), structuredClone(DEFAULT_API_SETTINGS), tracker as unknown as ProgressTracker);
		Object.assign(transcriber, { controller: {
			updateSettings: jest.fn(),
			transcribe: jest.fn().mockResolvedValue({ text: 'result', partial: true, successfulChunks: 2 })
		} });
		await transcriber.transcribe(createFile('partial'));
		expect(tracker.partialCompleteTask).toHaveBeenCalledWith('partial', 'result', 2);
	});

	it('releases job ownership when progress task setup fails', async () => {
		const displayError = jest.spyOn(ErrorHandler, 'displayError');
		const app = new App();
		const progressTracker = {
			startTask: jest.fn()
				.mockImplementationOnce(() => {
					throw new Error('progress setup failed');
				})
				.mockReturnValueOnce('task-2'),
			completeTask: jest.fn()
		} as unknown as ProgressTracker;
		const transcriber = new APITranscriber(
			app,
			structuredClone(DEFAULT_API_SETTINGS),
			progressTracker
		);
		const controller = {
			updateSettings: jest.fn(),
			transcribe: jest.fn().mockResolvedValue('second result')
		};
		(transcriber as unknown as { controller: typeof controller }).controller = controller;

		await expect(transcriber.transcribe(createFile('first'))).rejects.toThrow('progress setup failed');
		expect(displayError).not.toHaveBeenCalled();
		await expect(transcriber.transcribe(createFile('second'))).resolves.toBe('second result');
	});
});
