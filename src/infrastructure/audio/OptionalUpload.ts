import { encodePcmToWebmOpus, supportsWebCodecsOpus } from '../../core/audio/TranscriptionAudioEncoder';
import { fitsSingleLocalUpload, losslessDuration, OPUS_BITRATE, UPLOAD_LIMIT_BYTES, worthwhileSavings } from '../../core/audio/UploadPolicy';
import { isAbortError, throwIfAborted } from '../../core/utils/CooperativeTask';

import { WebAudioEngine } from './WebAudioEngine';

const SAMPLE_RATE = 16_000;

// Only used for whole files already eligible for direct upload. No network retry.
export async function optionalOpusUpload(
	data: ArrayBuffer, extension: string, model: string, signal?: AbortSignal
): Promise<ArrayBuffer | undefined> {
	throwIfAborted(signal);
	if (data.byteLength > UPLOAD_LIMIT_BYTES || data.byteLength <= 5_000_000) {
		return undefined;
	}
	const duration = losslessDuration(data, extension);
	if (!duration || !fitsSingleLocalUpload(model, duration)
		|| !worthwhileSavings(data.byteLength, duration * OPUS_BITRATE / 8)
		|| !await supportsWebCodecsOpus(SAMPLE_RATE)) {
		return undefined;
	}

	const engine = new WebAudioEngine({
		targetSampleRate: SAMPLE_RATE, targetBitDepth: 16, targetChannels: 1, enableVAD: false
	});
	try {
		throwIfAborted(signal);
		const audio = await engine.process({
			data, extension, fileName: `upload.${extension}`, size: data.byteLength
		}, signal ? { signal } : {});
		if (audio.sampleRate !== SAMPLE_RATE || audio.channels !== 1
			|| Math.abs(audio.pcmData.length / SAMPLE_RATE - duration) > 0.02) {
			return undefined;
		}
		const encoded = await encodePcmToWebmOpus(audio.pcmData, SAMPLE_RATE, signal);
		return worthwhileSavings(data.byteLength, encoded.data.byteLength) ? encoded.data : undefined;
	} catch (error) {
		if (isAbortError(error, signal)) {
			throw error;
		}
		return undefined;
	} finally {
		await engine.cleanup().catch(() => undefined);
	}
}
