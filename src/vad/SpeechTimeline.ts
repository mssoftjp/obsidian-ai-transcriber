import type { SpeechSegment } from './VadTypes';

export type SourceTime = (time: number, edge: 'start' | 'end') => number;

export function speechSampleRanges(segments: SpeechSegment[], sampleRate: number, samples: number) {
	return segments.map(segment => ({
		start: Math.max(0, Math.floor(segment.start * sampleRate)),
		end: Math.min(samples, Math.ceil(segment.end * sampleRate))
	})).filter(range => range.start < range.end);
}

/** Translate compacted audio back to the recording using the exact samples copied by VAD. */
export function speechTimeline(
	segments: SpeechSegment[], sampleRate: number, samples: number, rangeStart: number
): SourceTime {
	let length = 0;
	const spans = speechSampleRanges(segments, sampleRate, samples).map(({ start, end }) => {
		const offset = start - length;
		length += end - start;
		return { offset, until: length };
	});
	return (time, edge) => {
		const sample = Math.max(0, Math.min(length, Math.round(time * sampleRate)));
		// At a cut, an ending belongs to the left span and a start to the right.
		let low = 0;
		let high = spans.length - 1;
		while (low < high) {
			const mid = Math.floor((low + high) / 2);
			const until = spans[mid]?.until ?? length;
			if (sample < until || (sample === until && edge === 'end')) {
				high = mid;
			} else {
				low = mid + 1;
			}
		}
		return rangeStart + (sample + (spans[low]?.offset ?? 0)) / sampleRate;
	};
}
