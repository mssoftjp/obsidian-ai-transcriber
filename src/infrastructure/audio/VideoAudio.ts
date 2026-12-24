/**
 * Prepares video-capable containers for transcription without uploading video.
 *
 * AAC from ordinary MP4/MOV files is copied, bit for bit, into a newly written
 * M4A. The new header is built from validated values only, so video, cover art,
 * location and other metadata are never carried over. Everything that is not
 * provably safe is reported as `audioOnly: false` and must be decoded locally.
 */

import { FileTypeUtils } from '../../config/constants';

export const MULTIPLE_AUDIO_TRACKS = 'MULTIPLE_AUDIO_TRACKS';

export interface PreparedVideoAudio {
	data: ArrayBuffer;
	extension: string;
	/** True when `data` can be uploaded as is; false requires local decoding. */
	audioOnly: boolean;
}

export class MultipleAudioTracksError extends Error {
	readonly code = MULTIPLE_AUDIO_TRACKS;

	constructor() {
		super('The file contains more than one audio track');
		this.name = 'MultipleAudioTracksError';
	}
}

/** Internal signal: the container is valid or not, but cannot be handled here. */
class UnsupportedMediaError extends Error {}

/** A byte range within the source file. */
interface Range {
	start: number;
	end: number;
}

interface Box extends Range {
	type: string;
}

/** Trim on either side of the audio, in media timescale units. */
interface Edit {
	mediaTime: number;
	duration: number;
}

interface AacConfig {
	bytes: Uint8Array;
	sampleRate: number;
	channels: number;
}

interface AacTrack {
	config: AacConfig;
	timescale: number;
	edit: Edit;
	totalDuration: number;
	chunks: Range[];
	timeToSample: Uint8Array;
	sampleToChunk: Uint8Array;
	sampleSizes: Uint8Array;
}

const MAX_ELEMENTS = 1_000_000;
const MAX_CHILDREN = 100_000;
const MAX_UINT32 = 0xffffffff;
const MAX_AAC_CONFIG_BYTES = 64;
/** Covers encoder priming and padding; longer trims may hide deleted speech. */
const MAX_EDIT_TRIM_SECONDS = 0.3;
const ISO_LEADING_BOXES = new Set(['ftyp', 'moov', 'mdat', 'wide', 'free', 'skip', 'pnot']);
const PASSTHROUGH_ISO_EXTENSIONS = new Set(['m4a', 'mp4']);
const AAC_SAMPLE_RATES = [96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000, 7350];
const AAC_CHANNELS = [0, 1, 2, 3, 4, 5, 6, 8];

const EBML_ID = {
	header: 0x1a45dfa3,
	docType: 0x4282,
	segment: 0x18538067,
	cluster: 0x1f43b675,
	tracks: 0x1654ae6b,
	attachments: 0x1941a469,
	trackEntry: 0xae,
	trackType: 0x83,
	codecId: 0x86
} as const;
const MATROSKA_AUDIO_TRACK = 2;

// Inspect container signatures even if a recording has been renamed.
export function prepareUploadSource(data: ArrayBuffer, extension: string): PreparedVideoAudio {
	const view = new DataView(data);
	if (view.byteLength >= 4 && view.getUint32(0) === 0x4f676753) {
		return { data, extension: 'ogg', audioOnly: isSingleOggAudio(view) };
	}
	const isIso = view.byteLength >= 8 && ISO_LEADING_BOXES.has(readAscii(view, 4, 4));
	const isEbml = view.byteLength >= 4 && view.getUint32(0) === EBML_ID.header;
	const isAvi = view.byteLength >= 12 && readAscii(view, 0, 4) === 'RIFF' && readAscii(view, 8, 4) === 'AVI ';
	if (isIso || isEbml || isAvi || FileTypeUtils.isVideoFile(extension) || extension === 'm4a') {
		return prepareVideoAudio(data, extension);
	}
	let audioOnly = false;
	if (extension === 'mp3' || extension === 'mpga' || extension === 'mpeg') {
		audioOnly = isLayerThreeAudio(view);
	} else if (extension === 'flac') {
		audioOnly = view.byteLength >= 42 && readAscii(view, 0, 4) === 'fLaC';
	} else if (extension === 'wav') {
		audioOnly = view.byteLength >= 44 && ['RIFF', 'RF64'].includes(readAscii(view, 0, 4))
			&& readAscii(view, 8, 4) === 'WAVE';
	}
	return { data, extension, audioOnly };
}

/**
 * Extract directly uploadable audio, or report that local decoding is needed.
 * The input buffer is never modified; it is returned as is unless remuxed.
 *
 * @throws MultipleAudioTracksError when an MP4-family or Matroska file has
 * several audio tracks, because all but one would be silently lost.
 */
export function prepareVideoAudio(data: ArrayBuffer, extension: string): PreparedVideoAudio {
	const normalizedExtension = extension.trim().replace(/^\./, '').toLowerCase();
	const view = new DataView(data);
	try {
		if (view.byteLength >= 8) {
			if (view.getUint32(0) === EBML_ID.header) {
				// Always inspect the tracks: the multiple-track guard also covers MKV.
				const audioOnly = isPureAudioWebm(view) && normalizedExtension === 'webm';
				return { data, extension: normalizedExtension, audioOnly };
			}
			if (ISO_LEADING_BOXES.has(readAscii(view, 4, 4))) {
				return prepareIsoMedia(view, data, normalizedExtension);
			}
		}
	} catch (error) {
		// RangeError covers reads past the end of truncated or corrupt files.
		if (!(error instanceof UnsupportedMediaError) && !(error instanceof RangeError)) {
			throw error;
		}
	}
	return { data, extension: normalizedExtension, audioOnly: false };
}

function requireSupported(condition: boolean, reason: string): asserts condition {
	if (!condition) {
		throw new UnsupportedMediaError(reason);
	}
}

function readAscii(view: DataView, offset: number, length: number): string {
	let text = '';
	for (let index = 0; index < length; index++) {
		text += String.fromCharCode(view.getUint8(offset + index));
	}
	return text;
}

function readUint64(view: DataView, offset: number): number {
	const value = view.getUint32(offset) * 2 ** 32 + view.getUint32(offset + 4);
	requireSupported(Number.isSafeInteger(value), 'Integer is too large');
	return value;
}

function bytesOf(view: DataView, range: Range): Uint8Array {
	return new Uint8Array(view.buffer, view.byteOffset + range.start, range.end - range.start);
}

// ISO base media (MP4, M4A, M4V, MOV)

function prepareIsoMedia(view: DataView, data: ArrayBuffer, extension: string): PreparedVideoAudio {
	const topLevel = readBoxes(view, { start: 0, end: view.byteLength }, true);
	const movies = topLevel.filter(box => box.type === 'moov');
	for (const movie of movies) {
		assertSingleAudioTrack(view, movie);
	}
	const movie = movies[0];
	requireSupported(movie !== undefined && movies.length === 1, 'Expected one movie header');

	const movieBoxes = readBoxes(view, movie);
	const tracks = movieBoxes.filter(box => box.type === 'trak');
	const track = tracks.find(candidate => isAudioTrack(view, candidate));
	requireSupported(track !== undefined, 'No audio track');
	requireSupported(
		!movieBoxes.some(box => box.type === 'mvex') && !topLevel.some(box => box.type === 'moof'),
		'Fragmented movie'
	);

	const movieTimescale = readTimescale(view, onlyBox(movieBoxes, 'mvhd'));
	const trackBoxes = readBoxes(view, track);
	const mediaBoxes = readBoxes(view, onlyBox(trackBoxes, 'mdia'));
	const timescale = readTimescale(view, onlyBox(mediaBoxes, 'mdhd'));
	const mediaInfo = readBoxes(view, onlyBox(mediaBoxes, 'minf'));
	const sampleTable = readBoxes(view, onlyBox(mediaInfo, 'stbl'));
	const timing = readTiming(view, onlyBox(sampleTable, 'stts'));
	const edit = readEdit(view, trackBoxes, movieTimescale, timescale, timing.duration);

	const sampleEntry = readSampleEntry(view, onlyBox(sampleTable, 'stsd'));
	if (sampleEntry.type !== 'mp4a') {
		// Codecs such as ALAC may not decode locally, but the API accepts them.
		const audioOnly = tracks.length === 1 && sampleEntry.type !== 'enca' && PASSTHROUGH_ISO_EXTENSIONS.has(extension);
		return { data, extension, audioOnly };
	}

	requireSupported(!sampleTable.some(box => box.type === 'ctts'), 'Reordered audio samples');
	assertSelfContained(view, onlyBox(mediaInfo, 'dinf'));
	const { chunks, sizes, chunkMap } = readChunks(view, sampleTable);
	requireSupported(sizes.count === timing.samples, 'Inconsistent sample count');
	assertChunksInMediaData(chunks, topLevel.filter(box => box.type === 'mdat'));
	assertNoForeignChunks(view, chunks, tracks.filter(candidate => candidate !== track));

	return {
		data: writeM4a(view, {
			config: readAacConfig(view, sampleEntry),
			timescale,
			edit,
			totalDuration: timing.duration,
			chunks,
			timeToSample: bytesOf(view, timing.table),
			sampleToChunk: bytesOf(view, chunkMap),
			sampleSizes: bytesOf(view, sizes.table)
		}),
		extension: 'm4a',
		audioOnly: true
	};
}

/**
 * List the boxes in a range. Tolerant mode keeps the readable prefix, so a
 * truncated recording still gets its audio tracks counted.
 */
function readBoxes(view: DataView, range: Range, tolerant = false): Box[] {
	const boxes: Box[] = [];
	let offset = range.start;
	while (range.end - offset >= 8) {
		const type = readAscii(view, offset + 4, 4);
		let size = view.getUint32(offset);
		let headerSize = 8;
		if (size === 1 && range.end - offset >= 16) {
			size = view.getUint32(offset + 8) * 2 ** 32 + view.getUint32(offset + 12);
			headerSize = 16;
		} else if (size === 0 && tolerant) {
			size = range.end - offset;
		}
		let end = offset + size;
		if (tolerant && type === 'mdat') {
			end = Math.min(end, range.end);
		}
		if (size < headerSize || end > range.end || boxes.length >= MAX_CHILDREN) {
			requireSupported(tolerant, 'Malformed box');
			break;
		}
		boxes.push({ type, start: offset + headerSize, end });
		offset = end;
	}
	return boxes;
}

function onlyBox(boxes: Box[], type: string): Box {
	const matches = boxes.filter(box => box.type === type);
	const match = matches[0];
	requireSupported(match !== undefined && matches.length === 1, `Expected one ${type} box`);
	return match;
}

function isAudioTrack(view: DataView, track: Box): boolean {
	return readBoxes(view, track, true)
		.filter(box => box.type === 'mdia')
		.flatMap(media => readBoxes(view, media, true))
		.some(box => box.type === 'hdlr' && box.end - box.start >= 12 && readAscii(view, box.start + 8, 4) === 'soun');
}

function assertSingleAudioTrack(view: DataView, movie: Box): void {
	const audioTracks = readBoxes(view, movie, true)
		.filter(box => box.type === 'trak' && isAudioTrack(view, box));
	if (audioTracks.length > 1) {
		throw new MultipleAudioTracksError();
	}
}

function readTimescale(view: DataView, header: Box): number {
	const offset = header.start + (view.getUint8(header.start) === 1 ? 20 : 12);
	requireSupported(offset + 4 <= header.end, 'Truncated media header');
	const timescale = view.getUint32(offset);
	requireSupported(timescale > 0, 'Invalid timescale');
	return timescale;
}

/** Validate a counted table and return the offset of its first entry. */
function readTable(view: DataView, box: Box, entrySize: number, countOffset = 4): { count: number; entries: number } {
	const entries = box.start + countOffset + 4;
	requireSupported(entries <= box.end, 'Truncated table');
	const count = view.getUint32(box.start + countOffset);
	requireSupported(count * entrySize <= box.end - entries, 'Table exceeds its box');
	return { count, entries };
}

function readTiming(view: DataView, box: Box): { table: Range; samples: number; duration: number } {
	const { count, entries } = readTable(view, box, 8);
	let samples = 0;
	let duration = 0;
	for (let index = 0; index < count; index++) {
		const sampleCount = view.getUint32(entries + index * 8);
		samples += sampleCount;
		duration += sampleCount * view.getUint32(entries + index * 8 + 4);
	}
	requireSupported(samples > 0 && duration > 0 && duration <= MAX_UINT32, 'Unsupported duration');
	return { table: { start: box.start, end: entries + count * 8 }, samples, duration };
}

/**
 * Accept only an edit that trims codec priming and padding. Other edits delay
 * the audio or hide parts of it, which copied samples would ignore or expose.
 */
function readEdit(
	view: DataView,
	trackBoxes: Box[],
	movieTimescale: number,
	timescale: number,
	totalDuration: number
): Edit {
	if (!trackBoxes.some(box => box.type === 'edts')) {
		return { mediaTime: 0, duration: totalDuration };
	}
	const list = onlyBox(readBoxes(view, onlyBox(trackBoxes, 'edts')), 'elst');
	const wide = view.getUint8(list.start) === 1;
	const { count, entries } = readTable(view, list, wide ? 20 : 12);
	requireSupported(count === 1, 'Unsupported edit list');
	const segmentDuration = wide ? readUint64(view, entries) : view.getUint32(entries);
	const timeOffset = entries + (wide ? 8 : 4);
	// A delay is stored as -1, which reads as a value beyond any valid start.
	const mediaTime = wide ? readUint64(view, timeOffset) : view.getUint32(timeOffset);
	requireSupported(view.getUint32(timeOffset + (wide ? 8 : 4)) === 0x10000, 'Unsupported playback rate');

	const tolerance = MAX_EDIT_TRIM_SECONDS * timescale;
	const remaining = totalDuration - mediaTime;
	requireSupported(mediaTime <= tolerance && remaining > 0, 'Edit list removes audio');
	const duration = segmentDuration === 0
		? remaining
		: Math.min(remaining, Math.round(segmentDuration / movieTimescale * timescale));
	requireSupported(duration > 0 && remaining - duration <= tolerance, 'Edit list removes audio');
	return { mediaTime, duration };
}

function readSampleEntry(view: DataView, description: Box): Box {
	const { count, entries } = readTable(view, description, 8);
	requireSupported(count === 1, 'Multiple sample descriptions');
	const entry = readBoxes(view, { start: entries, end: description.end })[0];
	requireSupported(entry !== undefined, 'Missing sample description');
	return entry;
}

function assertSelfContained(view: DataView, dataInfo: Box): void {
	const references = onlyBox(readBoxes(view, dataInfo), 'dref');
	const { count, entries } = readTable(view, references, 12);
	const reference = readBoxes(view, { start: entries, end: references.end })[0];
	requireSupported(count === 1 && reference !== undefined, 'Unsupported data references');
	requireSupported((view.getUint32(reference.start) & 1) === 1, 'External media data');
}

interface SampleSizes {
	table: Range;
	count: number;
	sizeAt: (index: number) => number;
}

function readSampleSizes(view: DataView, box: Box): SampleSizes {
	const { count, entries } = readTable(view, box, 0, 8);
	const constantSize = view.getUint32(box.start + 4);
	if (constantSize > 0) {
		requireSupported(count * constantSize <= view.byteLength, 'Samples exceed the file');
		return { table: { start: box.start, end: entries }, count, sizeAt: () => constantSize };
	}
	readTable(view, box, 4, 8);
	return {
		table: { start: box.start, end: entries + count * 4 },
		count,
		sizeAt: index => view.getUint32(entries + index * 4)
	};
}

function readChunkOffsets(view: DataView, sampleTable: Box[]): number[] {
	const wide = sampleTable.some(box => box.type === 'co64');
	const { count, entries } = readTable(view, onlyBox(sampleTable, wide ? 'co64' : 'stco'), wide ? 8 : 4);
	const offsets: number[] = [];
	for (let index = 0; index < count; index++) {
		offsets.push(wide ? readUint64(view, entries + index * 8) : view.getUint32(entries + index * 4));
	}
	return offsets;
}

/** Resolve a track's chunk byte ranges, requiring every sample to be used exactly once. */
function readChunks(view: DataView, sampleTable: Box[]): { chunks: Range[]; sizes: SampleSizes; chunkMap: Range } {
	const offsets = readChunkOffsets(view, sampleTable);
	const sizes = readSampleSizes(view, onlyBox(sampleTable, 'stsz'));
	const mapBox = onlyBox(sampleTable, 'stsc');
	const { count, entries } = readTable(view, mapBox, 12);
	const chunks: Range[] = [];
	let sample = 0;
	for (let run = 0; run < count; run++) {
		const entry = entries + run * 12;
		const nextFirstChunk = run + 1 < count ? view.getUint32(entry + 12) : offsets.length + 1;
		const samplesPerChunk = view.getUint32(entry + 4);
		requireSupported(
			view.getUint32(entry) === chunks.length + 1 &&
			nextFirstChunk > chunks.length + 1 && nextFirstChunk <= offsets.length + 1 && samplesPerChunk > 0,
			'Invalid chunk map'
		);
		while (chunks.length + 1 < nextFirstChunk) {
			requireSupported(sample + samplesPerChunk <= sizes.count, 'Chunk map exceeds the samples');
			const start = offsets[chunks.length] ?? 0;
			let end = start;
			for (const last = sample + samplesPerChunk; sample < last; sample++) {
				end += sizes.sizeAt(sample);
			}
			chunks.push({ start, end });
		}
	}
	requireSupported(sample === sizes.count && chunks.length === offsets.length, 'Unmapped samples');
	return { chunks, sizes, chunkMap: { start: mapBox.start, end: entries + count * 12 } };
}

/** Require audio chunks to be in file order, apart, and inside media data. */
function assertChunksInMediaData(chunks: Range[], mediaData: Range[]): void {
	let index = 0;
	let previousEnd = 0;
	for (const chunk of chunks) {
		while ((mediaData[index]?.end ?? Infinity) < chunk.end) {
			index++;
		}
		const container = mediaData[index];
		requireSupported(container !== undefined && chunk.start >= container.start, 'Audio outside media data');
		requireSupported(chunk.start >= previousEnd, 'Audio chunks out of order');
		previousEnd = chunk.end;
	}
}

/** Reject corrupt tables whose audio chunks share any byte with another track. */
function assertNoForeignChunks(view: DataView, chunks: Range[], otherTracks: Box[]): void {
	for (const track of otherTracks) {
		const media = readBoxes(view, onlyBox(readBoxes(view, track), 'mdia'));
		const mediaInfo = readBoxes(view, onlyBox(media, 'minf'));
		const foreign = readChunks(view, readBoxes(view, onlyBox(mediaInfo, 'stbl'))).chunks;
		for (const range of foreign) {
			// Find the first audio chunk that ends after this range starts.
			let low = 0;
			let high = chunks.length;
			while (low < high) {
				const middle = (low + high) >>> 1;
				if ((chunks[middle]?.end ?? 0) <= range.start) {
					low = middle + 1;
				} else {
					high = middle;
				}
			}
			requireSupported((chunks[low]?.start ?? Infinity) >= range.end, 'Tracks overlap');
		}
	}
}

// AAC configuration

function readAacConfig(view: DataView, entry: Box): AacConfig {
	requireSupported(entry.end - entry.start >= 28, 'Truncated sample description');
	// QuickTime versions 1 and 2 add fields and may nest `esds` in `wave`.
	const extraBytes = [0, 16, 36][view.getUint16(entry.start + 8)];
	requireSupported(extraBytes !== undefined, 'Unknown sample description version');
	const extensions = readBoxes(view, { start: entry.start + 28 + extraBytes, end: entry.end });
	const parent = extensions.some(box => box.type === 'esds')
		? extensions
		: readBoxes(view, onlyBox(extensions, 'wave'));
	const descriptorBox = onlyBox(parent, 'esds');

	const stream = readDescriptor(view, { start: descriptorBox.start + 4, end: descriptorBox.end }, 0x03);
	requireSupported(stream.end - stream.start >= 3 && view.getUint8(stream.start + 2) >>> 5 === 0, 'Unsupported stream');
	const decoder = readDescriptor(view, { start: stream.start + 3, end: stream.end }, 0x04);
	requireSupported(decoder.end - decoder.start >= 13 && view.getUint8(decoder.start) === 0x40, 'Not MPEG-4 AAC');
	const config = readDescriptor(view, { start: decoder.start + 13, end: decoder.end }, 0x05);
	return parseAacConfig(bytesOf(view, config));
}

/** Read an MPEG-4 descriptor that must be first in its range. */
function readDescriptor(view: DataView, range: Range, tag: number): Range {
	requireSupported(range.end - range.start >= 2 && view.getUint8(range.start) === tag, 'Unexpected descriptor');
	let offset = range.start + 1;
	let size = 0;
	let byte = 0x80;
	for (let index = 0; index < 4 && (byte & 0x80) !== 0; index++) {
		byte = view.getUint8(offset++);
		size = size * 128 + (byte & 0x7f);
	}
	requireSupported((byte & 0x80) === 0 && offset + size <= range.end, 'Malformed descriptor');
	return { start: offset, end: offset + size };
}

function parseAacConfig(bytes: Uint8Array): AacConfig {
	requireSupported(bytes.length >= 2 && bytes.length <= MAX_AAC_CONFIG_BYTES, 'Invalid AAC configuration');
	let position = 0;
	const readBits = (count: number): number => {
		let value = 0;
		for (let index = 0; index < count; index++, position++) {
			const byte = bytes[position >>> 3];
			requireSupported(byte !== undefined, 'Truncated AAC configuration');
			value = value * 2 + (byte >>> (7 - (position & 7)) & 1);
		}
		return value;
	};
	const readSampleRate = (): number => {
		const index = readBits(4);
		return index === 15 ? readBits(24) : AAC_SAMPLE_RATES[index] ?? 0;
	};

	let objectType = readBits(5);
	const sampleRate = readSampleRate();
	const channels = AAC_CHANNELS[readBits(4)] ?? 0;
	if (objectType === 5 || objectType === 29) {
		// HE-AAC wraps a low-complexity core.
		readSampleRate();
		objectType = readBits(5);
	}
	requireSupported(objectType === 2 && sampleRate > 0 && channels > 0, 'Unsupported AAC profile');
	return { bytes, sampleRate, channels };
}

// M4A writer

function writeM4a(view: DataView, track: AacTrack): ArrayBuffer {
	const audioBytes = track.chunks.reduce((total, chunk) => total + chunk.end - chunk.start, 0);
	const fileType = writeBox('ftyp', ascii('M4A '), uint32(0x200), ascii('M4A isommp42'));
	// The header size does not depend on the offsets it stores.
	const headerSize = fileType.length + writeMovie(track, 0).length + 8;
	requireSupported(headerSize + audioBytes <= MAX_UINT32, 'Audio is too large');

	const output = new Uint8Array(headerSize + audioBytes);
	output.set(fileType);
	output.set(writeMovie(track, headerSize), fileType.length);
	output.set(uint32(audioBytes + 8), headerSize - 8);
	output.set(ascii('mdat'), headerSize - 4);
	let offset = headerSize;
	for (const chunk of track.chunks) {
		output.set(bytesOf(view, chunk), offset);
		offset += chunk.end - chunk.start;
	}
	return output.buffer;
}

function writeMovie(track: AacTrack, mediaOffset: number): Uint8Array {
	const { timescale, edit } = track;
	const matrix = uint32(0x10000, 0, 0, 0, 0x10000, 0, 0, 0, 0x40000000);
	const chunkOffsets = new Uint8Array(track.chunks.length * 4);
	const chunkOffsetView = new DataView(chunkOffsets.buffer);
	let offset = mediaOffset;
	track.chunks.forEach((chunk, index) => {
		chunkOffsetView.setUint32(index * 4, offset);
		offset += chunk.end - chunk.start;
	});

	const sampleTable = writeBox('stbl',
		writeBox('stsd', uint32(0, 1), writeSampleEntry(track.config)),
		writeBox('stts', track.timeToSample),
		writeBox('stsc', track.sampleToChunk),
		writeBox('stsz', track.sampleSizes),
		writeBox('stco', uint32(0, track.chunks.length), chunkOffsets)
	);
	const media = writeBox('mdia',
		// 0x55c4 is the language code for "undetermined".
		writeBox('mdhd', uint32(0, 0, 0, timescale, track.totalDuration, 0x55c40000)),
		writeBox('hdlr', uint32(0, 0), ascii('soun'), uint32(0, 0, 0), Uint8Array.of(0)),
		writeBox('minf',
			writeBox('smhd', uint32(0, 0)),
			writeBox('dinf', writeBox('dref', uint32(0, 1), writeBox('url ', uint32(1)))),
			sampleTable
		)
	);
	return writeBox('moov',
		writeBox('mvhd',
			uint32(0, 0, 0, timescale, edit.duration, 0x10000, 0x01000000, 0, 0), matrix, uint32(0, 0, 0, 0, 0, 0, 2)
		),
		writeBox('trak',
			// Flags 7: enabled, in movie, in preview.
			writeBox('tkhd', uint32(7, 0, 0, 1, 0, edit.duration, 0, 0, 0, 0x01000000), matrix, uint32(0, 0)),
			writeBox('edts', writeBox('elst', uint32(0, 1, edit.duration, edit.mediaTime, 0x10000))),
			media
		)
	);
}

function writeSampleEntry({ bytes, sampleRate, channels }: AacConfig): Uint8Array {
	const decoder = writeDescriptor(0x04,
		// Object type, audio stream type, then unspecified buffer size and bitrates.
		Uint8Array.of(0x40, 0x15, 0, 0, 0), uint32(0, 0), writeDescriptor(0x05, bytes)
	);
	const stream = writeDescriptor(0x03, Uint8Array.of(0, 1, 0), decoder, writeDescriptor(0x06, Uint8Array.of(2)));
	return writeBox('mp4a',
		// The 16-bit rate field cannot hold rates such as 96 kHz; decoders use `esds`.
		uint32(0, 1, 0, 0, channels * 0x10000 + 16, 0, sampleRate <= 0xffff ? sampleRate * 0x10000 : 0),
		writeBox('esds', uint32(0), stream)
	);
}

function writeBox(type: string, ...parts: Uint8Array[]): Uint8Array {
	const size = parts.reduce((total, part) => total + part.length, 8);
	return concatBytes([uint32(size), ascii(type), ...parts]);
}

/** Descriptor contents are bounded by MAX_AAC_CONFIG_BYTES, so one size byte fits. */
function writeDescriptor(tag: number, ...parts: Uint8Array[]): Uint8Array {
	const content = concatBytes(parts);
	return concatBytes([Uint8Array.of(tag, content.length), content]);
}

function concatBytes(parts: Uint8Array[]): Uint8Array {
	const result = new Uint8Array(parts.reduce((total, part) => total + part.length, 0));
	let offset = 0;
	for (const part of parts) {
		result.set(part, offset);
		offset += part.length;
	}
	return result;
}

function uint32(...values: number[]): Uint8Array {
	const result = new Uint8Array(values.length * 4);
	const view = new DataView(result.buffer);
	values.forEach((value, index) => view.setUint32(index * 4, value));
	return result;
}

function ascii(text: string): Uint8Array {
	return Uint8Array.from(text, character => character.charCodeAt(0));
}

// Matroska (WebM, MKV)

interface EbmlElement extends Range {
	id: number;
	/** Live recordings leave the size of segments and clusters open. */
	unknownSize: boolean;
}

/**
 * Count audio tracks and check that a WebM holds one audio track and no other
 * content. Segments and open-ended clusters are flattened into a single walk.
 */
function isPureAudioWebm(view: DataView): boolean {
	const fileEnd = view.byteLength;
	let docType = '';
	let segments = 0;
	let trackLists = 0;
	let pure = true;
	let offset = 0;
	for (let visited = 0; offset < fileEnd; visited++) {
		requireSupported(visited < MAX_ELEMENTS, 'Too many elements');
		const element = readElement(view, offset, fileEnd);
		const isSegment = element.id === EBML_ID.segment;
		if (isSegment || (element.id === EBML_ID.cluster && element.unknownSize)) {
			segments += isSegment ? 1 : 0;
			pure &&= element.end <= fileEnd;
			offset = element.start;
			continue;
		}
		requireSupported(!element.unknownSize && element.end <= fileEnd, 'Truncated element');
		if (element.id === EBML_ID.header) {
			const type = readElements(view, element).find(child => child.id === EBML_ID.docType);
			docType = type && type.end - type.start <= 16 ? readAscii(view, type.start, type.end - type.start) : '';
		} else if (element.id === EBML_ID.tracks) {
			trackLists++;
			pure = hasOnlyWebmAudio(view, element) && pure;
		} else if (element.id === EBML_ID.attachments) {
			pure = false;
		}
		offset = element.end;
	}
	return pure && segments === 1 && trackLists === 1 && docType.replace(/\0+$/, '') === 'webm';
}

function hasOnlyWebmAudio(view: DataView, trackList: Range): boolean {
	const tracks = readElements(view, trackList)
		.filter(element => element.id === EBML_ID.trackEntry)
		.map(entry => readElements(view, entry));
	const audioTracks = tracks.filter(fields => {
		const type = fields.find(field => field.id === EBML_ID.trackType);
		return type !== undefined && type.end > type.start && view.getUint8(type.end - 1) === MATROSKA_AUDIO_TRACK;
	});
	if (audioTracks.length > 1) {
		throw new MultipleAudioTracksError();
	}
	const codec = audioTracks[0]?.find(field => field.id === EBML_ID.codecId);
	if (tracks.length !== 1 || !codec || codec.end - codec.start > 16) {
		return false;
	}
	return /^A_(?:OPUS|VORBIS)\0*$/.test(readAscii(view, codec.start, codec.end - codec.start));
}

function readElements(view: DataView, range: Range): EbmlElement[] {
	const elements: EbmlElement[] = [];
	let offset = range.start;
	while (offset < range.end) {
		const element = readElement(view, offset, range.end);
		requireSupported(
			!element.unknownSize && element.end <= range.end && elements.length < MAX_CHILDREN,
			'Malformed element'
		);
		elements.push(element);
		offset = element.end;
	}
	return elements;
}

function readElement(view: DataView, offset: number, limit: number): EbmlElement {
	const idLength = Math.clz32(view.getUint8(offset)) - 23;
	requireSupported(idLength <= 4 && offset + idLength < limit, 'Invalid element ID');
	let id = 0;
	for (let index = 0; index < idLength; index++) {
		id = id * 256 + view.getUint8(offset + index);
	}

	const sizeOffset = offset + idLength;
	const firstByte = view.getUint8(sizeOffset);
	const sizeLength = Math.clz32(firstByte) - 23;
	const start = sizeOffset + sizeLength;
	requireSupported(sizeLength <= 8 && start <= limit, 'Invalid element size');
	const firstMask = 0xff >>> sizeLength;
	let size = firstByte & firstMask;
	let unknownSize = size === firstMask;
	for (let index = 1; index < sizeLength; index++) {
		const byte = view.getUint8(sizeOffset + index);
		size = size * 256 + byte;
		unknownSize &&= byte === 0xff;
	}
	return { id, unknownSize, start, end: unknownSize ? limit : start + size };
}

// An ID3 tag by itself does not identify the payload. Walk MPEG audio
// frames so a program stream renamed to .mp3 never takes the direct path.
function isLayerThreeAudio(view: DataView): boolean {
	let offset = 0;
	if (view.byteLength >= 10 && readAscii(view, 0, 3) === 'ID3') {
		for (let i = 6; i < 10; i++) {
			const value = view.getUint8(i);
			if (value >= 128) {
				return false;
			}
			offset = offset * 128 + value;
		}
		offset += 10 + (view.getUint8(3) === 4 && (view.getUint8(5) & 16) ? 10 : 0);
	}
	const rates = [44100, 48000, 32000];
	const high = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320];
	const low = [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160];
	let frames = 0;
	while (offset + 4 <= view.byteLength) {
		if (view.byteLength - offset === 128 && readAscii(view, offset, 3) === 'TAG') {
			return frames > 0;
		}
		const header = view.getUint32(offset);
		const version = (header >>> 19) & 3;
		const rate = rates[(header >>> 10) & 3];
		const kbps = (version === 3 ? high : low)[(header >>> 12) & 15];
		if (header >>> 21 !== 0x7ff || ((header >>> 17) & 3) !== 1 || version === 1 || !rate || !kbps) {
			return false;
		}
		const divisor = version === 3 ? 1 : version === 2 ? 2 : 4;
		offset += Math.floor((version === 3 ? 144000 : 72000) * kbps * divisor / rate) + ((header >>> 9) & 1);
		frames++;
	}
	return frames > 0 && offset === view.byteLength;
}

/** Only a single, complete logical audio stream may bypass local decoding. */
function isSingleOggAudio(view: DataView): boolean {
	let offset = 0;
	let audioStreams = 0;
	let audioOnly = true;
	let serial: number | undefined;
	let ended = false;
	let pages = 0;
	while (offset + 27 <= view.byteLength && ++pages <= MAX_ELEMENTS) {
		if (view.getUint32(offset) !== 0x4f676753 || view.getUint8(offset + 4) !== 0) {
			return false;
		}
		const flags = view.getUint8(offset + 5);
		const stream = view.getUint32(offset + 14, true);
		const segments = view.getUint8(offset + 26);
		const body = offset + 27 + segments;
		if (body > view.byteLength) {
			return false;
		}
		let length = 0;
		for (let i = offset + 27; i < body; i++) {
			length += view.getUint8(i);
		}
		if (body + length > view.byteLength) {
			return false;
		}
		if ((flags & 2) !== 0) {
			if (ended) {
				// Sequentially chained recordings need local decoding, not a track choice.
				audioOnly = false;
				audioStreams = 0;
			}
			const signature = readAscii(view, body, Math.min(length, 8));
			if (signature === 'OpusHead' || signature.startsWith('\x01vorbis') ||
				signature.startsWith('\x7fFLAC') || signature === 'Speex   ') {
				if (++audioStreams > 1) {
					throw new MultipleAudioTracksError();
				}
			} else {
				audioOnly = false;
			}
			serial = stream;
		}
		if (stream !== serial || ended) {
			audioOnly = false;
		}
		ended = (flags & 4) !== 0;
		offset = body + length;
	}
	return offset === view.byteLength && ended && audioOnly && audioStreams === 1;
}
