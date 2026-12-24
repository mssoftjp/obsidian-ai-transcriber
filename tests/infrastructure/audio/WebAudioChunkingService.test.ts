import { WebAudioChunkingService } from '../../../src/infrastructure/audio/WebAudioChunkingService';

import type { ProcessedAudio } from '../../../src/core/audio/AudioTypes';
import type { ChunkStrategy, ChunkingConfig } from '../../../src/core/chunking/ChunkingTypes';

const SAMPLE_RATE = 16_000;
const config: ChunkingConfig = {
	constraints: {
		maxSizeMB: 25,
		maxDurationSeconds: 600,
		chunkDurationSeconds: 5,
		recommendedOverlapSeconds: 1,
		supportsParallelProcessing: false
	},
	processingMode: 'sequential',
	mergeStrategy: { type: 'simple' },
	optimizeBoundaries: false
};

describe('WebAudioChunkingService bounded chunk generation', () => {
	beforeEach(() => {
		Object.defineProperty(globalThis, 'window', {
			value: { setTimeout: globalThis.setTimeout.bind(globalThis) },
			configurable: true
		});
	});

	it.each([
		[5, 5], [4, 5], [5, -1], [5, NaN], [Infinity, 1], [1 + 0.5 / SAMPLE_RATE, 1]
	])('rejects invalid sample strides for chunk %s and overlap %s', async (chunkDuration, overlapDuration) => {
		const service = new WebAudioChunkingService(config);
		await expect(service.createChunks(createAudio(8), {
			...createStrategy(8), chunkDuration, overlapDuration
		})).rejects.toThrow(RangeError);
	});

	it('retains the first sample and the final chunk when aligning cuts to pauses', async () => {
		const service = new WebAudioChunkingService({ ...config, optimizeBoundaries: true });
		const audio = createAudio(8);
		audio.pcmData.fill(0.2);
		audio.pcmData.fill(0, SAMPLE_RATE, 2 * SAMPLE_RATE);
		audio.pcmData.fill(0, Math.round(3.92 * SAMPLE_RATE), Math.round(4.12 * SAMPLE_RATE));
		const chunks = await service.createChunks(audio, createStrategy(8));
		expect(chunks.map(c => [c.startTime, c.endTime])).toEqual([[0, 5.02], [4.02, 8]]);
	});

	it('aligns both edges of a long overlap and reports the actual duration', async () => {
		const service = new WebAudioChunkingService({
			...config,
			constraints: { ...config.constraints, chunkDurationSeconds: 40, recommendedOverlapSeconds: 12 },
			optimizeBoundaries: true
		});
		const audio = createAudio(50);
		audio.pcmData.fill(0.2);
		audio.pcmData.fill(0, 27 * SAMPLE_RATE, 27.5 * SAMPLE_RATE);
		audio.pcmData.fill(0, 41 * SAMPLE_RATE, 41.5 * SAMPLE_RATE);
		const chunks = await service.createChunks(audio, {
			needsChunking: true, totalDuration: 50, totalChunks: 2, overlapDuration: 12, chunkDuration: 40
		});
		expect(chunks.map(c => [c.startTime, c.endTime, c.overlapDuration])).toEqual([[0, 41.25, 14], [27.25, 50, 0]]);
	});

	it.each([0, 1, 15999])('covers the whole timeline when the tail has %i additional samples', async extra => {
		const service = new WebAudioChunkingService({
			...config,
			constraints: { ...config.constraints, chunkDurationSeconds: 40, recommendedOverlapSeconds: 12 },
			optimizeBoundaries: true
		});
		service.setPreferredChunkDuration(40);
		const audio = createAudio(96 + extra / SAMPLE_RATE);
		audio.pcmData.fill(0.2);
		for (const pause of [29, 39, 55, 69, 85, 95]) {
			audio.pcmData.fill(0, pause * SAMPLE_RATE, pause * SAMPLE_RATE + SAMPLE_RATE / 3);
		}
		const chunks = await service.createChunks(audio, service.calculateStrategy(audio));
		expect(chunks.length).toBeGreaterThan(2);
		expect(chunks[0]?.startTime).toBe(0);
		expect(chunks.at(-1)?.endTime).toBe(audio.duration);
		for (const [index, chunk] of chunks.entries()) {
			const next = chunks[index + 1];
			expect(chunk.endTime).toBeGreaterThan(chunk.startTime);
			if (next) {
				expect(next.startTime).toBeGreaterThan(chunk.startTime);
				expect(next.startTime).toBeLessThan(chunk.endTime);
				expect(chunk.overlapDuration).toBeCloseTo(chunk.endTime - next.startTime, 5);
			}
		}
	});

	it('keeps the target in continuous speech, including the last detected start', async () => {
		const audio = createAudio(8);
		audio.pcmData.fill(0.2);
		for (const extra of [{}, { boundaryDetector: () => [4] }]) {
			const service = new WebAudioChunkingService({ ...config, optimizeBoundaries: true, ...extra });
			const chunks = await service.createChunks(audio, createStrategy(8));
			expect(chunks.map(c => [c.startTime, c.endTime])).toEqual([[0, 5], [4, 8]]);
		}
	});

	it('yields while generating chunks without copying PCM slices', async () => {
		const service = new WebAudioChunkingService(config);
		const sliceSpy = jest.spyOn(Float32Array.prototype, 'slice');
		let timerFired = false;
		globalThis.setTimeout(() => {
			timerFired = true;
		}, 0);

		try {
			const chunks = await service.createChunks(createAudio(20), createStrategy());
			expect(timerFired).toBe(true);
			expect(sliceSpy).not.toHaveBeenCalled();
			expect(chunks.length).toBeGreaterThan(1);
			expect(chunks.every(chunk => chunk.data.byteLength > 44)).toBe(true);
		} finally {
			sliceSpy.mockRestore();
		}
	});

	it('stops before completing all chunk output after cancellation', async () => {
		const service = new WebAudioChunkingService(config);
		const abortController = new AbortController();
		globalThis.setTimeout(() => abortController.abort(), 0);

		await expect(service.createChunks(
			createAudio(60),
			createStrategy(60),
			abortController.signal
		)).rejects.toMatchObject({ name: 'AbortError' });
	});
});

function createAudio(duration: number): ProcessedAudio {
	return {
		pcmData: new Float32Array(SAMPLE_RATE * duration),
		sampleRate: SAMPLE_RATE,
		duration,
		channels: 1
	};
}

function createStrategy(duration = 20): ChunkStrategy {
	return {
		needsChunking: true,
		totalChunks: Math.ceil(duration / 4),
		chunkDuration: 5,
		overlapDuration: 1,
		totalDuration: duration
	};
}
