import { App } from 'obsidian';

import { PathUtils } from '../../../src/utils/PathUtils';
import { WebRTCVADProcessor } from '../../../src/vad/processors/WebrtcVadProcessor';

import type { FvadWasmInstance } from '../../../src/types/global';
import type { VADConfig, VADResult, SpeechSegment } from '../../../src/vad/VadTypes';

const config: VADConfig = {
	enabled: true,
	processor: 'webrtc',
	sensitivity: 0.5,
	minSpeechDuration: 0.1,
	maxSilenceDuration: 0.5,
	speechPadding: 0,
	debug: false
};

interface ProcessorInternals {
	available: boolean;
	vadInstance: number;
	bufferPtr: number;
	fvadModule: FvadWasmInstance;
	detectVoiceSegments(data: Int16Array, signal?: AbortSignal): Promise<SpeechSegment[]>;
	postProcessSegments(segments: SpeechSegment[], duration?: number): SpeechSegment[];
	processAudio(audio: Float32Array, sampleRate: number, signal?: AbortSignal): Promise<VADResult>;
	getVADMode(): number;
}

describe('WebRTCVADProcessor cooperative frame scanning', () => {
	beforeEach(() => {
		PathUtils.setPluginDir('plugins/ai-transcriber');
		Object.defineProperty(globalThis, 'window', {
			value: {
				setTimeout: globalThis.setTimeout.bind(globalThis)
			},
			configurable: true
		});
	});

	it('observes cancellation during a long frame scan', async () => {
		const processor = createReadyProcessor();
		const abortController = new AbortController();
		globalThis.setTimeout(() => abortController.abort(), 0);

		await expect(processor.detectVoiceSegments(
			new Int16Array(480 * 600),
			abortController.signal
		)).rejects.toMatchObject({ name: 'AbortError' });
	});

	it('keeps normal speech-segment detection behavior', async () => {
		const processor = createReadyProcessor();

		await expect(processor.detectVoiceSegments(
			new Int16Array(480 * 2)
		)).resolves.toEqual([{ start: 0, end: 0.06 }]);
	});
});

describe('WebRTCVADProcessor speech preservation', () => {
	const RATE = 16_000;

	beforeEach(() => PathUtils.setPluginDir('plugins/ai-transcriber'));

	it('returns the untouched recording with a full timeline when no voice is detected', async () => {
		const processor = createReadyProcessor(() => 0);
		const audio = new Float32Array(RATE + 7).fill(0.0001);

		const result = await processor.processAudio(audio, RATE);

		expect(result.processedAudio).toBe(audio);
		expect(result.segments).toEqual([{ start: 0, end: audio.length / RATE }]);
	});

	it('amplifies quiet audio for detection without changing the output', async () => {
		const audio = tone(3, time => time >= 1 && time < 2 ? 0.01 : 0);
		// Rejects anything below roughly -36 dBFS, like a level-dependent VAD.
		let detectorPeak = 0;
		const processor = createReadyProcessor(heap => {
			const peak = Math.max(...heap.map(Math.abs));
			detectorPeak = Math.max(detectorPeak, peak);
			return peak > 500 ? 1 : 0;
		});

		const { processedAudio, segments } = await processor.processAudio(audio, RATE);

		expect(detectorPeak).toBeGreaterThan(500);
		expect(segments).toHaveLength(1);
		expect(processedAudio.length).toBeLessThan(audio.length);
		expect(Math.max(...processedAudio)).toBeLessThanOrEqual(0.0101);
	});

	it('keeps a quiet speaker that VAD rejects beside a loud speaker', async () => {
		const audio = tone(9, time => time >= 1 && time < 3 ? 0.5 : time >= 6 && time < 7 ? 0.005 : 0);
		const processor = createReadyProcessor(heap => heap.some(sample => Math.abs(sample) > 2000) ? 1 : 0);

		const { segments } = await processor.processAudio(audio, RATE);

		expect(segments).toHaveLength(2);
		expect(segments[1]?.start).toBeLessThanOrEqual(6);
		expect(segments[1]?.end).toBeGreaterThanOrEqual(7);
	});

	it('still removes steady background noise', async () => {
		const audio = tone(9, time => time >= 1 && time < 3 ? 0.5 : 0.005);
		const processor = createReadyProcessor(heap => heap.some(sample => Math.abs(sample) > 2000) ? 1 : 0);

		const { processedDuration } = await processor.processAudio(audio, RATE);

		expect(processedDuration).toBeLessThan(2.5);
	});

	it('widens short speech at either edge and never overlaps padded segments', () => {
		const processor = createReadyProcessor(undefined, {
			...config, minSpeechDuration: 0.3, maxSilenceDuration: 0.1, speechPadding: 0.1
		});

		const edges = processor.postProcessSegments([{ start: 0, end: 0.03 }, { start: 4.97, end: 5 }], 5);
		expect(edges).toHaveLength(2);
		expect(edges[0]).toEqual({ start: 0, end: 0.3 });
		expect(edges[1]?.start).toBeCloseTo(4.7);
		expect(edges[1]?.end).toBe(5);

		const close = processor.postProcessSegments([{ start: 1, end: 1.5 }, { start: 1.65, end: 2 }], 5);
		expect(close).toHaveLength(1);
		expect(close[0]?.end).toBeCloseTo(2.1);
	});

	it('classifies a partial final frame against silence instead of stale samples', async () => {
		const heaps: number[] = [];
		const processor = createReadyProcessor(heap => {
			heaps.push(heap[479] ?? -1);
			return 1;
		});

		await expect(processor.detectVoiceSegments(new Int16Array(580).fill(9)))
			.resolves.toEqual([{ start: 0, end: 580 / RATE }]);
		expect(heaps).toEqual([9, 0]);
	});

	it('uses a less aggressive mode as sensitivity rises', () => {
		const modes = [0, 0.5, 0.7, 1].map(sensitivity =>
			createReadyProcessor(undefined, { ...config, sensitivity }).getVADMode());
		expect(modes).toEqual([3, 2, 1, 0]);
	});

	function tone(seconds: number, amplitude: (time: number) => number): Float32Array {
		return Float32Array.from({ length: seconds * RATE }, (_value, index) =>
			Math.sin(index * 0.2) * amplitude(index / RATE));
	}
});

function createReadyProcessor(
	decide: (frame: Int16Array) => number = () => 1,
	vadConfig = config
): ProcessorInternals {
	const processor = new WebRTCVADProcessor(new App(), vadConfig) as unknown as ProcessorInternals;
	processor.available = true;
	processor.vadInstance = 1;
	processor.bufferPtr = 2;
	const heap = new Int16Array(481);
	processor.fvadModule = {
		HEAP16: heap,
		_malloc: () => 2,
		_free: () => undefined,
		_fvad_new: () => 1,
		_fvad_set_sample_rate: () => 0,
		_fvad_set_mode: () => 0,
		_fvad_process: () => decide(heap.subarray(1, 481)),
		_fvad_free: () => undefined
	};
	return processor;
}
