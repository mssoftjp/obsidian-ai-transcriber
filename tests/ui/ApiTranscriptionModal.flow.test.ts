import { App, Component, Notice, type Plugin, TFile } from 'obsidian';

import { DEFAULT_API_SETTINGS } from '../../src/ApiSettings';
import { APITranscriber } from '../../src/ApiTranscriber';
import { TranscriptionController } from '../../src/application/TranscriptionController';
import { TranscriptionNoteWriter } from '../../src/infrastructure/storage/TranscriptionNoteWriter';
import { APITranscriptionModal } from '../../src/ui/ApiTranscriptionModal';
import { ProgressTracker } from '../../src/ui/ProgressTracker';
import { StatusBarManager } from '../../src/ui/StatusBarManager';

import type { PluginStateRepository } from '../../src/infrastructure/storage/PluginStateRepository';

jest.mock('obsidian', () => ({
	...jest.requireActual<typeof import('obsidian')>('obsidian'),
	getLanguage: () => 'en',
	Notice: jest.fn()
}));
jest.mock('../../src/i18n', () => ({
	t: (key: string, values?: Record<string, string>) => key + JSON.stringify(values ?? {})
}));
const mockProcess = jest.fn();
jest.mock('../../src/application/services/PostProcessingService', () => ({
	PostProcessingService: jest.fn(() => ({ processTranscription: mockProcess }))
}));

interface ModalFlow {
	startTranscription(): Promise<void>;
	close(): void;
}

function setup(background: boolean, postProcessing = false) {
	const app = new App();
	Object.assign(app, { workspace: { trigger: jest.fn(), getLeaf: () => ({
		openFile: jest.fn(), view: { getViewType: () => 'markdown' }
	}) } });
	const settings = structuredClone(DEFAULT_API_SETTINGS);
	settings.transcriptionOutputFolder = '';
	settings.postProcessingEnabled = postProcessing;
	const file = Object.assign(new TFile(), { name: 'test.mp3', basename: 'test', extension: 'mp3', path: 'test.mp3' });
	const tracker = new ProgressTracker({
		getHistory: () => [], saveHistory: jest.fn().mockResolvedValue(undefined)
	} as unknown as PluginStateRepository);
	const transcriber = new APITranscriber(app, settings, tracker);
	const preflight = jest.spyOn(transcriber, 'checkApiConnection').mockResolvedValue(false);
	const controller = jest.spyOn(TranscriptionController.prototype, 'transcribe').mockResolvedValue('source');
	const create = jest.spyOn(TranscriptionNoteWriter.prototype, 'create').mockResolvedValue({
		path: 'output.md', file: new TFile(), metadataWritten: true
	});
	const makeModal = () => {
		const modal = new APITranscriptionModal(app, new Component(), transcriber, file, settings, tracker);
		const modalEl = { isConnected: true };
		Object.assign(modal, {
			processInBackground: background, modalEl, contentEl: { empty: jest.fn() },
			metaInfo: null,
			close: () => {
				modalEl.isConnected = false;
				modal.onClose();
			}
		});
		return modal as unknown as ModalFlow;
	};
	return { tracker, controller, create, preflight, makeModal, transcriber, settings };
}

beforeEach(() => {
	jest.useFakeTimers();
	Object.assign(globalThis, { activeWindow: globalThis });
	jest.clearAllMocks();
});

afterEach(() => {
	jest.restoreAllMocks();
	jest.useRealTimers();
	Reflect.deleteProperty(globalThis, 'activeWindow');
});

describe.each([false, true])('transcription background=%s', background => {
	it.each([false, true])('keeps the note timestamp for recovery across a slow save (partial=%s)', async partial => {
		const { tracker, controller, create, makeModal } = setup(background);
		controller.mockResolvedValue({ text: 'body', modelUsed: DEFAULT_API_SETTINGS.model, partial });
		create.mockImplementationOnce(async () => {
			jest.setSystemTime(Date.now() + 2000);
			return { path: 'output.md', file: new TFile(), metadataWritten: true };
		});
		await makeModal().startTranscription();
		const timestamp = create.mock.calls[0]?.[0].frontmatter['transcription_timestamp'];
		expect(timestamp).toEqual(expect.any(String));
		expect(tracker.getHistory()[0]?.transcriptionTimestamp).toBe(timestamp);
	});

	it('uses measured duration for history without changing the direct upload range', async () => {
		const { tracker, controller, makeModal } = setup(background);
		const modal = makeModal();
		Object.assign(modal, { audioDuration: 12.468438 });
		await modal.startTranscription();
		expect(tracker.getHistory()[0]?.estimatedCost).toBe(0.000935);
		expect(controller).toHaveBeenCalledWith(expect.any(TFile), undefined, undefined, expect.any(AbortSignal), 12.468438);
	});

	it('saves partial metadata and one expiring history entry without a models preflight', async () => {
		const { tracker, controller, create, preflight, makeModal } = setup(background);
		controller.mockResolvedValue({ text: 'part', modelUsed: DEFAULT_API_SETTINGS.model, partial: true });
		await makeModal().startTranscription();
		expect(preflight).not.toHaveBeenCalled();
		expect(create.mock.calls[0]?.[0].frontmatter).toMatchObject({ transcription_status: 'partial', character_count: 4 });
		expect(tracker.getHistory()).toMatchObject([{ status: 'partial', outputFilePath: 'output.md', characterCount: 4 }]);
		expect(tracker.getCurrentTask()?.status).toBe('partial');
		jest.advanceTimersByTime(5000);
		expect(tracker.getCurrentTask()).toBeNull();
	});

	it('records a save failure only once without reporting completion', async () => {
		const { tracker, create, makeModal } = setup(background);
		create.mockRejectedValueOnce(new Error('synthetic write failure'));
		await makeModal().startTranscription();
		expect(tracker.getHistory().map(task => task.status)).toEqual(['error']);
		const notices = JSON.stringify(jest.mocked(Notice).mock.calls);
		expect(notices).toContain('transcriptionManualRecovery');
		expect(notices).not.toContain('transcriptionCompleteDetailed');
	});

	it('releases a failed task and allows the next job to complete', async () => {
		const { tracker, controller, makeModal } = setup(background);
		controller.mockRejectedValueOnce(new Error('synthetic failure'));
		await makeModal().startTranscription();
		await makeModal().startTranscription();
		expect(tracker.getHistory().map(task => task.status)).toEqual(['completed', 'error']);
	});

	it('does not fail a running task on a second start or finish it after cancellation', async () => {
		const { tracker, controller, create, makeModal, transcriber } = setup(background);
		let finish!: (value: string) => void;
		controller.mockReturnValue(new Promise(resolve => { finish = resolve; }));
		const first = makeModal();
		const running = first.startTranscription();
		await Promise.resolve();
		await makeModal().startTranscription();
		expect(tracker.getCurrentTask()?.status).toBe('processing');
		expect(tracker.getHistory()).toEqual([]);
		if (background) {
			await transcriber.cancelTranscription();
		} else {
			first.close();
		}
		finish('late result');
		await running;
		expect(create).not.toHaveBeenCalled();
		expect(tracker.getHistory().map(task => task.status)).toEqual(['cancelled']);
		expect(jest.mocked(Notice).mock.calls.filter(([text]) => String(text).includes('transcriptionCancelled'))).toHaveLength(1);
	});

	it('does not submit a transcript on the strength of a saved setting alone', async () => {
		const { makeModal } = setup(background, true);
		await makeModal().startTranscription();
		expect(mockProcess).not.toHaveBeenCalled();
	});

	it.each([true, false])('preserves structured results without AI editing (partial=%s)', async partial => {
		const { makeModal, controller, create, settings } = setup(background, true);
		if (!partial) {
			settings.model = 'whisper-1-ts';
		}
		const text = partial ? 'part one [missing segment]' : '[00:00:10] text';
		controller.mockResolvedValue({ text, modelUsed: settings.model, partial });
		const modal = makeModal();
		Object.assign(modal, { metaInfo: { rawContent: '', enablePostProcessing: true } });
		await modal.startTranscription();
		expect(mockProcess).not.toHaveBeenCalled();
		expect(create.mock.calls[0]?.[0].content).toContain(text);
	});

	it('keeps the output link and final status if cancellation races with saving', async () => {
		const { makeModal, transcriber, create, tracker } = setup(background);
		let cancelled: boolean | undefined;
		create.mockImplementationOnce(async () => {
			cancelled = await transcriber.cancelTranscription();
			return { file: new TFile(), path: 'saved.md', metadataWritten: true };
		});
		await makeModal().startTranscription();
		expect(cancelled).toBe(false);
		expect(tracker.getHistory()).toMatchObject([{ outputFilePath: 'saved.md', status: 'completed' }]);
	});

	it('uses empty optional information when post-processing was enabled at start', async () => {
		const { settings, makeModal, transcriber } = setup(background, true);
		mockProcess.mockResolvedValue({ processedText: 'edited', processingResult: { modelUsed: 'editor' } });
		const modal = makeModal();
		Object.assign(modal, { metaInfo: { rawContent: '', enablePostProcessing: true } });
		const running = modal.startTranscription();
		settings.postProcessingEnabled = false;
		transcriber.updateSettings(settings);
		await running;
		expect(mockProcess).toHaveBeenCalledWith('source', {
			rawContent: '', language: 'auto', enablePostProcessing: true
		}, [], expect.any(AbortSignal));
	});

	it.each([false, true])('respects disabled consent even after settings change (toggle=%s)', async toggle => {
		const { settings, makeModal, transcriber, create } = setup(background, toggle);
		const modal = makeModal();
		const metaInfo = { rawContent: 'synthetic context', language: 'en', enablePostProcessing: !toggle };
		Object.assign(modal, { metaInfo });
		const running = modal.startTranscription();
		settings.postProcessingEnabled = true;
		metaInfo.enablePostProcessing = true;
		transcriber.updateSettings(settings);
		await running;
		expect(mockProcess).not.toHaveBeenCalled();
		expect(create.mock.calls[0]?.[0].content).not.toContain('synthetic context');
	});

	it.each([
		['editor', 0, 'edited output', 'postProcessingSuffix'],
		['editor', 1, 'edited output', 'common.partial'],
		['none', 2, 'source', 'postProcessingFailed']
	] as const)('reports post-processing model %s with %i fallbacks', async (modelUsed, fallbackCount, expected, key) => {
		const { tracker, create, makeModal } = setup(background, true);
		mockProcess.mockResolvedValue({ processedText: 'edited output', processingResult: { modelUsed, fallbackCount } });
		const modal = makeModal();
		Object.assign(modal, { metaInfo: { rawContent: '', enablePostProcessing: true } });
		await modal.startTranscription();
		expect(create.mock.calls[0]?.[0].frontmatter['character_count']).toBe(expected.length);
		expect(tracker.getHistory()).toMatchObject([{ preview: expected, characterCount: expected.length }]);
		const notices = JSON.stringify(jest.mocked(Notice).mock.calls);
		expect(notices).toContain(key);
		expect(notices).toContain('transcriptionCompleteDetailed');
		expect(notices).not.toContain(DEFAULT_API_SETTINGS.model);
		if (fallbackCount > 0) {
			expect(notices).not.toContain('postProcessingSuffix');
		} else {
			expect(notices).toContain('editor');
		}
	});
});

it('renders the saved character count immediately when the status bar attaches', async () => {
	const { tracker, makeModal } = setup(true);
	await makeModal().startTranscription();
	const setText = jest.fn();
	const item = {
		createSpan: () => ({ setText }), empty: jest.fn(), addClass: jest.fn(), removeClass: jest.fn(),
		setAttribute: jest.fn(), addEventListener: jest.fn(), remove: jest.fn(),
		ownerDocument: { defaultView: globalThis }
	};
	const plugin = Object.assign(new Component(), { addStatusBarItem: () => item });
	const manager = new StatusBarManager(plugin as unknown as Plugin, tracker);
	manager.initialize();
	expect(setText).toHaveBeenCalledWith(expect.stringMatching(/completed.*: 6$/));
	expect(item.addClass).not.toHaveBeenCalledWith('ait-hidden');
	expect(tracker.getHistory()[0]).not.toHaveProperty('result');
	manager.destroy();
});
