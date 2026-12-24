import { GPT4oClient } from '../../../../src/infrastructure/api/openai/GPT4oClient';
import { WhisperClient } from '../../../../src/infrastructure/api/openai/WhisperClient';

const bytes = Uint8Array.of(0x00, 0x72, 0xf0, 0xaa, 0xff);
const chunk = {
	id: 1, startTime: 0, endTime: 1, hasOverlap: false, overlapDuration: 0
};

describe.each([
	['GPT', () => new GPT4oClient('test-key', 'gpt-transcribe')],
	['Whisper', () => new WhisperClient('test-key')]
] as const)('%s chunk uploads', (_name, createClient) => {
	function setup() {
		const client = createClient();
		const post = jest.fn().mockResolvedValue({ text: 'hello' });
		Object.assign(client, { post });
		return { client, post };
	}

	it.each([
		[{}, 'wav', 'audio/wav'],
		[{ codec: 'opus' }, 'webm', 'audio/webm'],
		[{ mimeType: 'audio/webm' }, 'webm', 'audio/webm']
	] as const)('preserves the audio and sends consistent metadata for %p', async (metadata, extension, mime) => {
		const { client, post } = setup();
		await client.transcribe({ ...chunk, data: bytes.slice().buffer, ...metadata }, { language: 'ja' });
		const form = post.mock.calls[0]?.[1] as FormData;
		const file = form.get('file') as File;
		expect(new Uint8Array(await file.arrayBuffer())).toEqual(bytes);
		expect(file.name).not.toMatch(/[/\\]/);
		expect(file.name.slice(0, file.name.lastIndexOf('.')).trim()).not.toBe('');
		expect(file.name.toLowerCase().endsWith('.' + extension)).toBe(true);
		expect(file.type).toBe(mime);
	});

	it.each([
		{ codec: 'pcm', fileExtension: 'webm' },
		{ mimeType: 'audio/wav', codec: 'opus' },
		{ mimeType: 'audio/webm', fileExtension: 'wav' }
	] as const)('blocks conflicting %p before making a request', async metadata => {
		const { client, post } = setup();
		await expect(client.transcribe({ ...chunk, data: bytes.slice().buffer, ...metadata }, { language: 'ja' })).rejects.toThrow(RangeError);
		expect(post).not.toHaveBeenCalled();
	});
});
