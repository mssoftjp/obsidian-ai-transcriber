import {
	buildPostProcessingMetaRequest,
	buildPostProcessingRequest,
	POST_PROCESSING_CONFIG
} from '../../../src/config/openai/PostProcessingConfig';

describe('PostProcessingConfig', () => {
	it('uses Responses with the configured processing limits', () => {
		expect(POST_PROCESSING_CONFIG.endpoint).toBe('/v1/responses');
		expect(POST_PROCESSING_CONFIG.model).toBe('gpt-6.1-terra');
		expect(POST_PROCESSING_CONFIG.limitations.maxInputTokens).toBe(272000);
		expect(POST_PROCESSING_CONFIG.limitations.maxOutputTokens).toBe(128000);
	});

	it('uses reasoning-model parameters for full-text processing', () => {
		const request = buildPostProcessingRequest('校正対象の文字起こしです。', '', [], 'ja');

		expect(request).toMatchObject({
			model: 'gpt-6.1-terra',
			store: false,
			reasoning: { effort: 'low' }
		});
		expect(request.max_output_tokens).toBeGreaterThan(8192);
		expect(request).not.toHaveProperty('messages');
		expect(request).not.toHaveProperty('max_completion_tokens');
		expect(request).not.toHaveProperty('temperature');
		expect(request).not.toHaveProperty('top_p');
	});

	it.each([['ja', '今日は良い天気です。'], ['zh', '今天是晴天。']])('budgets auto output for long %s segments', (language, sentence) => {
		const text = sentence.repeat(1500);
		const auto = buildPostProcessingRequest(text, '', [], 'auto');
		expect(auto.instructions).toContain('multilingual');
		expect(auto.max_output_tokens).toBeGreaterThanOrEqual(buildPostProcessingRequest(text, '', [], language).max_output_tokens);
	});

	it('uses reasoning-model parameters for metadata reduction', () => {
		const request = buildPostProcessingMetaRequest('話者: A', 'ja');

		expect(request).toMatchObject({
			model: 'gpt-6.1-terra',
			max_output_tokens: 2548,
			store: false,
			reasoning: { effort: 'low' },
			text: { format: { type: 'json_object' } }
		});
		expect(request).not.toHaveProperty('messages');
		expect(request).not.toHaveProperty('max_completion_tokens');
	});

	it('adds contextual dictionary guidance to the existing post-processing request', () => {
		const request = buildPostProcessingRequest(
			'こーでっくすを使います。',
			'',
			[],
			'ja',
			'文脈補正候補:\n- こーでっくす → Codex'
		);

		expect(request.input).toContain('文脈補正候補');
		expect(request.input).toContain('こーでっくす → Codex');
	});

	it('omits the contextual dictionary section when no guidance is relevant', () => {
		const request = buildPostProcessingRequest('通常の本文です。', '', [], 'ja', '');

		expect(request.input).not.toContain('文脈補正候補');
	});
});
