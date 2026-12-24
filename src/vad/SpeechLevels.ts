import { yieldToEventLoop } from '../core/utils/CooperativeTask';

/** Loud frames below this RMS are amplified for detection. */
const TARGET_RMS = 0.05;
const MAX_GAIN = 30;
/** Frames this far above the noise floor are kept even when VAD rejects them. */
const NOISE_FLOOR_RATIO = 3;
const MIN_ACTIVE_RMS = 0.0003;
/** 90 ms at the 30 ms VAD frame size; shorter bursts are usually clicks. */
const MIN_ACTIVE_FRAMES = 3;

export interface SpeechLevels {
	frameRms: Float32Array;
	/** Amplification for the VAD's analysis copy only. */
	gain: number;
	activeRms: number;
}

export async function analyzeSpeechLevels(
	audio: Float32Array,
	frameSize: number,
	signal?: AbortSignal
): Promise<SpeechLevels> {
	const frameRms = new Float32Array(Math.ceil(audio.length / frameSize));
	for (let frame = 0; frame < frameRms.length; frame++) {
		if (frame > 0 && frame % 256 === 0) {
			await yieldToEventLoop(signal);
		}
		const start = frame * frameSize;
		const end = Math.min(audio.length, start + frameSize);
		let energy = 0;
		for (let index = start; index < end; index++) {
			const sample = audio[index] ?? 0;
			energy += sample * sample;
		}
		frameRms[frame] = Math.sqrt(energy / (end - start));
	}

	const sorted = new Float32Array(frameRms).sort();
	const percentile = (ratio: number) => sorted[Math.floor((sorted.length - 1) * ratio)] ?? 0;
	// Percentiles keep one click or one silent gap from setting the level.
	const loudRms = percentile(0.99);
	return {
		frameRms,
		gain: loudRms > 0 ? Math.max(1, Math.min(MAX_GAIN, TARGET_RMS / loudRms)) : 1,
		activeRms: Math.max(MIN_ACTIVE_RMS, percentile(0.1) * NOISE_FLOOR_RATIO)
	};
}

/** Mark sustained sound above the noise floor, such as a quiet speaker beside a loud one. */
export function sustainedActivity({ frameRms, activeRms }: SpeechLevels): Uint8Array {
	const activity = new Uint8Array(frameRms.length);
	let runStart = 0;
	for (let frame = 0; frame <= frameRms.length; frame++) {
		if ((frameRms[frame] ?? 0) > activeRms) {
			continue;
		}
		if (frame - runStart >= MIN_ACTIVE_FRAMES) {
			activity.fill(1, runStart, frame);
		}
		runStart = frame + 1;
	}
	return activity;
}
