/** Check in the caller's units, including after rounding seconds to whole samples. */
export function chunkStride(length: number, overlap: number): number {
	if (!Number.isFinite(length) || !Number.isFinite(overlap) || overlap < 0 || overlap >= length) {
		throw new RangeError('Chunk overlap must be nonnegative and shorter than the chunk');
	}
	return length - overlap;
}
