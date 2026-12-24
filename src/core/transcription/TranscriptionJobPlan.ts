import { FileTypeUtils } from '../../config/constants';
import { getModelConfig } from '../../config/ModelProcessingConfig';
import { GPT4O_TRANSCRIBE_CONFIG } from '../../config/openai/GPT4oTranscribeConfig';
import { getTranscriptionModelProfile } from '../../config/TranscriptionModelProfiles';
import { fitsSingleLocalUpload, UPLOAD_LIMIT_BYTES } from '../audio/UploadPolicy';
import { chunkStride } from '../chunking/chunkStride';

import type { VADMode } from '../../ApiSettings';

const LEGACY_DIRECT_UPLOAD_EXTENSIONS = new Set(['mp3', 'mp4', 'mpeg', 'mpga', 'm4a', 'wav', 'webm']);

export interface UploadSourceInfo {
	fileSizeBytes: number;
	extension: string;
	audioOnly?: boolean;
}

export interface TranscriptionJobPlanInput extends UploadSourceInfo {
	model: string;
	vadMode: VADMode;
	startTime?: number;
	endTime?: number;
}

export interface TranscriptionJobPlan {
	mode: 'direct' | 'client';
	/** Maximum concurrent file-transcription requests; Whisper batching is planned by its strategy. */
	concurrency: number;
}

/** Actual local split positions may shift with voice activity or silence removal. */
export function estimateUploadMinutes(input: TranscriptionJobPlanInput, durationSeconds: number): number {
	if (createTranscriptionJobPlan(input).mode === 'direct' || fitsSingleLocalUpload(input.model, durationSeconds)) {
		return durationSeconds / 60;
	}
	const { chunkDurationSeconds, vadChunking } = getModelConfig(input.model);
	const overlap = vadChunking.overlapDurationSeconds;
	const stride = chunkStride(chunkDurationSeconds, overlap);
	const boundaries = Math.max(0, Math.ceil((durationSeconds - chunkDurationSeconds) / stride));
	return (durationSeconds + boundaries * overlap) / 60;
}

export function canFallBackToOriginalDirectUpload(
	input: TranscriptionJobPlanInput
): boolean {
	const profile = getTranscriptionModelProfile(input.model);
	const extension = input.extension.toLowerCase();
	const hasTimeRange = input.startTime !== undefined || input.endTime !== undefined;
	return profile.capabilities.originalDirectUpload
		&& !hasTimeRange
		&& input.fileSizeBytes > 0
		&& input.fileSizeBytes <= UPLOAD_LIMIT_BYTES
		&& input.audioOnly !== false
		&& (!FileTypeUtils.isVideoFile(extension) || input.audioOnly === true)
		&& (profile.id === 'gpt-transcribe'
			? GPT4O_TRANSCRIBE_CONFIG.limitations.supportedFormats.includes(extension)
			: LEGACY_DIRECT_UPLOAD_EXTENSIONS.has(extension));
}

export function createTranscriptionJobPlan(input: TranscriptionJobPlanInput): TranscriptionJobPlan {
	const canUploadDirectly = input.vadMode === 'disabled'
		&& canFallBackToOriginalDirectUpload(input);

	if (canUploadDirectly) {
		return { mode: 'direct', concurrency: 1 };
	}

	const usesFileWorkflow = getTranscriptionModelProfile(input.model).workflow === 'openai-file';
	return {
		mode: 'client',
		concurrency: usesFileWorkflow ? getModelConfig(input.model).maxConcurrentChunks : 1
	};
}
