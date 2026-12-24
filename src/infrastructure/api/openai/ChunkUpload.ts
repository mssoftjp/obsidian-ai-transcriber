import { CHUNK_FORMATS, type AudioChunk } from '../../../core/audio/AudioTypes';

export function createChunkFile(chunk: AudioChunk): File {
	const { codec, fileExtension, mimeType } = chunk;
	// Legacy chunks without metadata were always PCM WAV.
	const format = codec === undefined && fileExtension === undefined && mimeType === undefined
		? CHUNK_FORMATS.pcm
		: Object.values(CHUNK_FORMATS).find(candidate =>
			(codec === undefined || codec === candidate.codec) &&
			(fileExtension === undefined || fileExtension === candidate.fileExtension) &&
			(mimeType === undefined || mimeType === candidate.mimeType));
	if (!format) {
		throw new RangeError('Inconsistent audio chunk format');
	}
	return new File([chunk.data], `chunk_${chunk.id}.${format.fileExtension}`, { type: format.mimeType });
}
