import {
	clearConfigCache,
	getModelConfig
} from '../../src/config/ModelProcessingConfig';

import { TRANSCRIPTION_MODEL_PROFILES } from '../../src/config/TranscriptionModelProfiles';
import { AUDIO_CONSTANTS } from '../../src/config/constants';
import { calculatePcmWavBytes } from '../../src/core/audio/PcmWavEncoder';
import { UPLOAD_LIMIT_BYTES } from '../../src/core/audio/UploadPolicy';

describe('ModelProcessingConfig', () => {
	beforeEach(() => {
		clearConfigCache();
	});

	it.each(TRANSCRIPTION_MODEL_PROFILES)('keeps $id split points advancing and the WAV fallback within budget', profile => {
		const config = getModelConfig(profile.id);
		const { minChunkDuration, maxChunkDuration, overlapDurationSeconds } = config.vadChunking;
		expect(overlapDurationSeconds).toBeGreaterThanOrEqual(0);
		expect(minChunkDuration).toBeGreaterThan(0);
		expect(config.chunkDurationSeconds).toBeGreaterThan(overlapDurationSeconds);
		expect(config.chunkDurationSeconds).toBeGreaterThanOrEqual(minChunkDuration);
		expect(maxChunkDuration).toBeGreaterThanOrEqual(config.chunkDurationSeconds);
		expect(maxChunkDuration).toBeLessThanOrEqual(config.maxDurationSeconds);
		const samples = Math.ceil(maxChunkDuration * AUDIO_CONSTANTS.SAMPLE_RATE);
		expect(calculatePcmWavBytes(samples)).toBeLessThanOrEqual(UPLOAD_LIMIT_BYTES);
	});

	it('shares the recorded-accurate preset without sharing model pricing', () => {
		const gptTranscribe = getModelConfig('gpt-transcribe');
		const gpt4o = getModelConfig('gpt-4o-transcribe');

		expect(gptTranscribe.chunkDurationSeconds).toBe(300);
		expect(gptTranscribe.vadChunking).toEqual(gpt4o.vadChunking);
		expect(gptTranscribe.merging).toEqual(gpt4o.merging);
		expect(gptTranscribe.pricing).toEqual({
			costPerMinute: 0.0045,
			currency: 'USD'
		});
		expect(gpt4o.pricing).toEqual({
			costPerMinute: 0.006,
			currency: 'USD'
		});
	});

	it('parallelizes only gpt-transcribe without changing shared chunking', () => {
		expect(getModelConfig('gpt-transcribe')).toMatchObject({
			maxConcurrentChunks: 2,
			chunkDurationSeconds: 300,
			vadChunking: { overlapDurationSeconds: 30 }
		});
		expect(getModelConfig('gpt-4o-transcribe').maxConcurrentChunks).toBe(1);
		expect(getModelConfig('gpt-4o-mini-transcribe').maxConcurrentChunks).toBe(1);
	});

	it('preserves economy and Whisper processing presets', () => {
		expect(getModelConfig('gpt-4o-mini-transcribe')).toMatchObject({
			chunkDurationSeconds: 240,
			pricing: {
				costPerMinute: 0.003,
				currency: 'USD'
			}
		});
		expect(getModelConfig('whisper-1')).toMatchObject({
			chunkDurationSeconds: 25,
			pricing: {
				costPerMinute: 0.006,
				currency: 'USD'
			}
		});
		expect(getModelConfig('whisper-1-ts')).toMatchObject({
			chunkDurationSeconds: 25,
			pricing: {
				costPerMinute: 0.006,
				currency: 'USD'
			}
		});
	});

	it('fails closed for an unknown model', () => {
		expect(() => getModelConfig('non-existent-model'))
			.toThrow(/Unknown model.*Available models: gpt-transcribe/);
	});
});
