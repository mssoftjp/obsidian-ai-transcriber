import { AUDIO_CONSTANTS } from '../../../src/config/constants';
import { calculatePcmWavBytes } from '../../../src/core/audio/PcmWavEncoder';
import { fitsSingleLocalUpload, losslessDuration, SINGLE_UPLOAD_SECONDS, UPLOAD_LIMIT_BYTES, worthwhileSavings } from '../../../src/core/audio/UploadPolicy';
import { createTranscriptionJobPlan, estimateUploadMinutes } from '../../../src/core/transcription/TranscriptionJobPlan';
import { optionalOpusUpload } from '../../../src/infrastructure/audio/OptionalUpload';
import { WebAudioEngine } from '../../../src/infrastructure/audio/WebAudioEngine';
import * as encoder from '../../../src/core/audio/TranscriptionAudioEncoder';

function flac(seconds: number, bytes = 8_000_000, channels = 1): ArrayBuffer {
	const data = new ArrayBuffer(bytes);
	const view = new DataView(data);
	view.setUint32(0, 0x664c6143);
	view.setUint32(4, 0x80000022);
	view.setUint32(18, (16000 << 12) + ((channels - 1) << 9) + (15 << 4));
	view.setUint32(22, 16000 * seconds);
	return data;
}

const model = 'gpt-transcribe';
const input = { model, extension: 'mp3', vadMode: 'disabled' as const, fileSizeBytes: 24_000_000 };

describe('quality-first upload policy', () => {
	afterEach(() => jest.restoreAllMocks());

	it('fits the longest single local upload even when Opus falls back to PCM WAV', () => {
		const samples = Math.ceil(SINGLE_UPLOAD_SECONDS * AUDIO_CONSTANTS.SAMPLE_RATE);
		expect(calculatePcmWavBytes(samples)).toBeLessThanOrEqual(UPLOAD_LIMIT_BYTES);
	});

	it('requires both savings thresholds, rejects invalid output, and checks sample metadata', () => {
		expect(worthwhileSavings(10_000_000, 5_000_000)).toBe(true);
		expect(worthwhileSavings(12_000_000, 6_000_001)).toBe(false);
		expect(worthwhileSavings(8_000_000, 3_000_001)).toBe(false);
		expect(worthwhileSavings(10_000_000, 0)).toBe(false);
		expect(losslessDuration(flac(60, 42), 'flac')).toBe(60);
		expect(losslessDuration(flac(60, 42, 6), 'flac')).toBeUndefined();
		expect(losslessDuration(flac(60, 42), 'wav')).toBeUndefined();
	});

	it('keeps direct uploads independent of local duration and overlap limits', () => {
		expect(estimateUploadMinutes(input, 3600)).toBe(60);
		expect(estimateUploadMinutes({ ...input, startTime: 0 }, 725)).toBe(725 / 60);
		expect(estimateUploadMinutes({ ...input, startTime: 0 }, 726)).toBe(786 / 60);
		expect(fitsSingleLocalUpload('whisper-1-ts', 120)).toBe(false);
		expect(fitsSingleLocalUpload(model, 0)).toBe(false);
		expect(createTranscriptionJobPlan({ ...input, extension: 'mp4' }).mode).toBe('client');
		expect(createTranscriptionJobPlan({ ...input, extension: 'webm', audioOnly: true }).mode).toBe('direct');
		expect(createTranscriptionJobPlan({ ...input, extension: 'm4a', audioOnly: false }).mode).toBe('client');
	});

	it('does no codec work for lossy, marginal, oversized or long sources', async () => {
		const supported = jest.spyOn(encoder, 'supportsWebCodecsOpus').mockResolvedValue(true);
		const source = flac(60);
		for (const extension of ['mp3', 'm4a', 'ogg', 'aac', 'webm']) {
			expect(await optionalOpusUpload(source, extension, model)).toBeUndefined();
		}
		for (const data of [flac(726), flac(60, 5_300_000), flac(60, 25_000_001)]) {
			expect(await optionalOpusUpload(data, 'flac', model)).toBeUndefined();
		}
		expect(supported).not.toHaveBeenCalled();
	});

	it('checks decoded length and actual savings, cleans up and respects cancellation', async () => {
		jest.spyOn(encoder, 'supportsWebCodecsOpus').mockResolvedValue(true);
		const audio = { duration: 60, channels: 1, sampleRate: 16000, pcmData: new Float32Array(960000) };
		const decode = jest.spyOn(WebAudioEngine.prototype, 'process').mockResolvedValue(audio);
		const cleanup = jest.spyOn(WebAudioEngine.prototype, 'cleanup').mockResolvedValue();
		const encode = jest.spyOn(encoder, 'encodePcmToWebmOpus');
		const source = flac(60);
		decode.mockResolvedValueOnce({ ...audio, pcmData: new Float32Array(16000) });
		expect(await optionalOpusUpload(source, 'flac', model)).toBeUndefined();
		expect(encode).not.toHaveBeenCalled();
		encode.mockResolvedValueOnce({ codec: 'opus', data: new ArrayBuffer(3_000_001), fileExtension: 'webm', mimeType: 'audio/webm' });
		expect(await optionalOpusUpload(source, 'flac', model)).toBeUndefined();
		encode.mockRejectedValueOnce(new Error('Codec unavailable'));
		expect(await optionalOpusUpload(source, 'flac', model)).toBeUndefined();
		decode.mockRejectedValueOnce(new DOMException('Cancelled', 'AbortError'));
		await expect(optionalOpusUpload(source, 'flac', model)).rejects.toMatchObject({ name: 'AbortError' });
		expect(cleanup).toHaveBeenCalledTimes(4);
	});
});
