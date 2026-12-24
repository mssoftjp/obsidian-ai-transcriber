import { AudioPipeline } from '../../../src/core/audio/AudioPipeline';

import type { AudioProcessor } from '../../../src/core/audio/AudioProcessor';
import type { AudioInput, ProcessedAudio } from '../../../src/core/audio/AudioTypes';
import type { ChunkingService } from '../../../src/core/chunking/ChunkingService';

const source: AudioInput = { data: new ArrayBuffer(8), size: 8, fileName: 'sample.wav', extension: 'wav' };
const pcm: ProcessedAudio = { pcmData: new Float32Array(16000), sampleRate: 16000, channels: 1, duration: 1 };

function setup(targetSampleRate = 16000) {
	const processor = { process: jest.fn(), cleanup: jest.fn() };
	const chunker = { calculateStrategy: jest.fn(), cleanup: jest.fn() };
	const pipeline = new AudioPipeline({
		model: 'gpt-transcribe',
		audioProcessor: processor as unknown as AudioProcessor,
		chunkingService: chunker as unknown as ChunkingService,
		audioConfig: { targetChannels: 1, targetSampleRate, targetBitDepth: 16, enableVAD: false }
	});
	return { processor, chunker, pipeline };
}

describe('AudioPipeline', () => {
	it('accepts preprocessed mono PCM at the configured rate', async () => {
		const { pipeline } = setup(8000);
		const processedAudio = { ...pcm, sampleRate: 8000, duration: 2 };
		const { chunks } = await pipeline.process({ ...source, processedAudio });
		expect(chunks).toMatchObject([{ startTime: 0, endTime: 2 }]);
	});

	it('uses the already selected PCM without decoding the original again', async () => {
		const { pipeline, processor } = setup();
		const result = await pipeline.process({ ...source, processedAudio: pcm });
		expect(processor.process).not.toHaveBeenCalled();
		expect(result.chunks).toMatchObject([{ startTime: 0, endTime: 1 }]);
	});

	it.each([[0, undefined], [undefined, 1]])('rejects a second range (%s, %s) on preprocessed PCM', async (start, end) => {
		const { pipeline } = setup();
		await expect(pipeline.process({ ...source, processedAudio: pcm }, start, end)).rejects.toThrow(RangeError);
	});

	it.each([{ channels: 2 }, { duration: NaN }, { duration: 2 }, { sampleRate: 8000, duration: 2 }, { pcmData: new Float32Array() }])(
		'rejects inconsistent PCM before planning an upload (%p)', async override => {
			const { pipeline } = setup();
			await expect(pipeline.process({ ...source, processedAudio: { ...pcm, ...override } })).rejects.toThrow(RangeError);
		});

	it('does not start decoding after cancellation', async () => {
		const { pipeline, processor } = setup();
		const controller = new AbortController();
		controller.abort();
		await expect(pipeline.process(source, undefined, undefined, controller.signal)).rejects.toMatchObject({ name: 'AbortError' });
		expect(processor.process).not.toHaveBeenCalled();
	});

	it('stops before chunk planning when cancellation arrives during decoding', async () => {
		const { pipeline, processor, chunker } = setup();
		const controller = new AbortController();
		processor.process.mockImplementation(async () => {
			controller.abort();
			return { ...pcm, duration: 1000 };
		});
		await expect(pipeline.process(source, undefined, undefined, controller.signal)).rejects.toMatchObject({ name: 'AbortError' });
		expect(chunker.calculateStrategy).not.toHaveBeenCalled();
	});

	it('attempts both cleanups even when one throws synchronously and the other rejects', async () => {
		const { pipeline, processor, chunker } = setup();
		processor.cleanup.mockImplementation(() => { throw new Error('processor'); });
		chunker.cleanup.mockRejectedValue(new Error('chunker'));
		await expect(pipeline.dispose()).resolves.toBeUndefined();
		expect(processor.cleanup).toHaveBeenCalledTimes(1);
		expect(chunker.cleanup).toHaveBeenCalledTimes(1);
	});
});
