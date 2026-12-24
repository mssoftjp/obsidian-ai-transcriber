import { TFile } from 'obsidian';

import { UI_CONSTANTS } from '../../src/config/constants';
import { StatusBarManager } from '../../src/ui/StatusBarManager';
import { TranscriptionView } from '../../src/ui/TranscriptionView';
import { ProgressTracker } from '../../src/ui/ProgressTracker';

import type { Plugin, WorkspaceLeaf } from 'obsidian';
import type { PluginStateRepository } from '../../src/infrastructure/storage/PluginStateRepository';

jest.mock('obsidian', () => ({
	...jest.requireActual('obsidian'),
	ItemView: jest.requireActual('obsidian').Component,
	getLanguage: () => 'en'
}));

jest.mock('../../src/i18n', () => ({ t: (key: string) => key }));

function createFile(): TFile {
	const file = new TFile();
	Object.assign(file, {
		path: 'audio/input.mp3',
		name: 'input.mp3',
		basename: 'input',
		extension: 'mp3'
	});
	return file;
}

describe('ProgressTracker task ownership', () => {
	it('rejects replacing an active processing task', () => {
		const stateRepo = {
			getHistory: jest.fn().mockReturnValue([]),
			saveHistory: jest.fn().mockResolvedValue(undefined)
		} as unknown as PluginStateRepository;
		const tracker = new ProgressTracker(stateRepo);

		tracker.startTask(createFile(), 1, 'OpenAI');

		expect(() => tracker.startTask(createFile(), 1, 'OpenAI')).toThrow(
			expect.objectContaining({ code: 'TRANSCRIPTION_BUSY' })
		);
	});
});

describe('ProgressTracker display', () => {
	const limit = UI_CONSTANTS.PREVIEW_LENGTH;
	let tracker: ProgressTracker;
	let id: string;

	beforeEach(() => {
		jest.useFakeTimers();
		Object.assign(globalThis, { activeWindow: globalThis });
		tracker = new ProgressTracker({
			getHistory: () => [],
			saveHistory: jest.fn().mockResolvedValue(undefined)
		} as unknown as PluginStateRepository);
		id = tracker.startTask(createFile(), 1, 'OpenAI');
	});

	afterEach(() => {
		jest.useRealTimers();
		Reflect.deleteProperty(globalThis, 'activeWindow');
	});

	it.each(['completeTask', 'partialCompleteTask'] as const)('limits %s history to a single-line preview', method => {
		const prefix = 'a'.repeat(limit - 3);
		const result = prefix + '\r\n日😀private suffix';
		tracker[method](id, result);
		const [item] = tracker.getHistory();
		expect(item).toMatchObject({ characterCount: result.length, preview: prefix + ' 日😀...' });
		expect(item).not.toHaveProperty('result');
	});

	it('protects newer results when an old recovery selection has a stale index', async () => {
		tracker.completeTask(id, 'first');
		const [first] = tracker.getHistory();
		if (!first) { throw new Error('Expected a completed task'); }
		first.result = 'private transcript';
		first.preview = 'b'.repeat(limit + 1);
		expect(tracker.getHistory()[0]?.preview).toBe('first');
		const next = tracker.startTask(createFile(), 1, 'OpenAI');
		tracker.completeTask(next, 'second');
		await tracker.updateHistoryItem(0, first);
		expect(tracker.getHistory()[0]).toMatchObject({ id: next, preview: 'second' });
		await tracker.updateHistoryItem(1, { ...first, outputFilePath: 'restored.md' });
		expect(tracker.getHistory()[1]).toMatchObject({ outputFilePath: 'restored.md', preview: 'b'.repeat(limit) + '...' });
		expect(tracker.getHistory()[1]).not.toHaveProperty('result');
	});

	it('displays measured progress during a long wait and ignores out-of-order events', () => {
		tracker.updateProgress(id, 0, 'modal.transcription.preparingAudio', 10);
		expect(tracker.getProgressText()).toBe('modal.transcription.preparingAudio 10%');
		tracker.updateTotalChunks(id, 12);
		tracker.updateProgress(id, 2, 'Transcribing chunk 10/12', 23);
		jest.advanceTimersByTime(125000);
		tracker.updateProgress(id, 1, 'stale', 16);
		tracker.updateProgress(id, 2, 'stale', 20);
		tracker.updateProgress(id, 3, 'invalid', NaN);
		expect(tracker.getElapsedTime()).toBe('2:05');
		expect(tracker.getProgressText('...')).toBe('modal.transcription.transcribing... 23% (2/12)');
	});

	it('reserves completion for a successful save and freezes the final state', () => {
		tracker.updateProgress(id, 1, 'modal.transcription.completed', 70);
		expect(tracker.getProgressText()).not.toContain('completed');
		tracker.updateProgress(id, 1, undefined, 80);
		expect(tracker.getProgressText()).toContain('postProcessing 80% (1/1)');
		tracker.updateProgress(id, 1, undefined, 95);
		expect(tracker.getProgressText()).toContain('savingResults 95% (1/1)');
		tracker.updateProgress(id, 1, undefined, 100);
		expect(tracker.getProgressPercentage()).toBeLessThan(100);
		tracker.completeTask(id, 'saved');
		tracker.updateProgress(id, 0, undefined, 0);
		tracker.failTask(id, 'late error');
		expect(tracker.getProgressPercentage()).toBe(100);
		expect(tracker.getHistory()).toHaveLength(1);
		expect(tracker.getCurrentTask()).toMatchObject({ status: 'completed', characterCount: 5 });
	});

	it('does not treat all attempted chunks as successful for partial results', () => {
		tracker.updateTotalChunks(id, 3);
		tracker.updateProgress(id, 3, 'modal.transcription.partialResult', 90);
		tracker.updateProgress(id, 3, undefined, 95);
		expect(tracker.getProgressText()).not.toContain('3/3');
		tracker.partialCompleteTask(id, 'partial', 2);
		expect(tracker.getHistory()[0]).toMatchObject({ status: 'partial', completedChunks: 2 });
		expect(tracker.getProgressPercentage()).toBeLessThan(100);
	});

	it('keeps both displays in sync across timer ticks and save completion', () => {
		const panel = { removeClass: jest.fn(), setText: jest.fn() };
		const bar = {
			ownerDocument: { defaultView: globalThis },
			addClass: jest.fn(), removeClass: jest.fn(), empty: jest.fn(),
			addEventListener: jest.fn(), setAttribute: jest.fn(), remove: jest.fn(),
			createSpan: () => bar, setText: jest.fn()
		};
		const plugin = {
			addStatusBarItem: () => bar, addChild: (child: unknown) => child,
			removeChild: jest.fn(), registerInterval: (timer: number) => timer
		} as unknown as Plugin;
		const manager = new StatusBarManager(plugin, tracker);
		const view = new TranscriptionView({} as WorkspaceLeaf, {}, tracker);
		Object.assign(view, { statusEl: panel });
		manager.initialize();
		tracker.updateTotalChunks(id, 4);
		tracker.updateProgress(id, 2, 'strategy detail', 50);
		view['updateProgressDisplay']();
		jest.advanceTimersByTime(3000);
		view['updateProgressDisplay']();
		expect(panel.setText).toHaveBeenLastCalledWith(expect.stringContaining('50% (2/4)'));
		expect(bar.setText).toHaveBeenLastCalledWith(expect.stringContaining('50% (2/4) - 0:03'));
		tracker.completeTask(id, 'saved');
		view['updateProgressDisplay']();
		expect(panel.setText).toHaveBeenLastCalledWith(expect.stringContaining('100% (4/4)'));
		expect(bar.setText).toHaveBeenLastCalledWith(expect.stringContaining('100% (4/4)'));
		manager.destroy();
	});

	it('keeps chunk-only progress below completion on save failure', () => {
		tracker.updateProgress(id, 1);
		tracker.failTask(id, 'write failed');
		expect(tracker.getProgressPercentage()).toBeLessThan(100);
		expect(tracker.getCurrentTask()?.status).toBe('error');
	});
});
