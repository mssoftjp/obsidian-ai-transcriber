import type { GPT4oTranscriptionService } from '../../src/application/services/GPT4oTranscriptionService';

export function expectDirectUpload(
	upload: jest.SpiedFunction<GPT4oTranscriptionService['transcribeFile']>,
	expected: { bytes: Uint8Array; sourceBasename: string; extension: string; mimeType: string }
) {
	expect(upload).toHaveBeenCalledTimes(1);
	const call = upload.mock.calls[0];
	if (!call) { throw new Error('Expected one direct upload'); }
	const [body, filename, mimeType, options] = call;
	// Jest can treat different ArrayBuffers as equal. Compare the actual bytes.
	expect(body.byteLength).toBe(expected.bytes.byteLength);
	expect(new Uint8Array(body)).toEqual(expected.bytes);
	expect(filename).not.toMatch(/[/\\]/);
	expect(filename.slice(0, filename.lastIndexOf('.')).trim()).not.toBe('');
	expect(expected.sourceBasename.trim()).not.toBe('');
	expect(filename.toLowerCase()).not.toContain(expected.sourceBasename.toLowerCase());
	expect(filename.toLowerCase().endsWith('.' + expected.extension)).toBe(true);
	expect(mimeType).toBe(expected.mimeType);
	return options;
}
