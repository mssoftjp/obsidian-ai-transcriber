import { WhisperClient } from '../../../../src/infrastructure/api/openai/WhisperClient';

describe('WhisperClient chunk transcription', () => {
	it('uploads encoded chunks with their declared extension and MIME type', async () => {
		const client = new WhisperClient('test-key');
		const post = jest.fn().mockResolvedValue({ text: 'hello' });
		(client as unknown as { post: jest.Mock }).post = post;

		await client.transcribe({
			id: 2,
			data: Uint8Array.of(1, 2, 3).buffer,
			startTime: 0,
			endTime: 20,
			hasOverlap: false,
			overlapDuration: 0,
			fileExtension: 'webm',
			mimeType: 'audio/webm',
			codec: 'opus'
		}, { language: 'ja' });

		const formData = post.mock.calls[0]?.[1] as FormData;
		const uploadedFile = formData.get('file') as File;
		expect(uploadedFile.name).toBe('chunk_2.webm');
		expect(uploadedFile.type).toBe('audio/webm');
	});
});

describe('Whisper timestamp validation', () => {
	const chunk = {
		id: 0, data: Uint8Array.of(1).buffer, startTime: 0, endTime: 10,
		hasOverlap: false, overlapDuration: 0
	};
	it.each([
		{ segments: undefined }, { segments: [] }, { segments: {} },
		{ segments: [null] }, { segments: [{ start: 0, end: 1 }] },
		{ segments: [{ text: 'hello', start: -1, end: 1 }] },
		{ segments: [{ text: 'hello', start: 2, end: 1 }] },
		{ segments: [{ text: 'hello', start: 0, end: Infinity }] },
		{ segments: [{ text: 'hello', start: '0', end: 1 }] },
		{ segments: [{ text: ' ', start: 0, end: 1 }] }
	])('fails a nonempty transcript with invalid segments %j', async response => {
		const client = new WhisperClient('test');
		Object.assign(client, { post: jest.fn().mockResolvedValue({ text: 'hello', ...response }) });
		await expect(client.transcribe(chunk, { language: 'ja' }, {
			whisper: { responseFormat: 'verbose_json', timestampGranularities: ['segment'] }
		})).resolves.toMatchObject({ success: false });
	});

	it('keeps legacy non-timestamp profiles compatible with the workflow flag', async () => {
		const client = new WhisperClient('test');
		const post = jest.fn().mockResolvedValue({ text: 'hello' });
		Object.assign(client, { post });
		await expect(client.transcribe(chunk, { language: 'ja', timestamps: true }, {
			whisper: { responseFormat: 'verbose_json' }
		})).resolves.toMatchObject({ success: true, text: 'hello' });
		const form = post.mock.calls[0]?.[1] as FormData;
		expect(form.has('timestamp_granularities[]')).toBe(false);
	});

	it('allows an explicit text response without timestamps', async () => {
		const client = new WhisperClient('test');
		Object.assign(client, { post: jest.fn().mockResolvedValue('hello') });
		await expect(client.transcribe(chunk, { language: 'ja' }, {
			whisper: { responseFormat: 'text' }
		})).resolves.toMatchObject({ success: true, text: 'hello' });
	});
});
