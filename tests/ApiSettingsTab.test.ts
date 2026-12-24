import { App } from 'obsidian';

import { DEFAULT_API_SETTINGS } from '../src/ApiSettings';
import { APISettingsTab } from '../src/ApiSettingsTab';
import { initializeTranslations } from '../src/i18n';
import en from '../src/i18n/translations/en';
import ja from '../src/i18n/translations/ja';
import ko from '../src/i18n/translations/ko';
import zh from '../src/i18n/translations/zh';

import type AITranscriberPlugin from '../src/main-api';
import type { Setting } from 'obsidian';

describe('APISettingsTab declarative settings', () => {
	beforeAll(() => {
		initializeTranslations({ en, ja, zh, ko });
	});

	it('indexes every visible settings row without performing I/O', () => {
		const saveSettings = jest.fn().mockResolvedValue(undefined);
		const plugin = {
			settings: structuredClone(DEFAULT_API_SETTINGS),
			getObsidianLanguage: jest.fn(() => 'en'),
			saveSettings
		} as unknown as AITranscriberPlugin;
		const tab = new APISettingsTab(new App(), plugin);

		const definitions = tab.getSettingDefinitions();

		expect(definitions).toHaveLength(10);
		const names = definitions.map(definition => 'name' in definition ? definition.name : undefined);
		expect(new Set(names).size).toBe(definitions.length);
		expect(definitions.every(definition => 'render' in definition)).toBe(true);
		expect(definitions.every(definition => (
			'aliases' in definition && Array.isArray(definition.aliases) && definition.aliases.length > 0
		))).toBe(true);
		const modelDefinition = definitions.find(definition => (
			'name' in definition && definition.name === en.settings.model.name
		));
		expect(modelDefinition).toMatchObject({
			aliases: expect.arrayContaining(['GPT Transcribe'])
		});
		expect(saveSettings).not.toHaveBeenCalled();
	});

	it('saves the upload toggle only when changed', async () => {
		const plugin = {
			settings: structuredClone(DEFAULT_API_SETTINGS),
			getObsidianLanguage: jest.fn(() => 'en'),
			saveSettings: jest.fn().mockResolvedValue(undefined)
		} as unknown as AITranscriberPlugin;
		const tab = new APISettingsTab(new App(), plugin);
		const row = tab.getSettingDefinitions().find(item => (
			'name' in item && item.name === en.settings.saveUploadData.name
		)) as unknown as { render: (setting: Setting) => void };
		let change!: (value: boolean) => Promise<void>;
		const toggle = {
			setValue: jest.fn().mockReturnThis(),
			onChange(handler: typeof change) {
				change = handler;
			}
		};
		const setting = {
			setName: jest.fn().mockReturnThis(),
			setDesc: jest.fn().mockReturnThis(),
			addToggle(render: (component: typeof toggle) => void) {
				render(toggle);
				return this;
			}
		};
		row.render(setting as unknown as Setting);
		expect(setting.setDesc).toHaveBeenCalledWith(en.settings.saveUploadData.desc);
		expect(toggle.setValue).toHaveBeenCalledWith(false);
		expect(plugin.saveSettings).not.toHaveBeenCalled();
		await change(true);
		expect(plugin.settings.saveUploadData).toBe(true);
		await change(false);
		expect(plugin.settings.saveUploadData).toBe(false);
		expect(plugin.saveSettings).toHaveBeenCalledTimes(2);
	});

	it('syncs the language dropdown when resetting to the Obsidian language', async () => {
		const plugin = {
			settings: { ...structuredClone(DEFAULT_API_SETTINGS), language: 'ja' },
			getObsidianLanguage: jest.fn(() => 'en'),
			saveSettings: jest.fn().mockResolvedValue(undefined)
		} as unknown as AITranscriberPlugin;
		const tab = new APISettingsTab(new App(), plugin);
		const definition = tab.getSettingDefinitions().find(item => (
			'name' in item && item.name === en.settings.language.name
		)) as unknown as { render: (setting: Setting) => void };
		const dropdown = {
			addOption: jest.fn().mockReturnThis(),
			setValue: jest.fn().mockReturnThis(),
			onChange: jest.fn().mockReturnThis()
		};
		let reset: (() => Promise<void>) | undefined;
		const button = {
			setIcon: jest.fn().mockReturnThis(),
			setTooltip: jest.fn().mockReturnThis(),
			onClick: jest.fn((callback: () => Promise<void>) => {
				reset = callback;
			})
		};
		const setting = {
			setName: jest.fn().mockReturnThis(),
			setDesc: jest.fn().mockReturnThis(),
			addDropdown(render: (component: typeof dropdown) => void) {
				render(dropdown);
				return this;
			},
			addExtraButton(render: (component: typeof button) => void) {
				render(button);
				return this;
			}
		};

		definition.render(setting as unknown as Setting);
		expect(dropdown.setValue).toHaveBeenLastCalledWith('ja');
		await reset?.();

		expect(plugin.settings.language).toBe('en');
		expect(dropdown.setValue).toHaveBeenLastCalledWith('en');
		expect(plugin.saveSettings).toHaveBeenCalledTimes(1);
	});
});
