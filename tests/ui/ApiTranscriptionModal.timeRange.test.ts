import { App, Component, TFile } from 'obsidian';

import { DEFAULT_API_SETTINGS } from '../../src/ApiSettings';
import { APITranscriptionModal } from '../../src/ui/ApiTranscriptionModal';

import type { APITranscriber } from '../../src/ApiTranscriber';

type Listener = (event: object) => void;

class FakeInput {
	value = '';
	disabled = false;
	private listeners = new Map<string, Listener>();
	addEventListener(type: string, listener: Listener): void {
		this.listeners.set(type, listener);
	}
	fire(type: string, event: object = {}): void {
		this.listeners.get(type)?.({ target: this, ...event });
	}
	type(value: string): void {
		this.value = value;
		this.fire('input');
	}
	focus(): void { /* Focus moves are driven explicitly by each test. */ }
	select(): void { /* No text selection in the node environment. */ }
}

interface TimeRangeModal {
	createTimeInput(container: object, placeholder: string, maxLength: number): FakeInput;
	writeTimeFields(isStart: boolean): void;
	updateTimeRangeControls(): void;
	getTimeRange(): { startTime: number | undefined; endTime: number | undefined };
	enableTimeRange: boolean;
}

function setup(audioDuration: number) {
	const modal = new APITranscriptionModal(
		new App(), new Component(), {} as APITranscriber, new TFile(), structuredClone(DEFAULT_API_SETTINGS)
	) as unknown as TimeRangeModal;
	const inputs = Array.from({ length: 6 }, () =>
		modal.createTimeInput({ createEl: () => new FakeInput() }, '', 2));
	const [startHourInput, startMinInput, startSecInput, endHourInput, endMinInput, endSecInput] = inputs;
	const waveformSelector = { setTimeRange: jest.fn(), setSelectionActive: jest.fn() };
	Object.assign(modal, {
		startHourInput, startMinInput, startSecInput, endHourInput, endMinInput, endSecInput,
		waveformSelector, audioDuration, enableTimeRange: true,
		rangeStart: 0, rangeEnd: audioDuration || undefined,
		timeRangeEl: { querySelectorAll: () => [] },
		displayCostEstimate: jest.fn()
	});
	modal.writeTimeFields(true);
	modal.writeTimeFields(false);
	const values = () => inputs.map(input => input.value);
	const field = (index: number) => {
		const input = inputs[index];
		if (!input) {
			throw new Error(`Missing field ${index}`);
		}
		return input;
	};
	return { modal, field, values, waveformSelector };
}

describe('APITranscriptionModal time range fields', () => {
	it('carries out-of-range values and shows the time it will use', () => {
		const { modal, field, values, waveformSelector } = setup(7203);
		field(1).type('75');
		field(1).fire('blur', { relatedTarget: field(2) });
		expect(values().slice(0, 3)).toEqual(['0', '75', '0']);
		field(2).type('75');
		expect(modal.getTimeRange().startTime).toBe(4575);
		expect(waveformSelector.setTimeRange).toHaveBeenLastCalledWith(4575, 7203);
		field(2).fire('blur', { relatedTarget: field(3) });
		expect(values()).toEqual(['1', '16', '15', '2', '0', '3']);
	});

	it('keeps the fractional end until it is edited, even after focus passes through', () => {
		const { modal, field, values } = setup(3.825);
		field(5).fire('blur', { relatedTarget: null });
		expect(values()).toEqual(['0', '0', '0', '0', '0', '3']);
		expect(modal.getTimeRange().endTime).toBe(3.825);
		field(5).type('3');
		field(5).fire('blur', { relatedTarget: null });
		expect(modal.getTimeRange().endTime).toBe(3);
	});

	it.each([[3.825, ['0', '0', '3']], [0, ['', '', '']]] as const)(
		'treats a cleared end as the end of the media (duration=%s)', (duration, shown) => {
			const { modal, field, values } = setup(duration);
			field(5).type('2');
			[3, 4, 5].forEach(index => field(index).type(''));
			field(5).fire('blur', { relatedTarget: null });
			expect(modal.getTimeRange().endTime).toBe(duration || undefined);
			expect(values().slice(3)).toEqual(shown);
		});

	it('still rejects an end beyond the media instead of silently changing it', () => {
		const { modal, field } = setup(60);
		field(4).type('2');
		field(4).fire('blur', { relatedTarget: null });
		expect(() => modal.getTimeRange()).toThrow();
	});

	it('tells the waveform whether the range applies', () => {
		const { modal, waveformSelector } = setup(60);
		modal.enableTimeRange = false;
		modal.updateTimeRangeControls();
		expect(waveformSelector.setSelectionActive).toHaveBeenLastCalledWith(false);
		expect(modal.getTimeRange()).toEqual({ startTime: undefined, endTime: undefined });
	});
});
