import { requestUrl } from 'obsidian';

import { ApiClient } from '../../../src/infrastructure/api/ApiClient';
import { GPT4oClient } from '../../../src/infrastructure/api/openai/GPT4oClient';
import { WhisperClient } from '../../../src/infrastructure/api/openai/WhisperClient';

class TestApiClient extends ApiClient {
	testConnection(): Promise<boolean> {
		return Promise.resolve(true);
	}

	request(signal?: AbortSignal): Promise<unknown> {
		return this.get('/test', undefined, signal);
	}

	upload(signal?: AbortSignal): Promise<unknown> {
		const form = new FormData();
		form.append('model', 'gpt-transcribe');
		return this.post('/audio/transcriptions', form, {}, signal);
	}

	protected override getTimerWindow(): Window {
		return globalThis as unknown as Window;
	}
}

describe('ApiClient soft request boundary', () => {
	beforeEach(() => {
		jest.useFakeTimers();
		jest.mocked(requestUrl).mockReset();
		jest.mocked(requestUrl).mockReturnValue(
			new Promise(() => undefined) as unknown as ReturnType<typeof requestUrl>
		);
	});

	afterEach(() => {
		jest.useRealTimers();
	});

	it('rejects locally when requestUrl exceeds the configured timeout', async () => {
		const client = new TestApiClient({
			baseUrl: 'https://example.test',
			apiKey: 'test-key',
			timeout: 10,
			maxRetries: 0
		});
		const outcome = client.request().then(
			() => 'resolved',
			(error: unknown) => error instanceof Error ? error.name : 'unknown-error'
		);
		const sentinel = new Promise<string>(resolve => setTimeout(() => resolve('still-pending'), 50));
		const raced = Promise.race([outcome, sentinel]);

		await jest.advanceTimersByTimeAsync(50);

		await expect(raced).resolves.toBe('ApiTimeoutError');
	});

	it('rejects locally when a running request is cancelled', async () => {
		const client = new TestApiClient({
			baseUrl: 'https://example.test',
			apiKey: 'test-key',
			timeout: 1000,
			maxRetries: 0
		});
		const abortController = new AbortController();
		const outcome = client.request(abortController.signal).then(
			() => 'resolved',
			(error: unknown) => error instanceof Error ? error.name : 'unknown-error'
		);
		const sentinel = new Promise<string>(resolve => setTimeout(() => resolve('still-pending'), 50));
		const raced = Promise.race([outcome, sentinel]);

		abortController.abort();
		await jest.advanceTimersByTimeAsync(50);

		await expect(raced).resolves.toBe('RequestCancelledError');
	});
});

describe('transcription rate-limit recovery', () => {
	const reply = (status: number, headers: Record<string, string> = {}, code?: string, type?: string) => ({
		status, headers: { 'content-type': 'application/json', ...headers },
		json: status === 200 ? { text: 'ok' } : { error: { message: 'rejected', code, type } },
		text: '', arrayBuffer: new ArrayBuffer(0)
	});
	const client = () => new TestApiClient({ baseUrl: 'https://example.test', apiKey: 'test',
		retryMode: 'rate-limit-only', maxRetries: 2, retryDelay: 1000, timeout: 10000 });
	beforeEach(() => { jest.useFakeTimers(); jest.mocked(requestUrl).mockReset(); });
	afterEach(() => { jest.useRealTimers(); });

	function deferUpload() {
		let resolve!: (response: ReturnType<typeof reply>) => void;
		let reject!: (error: Error) => void;
		const pending = new Promise((accept, fail) => { resolve = accept; reject = fail; });
		jest.mocked(requestUrl).mockReturnValueOnce(pending as ReturnType<typeof requestUrl>);
		return { resolve, reject };
	}

	it('counts timed-out transports across jobs and starts one upload per released slot', async () => {
		const first = deferUpload();
		const second = deferUpload();
		const third = deferUpload();
		jest.mocked(requestUrl).mockResolvedValue(reply(200));
		const api = client();
		const expired = Promise.allSettled([api.upload(), api.upload()]);
		await jest.advanceTimersByTimeAsync(10000);
		expect(await expired).toMatchObject(Array(2).fill({ status: 'rejected', reason: { name: 'ApiTimeoutError' } }));
		const restarted = client();
		const next = Promise.all([restarted.upload(), restarted.upload()]);
		await jest.advanceTimersByTimeAsync(1);
		expect(requestUrl).toHaveBeenCalledTimes(2);
		first.reject(new Error('late failure'));
		await jest.advanceTimersByTimeAsync(1);
		expect(requestUrl).toHaveBeenCalledTimes(3);
		second.resolve(reply(200));
		await jest.advanceTimersByTimeAsync(1);
		expect(requestUrl).toHaveBeenCalledTimes(4);
		third.resolve(reply(200));
		await expect(next).resolves.toEqual([{ text: 'ok' }, { text: 'ok' }]);
		expect(jest.getTimerCount()).toBe(0);
	});

	it('bounds waiting behind cancelled transports and never sends abandoned uploads', async () => {
		const first = deferUpload();
		const second = deferUpload();
		const api = client();
		const running = new AbortController();
		const cancelled = Promise.allSettled([api.upload(running.signal), api.upload(running.signal)]);
		await jest.advanceTimersByTimeAsync(1);
		expect(requestUrl).toHaveBeenCalledTimes(2);
		running.abort();
		expect(await cancelled).toMatchObject(Array(2).fill({ status: 'rejected', reason: { name: 'RequestCancelledError' } }));
		const queued = new AbortController();
		const stopped = api.upload(queued.signal);
		const expired = api.upload().catch((error: unknown) => error);
		await jest.advanceTimersByTimeAsync(1);
		queued.abort();
		await expect(stopped).rejects.toMatchObject({ name: 'RequestCancelledError' });
		await jest.advanceTimersByTimeAsync(10000);
		expect(await expired).toMatchObject({ name: 'ApiTimeoutError' });
		first.resolve(reply(200));
		second.resolve(reply(200));
		await jest.advanceTimersByTimeAsync(1);
		expect(requestUrl).toHaveBeenCalledTimes(2);
		expect(jest.getTimerCount()).toBe(0);
	});

	it('applies the shared cooldown before reusing a slot released by a 429', async () => {
		const first = deferUpload();
		const second = deferUpload();
		jest.mocked(requestUrl).mockResolvedValue(reply(200));
		const api = client();
		const results = Promise.all([api.upload(), api.upload(), api.upload()]);
		await jest.advanceTimersByTimeAsync(1);
		first.resolve(reply(429, { 'retry-after': '3' }));
		second.resolve(reply(200));
		await jest.advanceTimersByTimeAsync(2999);
		expect(requestUrl).toHaveBeenCalledTimes(2);
		await jest.advanceTimersByTimeAsync(1);
		await expect(results).resolves.toHaveLength(3);
		expect(requestUrl).toHaveBeenCalledTimes(4);
	});

	it.each(['Retry-After', 'rEtRy-AfTeR'])('honors %s before retrying a rejected request', async header => {
		jest.mocked(requestUrl).mockResolvedValueOnce(reply(429, { [header]: '3' }, 'rate_limit_exceeded'))
			.mockResolvedValueOnce(reply(200));
		const result = client().request();
		await jest.advanceTimersByTimeAsync(2999);
		expect(requestUrl).toHaveBeenCalledTimes(1);
		await jest.advanceTimersByTimeAsync(1);
		await expect(result).resolves.toEqual({ text: 'ok' });
		expect(requestUrl).toHaveBeenCalledTimes(2);
	});

	it('handles slow_down and prefers retry-after-ms to Retry-After', async () => {
		jest.mocked(requestUrl).mockResolvedValueOnce(reply(429, {
			'Retry-After-Ms': '3500', 'Retry-After': '10'
		}, 'slow_down', 'rate_limit_error')).mockResolvedValueOnce(reply(200));
		const result = client().upload();
		await jest.advanceTimersByTimeAsync(3499);
		expect(requestUrl).toHaveBeenCalledTimes(1);
		await jest.advanceTimersByTimeAsync(1);
		await expect(result).resolves.toEqual({ text: 'ok' });
	});

	it('does not replay a rejected upload when the server forbids retries', async () => {
		jest.mocked(requestUrl).mockResolvedValue(reply(429, {
			'X-Should-Retry': 'false', 'Retry-After': '3'
		}, 'slow_down', 'rate_limit_error'));
		await expect(client().upload()).rejects.toMatchObject({ status: 429, code: 'slow_down' });
		expect(requestUrl).toHaveBeenCalledTimes(1);
	});

	it('honors an HTTP-date Retry-After', async () => {
		jest.setSystemTime(new Date('2026-09-10T00:00:00Z'));
		jest.mocked(requestUrl).mockResolvedValueOnce(reply(429, { 'retry-after': 'Thu, 10 Sep 2026 00:00:05 GMT' }))
			.mockResolvedValueOnce(reply(200));
		const result = client().request();
		await jest.advanceTimersByTimeAsync(4999);
		expect(requestUrl).toHaveBeenCalledTimes(1);
		await jest.advanceTimersByTimeAsync(1);
		await expect(result).resolves.toEqual({ text: 'ok' });
	});

	it.each(['insufficient_quota', 'billing_hard_limit_reached', 'unknown_code'])('does not retry %s', async code => {
		jest.mocked(requestUrl).mockResolvedValue(reply(429, {}, code));
		await expect(client().request()).rejects.toMatchObject({ status: 429, code });
		expect(requestUrl).toHaveBeenCalledTimes(1);
	});

	it('does not retry quota reported through error.type', async () => {
		jest.mocked(requestUrl).mockResolvedValue(reply(429, {}, undefined, 'insufficient_quota'));
		await expect(client().request()).rejects.toMatchObject({ status: 429 });
		expect(requestUrl).toHaveBeenCalledTimes(1);
	});

	it.each([408, 500, 503])('does not resend an indeterminate HTTP %i', async status => {
		jest.mocked(requestUrl).mockResolvedValue(reply(status));
		await expect(client().request()).rejects.toMatchObject({ status });
		expect(requestUrl).toHaveBeenCalledTimes(1);
	});

	it('bounds retry count and makes the following chunk respect cooldown', async () => {
		jest.mocked(requestUrl).mockResolvedValue(reply(429, { 'retry-after': '3' }));
		const api = client();
		const first = api.request().catch((error: unknown) => error);
		await jest.advanceTimersByTimeAsync(6000);
		expect(await first).toMatchObject({ status: 429 });
		expect(requestUrl).toHaveBeenCalledTimes(3);
		jest.mocked(requestUrl).mockResolvedValue(reply(200));
		const next = api.request();
		await jest.advanceTimersByTimeAsync(3999);
		expect(requestUrl).toHaveBeenCalledTimes(3);
		await jest.advanceTimersByTimeAsync(251);
		await expect(next).resolves.toEqual({ text: 'ok' });
	});

	it('rechecks cooldown when another in-flight chunk extends it', async () => {
		let rejectSecond!: (response: ReturnType<typeof reply>) => void;
		jest.mocked(requestUrl).mockResolvedValueOnce(reply(429, { 'retry-after': '3' }))
			.mockReturnValueOnce(new Promise(resolve => { rejectSecond = resolve; }) as ReturnType<typeof requestUrl>)
			.mockResolvedValue(reply(200));
		const api = client();
		const first = api.request();
		const second = api.request();
		await jest.advanceTimersByTimeAsync(1000);
		rejectSecond(reply(429, { 'retry-after': '5' }));
		await jest.advanceTimersByTimeAsync(4999);
		expect(requestUrl).toHaveBeenCalledTimes(2);
		await jest.advanceTimersByTimeAsync(1);
		await expect(Promise.all([first, second])).resolves.toEqual([{ text: 'ok' }, { text: 'ok' }]);
		expect(requestUrl).toHaveBeenCalledTimes(4);
	});

	it('bounds total wait without shortening a long Retry-After', async () => {
		jest.mocked(requestUrl).mockResolvedValue(reply(429, { 'retry-after': '40' }));
		const api = client();
		const result = api.request().catch((error: unknown) => error);
		await jest.advanceTimersByTimeAsync(40000);
		expect(await result).toMatchObject({ status: 429 });
		expect(requestUrl).toHaveBeenCalledTimes(2);
	});

	it('rejects immediately while an excessive server cooldown remains', async () => {
		jest.mocked(requestUrl).mockResolvedValue(reply(429, { 'retry-after': '120' }));
		const api = client();
		await expect(api.request()).rejects.toMatchObject({ status: 429 });
		await expect(api.request()).rejects.toMatchObject({ status: 429 });
		expect(requestUrl).toHaveBeenCalledTimes(1);
	});

	it('cancels backoff without sending again', async () => {
		jest.mocked(requestUrl).mockResolvedValue(reply(429, { 'retry-after': '3' }));
		const controller = new AbortController();
		const result = client().request(controller.signal).catch((error: unknown) => error);
		await jest.advanceTimersByTimeAsync(1);
		controller.abort();
		await jest.advanceTimersByTimeAsync(5000);
		expect(await result).toMatchObject({ name: 'RequestCancelledError' });
		expect(requestUrl).toHaveBeenCalledTimes(1);
		expect(jest.getTimerCount()).toBe(0);
	});

	it('does not retry a local timeout or network failure', async () => {
		jest.mocked(requestUrl).mockReturnValue(new Promise(() => undefined) as ReturnType<typeof requestUrl>);
		const result = client().request().catch((error: unknown) => error);
		await jest.advanceTimersByTimeAsync(10000);
		expect(await result).toMatchObject({ name: 'ApiTimeoutError' });
		expect(requestUrl).toHaveBeenCalledTimes(1);
		jest.mocked(requestUrl).mockReset().mockRejectedValue(new Error('network failed'));
		await expect(client().request()).rejects.toThrow('network failed');
		expect(requestUrl).toHaveBeenCalledTimes(1);
	});
});

class TimedGPTClient extends GPT4oClient {
	constructor(key: string) { super(key, 'gpt-transcribe'); }
	protected override getTimerWindow(): Window { return globalThis as unknown as Window; }
}
class TimedWhisperClient extends WhisperClient {
	protected override getTimerWindow(): Window { return globalThis as unknown as Window; }
}

describe.each([TimedGPTClient, TimedWhisperClient])('%s production retry configuration', Client => {
	beforeEach(() => { jest.useFakeTimers(); jest.mocked(requestUrl).mockReset(); });
	afterEach(() => jest.useRealTimers());
	it('recovers from a temporary rejection using its constructor policy', async () => {
		jest.mocked(requestUrl).mockResolvedValueOnce({ status: 429, headers: { 'retry-after': '10' },
			json: { error: { code: 'rate_limit_exceeded' } }, text: '', arrayBuffer: new ArrayBuffer(0) })
			.mockResolvedValueOnce({ status: 200, headers: {}, json: {}, text: '', arrayBuffer: new ArrayBuffer(0) });
		const result = new Client('test-key').testConnection();
		await jest.advanceTimersByTimeAsync(9999);
		expect(requestUrl).toHaveBeenCalledTimes(1);
		await jest.advanceTimersByTimeAsync(1);
		await expect(result).resolves.toBe(true);
		expect(requestUrl).toHaveBeenCalledTimes(2);
	});
});

describe('audio transcription HTTP boundary', () => {
	const chunk = {
		id: 1, data: Uint8Array.of(0, 255, 13, 10).buffer, startTime: 20, endTime: 30,
		hasOverlap: false, overlapDuration: 0
	};
	const reply = (json: unknown) => ({
		status: 200, headers: { 'Content-Type': 'application/json; charset=utf-8' },
		json, text: JSON.stringify(json), arrayBuffer: new ArrayBuffer(0)
	});
	const multipart = async () => {
		expect(requestUrl).toHaveBeenCalledTimes(1);
		const request = jest.mocked(requestUrl).mock.calls[0]?.[0];
		if (!request || typeof request === 'string' || !request.body) {
			throw new Error('Missing request body');
		}
		expect(request.url).toBe('https://api.openai.com/v1/audio/transcriptions');
		expect(request.method).toBe('POST');
		expect(typeof request.body).not.toBe('string');
		const headers = new Headers(request.headers);
		expect(headers.get('content-type')).toMatch(/^multipart\/form-data; boundary=/);
		return new Response(request.body, { headers }).formData();
	};

	beforeEach(() => { jest.mocked(requestUrl).mockReset(); });

	it.each(['auto', 'ja'])('encodes only recorded GPT fields for %s', async language => {
		jest.mocked(requestUrl).mockResolvedValue(reply({ text: 'hello' }));
		const result = await new TimedGPTClient('test').transcribe(chunk, { language }, {
			gpt4o: { responseFormat: 'json', customPrompt: language === 'auto' ? '  ' : ' 用語 ' }
		});
		expect(result.success).toBe(true);
		const form = await multipart();
		const keys: string[] = [];
		form.forEach((_, key) => keys.push(key));
		expect(keys.sort()).toEqual(language === 'auto'
			? ['file', 'model', 'response_format']
			: ['file', 'languages[]', 'model', 'prompt', 'response_format']);
		expect(form.get('model')).toBe('gpt-transcribe');
		expect(form.get('response_format')).toBe('json');
		expect(form.getAll('languages[]')).toEqual(language === 'auto' ? [] : ['ja']);
		expect(form.get('prompt')).toBe(language === 'auto' ? null : '用語');
		const file = form.get('file');
		if (!file || typeof file === 'string') {
			throw new Error('Missing audio file');
		}
		expect(file.name).toBe('chunk_1.wav');
		expect(file.type).toBe('audio/wav');
		expect(new Uint8Array(await file.arrayBuffer())).toEqual(new Uint8Array(chunk.data));
	});

	it('retains the Whisper segment contract and applies offsets once', async () => {
		jest.mocked(requestUrl).mockResolvedValue(reply({
			text: 'hello', segments: [{ text: 'hello', start: 1, end: 2 }]
		}));
		const result = await new TimedWhisperClient('test').transcribe(chunk, { language: 'auto' }, {
			whisper: { responseFormat: 'verbose_json', timestampGranularities: ['segment'] }
		});
		expect(result.segments).toEqual([{ text: 'hello', start: 21, end: 22 }]);
		const form = await multipart();
		expect(form.get('model')).toBe('whisper-1');
		expect(form.get('language')).toBeNull();
		expect(form.get('response_format')).toBe('verbose_json');
		expect(form.getAll('timestamp_granularities[]')).toEqual(['segment']);
		expect(form.has('timestamp_granularities')).toBe(false);
	});

	describe.each([TimedGPTClient, TimedWhisperClient])('%s response handling', Client => {
		it.each([null, {}, { text: null }, { text: 1 }, 'unexpected'])('rejects malformed JSON %j', async json => {
			jest.mocked(requestUrl).mockResolvedValue(reply(json));
			await expect(new Client('test').transcribe(chunk, { language: 'auto' }))
				.resolves.toMatchObject({ success: false, error: expect.stringMatching(/text string/) });
		});

		it('accepts silence', async () => {
			jest.mocked(requestUrl).mockResolvedValue(reply({ text: '', segments: [] }));
			await expect(new Client('test').transcribe(chunk, { language: 'auto', timestamps: true }))
				.resolves.toMatchObject({ success: true, text: '' });
		});

		it('propagates cancellation while waiting for the response', async () => {
			const controller = new AbortController();
			jest.mocked(requestUrl).mockImplementationOnce(() => {
				controller.abort();
				return new Promise(() => undefined) as ReturnType<typeof requestUrl>;
			});
			await expect(new Client('test').transcribe(chunk, { language: 'auto', signal: controller.signal }))
				.rejects.toMatchObject({ name: 'RequestCancelledError' });
			expect(requestUrl).toHaveBeenCalledTimes(1);
		});
	});
});
