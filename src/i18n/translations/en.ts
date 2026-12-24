/**
 * English translations
 */

import type { TranslationKeys } from '../locales';

const en: TranslationKeys = {
	// Plugin info
	plugin: {
		name: 'AI transcriber' // Not translated
	},

	// Settings
	settings: {
		title: 'AI transcriber settings',
		apiKey: {
			name: 'OpenAI API key',
			desc: 'Your OpenAI API key',
			placeholder: 'Enter your OpenAI API key',
			testButton: 'Test connection',
			testSuccess: 'Connection successful',
			testFailed: 'Connection failed. Please check your API key.',
			insecureWarning: 'Operating system encryption is unavailable. The API key was not saved.',
			migrated: 'API key has been automatically migrated to the new encryption format.'
		},
		model: {
			name: 'Default transcription model',
			desc: 'Choose the AI model for transcription',
			comparison: 'Model comparison:',
			gptTranscribe: 'GPT Transcribe',
			gptTranscribeDesc: 'Latest high-accuracy model (recommended)',
			gptTranscribeDefault: 'GPT Transcribe (recommended)',
			whisper: 'Whisper-1',
			whisperDesc: 'Use when timestamps are needed (until 2027-02-26)',
			gpt4o: 'GPT-4o transcribe',
			gpt4oDesc: 'Existing high-accuracy model',
			gpt4oMini: 'GPT-4o mini transcribe',
			gpt4oMiniDesc: 'Lowest-cost GPT transcription option',
			whisperNoTimestamp: 'Whisper-1 (no timestamps)',
			whisperWithTimestamp: 'Whisper-1 (with timestamps, until 2027-02-26)',
			gpt4oHigh: 'GPT-4o transcribe',
			gpt4oMiniCost: 'GPT-4o mini transcribe'
		},
		saveUploadData: {
			name: 'Reduce upload data',
			desc: 'GPT Transcribe (audio uploads only): For uncompressed PCM WAV or FLAC files up to about 12 minutes eligible for direct upload, convert to Opus only if it saves at least 50% and at least 5 MB. This setting does not recompress lossy audio.'
		},
		vadMode: {
			name: 'Silence detection (voice activity detection)',
			desc: 'Choose a silence detection mode for your needs.',
			options: {
				local: 'Local',
				disabled: 'Off'
			},
			descriptions: {
				local: 'May reduce costs for audio with long silences. Quiet voices and short utterances may be lost, reducing accuracy.',
				disabled: 'Accuracy first. Processes the full audio, including quiet voices and short utterances.'
			},
			missingWarning: "Using local voice activity detection requires a third-party module; download 'fvad.wasm' from the fvad-wasm repository, then click the choose file button to copy it into the plugin folder.",
			missingInlineNote: "Using local voice activity detection requires a third-party module; download 'fvad.wasm' from the fvad-wasm repository, then click the choose file button to copy it into the plugin folder.",
			installWasm: {
				name: 'Place fvad.wasm',
				desc: 'Select an existing fvad.wasm to automatically place it into the plugin folder',
				button: 'Choose file',
				success: 'Placed fvad.wasm successfully',
				invalidName: 'Please select fvad.wasm',
				invalidType: 'Not a valid WebAssembly file',
				writeError: 'Failed to place file: {error}'
			}
		},
		language: {
			name: 'Language',
			desc: 'Primary language for transcription',
			autoDetect: 'Auto-detect',
			useObsidianLang: 'Use Obsidian language',
			options: {
				ja: 'Japanese',
				en: 'English',
				zh: 'Chinese',
				ko: 'Korean'
			}
		},
		outputFormat: {
			name: 'Output format',
			desc: 'How to format the transcription output',
			callout: 'Callout block',
			quote: 'Quote block',
			plain: 'Plain text'
		},
		postProcessing: {
			name: 'Enable post-processing',
			desc: 'Uses AI to make the transcript easier to read. API charges apply separately from transcription.'
		},
		dictionaryCorrection: {
			name: 'Enable dictionary correction',
			desc: 'Definite corrections have no additional charge. Contextual corrections apply only when AI post-processing is on.'
		},
		outputFolder: {
			name: 'Output folder',
			desc: 'Folder to save transcription results (empty for vault root)',
			placeholder: 'E.g., transcriptions',
			select: 'Select folder'
		},
		advanced: {
			title: 'Advanced settings',
			chunkInfo: 'Chunk settings guide:',
				chunk180s: 'Recommended setting: 180 seconds (3 minutes), avoids timeouts',
				chunk300s: 'Default setting: 300 seconds (5 minutes), balanced performance',
				chunk600s: 'Maximum setting: 600 seconds (10 minutes), may cause timeouts',
			chunkNote: 'Note: smaller chunks are more reliable but may increase API calls'
		},
		progressUI: {
			title: 'Progress UI settings',
			statusBar: 'Show status bar',
			statusBarDesc: 'Display transcription progress in the status bar',
			autoOpen: 'Auto-open side panel',
			autoOpenDesc: 'Automatically open the side panel when transcription starts',
			maxHistory: 'Maximum history items',
			maxHistoryDesc: 'Number of transcription history items to keep (10-100)'
		},
		debug: {
			mode: 'Debug mode',
			modeDesc: 'Output detailed console logs (for developers)'
		},
		dictionary: {
			name: 'User dictionary',
			desc: 'Edit the dictionary to correct speech recognition errors',
			addButton: 'Add entry',
			deleteButton: 'Delete',
			from: 'From',
			to: 'To',
			enabled: 'Enabled',
			category: 'Category',
			priority: 'Priority',
			context: 'Context',
			definiteCorrections: 'Definite corrections',
			definiteCorrectionsDesc: 'Automatically replaces matching text. No API is used, so there is no additional charge.',
			contextualCorrections: 'AI contextual corrections',
			contextualCorrectionsDesc: 'Uses registered keywords and surrounding text only when AI post-processing is on. AI post-processing charges apply.',
			importExport: 'Import/export',
			importExportDesc: 'Import or export dictionary data in JSON format',
			import: 'Import',
			export: 'Export',
			importSuccess: 'Dictionary imported successfully',
			exportSuccess: 'Dictionary exported successfully',
			importError: 'Import error: ',
			noDataToExport: 'No data to export',
			exportError: 'Export failed',
			importConfirm: 'What would you like to do with existing dictionary data?',
			replace: 'Replace',
			merge: 'Merge',
			manageDictionary: 'Dictionary management',
			manageDictionaryDesc: 'Edit and manage user dictionary',
			openManager: 'Manage dictionary',
			title: 'User dictionary management',
			fromPlaceholder: 'From (comma-separated)',
			toPlaceholder: 'To',
				autoModeDesc: 'All language dictionaries are available in auto-detect mode. Definite corrections are automatic replacements; AI contextual corrections apply only when AI post-processing is on.',
				languageModeDesc: 'Only the {lang} dictionary is used. Definite corrections are automatic replacements; AI contextual corrections apply only when AI post-processing is on.',
			contextPlaceholder: 'Keywords (comma-separated)',
			limitReached: 'Dictionary limit reached ({limit} entries)',
			categories: {
				noun: 'Noun',
				person: 'Person',
				place: 'Place',
				org: 'Organization',
				proper: 'Proper noun',
				technical: 'Technical term',
				spoken: 'Spoken language',
				symbol: 'Symbol/unit'
			}
		},
		connection: {
			title: 'Connection test',
			name: 'Test API connection',
			desc: 'Verify your API key and connection',
			testButton: 'Test connection',
			testing: 'Testing...',
			successNotice: '{provider} connection successful ✅!',
			successButton: 'Connected ✅',
			failureNotice: '{provider} connection failed ❌. Check your API key.',
			failureButton: 'Failed ❌',
			errorNotice: 'Connection test failed ❌: {error}',
			errorButton: 'Error ❌',
			clearTitle: 'Clear API keys',
			clearDesc: 'Remove all stored API keys (useful for troubleshooting)',
			clearButton: 'Clear all keys',
			clearedNotice: 'API key cleared'
		}
	},

	// Provider names
		providers: {
			openai: 'OpenAI',
			gptTranscribe: 'GPT Transcribe',
		whisper: 'OpenAI whisper',
		whisperTs: 'OpenAI whisper (with timestamps)',
		gpt4o: 'GPT-4o transcribe',
		gpt4oMini: 'GPT-4o mini transcribe'
	},

	// Commands
	commands: {
		transcribeAudio: 'Transcribe audio file (API)',
		openPanel: 'Open transcription panel',
		contextMenu: 'Transcribe with AI'
	},

	// Ribbon
	ribbon: {
		tooltip: 'AI transcriber'
	},

	// Status bar
	statusBar: {
		processing: 'Transcribing',
		completed: 'Transcription completed',
		failed: 'Transcription failed',
		cancelled: 'Transcription cancelled',
		clickToOpen: 'Click to view details'
	},

	// Notices
	notices: {
		apiKeyNotConfigured: 'API key not configured. Please add your OpenAI API key in settings.',
		apiKeyMissing: 'API key not configured. Please add your OpenAI API key in settings.',
		transcriptionComplete: 'Transcription completed successfully',
		transcriptionFailed: 'Transcription failed. Please try again.',
		transcriptionCancelled: 'Transcription cancelled',
		noAudioFile: 'No audio file selected',
		processingFile: 'Processing file: {fileName}',
		vadInitError: 'Voice activity detection initialization error: fvad.wasm file not found. Please place it in the plugin folder.',
		vadDisabledFallback: 'Local voice activity detection module is unavailable. Continuing without silence removal.',
		vadProcessingError: 'Voice activity detection processing error: {error}',
		vadUnavailable: 'Voice activity detection is unavailable, proceeding without silence removal.',
		externalFileNotSupported: 'External file processing will be implemented in the next phase',
		postProcessingComplete: 'Post-processing completed: {model} was used',
		postProcessingSkipped: 'Skipped AI post-processing to preserve timestamps or missing sections.',
		postProcessingFailed: 'Post-processing failed. Using original transcription.',
		languageSet: 'Language set to: {language}',
		settingsSaved: 'Settings saved',
		largeFileWarning: 'Processing large file ({size} MB) may take time',
		unsupportedFormat: 'Unsupported audio format: {format}',
		legacyHistoryItem: 'Legacy history item - file path not recorded',
		backgroundProcessingStarted: 'Background transcription started. Check the status bar for progress.',
		backgroundProcessingError: 'Background processing error: {message}',
		partialTranscriptionComplete: 'Partial transcription completed: generated {count} characters (some errors).',
		transcriptionCompleteDetailed: 'Transcription completed: generated {count} characters{details}',
		postProcessingSuffix: ' (post-processing: {model})',
		transcriptionAppendedFallback: 'Transcription appended to the end of the file due to an insertion error.',
		transcriptionSavedToNewFile: 'Transcription saved to new file: {fileName}',
		transcriptionManualRecovery: 'Failed to save transcription. A recovery window shows the generated content.'
	},

	// Transcription Modal
	modal: {
		// Common modal buttons
		button: {
			ok: 'OK',
			cancel: 'Cancel'
		},
		audioFileSelection: {
			title: 'Select audio file',
			searchPlaceholder: 'Search by filename...',
			sortBy: 'Sort by:',
			sortByCreated: 'Date created',
			sortByModified: 'Date modified',
			sortByDate: 'Date modified',
			sortByName: 'Name',
			sortByPath: 'Path',
			fileName: 'File name',
			fileCreated: 'Date created',
			filePath: 'Path',
			noFiles: 'No audio files found',
			selectExternal: 'Select from outside vault',
			copying: 'Copying file...',
			externalFileNotice: 'When selecting files from outside the vault, they will be temporarily copied to a folder within the vault due to Obsidian restrictions.\nCopied files are deleted when processing ends. Leftovers after an interruption are deleted on the next startup.'
		},
		transcription: {
			title: 'AI transcriber',
			fileInfo: 'File information',
			modelLabel: 'Transcription AI model',
			fileSize: 'Size: {size}',
			fileType: 'File type: {type}',
			audioFile: 'Audio file',
			videoFile: 'Video file',
			extractingAudio: 'Extracting audio from video',
			largeFileWarning: 'Processing large file ({size} MB) may take time',
			costEstimate: 'Estimated cost',
			costNote: 'Actual cost may vary based on processing',
			costDetails: 'Model: {model} • Rate: {rate}',
			additionalProcessingCostNote: 'This amount covers transcription only. AI post-processing uses additional API requests and may exceed the estimate.',
			timeRange: 'Time range',
			selectTimeRange: 'Select specific time range (optional)',
			startTime: 'Start',
			endTime: 'End',
			duration: 'Duration: {duration}',
			timestampsNoEditing: 'Unavailable with timestamps',
			metaInfoButton: 'Confirm for this file',
			metaInfoButtonFilled: 'Confirmed for this file',
			processingOptions: {
				title: 'Processing options',
				enablePostProcessing: 'Enable AI post-processing',
				enablePostProcessingDesc: 'Confirm for each file to send the transcript to OpenAI for an additional fee.',
				enableDictionaryCorrection: 'Apply user dictionary',
				enableDictionaryCorrectionDesc: 'Definite corrections use no API and have no additional charge. Contextual corrections apply only with AI post-processing, and its charges apply.',
				dictionaryFixedOnlyDesc: 'Only definite corrections are active. There is no additional charge. Turn on AI post-processing to use contextual corrections.',
				outputFolder: 'Output folder',
				relatedInfo: 'Related information'
			},
			startButton: 'Start transcription',
			cancelButton: 'Cancel',
			processing: 'Processing',
			preparingAudio: 'Preparing audio',
			transcribing: 'Transcribing',
			postProcessing: 'Post-processing with AI',
			postProcessingCompleted: 'Post-processing completed',
			savingResults: 'Saving results',
			completed: 'Completed',
			partialResult: 'Partial transcription result',
			partialSummary: '{processed}/{total} chunks processed.',
			partialCancelled: 'Transcription cancelled. Completed {processed} out of {total} chunks.',
			partialError: 'Partial transcription due to error: {error}. Completed {processed} out of {total} chunks.',
			partialNoChunks: 'Transcription was cancelled before any chunks were processed.',
			partialFailedChunks: 'Some chunks ({chunks}) failed.',
			chunkFailure: 'Chunk {index} failed: {error}',
			chunkFailureSummary: 'Chunk {id}: {error}',
			audioUploadSize: 'Audio upload ≈ {size}',
			costEstimateSummary: 'Approximately {minutes} minutes @ {rate}/min',
			manualRecoveryTitle: 'Recover transcription',
			manualRecoveryDescription: 'The plugin could not save the generated note. Use the text below to restore the transcription manually.',
			manualRecoveryTarget: 'Target file: {path}',
			manualRecoveryError: 'Save error: {error}',
			manualRecoverySelectText: 'Select text'
		},
		postProcessing: {
			titlePre: 'Pre-transcription related information',
			titlePost: 'Post-transcription processing',
			transcriptionPreview: 'Transcription preview',
			relatedInfo: 'Related information',
			metaInfoPlaceholder: 'Examples: speaker names, topics (artificial intelligence, machine learning), technical terms (neural networks, deep learning), context (meeting, interview), or any other information related to the audio content',
			confirmProcessing: 'Confirm AI post-processing',
			metaInfoDescription: 'Related information is optional. Confirm to send the text and any information you enter to OpenAI after transcription. Additional charges apply.',
			emptyInputError: 'Please enter related information.',
			templateOnlyError: 'Please enter actual information based on the template examples.',
			options: 'Options',
			enablePostProcessing: 'Use related information for post-processing',
			processButton: 'Process',
			cancelButton: 'Cancel',
			processing: 'Processing'
		}
	},

	// Errors
	errors: {
		general: 'An error occurred',
		audioLoad: 'Failed to load audio file',
		audioProcess: 'Failed to process audio',
		apiError: 'API error: {error}',
		networkError: 'Network error. Please check your connection.',
		timeout: 'Request timed out',
		cancelled: 'Operation cancelled',
		invalidResponse: 'Invalid response from server',
		vadInitFailed: 'VAD initialization failed: {error}',
		vadProcessFailed: 'VAD processing failed: {error}',
		apiKeyMissing: 'API key is missing',
		invalidApiKeyFormat: 'Invalid API key format. Key should start with "sk-"',
		invalidApiKey: 'Invalid API key',
		rateLimitExceeded: 'Rate limit exceeded. Please try again later',
		apiUnavailable: 'OpenAI API is temporarily unavailable',
		apiConnectionFailed: 'API connection failed (Status: {status})',
		chunkingFailed: 'Audio chunking failed',
		mergingFailed: 'Failed to merge transcription chunks',
		saveFailed: 'Failed to save transcription',
		createFileFailed: 'Failed to create transcription file: {error}',
		validationFailed: 'Validation failed: {details}',
		transcriptionCancelledByUser: 'Transcription cancelled by user',
		unsupportedAudioFormat: 'Unsupported audio format: {extension}. Supported formats: {formats}',
		audioValidationFailed: 'Audio validation failed: {error}',
		noTranscriptionResults: 'No transcription results obtained',
		costEstimateUnavailable: 'Unable to estimate cost',
		settingsLoad: 'Failed to load settings',
		settingsSave: 'Failed to save settings',
		fileNotFound: 'Transcription file not found',
		// Error Handler specific
		titles: {
			apiKeyCheck: 'API key check',
			apiUsageLimit: 'API usage limit',
			apiConnection: 'API connection',
			fileError: 'File error',
			fileAccessError: 'File access error',
			fileLoadError: 'File load error',
			networkError: 'Network error',
			audioProcessError: 'Audio processing error',
			fileSizeError: 'File size error',
			unexpectedError: 'Unexpected error'
		},
		messages: {
			apiKeyRecheck: 'Please check your API key again.',
			apiUsageLimitReached: 'API usage limit reached. Please wait before retrying.',
			apiConnectionIssue: 'There seems to be a connection issue. Please check your API key.',
			apiConnectionFailedDetailed: 'API connection failed. Please check your API key and internet connection.',
			fileNotFound: 'Audio file not found. Please check if the file has been moved or deleted.',
			fileAccessDenied: 'Cannot access the file. Please check file permissions.',
			fileLoadFailed: 'Failed to load audio file. Please check the file format (mp3, wav, m4a, etc.).',
			networkConnectionIssue: 'Please check your internet connection and retry when stable.',
			multipleAudioTracks: 'This file has multiple audio tracks. Select and extract one audio track before transcribing.',
			mediaWorkBudgetExceeded: 'This file exceeds the processing limit. Split the audio into shorter files and try again.',
			audioProcessFailed: 'Audio file processing failed. Please check if the file is corrupted or in a supported format.',
			fileSizeExceeded: 'File size exceeds the limit (128 MiB max).',
			diskSpaceLow: 'Insufficient available space (remaining: {available}GB).',
			unexpectedErrorOccurred: 'An error occurred during processing. Please wait and try again.',
			noAudioTrack: 'The video file does not contain an audio track.',
			unsupportedVideoCodec: 'Unsupported video codec. Please convert to a different format.',
			noTranscriptionText: 'No transcription text was generated. Please check audio quality and try again.',
			invalidTimeRange: 'Start time must be earlier than end time.',
			endTimeExceedsDuration: 'End time ({end}) exceeds audio duration ({duration}).',
			unableToOpenFile: 'Unable to open the created file.',
			fileInsertionFailed: 'File insertion failed. The recovery window shows the transcription text.'
		},
		recoveryActions: {
			openSettings: 'Open settings',
			connectionTest: 'Connection test',
			checkSupportedFormats: 'Check supported formats',
			retry: 'Retry',
			tryOtherFormat: 'Try other format',
			checkSizeLimit: 'Check size limit',
			enableDebugMode: 'Enable debug mode'
		},
		notices: {
			settingsCheck: 'Please check your API key in settings',
			settingsConnectionTest: 'Please try the test connection button in settings.',
			supportedFormats: 'Supported formats include audio (mp3, wav, m4a, flac, aac, ogg, wma standard) and video (mp4, m4v, mov, avi, mkv, webm).',
			networkRetry: 'Please check network connection and try again',
			formatConversion: 'Please convert to wav or mp3 format and try again.',
			sizeLimit: 'OpenAI transcription uploads are limited to 25 megabytes per file. Larger media is processed in smaller chunks.',
			debugModeEnable: 'Enable debug mode in settings to view detailed logs'
		}
	},

	// Units
	units: {
		seconds: 'Seconds',
		minutes: 'Minutes',
		hours: 'Hours',
		mb: 'MB',
		gb: 'GB'
	},

	// Audio Range Selection
	audioRange: {
		title: 'Audio range selection',
		description: 'Select specific time range to reduce hallucinations and processing time',
		audioDuration: 'Audio duration',
		enableSelection: 'Enable time range selection',
		startTime: 'Start',
		endTime: 'End'
	},

	// Common
	common: {
		noHistory: 'No transcription history',
		noActiveTask: 'No active transcription tasks',
		loading: 'Loading',
		idle: 'Idle',
		processing: 'Processing',
		completed: 'Completed',
		partial: 'Partial',
		failed: 'Failed',
		cancelled: 'Cancelled',
		retry: 'Retry',
		close: 'Close',
		save: 'Save',
		cancel: 'Cancel',
		delete: 'Delete',
		confirm: 'Confirm',
		yes: 'Yes',
		no: 'No',
		ok: 'OK',
		error: 'Error',
		warning: 'Warning',
		info: 'Info',
		success: 'Success',
		history: 'Transcription history',
		progressStatus: 'Progress status',
		elapsedTime: 'Elapsed time',
		searchForFile: 'Search for file with transcription timestamp "{timestamp}"?',
		search: 'Search',
		manualSearchRequired: 'Not found automatically. Please search manually.',
		multipleAudioFilesFound: 'Multiple audio files found',
		historyUpdated: 'History updated',
		selectFile: 'Select file',
		multipleFilesFound: 'Multiple files found. Please select:',
		fileSize: {
			zero: 'Zero bytes',
			units: {
				bytes: 'Bytes',
				kb: 'KB',
				mb: 'MB',
				gb: 'GB'
			}
		}
	},

	// Support section
	support: {
		message: 'If this plugin adds value for you and you would like to help support continued development, please use the buttons below:',
		imageAlt: 'Support AI transcriber via the buy me a coffee link.'
	}

};

export default en;
