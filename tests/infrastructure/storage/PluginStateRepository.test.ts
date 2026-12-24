import { DEFAULT_API_SETTINGS } from '../../../src/ApiSettings';
import { UI_CONSTANTS } from '../../../src/config/constants';
import { PluginStateRepository } from '../../../src/infrastructure/storage/PluginStateRepository';

import type { TranscriptionTask } from '../../../src/ui/ProgressTracker';
import type { Plugin } from 'obsidian';

function deferred(): { promise: Promise<void>; resolve: () => void } {
	let resolve!: () => void;
	const promise = new Promise<void>((resolvePromise) => {
		resolve = resolvePromise;
	});
	return { promise, resolve };
}

function createPlugin(raw: unknown): Plugin & {
	loadData: jest.Mock;
	saveData: jest.Mock;
} {
	return {
		loadData: jest.fn().mockResolvedValue(raw),
		saveData: jest.fn().mockResolvedValue(undefined)
	} as unknown as Plugin & { loadData: jest.Mock; saveData: jest.Mock };
}

function createTask(): TranscriptionTask {
	return {
		id: 'task-1',
		inputFileName: 'input.mp3',
		inputFilePath: 'audio/input.mp3',
		startTime: 1,
		totalChunks: 1,
		completedChunks: 0,
		status: 'processing'
	};
}

describe('PluginStateRepository', () => {
	const { MAX_HISTORY_ITEMS: maxItems, PREVIEW_LENGTH: previewLength } = UI_CONSTANTS;

	it('respects the published history retention limits', () => {
		expect(maxItems).toBeLessThanOrEqual(50);
		expect(previewLength).toBeLessThanOrEqual(50);
	});

	it('bounds history at the storage boundary without changing live tasks', async () => {
		const plugin = createPlugin(null);
		const repository = new PluginStateRepository(plugin);
		await repository.initialize();
		const tasks = Array.from({ length: maxItems + 2 }, (_, i) => ({
			...createTask(), id: String(i), result: 'private transcript', preview: 'a'.repeat(previewLength) + 'private suffix'
		}));
		await repository.saveHistory(tasks);

		const saved = plugin.saveData.mock.calls.at(-1)?.[0];
		expect(saved.history.items).toHaveLength(maxItems);
		expect(saved.history.items[0]).toMatchObject({ id: '0', preview: 'a'.repeat(previewLength) + '...' });
		expect(saved.history.items.at(-1).id).toBe(String(maxItems - 1));
		expect(JSON.stringify(saved)).not.toContain('private');
		expect(tasks[0]?.result).toBe('private transcript');
	});

	it.each([
		{
			name: 'multiline preview',
			items: [{ ...createTask(), preview: 'a\u2028b\u2029c' }],
			expected: [{ ...createTask(), preview: 'a b c' }]
		},
		{
			name: 'oversized preview',
			items: [{ ...createTask(), preview: 'a'.repeat(previewLength + 1) }],
			expected: [{ ...createTask(), preview: 'a'.repeat(previewLength) + '...' }]
		},
		{
			name: 'excess history',
			items: Array.from({ length: maxItems + 1 }, createTask),
			expected: Array.from({ length: maxItems }, createTask)
		}
	])('repairs $name once on load without rewriting unrelated settings', async ({ items, expected }) => {
		const state = await new PluginStateRepository(createPlugin(null)).initialize();
		state.history.items = items;
		Object.assign(state.settings.data, { extraSetting: 'preserve' });
		const plugin = createPlugin(state);
		await new PluginStateRepository(plugin).initialize();
		expect(plugin.saveData).toHaveBeenCalledTimes(1);
		const saved = plugin.saveData.mock.calls[0]?.[0];
		expect(saved.history.items).toEqual(expected);
		expect(saved.settings.data.extraSetting).toBe('preserve');
		const reload = createPlugin(saved);
		await new PluginStateRepository(reload).initialize();
		expect(reload.saveData).not.toHaveBeenCalled();
	});

	it('keeps old results and mutations of a returned snapshot out of later settings writes', async () => {
		const state = await new PluginStateRepository(createPlugin(null)).initialize();
		state.history.items = [{ ...createTask(), result: 'private transcript', preview: 'short' }];
		const plugin = createPlugin(state);
		const repository = new PluginStateRepository(plugin);
		const snapshot = await repository.initialize();
		expect(repository.getHistory()).toEqual([{ ...createTask(), preview: 'short' }]);
		expect(plugin.saveData).toHaveBeenCalledTimes(1);
		expect(plugin.saveData.mock.calls[0]?.[0].history.items).toEqual(repository.getHistory());
		snapshot.history.items.push({ ...createTask(), result: 'private mutation' });
		await repository.saveSettings(DEFAULT_API_SETTINGS);
		expect(JSON.stringify(plugin.saveData.mock.calls)).not.toContain('private');
	});

	it('reports a failed write but still persists the next queued history', async () => {
		const plugin = createPlugin(null);
		const repository = new PluginStateRepository(plugin);
		await repository.initialize();
		plugin.saveData.mockRejectedValueOnce(new Error('disk full'));
		const first = repository.saveHistory([createTask()]);
		const next = repository.saveHistory([{ ...createTask(), id: 'retry' }]);
		await expect(first).rejects.toThrow('disk full');
		await next;
		expect(plugin.saveData).toHaveBeenLastCalledWith(expect.objectContaining({
			history: expect.objectContaining({ items: [{ ...createTask(), id: 'retry' }] })
		}));
	});

	it.each([
		'gpt-transcribe',
		'whisper-1-ts'
	] as const)('preserves the valid saved model %s', async (model) => {
		const seedPlugin = createPlugin(null);
		const seedRepository = new PluginStateRepository(seedPlugin);
		const state = structuredClone(await seedRepository.initialize());
		state.settings.data.model = model;
		const plugin = createPlugin(state);
		const repository = new PluginStateRepository(plugin);

		await repository.initialize();

		expect(repository.getSettings().model).toBe(model);
		expect(plugin.saveData).not.toHaveBeenCalled();
	});

	describe.each(['segmented', 'flat'] as const)('legacy model in %s data', (shape) => {
		it.each([
			'gpt-4o-transcribe',
			'gpt-4o-mini-transcribe',
			'whisper-1'
		] as const)('migrates %s without losing other data', async (model) => {
			const { userDictionaries: _dictionaries, ...core } = structuredClone(DEFAULT_API_SETTINGS);
			const settings = {
				...core,
				model,
				openaiApiKey: 'synthetic-key',
				language: 'ko',
				outputFormat: 'quote',
				vadMode: 'local' as const,
				postProcessingEnabled: !core.postProcessingEnabled,
				postProcessingModel: 'synthetic-post-model',
				dictionaryCorrectionEnabled: !core.dictionaryCorrectionEnabled,
				transcriptionOutputFolder: 'Synthetic/Output',
				debugMode: !core.debugMode
			};
			const dictionaries = structuredClone(DEFAULT_API_SETTINGS.userDictionaries);
			dictionaries.en.definiteCorrections = [{ from: ['exmaple'], to: 'example' }];
			const raw = shape === 'flat'
				? { ...settings, userDictionaries: dictionaries }
				: {
					meta: { version: 1, format: 'ai-transcriber-state', updatedAt: '2026-01-01T00:00:00.000Z' },
					settings: { version: 1, data: settings },
					dictionaries: { version: 1, languages: dictionaries },
					history: { version: 1, items: [createTask()] }
				};
			const plugin = createPlugin(raw);
			const repository = new PluginStateRepository(plugin);

			await repository.initialize();

			expect(repository.getSettings()).toEqual({ ...settings, model: 'gpt-transcribe' });
			expect(repository.getDictionaries().en.definiteCorrections)
				.toEqual(dictionaries.en.definiteCorrections);
			expect(repository.getHistory()).toEqual(shape === 'flat' ? [] : [createTask()]);
			expect(plugin.saveData).toHaveBeenCalledTimes(1);
			const saved: unknown = plugin.saveData.mock.calls[0]?.[0];
			expect(saved).toMatchObject({ settings: { data: { ...settings, model: 'gpt-transcribe' } } });

			const reloadedPlugin = createPlugin(saved);
			await new PluginStateRepository(reloadedPlugin).initialize();
			expect(reloadedPlugin.saveData).not.toHaveBeenCalled();
		});
	});

	it('uses GPT Transcribe for new, missing, and unknown model settings', async () => {
		const newRepository = new PluginStateRepository(createPlugin(null));
		await newRepository.initialize();
		expect(newRepository.getSettings().model).toBe('gpt-transcribe');

		for (const modelValue of [undefined, 'unsupported-model']) {
			const seedPlugin = createPlugin(null);
			const seedRepository = new PluginStateRepository(seedPlugin);
			const state = structuredClone(await seedRepository.initialize()) as unknown as {
				settings: { data: Record<string, unknown> };
			};
			if (modelValue === undefined) {
				delete state.settings.data['model'];
			} else {
				state.settings.data['model'] = modelValue;
			}
			const repository = new PluginStateRepository(createPlugin(state));

			await repository.initialize();

			expect(repository.getSettings().model).toBe('gpt-transcribe');
		}
	});

	it('recovers a partial segmented state without throwing', async () => {
		const plugin = createPlugin({
			meta: { version: 1, format: 'ai-transcriber-state' },
			settings: { version: 1, data: {} }
		});
		const repository = new PluginStateRepository(plugin);

		await expect(repository.initialize()).resolves.toBeDefined();
		expect(repository.getDictionaries().ja.definiteCorrections).toEqual([]);
		expect(repository.getHistory()).toEqual([]);
	});

	it('does not rewrite a valid current state during initialization', async () => {
		const seedPlugin = createPlugin(null);
		const seedRepository = new PluginStateRepository(seedPlugin);
		const validState = await seedRepository.initialize();
		const plugin = createPlugin(structuredClone(validState));
		const repository = new PluginStateRepository(plugin);

		await repository.initialize();

		expect(plugin.saveData).not.toHaveBeenCalled();
	});

	it('keeps legacy upload savings off without rewriting and restores an explicit opt-in', async () => {
		const state = await new PluginStateRepository(createPlugin(null)).initialize();
		expect(state.settings.data.saveUploadData).toBe(false);
		delete state.settings.data.saveUploadData;
		const plugin = createPlugin(state);
		const repository = new PluginStateRepository(plugin);
		await repository.initialize();
		expect(repository.getSettings().saveUploadData).toBe(false);
		expect(plugin.saveData).not.toHaveBeenCalled();

		await repository.saveSettings({ ...DEFAULT_API_SETTINGS, saveUploadData: true });
		const restored = new PluginStateRepository(createPlugin(plugin.saveData.mock.calls[0][0]));
		await restored.initialize();
		expect(restored.getSettings().saveUploadData).toBe(true);
	});

	it('repairs a string upload preference without opting in', async () => {
		const state = await new PluginStateRepository(createPlugin(null)).initialize();
		Object.assign(state.settings.data, { saveUploadData: 'true' });
		const plugin = createPlugin(state);
		const repository = new PluginStateRepository(plugin);
		await repository.initialize();
		expect(repository.getSettings().saveUploadData).toBe(false);
		expect(plugin.saveData).toHaveBeenCalledTimes(1);
	});

	it('normalizes malformed persisted setting types and persists the repair', async () => {
		const seedPlugin = createPlugin(null);
		const seedRepository = new PluginStateRepository(seedPlugin);
		const state = await seedRepository.initialize();
		const malformed = structuredClone(state) as unknown as {
			settings: { data: Record<string, unknown> };
		};
		malformed.settings.data['openaiApiKey'] = 42;
		malformed.settings.data['model'] = 'unsupported-model';
		malformed.settings.data['postProcessingEnabled'] = 'yes';
		const plugin = createPlugin(malformed);
		const repository = new PluginStateRepository(plugin);

		await repository.initialize();

		const settings = repository.getSettings();
		expect(settings.openaiApiKey).toBe(DEFAULT_API_SETTINGS.openaiApiKey);
		expect(settings.model).toBe(DEFAULT_API_SETTINGS.model);
		expect(settings.postProcessingEnabled).toBe(DEFAULT_API_SETTINGS.postProcessingEnabled);
		expect(plugin.saveData).toHaveBeenCalledTimes(1);
	});

	it('migrates legacy server VAD to disabled and persists the repair', async () => {
		const seedPlugin = createPlugin(null);
		const seedRepository = new PluginStateRepository(seedPlugin);
		const state = await seedRepository.initialize();
		const legacyState = structuredClone(state) as unknown as {
			settings: { data: Record<string, unknown> };
		};
		legacyState.settings.data['vadMode'] = 'server';
		const plugin = createPlugin(legacyState);
		const repository = new PluginStateRepository(plugin);

		await repository.initialize();

		expect(repository.getSettings().vadMode).toBe('disabled');
		expect(plugin.saveData).toHaveBeenCalledTimes(1);
	});

	it('serializes overlapping settings and history writes', async () => {
		const plugin = createPlugin(null);
		const repository = new PluginStateRepository(plugin);
		await repository.initialize();
		plugin.saveData.mockReset();

		const firstWrite = deferred();
		let callCount = 0;
		let concurrentWrites = 0;
		let maxConcurrentWrites = 0;
		plugin.saveData.mockImplementation(async () => {
			const callIndex = callCount++;
			concurrentWrites += 1;
			maxConcurrentWrites = Math.max(maxConcurrentWrites, concurrentWrites);
			if (callIndex === 0) {
				await firstWrite.promise;
			}
			concurrentWrites -= 1;
		});

		const settingsWrite = repository.saveSettings(structuredClone(DEFAULT_API_SETTINGS));
		await Promise.resolve();
		const historyWrite = repository.saveHistory([createTask()]);
		await Promise.resolve();

		expect(maxConcurrentWrites).toBe(1);
		firstWrite.resolve();
		await Promise.all([settingsWrite, historyWrite]);
		expect(plugin.saveData).toHaveBeenCalledTimes(2);
		expect(plugin.saveData.mock.calls[1]?.[0].history.items).toEqual([createTask()]);
	});
});
