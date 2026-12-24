import { MULTIPLE_AUDIO_TRACKS, prepareVideoAudio } from '../../../src/infrastructure/audio/VideoAudio';

// Neither the audio nor the corruption test uses this byte.
const VIDEO_BYTE = 0xe7;
const VIDEO_CHUNK = Buffer.alloc(11, VIDEO_BYTE);
const METADATA_MARKER = 'PRIVATE-LOCATION';
const AUDIO_CHUNKS = [['aac-one', 'aac-two2'], ['aac-three'], ['aac-four44']];

const text = (value: string): Buffer => Buffer.from(value, 'latin1');
const u32 = (...values: number[]): Buffer => Buffer.concat(values.map(value => {
	const bytes = Buffer.alloc(4);
	bytes.writeUInt32BE(value);
	return bytes;
}));
const u64 = (value: number): Buffer => u32(Math.floor(value / 2 ** 32), value >>> 0);
const box = (type: string, ...parts: Buffer[]): Buffer => {
	const body = Buffer.concat(parts);
	return Buffer.concat([u32(body.length + 8), text(type), body]);
};
const descriptor = (tag: number, ...parts: Buffer[]): Buffer => {
	const body = Buffer.concat(parts);
	return Buffer.concat([Buffer.from([tag, 0x80, 0x80, 0x80, body.length]), body]);
};
const toArrayBuffer = (bytes: Buffer): ArrayBuffer => Uint8Array.from(bytes).buffer;

const esds = (config = [0x12, 0x10], objectType = 0x40): Buffer => box('esds', u32(0), descriptor(3,
	Buffer.from([0, 1, 0]),
	descriptor(4, Buffer.from([objectType, 0x15, 0, 0, 0]), u32(0, 0), descriptor(5, Buffer.from(config))),
	descriptor(6, Buffer.from([2]))
));
const audioEntry = (type = 'mp4a', extension = esds(), version = 0): Buffer => box(type,
	u32(0, 1, version * 0x10000, 0, 0x20010, 0, 44100 * 0x10000), Buffer.alloc([0, 16, 36][version] ?? 0), extension
);
const quickTimeEntry = (version: number): Buffer =>
	audioEntry('mp4a', box('wave', box('frma', text('mp4a')), esds(), box('\0\0\0\0')), version);

interface MovieOptions {
	brand?: string;
	moovLast?: boolean;
	wideOffsets?: boolean;
	fragmented?: boolean;
	audioTracks?: number;
	video?: boolean;
	entry?: Buffer;
	edits?: Buffer;
	dataReferenceFlags?: number;
	sampleSizes?: Buffer;
	extraTableBox?: Buffer;
	shiftAudio?: number;
}

function buildMovie(options: MovieOptions = {}): Buffer {
	const {
		brand = 'isom', moovLast = false, wideOffsets = false, fragmented = false, audioTracks = 1,
		video = true, entry = audioEntry(), edits, dataReferenceFlags = 1, extraTableBox, shiftAudio = 0
	} = options;
	const fileType = box('ftyp', text(brand), u32(0));
	const chunks = AUDIO_CHUNKS.map(chunk => text(chunk.join('')));
	const interleaved = Buffer.concat(chunks.flatMap(chunk => video ? [VIDEO_CHUNK, chunk] : [chunk]));
	const mediaData = box('mdat', interleaved);
	const sizes = options.sampleSizes ?? u32(0, 0, 4, ...AUDIO_CHUNKS.flat().map(sample => sample.length));

	const track = (handler: string, offsets: number[], sampleTable: Buffer[]): Buffer => box('trak',
		box('tkhd', Buffer.alloc(84)),
		...(handler === 'soun' && edits ? [box('edts', edits)] : []),
		box('mdia',
			box('mdhd', u32(0, 0, 0, 44100, 4096, 0)),
			box('hdlr', u32(0, 0), text(handler), u32(0, 0, 0), text('\0')),
			box('minf',
				box('dinf', box('dref', u32(0, 1), box('url ', u32(dataReferenceFlags)))),
				box('stbl', ...sampleTable, wideOffsets
					? box('co64', u32(0, offsets.length), ...offsets.map(u64))
					: box('stco', u32(0, offsets.length), u32(...offsets)))
			)
		),
		box('udta', text(METADATA_MARKER))
	);
	const movie = (mediaStart: number): Buffer => {
		const audioOffsets: number[] = [];
		const videoOffsets: number[] = [];
		let offset = mediaStart;
		for (const chunk of chunks) {
			if (video) {
				videoOffsets.push(offset);
				offset += VIDEO_CHUNK.length;
			}
			audioOffsets.push(offset + shiftAudio);
			offset += chunk.length;
		}
		const audioTrack = track('soun', audioOffsets, [
			box('stsd', u32(0, 1), entry),
			box('stts', u32(0, 1, 4, 1024)),
			box('stsc', u32(0, 2, 1, 2, 1, 2, 1, 1)),
			box('stsz', sizes),
			...(extraTableBox ? [extraTableBox] : [])
		]);
		return box('moov',
			box('mvhd', u32(0, 0, 0, 1000, 93), Buffer.alloc(80)),
			...(video ? [track('vide', videoOffsets, [
				box('stsc', u32(0, 1, 1, 1, 1)),
				box('stsz', u32(0, VIDEO_CHUNK.length, videoOffsets.length))
			])] : []),
			...Array.from({ length: audioTracks }, () => audioTrack),
			...(fragmented ? [box('mvex')] : []),
			box('udta', text(METADATA_MARKER))
		);
	};
	return moovLast
		? Buffer.concat([fileType, mediaData, movie(fileType.length + 8)])
		: Buffer.concat([fileType, movie(fileType.length + movie(0).length + 8), mediaData]);
}

const editList = (duration: number, mediaTime: number, rate = 0x10000): Buffer =>
	box('elst', u32(0, 1, duration, mediaTime >>> 0, rate));

/** Follow a box path and return the payload of the last box. */
function findBox(bytes: Buffer, ...path: string[]): Buffer {
	const [type, ...rest] = path;
	for (let offset = 0; offset < bytes.length; offset += bytes.readUInt32BE(offset)) {
		if (bytes.toString('latin1', offset + 4, offset + 8) === type) {
			const payload = bytes.subarray(offset + 8, offset + bytes.readUInt32BE(offset));
			return rest.length > 0 ? findBox(payload, ...rest) : payload;
		}
	}
	throw new Error(`Missing ${type ?? 'box'}`);
}

function expectFallback(source: Buffer, extension = 'mp4'): void {
	const data = toArrayBuffer(source);
	const result = prepareVideoAudio(data, extension);
	expect(result).toEqual({ data, extension, audioOnly: false });
	expect(result.data).toBe(data);
}

describe('prepareVideoAudio for MP4 and MOV', () => {
	it.each<[string, MovieOptions]>([
		['MP4', {}],
		['MP4 with a trailing header', { moovLast: true }],
		['MP4 with 64-bit offsets', { wideOffsets: true }],
		['audio-only MP4', { video: false }],
		['QuickTime version 1', { brand: 'qt  ', entry: quickTimeEntry(1) }],
		['QuickTime version 2', { brand: 'qt  ', entry: quickTimeEntry(2) }],
		['HE-AAC', { entry: audioEntry('mp4a', esds([0x2b, 0x92, 0x08, 0x00])) }]
	])('copies only AAC samples from %s', (_name, options) => {
		const source = toArrayBuffer(buildMovie(options));
		const before = Buffer.from(source.slice(0));
		const result = prepareVideoAudio(source, '.MOV');
		const output = Buffer.from(result.data);

		expect(result).toMatchObject({ extension: 'm4a', audioOnly: true });
		expect(Buffer.from(source).equals(before)).toBe(true);
		expect(findBox(output, 'mdat').toString('latin1')).toBe(AUDIO_CHUNKS.flat().join(''));
		expect(findBox(output, 'mdat').includes(VIDEO_BYTE)).toBe(false);
		expect(output.includes(METADATA_MARKER)).toBe(false);

		const offsets = findBox(output, 'moov', 'trak', 'mdia', 'minf', 'stbl', 'stco');
		AUDIO_CHUNKS.forEach((chunk, index) => {
			const offset = offsets.readUInt32BE(8 + index * 4);
			const expected = chunk.join('');
			expect(output.toString('latin1', offset, offset + expected.length)).toBe(expected);
		});
	});

	it('preserves encoder priming', () => {
		const result = prepareVideoAudio(toArrayBuffer(buildMovie({ edits: editList(70, 1024) })), 'mp4');
		const edit = findBox(Buffer.from(result.data), 'moov', 'trak', 'edts', 'elst');
		expect(result.audioOnly).toBe(true);
		expect(edit.readUInt32BE(8)).toBe(3072);
		expect(edit.readUInt32BE(12)).toBe(1024);
	});

	it('can process its own output again', () => {
		const first = prepareVideoAudio(toArrayBuffer(buildMovie()), 'mp4');
		const second = prepareVideoAudio(first.data, first.extension);
		expect(second.audioOnly).toBe(true);
		expect(Buffer.from(second.data).equals(Buffer.from(first.data))).toBe(true);
	});

	it.each<[string, MovieOptions]>([
		['fragmented files', { fragmented: true }],
		['delayed audio', { edits: editList(70, -1) }],
		['multiple edits', { edits: box('elst', u32(0, 2, 20, 0, 0x10000, 20, 2048, 0x10000)) }],
		['changed playback rates', { edits: editList(93, 0, 0x20000) }],
		['edits past the audio', { edits: editList(93, 5000) }],
		['external media', { dataReferenceFlags: 0 }],
		['MP3 in MP4', { entry: audioEntry('mp4a', esds([0x12, 0x10], 0x6b)) }],
		['other AAC profiles', { entry: audioEntry('mp4a', esds([0x0a, 0x10])) }],
		['encrypted audio', { video: false, entry: audioEntry('enca') }],
		['other codecs with video', { entry: audioEntry('alac') }],
		['reordered audio', { extraTableBox: box('ctts', u32(0, 0)) }],
		['a huge sample count', { sampleSizes: u32(0, 0, 0xffffffff) }],
		['a huge constant sample size', { sampleSizes: u32(0, 0xffffffff, 4) }],
		['samples that overlap video', { sampleSizes: u32(0, 0, 4, 7, 9, 9, 10) }],
		['samples outside the file', { sampleSizes: u32(0, 0, 4, 7, 8, 9, 5000) }],
		['chunks that start in video', { shiftAudio: -1 }],
		['chunks that end in video', { shiftAudio: 1 }]
	])('falls back for %s', (_name, options) => {
		expectFallback(buildMovie(options));
	});

	it('falls back when an edit hides audible content', () => {
		const long = buildMovie();
		const timing = long.indexOf('stts') + 16;
		long.writeUInt32BE(44100, timing);
		expect(prepareVideoAudio(toArrayBuffer(long), 'mp4').audioOnly).toBe(true);

		const trimmed = buildMovie({ edits: editList(1000, 0) });
		trimmed.writeUInt32BE(44100, trimmed.indexOf('stts') + 16);
		expectFallback(trimmed);
	});

	it('returns non-AAC audio-only files unchanged when their extension can be uploaded', () => {
		const source = buildMovie({ video: false, entry: audioEntry('alac') });
		const data = toArrayBuffer(source);
		const result = prepareVideoAudio(data, 'm4a');
		expect(result).toEqual({ data, extension: 'm4a', audioOnly: true });
		expect(result.data).toBe(data);
		expectFallback(source, 'mov');
	});

	it.each<[string, MovieOptions]>([
		['ordinary', {}],
		['fragmented', { fragmented: true }],
		['unsupported-codec', { entry: audioEntry('alac') }],
		['audio-only', { video: false }]
	])('rejects %s files with multiple audio tracks', (_name, options) => {
		const data = toArrayBuffer(buildMovie({ ...options, audioTracks: 2 }));
		expect(() => prepareVideoAudio(data, 'mp4')).toThrow(expect.objectContaining({ code: MULTIPLE_AUDIO_TRACKS }));
	});

	it('still rejects multiple tracks when the media data is truncated', () => {
		const source = buildMovie({ audioTracks: 2 });
		const data = toArrayBuffer(source.subarray(0, source.length - 5));
		expect(() => prepareVideoAudio(data, 'mp4')).toThrow(expect.objectContaining({ code: 'MULTIPLE_AUDIO_TRACKS' }));
	});

	it('falls back for every truncated prefix', () => {
		const source = buildMovie({ edits: editList(93, 0) });
		for (let length = 0; length < source.length; length++) {
			expect(prepareVideoAudio(toArrayBuffer(source.subarray(0, length)), 'mp4').audioOnly).toBe(false);
		}
	});

	it('never throws or copies video when a single byte is corrupt', () => {
		const source = buildMovie({ moovLast: true });
		for (let index = 0; index < source.length; index++) {
			for (const value of [0, 1, 0x7f, 0xff]) {
				const corrupt = Buffer.from(source);
				corrupt[index] = value;
				const result = prepareVideoAudio(toArrayBuffer(corrupt), 'mp4');
				if (result.audioOnly) {
					expect(findBox(Buffer.from(result.data), 'mdat').includes(VIDEO_BYTE)).toBe(false);
				}
			}
		}
	});
});

const element = (id: string, ...parts: Buffer[]): Buffer => {
	const body = Buffer.concat(parts);
	return Buffer.concat([Buffer.from(id, 'hex'), Buffer.from([0x40 | body.length >>> 8, body.length & 0xff]), body]);
};
const openElement = (id: string, ...parts: Buffer[]): Buffer =>
	Buffer.concat([Buffer.from(`${id}01ffffffffffffff`, 'hex'), ...parts]);
const trackEntry = (type: number, codec: string): Buffer =>
	element('ae', element('83', Buffer.from([type])), element('86', text(codec)));
const AUDIO = trackEntry(2, 'A_OPUS');
const VIDEO = trackEntry(1, 'V_VP9');
const CLUSTER = element('1f43b675', element('e7', Buffer.from([0])), element('a3', text('opus')));

function buildMatroska(tracks: Buffer[], docType = 'webm', extra: Buffer[] = []): Buffer {
	return Buffer.concat([
		element('1a45dfa3', element('4282', text(docType))),
		element('18538067', element('1654ae6b', ...tracks), ...extra, CLUSTER)
	]);
}

describe('prepareVideoAudio for WebM and MKV', () => {
	it('returns audio-only WebM unchanged', () => {
		const data = toArrayBuffer(buildMatroska([AUDIO]));
		const result = prepareVideoAudio(data, 'webm');
		expect(result).toEqual({ data, extension: 'webm', audioOnly: true });
		expect(result.data).toBe(data);
	});

	it('accepts live recordings with open-ended segments and clusters', () => {
		const source = Buffer.concat([
			element('1a45dfa3', element('4282', text('webm'))),
			openElement('18538067',
				element('1654ae6b', AUDIO),
				openElement('1f43b675', element('e7', Buffer.from([0])), element('a3', text('opus'))),
				openElement('1f43b675', element('e7', Buffer.from([1])))
			)
		]);
		expect(prepareVideoAudio(toArrayBuffer(source), 'webm').audioOnly).toBe(true);
	});

	it.each<[string, Buffer, string]>([
		['video', buildMatroska([VIDEO, AUDIO]), 'webm'],
		['attachments', buildMatroska([AUDIO], 'webm', [element('1941a469')]), 'webm'],
		['codecs outside WebM', buildMatroska([trackEntry(2, 'A_AAC')]), 'webm'],
		['a Matroska document type', buildMatroska([AUDIO], 'matroska'), 'webm'],
		['MKV', buildMatroska([AUDIO], 'matroska'), 'mkv'],
		['a second segment', Buffer.concat([buildMatroska([AUDIO]), element('18538067', CLUSTER)]), 'webm']
	])('falls back for %s', (_name, source, extension) => {
		expectFallback(source, extension);
	});

	it.each(['webm', 'mkv'])('rejects %s with multiple audio tracks', extension => {
		const data = toArrayBuffer(buildMatroska([VIDEO, AUDIO, AUDIO], extension === 'mkv' ? 'matroska' : 'webm'));
		expect(() => prepareVideoAudio(data, extension)).toThrow(expect.objectContaining({ code: MULTIPLE_AUDIO_TRACKS }));
	});

	it('finds tracks stored after the media', () => {
		const source = Buffer.concat([
			element('1a45dfa3', element('4282', text('webm'))),
			element('18538067', CLUSTER, element('1654ae6b', AUDIO, AUDIO))
		]);
		expect(() => prepareVideoAudio(toArrayBuffer(source), 'webm')).toThrow('more than one audio track');
	});

	it('falls back for every truncated prefix', () => {
		const source = buildMatroska([AUDIO]);
		for (let length = 0; length < source.length; length++) {
			expect(prepareVideoAudio(toArrayBuffer(source.subarray(0, length)), 'webm').audioOnly).toBe(false);
		}
	});
});

describe('prepareVideoAudio for other content', () => {
	it.each([
		['AVI', text('RIFF\0\0\0\0AVI LIST'), 'avi'],
		['mislabelled data', text('not a movie file'), 'mp4'],
		['an empty file', Buffer.alloc(0), 'mov']
	])('falls back for %s', (_name, source, extension) => {
		expectFallback(source, extension);
	});
});
