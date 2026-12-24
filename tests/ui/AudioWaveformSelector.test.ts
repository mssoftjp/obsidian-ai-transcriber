import { AudioWaveformSelector } from '../../src/ui/AudioWaveformSelector';

const WIDTH = 560;
const LABEL_CHARACTER_WIDTH = 7;

function setup(duration: number, mediaDuration = duration) {
	const listeners = new Map<string, (event: { clientX: number }) => void>();
	const frames: (() => void)[] = [];
	const ctx = {
		globalAlpha: 1, fillStyle: '', font: '', textAlign: '',
		fillRect: jest.fn(), beginPath: jest.fn(), moveTo: jest.fn(), lineTo: jest.fn(), stroke: jest.fn(),
		fillText: jest.fn(),
		measureText: (text: string) => ({ width: text.length * LABEL_CHARACTER_WIDTH })
	};
	const canvas = {
		width: 0, height: 0, className: '',
		classList: { add: jest.fn(), remove: jest.fn() },
		getContext: () => ctx,
		getBoundingClientRect: () => ({ left: 0, width: WIDTH }),
		addEventListener: (type: string, listener: (event: { clientX: number }) => void) => listeners.set(type, listener),
		ownerDocument: {
			defaultView: {
				requestAnimationFrame: (callback: () => void) => frames.push(callback),
				getComputedStyle: () => ({ getPropertyValue: () => '' })
			}
		}
	};
	const selector = new AudioWaveformSelector({ createEl: () => canvas } as unknown as HTMLElement, WIDTH, 100);
	selector.loadAudio({ duration, getChannelData: () => new Float32Array(WIDTH) } as unknown as AudioBuffer, mediaDuration);
	const onChange = jest.fn();
	selector.setOnRangeChange(onChange);
	const fire = (type: string, clientX: number) => listeners.get(type)?.({ clientX });
	const labels = () => {
		ctx.fillText.mockClear();
		frames.splice(0).forEach(callback => callback());
		return (ctx.fillText.mock.calls as [string, number][]).map(([text, left]) => ({
			text, left, right: left + text.length * LABEL_CHARACTER_WIDTH
		}));
	};
	const drag = (from: number, ...to: number[]) => {
		fire('mousedown', from);
		to.forEach(x => fire('mousemove', x));
		fire('mouseup', to.at(-1) ?? from);
	};
	return { selector, onChange, fire, drag, labels };
}

describe('AudioWaveformSelector', () => {
	it('uses the media duration when the decoded preview is a fraction longer', () => {
		const { selector, drag } = setup(60.02, 60);
		drag(0, WIDTH);
		expect(selector.getTimeRange()).toEqual({ start: 59, end: 60 });
	});

	it('shows time labels only while a selection applies', () => {
		const { selector, labels } = setup(60);
		expect(labels()).toEqual([]);
		selector.setSelectionActive(true);
		expect(labels()).toHaveLength(2);
		selector.setSelectionActive(false);
		expect(labels()).toEqual([]);
	});

	it.each([
		[0, 7203, '0:00', '2:00:03'],
		[0, 1, '0:00', '0:01'],
		[3600, 3601, '1:00:00', '1:00:01'],
		[7202, 7203, '2:00:02', '2:00:03']
	])('keeps labels for %i-%i inside the canvas and apart', (start, end, startText, endText) => {
		const { selector, labels } = setup(7203);
		selector.setSelectionActive(true);
		selector.setTimeRange(start, end);
		const [first, second] = labels();
		expect([first?.text, second?.text]).toEqual([startText, endText]);
		expect(first?.left).toBeGreaterThanOrEqual(0);
		expect(second?.right).toBeLessThanOrEqual(WIDTH);
		expect(second?.left).toBeGreaterThan(first?.right ?? Infinity);
	});

	it('does not report a click or an impossible drag as a change', () => {
		const { drag, onChange } = setup(60);
		drag(5, 5);
		drag(280, 300, 260);
		drag(555, 555);
		expect(onChange).not.toHaveBeenCalled();
	});

	it('snaps dragged handles to the whole seconds shown in the fields', () => {
		const { selector, drag } = setup(60);
		drag(4, 104);
		expect(selector.getTimeRange()).toEqual({ start: 11, end: 60 });
		drag(556, 456);
		expect(selector.getTimeRange()).toEqual({ start: 11, end: 49 });
	});

	it('restores the original position when a drag returns to its origin', () => {
		const { selector, drag } = setup(3.825);
		drag(280, 100, 280);
		drag(558, 300, 558);
		expect(selector.getTimeRange()).toEqual({ start: 0, end: 3.825 });
	});

	it('keeps the fractional tail reachable, including when the pointer leaves', () => {
		const { selector, drag, fire } = setup(3.825);
		selector.setTimeRange(1, 2);
		fire('mousedown', 293);
		fire('mousemove', 400);
		fire('mouseleave', 600);
		expect(selector.getTimeRange()).toEqual({ start: 1, end: 3.825 });
		selector.setTimeRange(3, 3.825);
		drag(558, 550);
		expect(selector.getTimeRange()).toEqual({ start: 3, end: 3.825 });
	});

	it('moves a range from where it was grabbed and stops at both ends', () => {
		const { selector, drag } = setup(100);
		selector.setTimeRange(20, 60);
		drag(150, 206);
		expect(selector.getTimeRange()).toEqual({ start: 30, end: 70 });
		drag(200, 559);
		expect(selector.getTimeRange()).toEqual({ start: 60, end: 100 });
		drag(400, 1);
		expect(selector.getTimeRange()).toEqual({ start: 0, end: 40 });
	});

	it('stops a range at a fractional end without overshooting or jumping back', () => {
		const { selector, onChange, fire } = setup(100.8);
		const xFor = (shift: number) => 200 + (shift / 100.8) * WIDTH;
		selector.setTimeRange(20, 60);
		fire('mousedown', 200);
		[40.4, 40.6, 41, 45].forEach(shift => fire('mousemove', xFor(shift)));
		expect(onChange.mock.calls).toEqual([[60, 100], [60, 100.8]]);
		expect(selector.getTimeRange()).toEqual({ start: 60, end: 100.8 });
	});

	it('reaches a fractional end that rounds down', () => {
		const { selector, drag } = setup(100.3);
		selector.setTimeRange(20, 60);
		drag(200, 200 + (40.35 / 100.3) * WIDTH);
		expect(selector.getTimeRange()).toEqual({ start: 60, end: 100.3 });
	});

	it.each([0.825, 100.8])('keeps a full %f second range when it cannot move', duration => {
		const { selector, drag, onChange } = setup(duration);
		drag(500, 20);
		drag(60, 540);
		expect(selector.getTimeRange()).toEqual({ start: 0, end: duration });
		expect(onChange).not.toHaveBeenCalled();
	});

	it.each([
		[3.825, 3],
		[3.2, 3],
		[4, 3],
		[0.825, 0]
	])('lets the start handle of %f seconds reach %i', (duration, latest) => {
		const { selector, drag } = setup(duration);
		drag(2, 558);
		expect(selector.getTimeRange()).toEqual({ start: latest, end: duration });
	});

	it('can grab either handle of a short selection', () => {
		const { selector, drag } = setup(3600);
		selector.setTimeRange(1800, 1801);
		drag(284, 384);
		expect(selector.getTimeRange().start).toBe(1800);
		expect(selector.getTimeRange().end).toBeGreaterThan(2400);
	});
});
