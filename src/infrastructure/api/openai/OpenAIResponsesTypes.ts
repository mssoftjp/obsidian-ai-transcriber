export interface ResponsesRequest extends Record<string, unknown> {
	model: string;
	instructions: string;
	input: string;
	store: false;
	reasoning: { effort: 'low' };
	max_output_tokens: number;
	text?: { format: { type: 'json_object' } };
}

export interface ResponsesResult {
	status: string;
	error?: unknown;
	incomplete_details?: unknown;
	output: Array<{
		type: string;
		role?: string;
		phase?: string | null;
		status?: string;
		content?: Array<{ type: string; text?: string }>;
	}>;
	usage?: { total_tokens?: number };
}
