import { requestUrl } from 'obsidian';

import { DEFAULT_API_SETTINGS } from '../../../../src/ApiSettings';
import { getCompletedPostProcessingText, PostProcessingClient } from '../../../../src/infrastructure/api/openai/PostProcessingClient';

import type { ResponsesResult } from '../../../../src/infrastructure/api/openai/OpenAIResponsesTypes';

jest.mock('../../../../src/infrastructure/storage/SafeStorageService', () => ({
	SafeStorageService: { decryptFromStore: () => 'synthetic' }
}));

function message(text: string) {
	return {
		type: 'message',
		role: 'assistant',
		status: 'completed',
		content: [{ type: 'output_text', text }]
	};
}

function response(text: string): ResponsesResult {
	return { status: 'completed', output: [{ type: 'reasoning' }, message(text)] };
}

class SyntheticClient extends PostProcessingClient {
	constructor(private readonly result: ResponsesResult) {
		super({ ...DEFAULT_API_SETTINGS, openaiApiKey: 'synthetic' });
	}

	protected override post<T>(): Promise<T> {
		return Promise.resolve(this.result as T);
	}
}

class HostClient extends PostProcessingClient {
	protected override getTimerWindow(): Window {
		return globalThis as unknown as Window;
	}
}

describe('PostProcessingClient', () => {
	it('sends a non-stored Responses request through the host transport', async () => {
		const client = new HostClient({ ...DEFAULT_API_SETTINGS, openaiApiKey: 'synthetic' });
		jest.mocked(requestUrl).mockReset().mockResolvedValueOnce({
			status: 200, headers: { 'content-type': 'application/json' },
			json: response('Edited text.'), text: '', arrayBuffer: new ArrayBuffer(0)
		});
		await expect(client.processTranscription('Original.', '', [])).resolves.toMatchObject({
			processedText: 'Edited text.', modelUsed: 'gpt-6.1-terra'
		});
		expect(requestUrl).toHaveBeenCalledTimes(1);
		const request = jest.mocked(requestUrl).mock.calls[0]?.[0];
		expect(request).toMatchObject({ url: 'https://api.openai.com/v1/responses', method: 'POST' });
		if (!request || typeof request === 'string' || typeof request.body !== 'string') {
			throw new Error('Missing JSON payload');
		}
		const payload: unknown = JSON.parse(request.body);
		expect(payload).toMatchObject({ model: 'gpt-6.1-terra', store: false, reasoning: { effort: 'low' } });
		expect(payload).not.toHaveProperty('messages');
	});

	it.each([408, 500, 503])('does not resend context or speech after HTTP %s', async status => {
		const client = new HostClient({ ...DEFAULT_API_SETTINGS, openaiApiKey: 'synthetic' });
		jest.mocked(requestUrl).mockReset().mockResolvedValue({
			status, headers: { 'content-type': 'application/json' },
			json: { error: { message: 'Unavailable' } }, text: '', arrayBuffer: new ArrayBuffer(0)
		});
		await expect(client.reduceMetaInfo('Context', 'en')).rejects.toMatchObject({ status });
		expect(requestUrl).toHaveBeenCalledTimes(1);
		await expect(client.processTranscription('Original.', '', [])).resolves.toMatchObject({
			processedText: 'Original.', modelUsed: 'none'
		});
		expect(requestUrl).toHaveBeenCalledTimes(2);
	});

	it('joins all output text in order and ignores reasoning', () => {
		const result = response('First');
		result.output.push({ ...message(' second'), content: [
			{ type: 'output_text', text: ' second' },
			{ type: 'output_text', text: ' TAIL_MARKER' }
		] });
		expect(getCompletedPostProcessingText(result, 'First second TAIL_MARKER')).toBe('First second TAIL_MARKER');
	});

	it('excludes progress commentary and requires a final answer', async () => {
		const progress = { ...message('Working on the transcript.'), phase: 'commentary' };
		const result = { status: 'completed', output: [progress] };
		await expect(new SyntheticClient(result).processTranscription('Original', '', []))
			.resolves.toMatchObject({ processedText: 'Original', modelUsed: 'none' });
		result.output.push({ ...message('Finished.'), phase: 'final_answer' });
		expect(getCompletedPostProcessingText(result, 'Original')).toBe('Finished.');
	});

	const original = '  Original transcript.\n';
	it.each([
		{ ...response(original), status: 'incomplete' },
		{ ...response(original), incomplete_details: { reason: 'max_output_tokens' } },
		{ ...response(original), error: { code: 'failed' } },
		{ status: 'completed', output: [] },
		{ status: 'completed', output: [{ ...message(original), status: 'incomplete' }] },
		{ status: 'completed', output: [{ ...message(original), role: 'user' }] },
		{ status: 'completed', output: [message(original), { ...message(''), content: [{ type: 'refusal' }] }] },
		{ status: 'completed', output: [{ ...message(''), content: [{ type: 'output_text' }] }] },
		response('  '),
		response('short')
	])('retains the source for unusable output %#', async result => {
		const client = new SyntheticClient(result);
		await expect(client.processTranscription(original, '', [])).resolves.toMatchObject({
			processedText: original, modelUsed: 'none', fallbackCount: 1
		});
	});

	it('requires complete output to validate configuration', async () => {
		await expect(new SyntheticClient(response('Hello.')).testConnection()).resolves.toBe(true);
		await expect(new SyntheticClient({ ...response('Hello.'), status: 'failed' }).testConnection()).resolves.toBe(false);
	});

	it('validates reduced metadata before using it', async () => {
		const metadata = { keywords: ['Alpha'], context: 'Example' };
		await expect(new SyntheticClient(response(JSON.stringify(metadata))).reduceMetaInfo('Example', 'en'))
			.resolves.toEqual(metadata);
		for (const result of [
			response('{'),
			response('{"keywords":[1],"context":"Example"}'),
			{ ...response(JSON.stringify(metadata)), status: 'incomplete' }
		]) {
			await expect(new SyntheticClient(result).reduceMetaInfo('Example', 'en')).rejects.toThrow();
		}
	});
});
