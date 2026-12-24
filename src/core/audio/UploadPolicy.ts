// Includes a small boundary allowance for the last pause in a 12-minute recording.
// A 16 kHz mono PCM fallback still fits below the file API limit at this duration.
export const SINGLE_UPLOAD_SECONDS = 12 * 60 + 5;
export const UPLOAD_LIMIT_BYTES = 25_000_000;
export const OPUS_BITRATE = 48_000;

export function fitsSingleLocalUpload(model: string, seconds: number): boolean {
	return model === 'gpt-transcribe' && seconds > 0 && seconds <= SINGLE_UPLOAD_SECONDS;
}

export function worthwhileSavings(original: number, encoded: number): boolean {
	return encoded > 0 && encoded <= original / 2 && original - encoded >= 5_000_000;
}

// Only attempt optional conversion if the container gives a reliable duration.
// PCM in a WAV wrapper is not guaranteed: e.g. ADPCM must stay on the direct path.
export function losslessDuration(data: ArrayBuffer, extension: string): number | undefined {
	const view = new DataView(data);
	if (extension === 'flac' && data.byteLength >= 42 &&
		view.getUint32(0) === 0x664c6143 && (view.getUint32(4) & 0x7fffffff) === 34) {
		const rate = view.getUint32(18) >>> 12;
		const samples = (view.getUint8(21) & 15) * 2 ** 32 + view.getUint32(22);
		const channels = ((view.getUint8(20) >>> 1) & 7) + 1;
		return channels <= 2 && rate && samples ? samples / rate : undefined;
	}
	return extension === 'wav' ? pcmWaveInfo(data)?.duration : undefined;
}

export function pcmWaveInfo(data: ArrayBuffer): {
	duration: number; dataOffset: number; frames: number; channels: number; bits: number;
} | undefined {
	const view = new DataView(data);
	if (data.byteLength < 44 ||
		view.getUint32(0) !== 0x52494646 || view.getUint32(8) !== 0x57415645 ||
		view.getUint32(4, true) + 8 !== data.byteLength) {
		return undefined;
	}

	let byteRate = 0;
	let audioBytes = 0;
	let dataOffset = 0;
	let channels = 0;
	let bits = 0;
	let offset = 12;
	for (let i = 0; offset + 8 <= data.byteLength && i < 256; i++) {
		const type = view.getUint32(offset);
		const length = view.getUint32(offset + 4, true);
		offset += 8;
		if (offset + length > data.byteLength) {
			return undefined;
		}
		if (type === 0x666d7420) { // fmt
			if (byteRate || length < 16 || view.getUint16(offset, true) !== 1) {
				return undefined;
			}
			channels = view.getUint16(offset + 2, true);
			const rate = view.getUint32(offset + 4, true);
			bits = view.getUint16(offset + 14, true);
			byteRate = rate * channels * bits / 8;
			if (channels > 2 || ![8, 16, 24, 32].includes(bits) || !byteRate
				|| channels * bits / 8 !== view.getUint16(offset + 12, true)
				|| byteRate !== view.getUint32(offset + 8, true)) {
				return undefined;
			}
		} else if (type === 0x64617461) { // data
			if (audioBytes) {
				return undefined;
			}
			audioBytes = length;
			dataOffset = offset;
		}
		offset += length + (length % 2);
	}
	const frames = audioBytes / (channels * bits / 8);
	return offset === data.byteLength && byteRate && audioBytes && Number.isSafeInteger(frames)
		? { duration: audioBytes / byteRate, dataOffset, frames, channels, bits } : undefined;
}
