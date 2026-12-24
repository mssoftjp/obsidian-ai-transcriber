interface JobPlanInput {
	model: string;
	vadMode: 'local' | 'disabled';
	fileSizeBytes: number;
	extension: string;
	startTime?: number;
	endTime?: number;
}

interface JobPlan {
	mode: 'direct' | 'client';
	concurrency: number;
}

type CreateJobPlan = (input: JobPlanInput) => JobPlan;
type CanFallBackToOriginalDirectUpload = (input: JobPlanInput) => boolean;

function loadPlanner(): {
	createPlan: CreateJobPlan;
	canFallBack: CanFallBackToOriginalDirectUpload;
} | null {
	try {
		const module = jest.requireActual('../../../src/core/transcription/TranscriptionJobPlan') as {
			createTranscriptionJobPlan?: CreateJobPlan;
			canFallBackToOriginalDirectUpload?: CanFallBackToOriginalDirectUpload;
		};
		if (!module.createTranscriptionJobPlan || !module.canFallBackToOriginalDirectUpload) {
			return null;
		}
		return {
			createPlan: module.createTranscriptionJobPlan,
			canFallBack: module.canFallBackToOriginalDirectUpload
		};
	} catch {
		return null;
	}
}

const baseInput: JobPlanInput = {
	model: 'gpt-4o-transcribe',
	vadMode: 'disabled',
	fileSizeBytes: 10 * 1024 * 1024,
	extension: 'mp3'
};

describe('createTranscriptionJobPlan', () => {
	it.each(['flac', 'OGG'])('permits direct GPT Transcribe %s uploads only for whole files', extension => {
		const input = { ...baseInput, model: 'gpt-transcribe', extension };
		const planner = loadPlanner();
		expect(planner?.createPlan(input).mode).toBe('direct');
		expect(planner?.canFallBack(input)).toBe(true);
		expect(planner?.createPlan({ ...input, vadMode: 'local' }).mode).toBe('client');
		expect(planner?.canFallBack({ ...input, startTime: 1 })).toBe(false);
	});

	it.each([[25_000_000, 'direct'], [25_000_001, 'client']] as const)(
		'uses the file guide boundary at %i bytes', (fileSizeBytes, mode) => {
			const input = { ...baseInput, model: 'gpt-transcribe', fileSizeBytes };
			expect(loadPlanner()?.createPlan(input).mode).toBe(mode);
			expect(loadPlanner()?.canFallBack(input)).toBe(mode === 'direct');
		}
	);

	it('uses direct upload for an eligible GPT Transcribe file', () => {
		const planner = loadPlanner();
		expect(planner).not.toBeNull();
		if (!planner) {
			return;
		}

		expect(planner.createPlan({
			...baseInput,
			model: 'gpt-transcribe'
		})).toEqual({
			mode: 'direct',
			concurrency: 1
		});
	});

	it('uses direct upload without server chunking for an in-limit GPT-4o file without trimming', () => {
		const planner = loadPlanner();
		expect(planner).not.toBeNull();
		if (!planner) {
			return;
		}

		expect(planner.createPlan(baseInput)).toEqual({
			mode: 'direct',
			concurrency: 1
		});
	});

	it.each([
		{ ...baseInput, vadMode: 'local' as const },
		{ ...baseInput, startTime: 30 },
		{ ...baseInput, fileSizeBytes: 26 * 1024 * 1024 },
		{ ...baseInput, model: 'whisper-1' },
		{ ...baseInput, extension: 'flac' }
	])('uses client processing without server chunking when direct upload is not safe', (input) => {
		const planner = loadPlanner();
		expect(planner).not.toBeNull();
		if (!planner) {
			return;
		}

		expect(planner.createPlan(input)).toEqual({
			mode: 'client',
			concurrency: 1
		});
	});

	it.each([
		['gpt-transcribe', 2],
		['gpt-4o-transcribe', 1],
		['gpt-4o-mini-transcribe', 1],
		['whisper-1-ts', 1]
	])('plans client concurrency for %s as %i', (model, concurrency) => {
		expect(loadPlanner()?.createPlan({ ...baseInput, model, vadMode: 'local' })).toEqual({
			mode: 'client',
			concurrency
		});
	});

	it('fails closed for an unknown model', () => {
		const planner = loadPlanner();
		expect(planner).not.toBeNull();
		if (!planner) {
			return;
		}

		expect(() => planner.createPlan({
			...baseInput,
			model: 'unknown-model'
		})).toThrow(/Unknown model/);
	});

	it('keeps WMA on the client path because OpenAI does not accept it directly', () => {
		const planner = loadPlanner();
		expect(planner).not.toBeNull();
		if (!planner) {
			return;
		}

		expect(planner.createPlan({ ...baseInput, extension: 'wma' })).toEqual({
			mode: 'client',
			concurrency: 1
		});
		expect(planner.canFallBack({ ...baseInput, extension: 'wma' })).toBe(false);
	});

	it('permits a pre-request M4A fallback that skips failed local preprocessing', () => {
		const planner = loadPlanner();
		expect(planner).not.toBeNull();
		if (!planner) {
			return;
		}

		expect(planner.canFallBack({
			...baseInput,
			extension: 'm4a',
			vadMode: 'local'
		})).toBe(true);
		expect(planner.canFallBack({
			...baseInput,
			extension: 'm4a',
			vadMode: 'local',
			startTime: 10
		})).toBe(false);
	});
});
