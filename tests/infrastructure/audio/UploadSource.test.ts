import { prepareUploadSource } from '../../../src/infrastructure/audio/VideoAudio';

function page(signature: string, serial = 1, flags = 6): Uint8Array {
	const bytes = new Uint8Array(28 + signature.length);
	bytes.set([79, 103, 103, 83, 0, flags]);
	bytes[14] = serial;
	bytes[26] = 1;
	bytes[27] = signature.length;
	bytes.set(Array.from(signature, c => c.charCodeAt(0)), 28);
	return bytes;
}

it('does not send a renamed MPEG program stream even behind ID3', () => {
	const mpeg = [0, 0, 1, 0xba, 0x44, 0, 0, 1, 0xe0];
	for (const tag of [[], [73, 68, 51, 4, 0, 0, 0, 0, 0, 0]]) {
		const data = new Uint8Array([...tag, ...mpeg]).buffer;
		for (const extension of ['mp3', 'flac', 'wav', 'm4a', 'ogg']) {
			expect(prepareUploadSource(data, extension).audioOnly).toBe(false);
		}
	}
});

describe('Ogg upload inspection', () => {
	it.each(['OpusHead', '\x01vorbis', '\x7fFLAC'])('allows a single audio stream: %s', header => {
		const data = Uint8Array.from(page(header)).buffer;
		expect(prepareUploadSource(data, 'ogg')).toEqual({ data, extension: 'ogg', audioOnly: true });
	});

	it.each(['ogg', 'mp3'])('rejects mixed or incomplete streams even under .%s', extension => {
		const mixed = new Uint8Array([...page('OpusHead', 1, 2), ...page('\x80theora', 2)]);
		expect(prepareUploadSource(mixed.buffer, extension).audioOnly).toBe(false);
		expect(prepareUploadSource(mixed.slice(0, 31).buffer, extension).audioOnly).toBe(false);
	});

	it('routes sequential recordings to the local decoder', () => {
		const data = new Uint8Array([...page('OpusHead', 1), ...page('OpusHead', 2)]).buffer;
		expect(prepareUploadSource(data, 'ogg').audioOnly).toBe(false);
	});

	it('rejects multiple audio streams before decoding', () => {
		const mixed = new Uint8Array([...page('OpusHead', 1, 2), ...page('OpusHead', 2)]);
		expect(() => prepareUploadSource(mixed.buffer, 'ogg')).toThrow('more than one audio track');
	});
});
