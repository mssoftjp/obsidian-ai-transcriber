import { App, type WorkspaceLeaf } from 'obsidian';

import { ProgressTracker, type TranscriptionTask } from '../../src/ui/ProgressTracker';
import { TranscriptionView } from '../../src/ui/TranscriptionView';

import type { PluginStateRepository } from '../../src/infrastructure/storage/PluginStateRepository';

jest.mock('obsidian', () => ({
	...jest.requireActual('obsidian'),
	ItemView: jest.requireActual('obsidian').Component,
	getLanguage: () => 'en'
}));
jest.mock('../../src/i18n', () => ({ t: (key: string) => key }));

function setup(inputPath = '元/録音.m4a', sourcePath?: string) {
	const app = new App();
	const openFile = jest.fn();
	Object.assign(app, {
		workspace: { getLeaf: () => ({ openFile }), openLinkText: jest.fn() },
		metadataCache: { getFileCache: () => ({ frontmatter: { source_file: sourcePath } }) }
	});
	const task: TranscriptionTask = {
		id: 'task', startTime: 1, status: 'completed', totalChunks: 1, completedChunks: 1,
		inputFileName: inputPath.split('/').pop() ?? '', inputFilePath: inputPath,
		outputFilePath: 'グループ/café#1.md'.normalize('NFD')
	};
	const tracker = new ProgressTracker({
		getHistory: () => [task], saveHistory: jest.fn().mockResolvedValue(undefined)
	} as unknown as PluginStateRepository);
	const view = new TranscriptionView({} as WorkspaceLeaf, {}, tracker);
	Object.assign(view, { app, updateHistoryDisplay: jest.fn() });
	const addFile = (path: string) => app.vault.createBinary(path, new ArrayBuffer(0));
	return { task, view, tracker, openFile, addFile };
}

describe('opening and recovering history', () => {
	it('opens the resolved note even with a decomposed path and a literal #', async () => {
		const { view, task, addFile, openFile } = setup();
		const note = await addFile('グループ/café#1.md');
		await view['showTranscriptionResult'](task);
		expect(openFile).toHaveBeenCalledWith(note);
	});

	it('prefers the exact path when two spellings coexist', async () => {
		const { view, task, addFile, openFile } = setup();
		await addFile('グループ/café#1.md');
		const exact = await addFile('グループ/café#1.md'.normalize('NFD'));
		await view['showTranscriptionResult'](task);
		expect(openFile).toHaveBeenCalledWith(exact);
	});

	it('does not replace a missing recording with an unrelated same-name file', async () => {
		const { view, task, tracker, addFile, openFile } = setup();
		await addFile('別/録音.m4a');
		const selected = await addFile('移動先/録音#1.md');
		await view['handleFileSelection'](task, selected);
		expect(tracker.getHistory()[0]).toMatchObject({ inputFilePath: '元/録音.m4a', outputFilePath: selected.path });
		expect(openFile).toHaveBeenCalledWith(selected);
	});

	it('resolves a legacy video source by its full path despite a duplicate name', async () => {
		const { view, task, tracker, addFile } = setup('', '保存/ビデオ.mov'.normalize('NFD'));
		await addFile('別/ビデオ.mov');
		const video = await addFile('保存/ビデオ.mov');
		await view['handleFileSelection'](task, await addFile('移動先/結果.md'));
		expect(tracker.getHistory()[0]).toMatchObject({ inputFilePath: video.path, inputFileName: video.name });
	});

	it('keeps the existing media when note metadata points to a non-media file', async () => {
		const { view, task, tracker, addFile } = setup('元/録音.m4a', '別/結果.md');
		await addFile('元/録音.m4a');
		await view['handleFileSelection'](task, await addFile('別/結果.md'));
		expect(tracker.getHistory()[0]?.inputFilePath).toBe('元/録音.m4a');
	});
});
