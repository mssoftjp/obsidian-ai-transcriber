import { App, TFile } from 'obsidian';

import { SUPPORTED_FORMATS } from '../../src/config/constants';
import { TempFileManager } from '../../src/infrastructure/storage/TempFileManager';
import { AudioFileSelectionModal } from '../../src/ui/AudioFileSelectionModal';
import { FolderInputSuggest } from '../../src/ui/FolderInputSuggest';

import type { Vault } from 'obsidian';

jest.mock('../../src/utils/Logger', () => ({
	Logger: {
		getLogger: jest.fn(() => ({
			debug: jest.fn(),
			info: jest.fn(),
			warn: jest.fn(),
			error: jest.fn(),
			trace: jest.fn()
		}))
	}
}));

type CollectAudioFiles = (vault: Vault) => TFile[];

function loadCollector(): CollectAudioFiles | null {
	try {
		const module = jest.requireActual('../../src/ui/AudioFileCollection') as {
			collectAudioFiles?: CollectAudioFiles;
		};
		return module.collectAudioFiles ?? null;
	} catch {
		return null;
	}
}

function createFile(name: string, extension: string): TFile {
	const file = new TFile();
	Object.assign(file, {
		path: `folder/${name}.${extension}`,
		name: `${name}.${extension}`,
		basename: name,
		extension
	});
	return file;
}

describe('collectAudioFiles', () => {
	it('lists every supported 0.11.1 format plus WMA through Vault.getFiles', () => {
		const collectAudioFiles = loadCollector();
		expect(collectAudioFiles).not.toBeNull();
		if (!collectAudioFiles) {
			return;
		}
		const supported = SUPPORTED_FORMATS.EXTENSIONS.map((extension, index) => (
			createFile(`media-${index}`, index % 2 === 0 ? extension.toUpperCase() : extension)
		));
		const markdown = createFile('notes', 'md');
		const vault = {
			getFiles: jest.fn().mockReturnValue([...supported, markdown])
		} as unknown as Vault;

		expect(collectAudioFiles(vault)).toEqual(supported);
		expect(vault.getFiles).toHaveBeenCalledTimes(1);
	});
});

interface ModalInternals {
	files: TFile[];
	filteredFiles: TFile[];
	sortBy: 'ctime' | 'mtime' | 'name' | 'path';
	sortOrder: 'asc' | 'desc';
	searchQuery: string;
	contentEl: unknown;
	modalEl: unknown;
	okButton: { setDisabled: jest.Mock };
	buildUI(): void;
	onOpen(): void;
	onClose(): void;
	close(): void;
	sortFiles(): void;
	filterFiles(): void;
	setSelectedFile(file: TFile): void;
	confirmSelection(file?: TFile): void;
	importExternalFile(file: File): Promise<void>;
}

type CopyResult = Awaited<ReturnType<TempFileManager['copyExternalFile']>>;

function deferred<T>(): {
	promise: Promise<T>;
	resolve: (value: T) => void;
	reject: (error: Error) => void;
} {
	let resolve!: (value: T) => void;
	let reject!: (error: Error) => void;
	const promise = new Promise<T>((onResolve, onReject) => {
		resolve = onResolve;
		reject = onReject;
	});
	return { promise, resolve, reject };
}

function fakeElement(): Record<string, jest.Mock> {
	return {
		empty: jest.fn(),
		addClass: jest.fn(),
		setText: jest.fn(),
		createDiv: jest.fn(fakeElement),
		createEl: jest.fn(fakeElement)
	};
}

function openModal(): { modal: ModalInternals; onSelect: jest.Mock } {
	const onSelect = jest.fn();
	const modal = new AudioFileSelectionModal(new App(), onSelect) as unknown as ModalInternals;
	modal.contentEl = fakeElement();
	modal.modalEl = fakeElement();
	modal.okButton = { setDisabled: jest.fn() };
	modal.buildUI = jest.fn();
	modal.close = jest.fn(() => modal.onClose());
	modal.onOpen();
	return { modal, onSelect };
}

describe('AudioFileSelectionModal sorting and filtering', () => {
	it('matches equivalent names in the folder and file without folding distinct spellings', () => {
		const { modal } = openModal();
		const file = Object.assign(createFile('プラン', 'm4a'), { path: 'Café/プラン.m4a' });
		modal.files = [file, createFile('フラン', 'm4a')];
		modal.searchQuery = 'café/プラン'.normalize('NFD');
		modal.filterFiles();
		expect(modal.filteredFiles).toEqual([file]);
		modal.searchQuery = 'フラン';
		modal.filterFiles();
		expect(modal.filteredFiles).toEqual([modal.files[1]]);
	});

	it('preserves the actual folder path when matching a decomposed query', () => {
		const app = new App();
		Object.assign(app.vault, { getAllFolders: () => [{ path: 'グループ' }, { path: 'グループ２' }] });
		const suggest = new FolderInputSuggest(app, {} as HTMLInputElement);
		expect(suggest.getSuggestions('グループ'.normalize('NFD'))).toEqual(['グループ', 'グループ２']);
		expect(suggest.getSuggestions('グループ2')).toEqual([]);
	});

	it.each([
		['name', 'asc', ['a', 'b', 'c']],
		['name', 'desc', ['c', 'b', 'a']],
		['path', 'asc', ['c', 'a', 'b']],
		['path', 'desc', ['b', 'a', 'c']],
		['ctime', 'asc', ['b', 'c', 'a']],
		['ctime', 'desc', ['a', 'c', 'b']],
		['mtime', 'asc', ['c', 'b', 'a']],
		['mtime', 'desc', ['a', 'b', 'c']]
	] as const)('sorts by %s %s', (sortBy, sortOrder, expected) => {
		const { modal } = openModal();
		const entries = [
			{ name: 'b', path: '3/b.mp3', ctime: 1, mtime: 2 },
			{ name: 'a', path: '2/a.mp3', ctime: 3, mtime: 3 },
			{ name: 'c', path: '1/c.mp3', ctime: 2, mtime: 1 }
		];
		modal.files = entries.map(({ name, path, ctime, mtime }) =>
			Object.assign(createFile(name, 'mp3'), { path, stat: { ctime, mtime, size: 1 } }));
		modal.sortBy = sortBy;
		modal.sortOrder = sortOrder;

		modal.sortFiles();

		expect(modal.files.map(file => file.basename)).toEqual(expected);
	});

	it('clears a selection that the search hides', () => {
		const { modal, onSelect } = openModal();
		const hidden = createFile('alpha', 'mp3');
		modal.files = [hidden, createFile('beta', 'mp3')];
		modal.setSelectedFile(hidden);
		modal.searchQuery = 'beta';

		modal.filterFiles();
		modal.confirmSelection();

		expect(modal.okButton.setDisabled).toHaveBeenLastCalledWith(true);
		expect(onSelect).not.toHaveBeenCalled();
		expect(modal.close).not.toHaveBeenCalled();
	});

	it('keeps a selection that still matches the search', () => {
		const { modal, onSelect } = openModal();
		const visible = createFile('alpha', 'mp3');
		modal.files = [visible, createFile('beta', 'mp3')];
		modal.setSelectedFile(visible);
		modal.searchQuery = 'alp';

		modal.filterFiles();
		modal.confirmSelection();

		expect(onSelect).toHaveBeenCalledWith(visible, false, undefined);
	});
});

describe('AudioFileSelectionModal selection races', () => {
	const externalFile = { name: 'synthetic.mp3', size: 1 } as File;
	const copied: CopyResult = { tFile: createFile('synthetic', 'mp3'), sessionId: 'synthetic-session' };
	let copy: ReturnType<typeof deferred<CopyResult>>;
	let space: jest.SpyInstance;
	let copySpy: jest.SpyInstance;
	let cleanup: jest.SpyInstance;

	beforeEach(() => {
		copy = deferred<CopyResult>();
		space = jest.spyOn(TempFileManager.prototype, 'estimateAvailableSpace')
			.mockResolvedValue({ available: true });
		copySpy = jest.spyOn(TempFileManager.prototype, 'copyExternalFile').mockReturnValue(copy.promise);
		cleanup = jest.spyOn(TempFileManager.prototype, 'cleanup').mockResolvedValue();
	});

	afterEach(() => {
		jest.restoreAllMocks();
	});

	it('confirms once when clicked repeatedly', () => {
		const { modal, onSelect } = openModal();
		const file = createFile('alpha', 'mp3');

		modal.confirmSelection(file);
		modal.confirmSelection(file);

		expect(onSelect).toHaveBeenCalledTimes(1);
		expect(modal.close).toHaveBeenCalledTimes(1);
	});

	it('imports once and hands the temporary session to the consumer', async () => {
		const { modal, onSelect } = openModal();
		const imports = [modal.importExternalFile(externalFile), modal.importExternalFile(externalFile)];
		copy.resolve(copied);
		await Promise.all(imports);

		expect(copySpy).toHaveBeenCalledTimes(1);
		expect(onSelect.mock.calls).toEqual([[copied.tFile, true, copied.sessionId]]);
		expect(cleanup).not.toHaveBeenCalled();
	});

	it.each([false, true])('discards a copy finishing after close (reopened: %s)', async (reopen) => {
		const { modal, onSelect } = openModal();
		const pending = modal.importExternalFile(externalFile);
		await Promise.resolve();
		expect(copySpy).toHaveBeenCalledTimes(1);
		modal.close();
		if (reopen) {
			modal.onOpen();
		}
		copy.resolve(copied);
		await pending;

		expect(onSelect).not.toHaveBeenCalled();
		expect(cleanup.mock.calls).toEqual([[copied.tFile]]);
		expect(modal.close).toHaveBeenCalledTimes(1);
	});

	it('does not close a reopened modal when the old copy fails', async () => {
		const { modal } = openModal();
		const pending = modal.importExternalFile(externalFile);
		await Promise.resolve();
		modal.close();
		modal.onOpen();
		copy.reject(new Error('synthetic failure'));
		await pending;

		expect(modal.close).toHaveBeenCalledTimes(1);
	});

	it('does not start a copy when a vault file wins during the space check', async () => {
		const check = deferred<{ available: boolean }>();
		space.mockReturnValue(check.promise);
		const { modal, onSelect } = openModal();
		const vaultFile = createFile('alpha', 'mp3');
		const pending = modal.importExternalFile(externalFile);
		modal.confirmSelection(vaultFile);
		check.resolve({ available: true });
		await pending;

		expect(onSelect.mock.calls).toEqual([[vaultFile, false, undefined]]);
		expect(copySpy).not.toHaveBeenCalled();
	});

	it('allows another import after a failed space check', async () => {
		space.mockResolvedValueOnce({ available: false, message: 'synthetic low space' });
		const { modal, onSelect } = openModal();
		await modal.importExternalFile(externalFile);
		copy.resolve(copied);
		await modal.importExternalFile(externalFile);

		expect(onSelect).toHaveBeenCalledTimes(1);
	});
});
