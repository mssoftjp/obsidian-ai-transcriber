/**
 * Base API client with common functionality
 * Handles authentication, error handling, and retry logic
 */

import { requestUrl } from 'obsidian';

import { Logger } from '../../utils/Logger';

import type { RequestUrlParam, RequestUrlResponse } from 'obsidian';

export class ApiError extends Error {
	constructor(
		message: string,
		public status: number,
		public code?: string,
		public details?: unknown
	) {
		super(message);
		this.name = 'ApiError';
	}
}

export class ApiTimeoutError extends Error {
	constructor(timeoutMs: number) {
		super(`API request exceeded the local ${timeoutMs}ms timeout`);
		this.name = 'ApiTimeoutError';
	}
}

export class RequestCancelledError extends Error {
	constructor() {
		super('Request cancelled by user');
		this.name = 'RequestCancelledError';
	}
}

export interface ApiConfig {
	baseUrl: string;
	apiKey: string;
	maxRetries?: number;
	retryMode?: 'transient' | 'rate-limit-only';
	retryDelay?: number;
	timeout?: number;
}

export interface ApiErrorData {
	status: number;
	message: string;
	code?: string;
	details?: unknown;
}

interface ApiErrorResponseBody {
	error?: {
		message?: string;
		code?: string;
		[key: string]: unknown;
	};
	message?: string;
	code?: string;
	[key: string]: unknown;
}

export abstract class ApiClient {
	protected config: Required<ApiConfig>;
	private nextRequestAt = 0;
	// A cancelled job can still own live requestUrl transports when the next client starts.
	private static activeUploads = 0;
	private static readonly maxUploads = 2;
	private static readonly uploadWaiters = new Set<() => void>();
	private rateLimitError?: ApiError;
	private readonly maxAutomaticWait = 60000;
	private readonly defaultMaxRetries = 3;
	private readonly defaultRetryDelay = 1000; // 1 second
	private readonly defaultTimeout = 90000; // 90 seconds
	protected logger = Logger.getLogger('ApiClient');

	constructor(config: ApiConfig) {
		this.config = {
			maxRetries: this.defaultMaxRetries,
			retryMode: 'transient',
			retryDelay: this.defaultRetryDelay,
			timeout: this.defaultTimeout,
			...config
		};

		this.logger.debug('ApiClient initialized', {
			baseUrl: config.baseUrl,
			timeout: this.config.timeout
		});
	}

	/**
	 * Make an authenticated POST request
	 */
	protected async post<T>(
		endpoint: string,
		data: FormData | Record<string, unknown>,
		options: RequestInit = {},
		signal?: AbortSignal
	): Promise<T> {
		const url = `${this.config.baseUrl}${endpoint}`;

		const headers: Record<string, string> = {
			'Authorization': `Bearer ${this.config.apiKey}`
		};


		// Add custom headers if provided
		if (options.headers) {
			Object.assign(headers, options.headers);
		}

		// Don't set Content-Type for FormData (browser will set it with boundary)
		if (!(data instanceof FormData)) {
			headers['Content-Type'] = 'application/json';
		}

			const requestOptions: RequestInit = {
				method: 'POST',
				headers,
				body: data instanceof FormData ? data : JSON.stringify(data),
				...options
			};
			if (signal !== undefined) {
				requestOptions.signal = signal;
			}

			return this.executeWithRetry<T>(url, requestOptions);
		}

	/**
	 * Make an authenticated GET request
	 */
	protected async get<T>(
		endpoint: string,
		params?: Record<string, string>,
		signal?: AbortSignal
	): Promise<T> {
		const url = new URL(`${this.config.baseUrl}${endpoint}`);

		if (params) {
			Object.entries(params).forEach(([key, value]) => {
				url.searchParams.append(key, value);
			});
		}

			const requestOptions: RequestInit = {
				method: 'GET',
				headers: {
					'Authorization': `Bearer ${this.config.apiKey}`
				}
			};
			if (signal !== undefined) {
				requestOptions.signal = signal;
			}

			return this.executeWithRetry<T>(url.toString(), requestOptions);
		}

	/**
	 * Execute request with retry logic
	 */
	private async executeWithRetry<T>(
		url: string,
		options: RequestInit,
		retryCount = 0,
		waitedMs = 0
	): Promise<T> {
		try {
			if (options.signal?.aborted) {
				throw new RequestCancelledError();
			}
			let body: string | ArrayBuffer | undefined;
			const headers = options.headers as Record<string, string>;

			if (options.body instanceof FormData) {
				// Use the platform encoder for multipart boundaries and filename escaping.
				const multipart = new Response(options.body);
				const contentType = multipart.headers.get('content-type');
				if (!contentType) {
					throw new Error('Missing multipart content type');
				}
				body = await multipart.arrayBuffer();
				headers['Content-Type'] = contentType;
			} else {
				// For non-FormData requests
				body = options.body as string | ArrayBuffer;
			}

			// Convert RequestInit options to RequestUrlParam format
			const requestParams = {
				url: url,
				method: options.method || 'GET',
				headers: headers,
				body: body,
				throw: false // Handle errors manually for consistent behavior
			};

			if (requestParams.body && typeof requestParams.body === 'string') {
				// If body is a string, likely JSON, ensure content type is set
				if (!requestParams.headers['Content-Type'] && !requestParams.headers['content-type']) {
					requestParams.headers['Content-Type'] = 'application/json';
				}
			}

			// Check for user cancellation before making request
			if (options.signal?.aborted) {
				throw new RequestCancelledError();
			}

			const upload = options.body instanceof FormData;
			let deadline = Date.now() + this.config.timeout;
			// Recheck both conditions after every wait, including a slot freed by a 429.
			for (;;) {
				const cooldown = this.nextRequestAt - Date.now();
				if (this.config.retryMode === 'rate-limit-only' && cooldown > 0) {
					if (cooldown > this.maxAutomaticWait - waitedMs && this.rateLimitError) {
						throw this.rateLimitError;
					}
					await this.delay(cooldown, options.signal ?? undefined);
					waitedMs += cooldown;
					deadline += cooldown;
				} else if (upload && ApiClient.activeUploads >= ApiClient.maxUploads) {
					const remaining = deadline - Date.now();
					if (remaining <= 0) {
						throw new ApiTimeoutError(this.config.timeout);
					}
					await this.waitForUpload(remaining, options.signal ?? undefined);
				} else {
					break;
				}
			}

			const response = await this.requestWithBoundary(
				requestParams,
				upload,
				options.signal ?? undefined
			);


			if (response.status < 200 || response.status >= 300) {
				const error = this.parseError(response);

				if (this.config.retryMode === 'rate-limit-only') {
					if (this.isTemporaryRateLimit(error)) {
						const delay = this.rateLimitDelay(response, retryCount);
						this.nextRequestAt = Math.max(this.nextRequestAt, Date.now() + delay);
						this.rateLimitError = this.createApiError(error);
						const retryAllowed = this.responseHeader(response, 'x-should-retry')?.toLowerCase() !== 'false';
						if (retryAllowed && retryCount < this.config.maxRetries && delay <= this.maxAutomaticWait - waitedMs) {
							return this.executeWithRetry<T>(url, options, retryCount + 1, waitedMs);
						}
					}
				} else if (this.isRetryable(response.status) && retryCount < this.config.maxRetries) {
					await this.delay(this.config.retryDelay * Math.pow(2, retryCount), options.signal ?? undefined);
					return this.executeWithRetry<T>(url, options, retryCount + 1);
				}

				throw this.createApiError(error);
			}

			// Parse response based on content type
			const contentType = Object.entries(response.headers).find(([key]) => key.toLowerCase() === 'content-type')?.[1];

			const responseData: unknown = contentType?.toLowerCase().includes('application/json')
				? response.json
				: response.text;

			return responseData as T;

		} catch (error) {
			// Handle network errors
			if (error instanceof Error) {
				// Check for user cancellation
				if (options.signal?.aborted) {
					throw new RequestCancelledError();
				}
				throw error;
			}
			throw new Error('Unknown error occurred');
		}
	}

	/**
	 * Parse error response
	 */
	private parseError(response: RequestUrlResponse): ApiErrorData {
		try {
			const data = response.json as ApiErrorResponseBody;
			const nestedError = data.error;
			const errorData: ApiErrorData = {
				status: response.status,
				message: nestedError?.message ?? data.message ?? `HTTP ${response.status} error`,
				details: nestedError ?? data
			};
			const code = nestedError?.code ?? data.code;
			if (code) {
				errorData.code = code;
			}
			return errorData;
		} catch (error) {
			this.logger.warn('Failed to parse API error response as JSON', error);
			const fallbackMessage = typeof response.text === 'string' && response.text.trim().length > 0
				? response.text
				: `HTTP ${response.status} error`;
			return {
				status: response.status,
				message: fallbackMessage
			};
		}
	}

	private isTemporaryRateLimit(error: ApiErrorData): boolean {
		if (error.status !== 429) {
			return false;
		}
		const details = error.details as { type?: unknown } | undefined;
		const code = error.code;
		const type = details?.type;
		// Quota, billing and unknown explicit error codes require user action.
		if (code && code !== 'rate_limit_exceeded' && code !== 'slow_down') {
			return false;
		}
		return type === undefined || type === null || type === 'rate_limit_exceeded'
			|| type === 'rate_limit_error' || type === 'requests' || type === 'tokens';
	}

	private responseHeader(response: RequestUrlResponse, name: string): string | undefined {
		return Object.entries(response.headers).find(([key]) => key.toLowerCase() === name)?.[1]?.trim();
	}

	private rateLimitDelay(response: RequestUrlResponse, retryCount: number): number {
		const milliseconds = this.responseHeader(response, 'retry-after-ms');
		const value = this.responseHeader(response, 'retry-after');
		const fallback = this.config.retryDelay * Math.pow(2, retryCount) + Math.random() * 250;
		if (milliseconds && Number.isFinite(Number(milliseconds)) && Number(milliseconds) >= 0) {
			return Math.max(fallback, Number(milliseconds));
		}
		if (!value) {
			return fallback;
		}
		const seconds = Number(value);
		const delay = Number.isFinite(seconds) && seconds >= 0 ? seconds * 1000 : Date.parse(value) - Date.now();
		return Number.isFinite(delay) ? Math.max(fallback, delay) : fallback;
	}

	/**
	 * Check if error is retryable
	 */
	private isRetryable(status: number): boolean {
		// Retry on server errors and rate limiting
		return status >= 500 || status === 429 || status === 408;
	}

	/**
	 * Create formatted API error
	 */
	private createApiError(error: ApiErrorData): ApiError {
		const message = `API Error ${error.status}: ${error.message}`;
		return new ApiError(message, error.status, error.code, error.details);
	}

	private waitForUpload(ms: number, signal?: AbortSignal): Promise<void> {
		if (signal?.aborted) {
			return Promise.reject(new RequestCancelledError());
		}
		return new Promise((resolve, reject) => {
			const timerWindow = this.getTimerWindow();
			const finish = (error?: Error): void => {
				ApiClient.uploadWaiters.delete(wake);
				timerWindow.clearTimeout(timer);
				signal?.removeEventListener('abort', abort);
				if (error) {
					reject(error);
				} else {
					resolve();
				}
			};
			const wake = (): void => finish();
			const abort = (): void => finish(new RequestCancelledError());
			const timer = timerWindow.setTimeout(() => finish(new ApiTimeoutError(this.config.timeout)), ms);
			signal?.addEventListener('abort', abort, { once: true });
			ApiClient.uploadWaiters.add(wake);
		});
	}

	private requestWithBoundary(
		requestParams: RequestUrlParam,
		upload: boolean,
		signal?: AbortSignal
	): Promise<RequestUrlResponse> {
		if (signal?.aborted) {
			return Promise.reject(new RequestCancelledError());
		}

		return new Promise<RequestUrlResponse>((resolve, reject) => {
			let settled = false;
			const timerWindow = this.getTimerWindow();
			const finish = (callback: () => void): void => {
				if (settled) {
					return;
				}
				settled = true;
				timerWindow.clearTimeout(timeoutId);
				signal?.removeEventListener('abort', abortHandler);
				callback();
			};
			const abortHandler = (): void => {
				finish(() => reject(new RequestCancelledError()));
			};
			const timeoutId = timerWindow.setTimeout(() => {
				finish(() => reject(new ApiTimeoutError(this.config.timeout)));
			}, this.config.timeout);
			signal?.addEventListener('abort', abortHandler, { once: true });

			// Local cancellation and timeout cannot stop requestUrl. Only the
			// transport settling frees capacity for another upload.
			if (upload) {
				ApiClient.activeUploads++;
			}
			const send = async (): Promise<void> => {
				try {
					const response = await requestUrl(requestParams);
					finish(() => resolve(response));
				} catch (error) {
					finish(() => reject(error instanceof Error ? error : new Error('Unknown request error')));
				} finally {
					if (upload) {
						ApiClient.activeUploads--;
						ApiClient.uploadWaiters.forEach(wake => wake());
					}
				}
			};
			void send();
		});
	}

	private delay(ms: number, signal?: AbortSignal): Promise<void> {
		if (signal?.aborted) {
			return Promise.reject(new RequestCancelledError());
		}
		return new Promise<void>((resolve, reject) => {
			const timerWindow = this.getTimerWindow();
			const abortHandler = (): void => {
				timerWindow.clearTimeout(timeoutId);
				reject(new RequestCancelledError());
			};
			const timeoutId = timerWindow.setTimeout(() => {
				signal?.removeEventListener('abort', abortHandler);
				resolve();
			}, ms);
			signal?.addEventListener('abort', abortHandler, { once: true });
		});
	}

	protected getTimerWindow(): Window {
		return activeWindow;
	}

	/**
	 * Test API connection
	 */
	abstract testConnection(): Promise<boolean>;
}
