import { UI_CONSTANTS } from '../../config/constants';

export interface TranscriptionTask {
	id: string;
	inputFileName: string;
	inputFilePath: string;
	outputFileName?: string;
	outputFilePath?: string;
	startTime: number;
	endTime?: number;
	totalChunks: number;
	completedChunks: number;
	status: 'idle' | 'processing' | 'completed' | 'error' | 'partial' | 'cancelled';
	result?: string;
	characterCount?: number;
	error?: string;
	provider?: string;
	estimatedCost?: number;
	unifiedPercentage?: number;
	transcriptionTimestamp?: string; // Used to locate older notes without an output path.
	preview?: string;
}

export function historyPreview(text: string): string {
	const limit = UI_CONSTANTS.PREVIEW_LENGTH;
	const clean = text.replace(/\r\n?|[\n\u2028\u2029]/g, ' ').trim();
	// Count Unicode code points without copying an entire long transcript into an array.
	const prefix = Array.from(clean.slice(0, limit * 2 + 1));
	return prefix.length > limit ? prefix.slice(0, limit).join('') + '...' : clean;
}

export function historyItem({ result: _result, preview, ...metadata }: TranscriptionTask): Omit<TranscriptionTask, 'result'> {
	return typeof preview === 'string' ? { ...metadata, preview: historyPreview(preview) } : metadata;
}
