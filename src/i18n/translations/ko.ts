/**
 * Korean translations
 */

import type { TranslationKeys } from '../locales';

const ko: TranslationKeys = {
	// Plugin info
	plugin: {
		name: 'AI Transcriber' // Not translated
	},

	// Settings
	settings: {
		title: 'AI Transcriber 설정',
		apiKey: {
			name: 'OpenAI API 키',
			desc: 'OpenAI API 키를 입력하세요',
			placeholder: 'OpenAI API 키 입력',
			testButton: '연결 테스트',
			testSuccess: '연결 성공',
			testFailed: '연결 실패. API 키를 확인하세요.',
			insecureWarning: '운영 체제 암호화를 사용할 수 없어 API 키를 저장하지 않았습니다.',
			migrated: 'API 키가 새로운 암호화 형식으로 자동 마이그레이션되었습니다.'
		},
		model: {
			name: '기본 전사 모델',
			desc: '전사에 사용할 AI 모델 선택',
			comparison: '모델 비교:',
			gptTranscribe: 'GPT Transcribe',
			gptTranscribeDesc: '최신 고정확도 모델(권장)',
			gptTranscribeDefault: 'GPT Transcribe(권장)',
			whisper: 'Whisper-1',
			whisperDesc: '타임스탬프가 필요할 때 사용(2027년 2월 26일 종료)',
			gpt4o: 'GPT-4o Transcribe',
			gpt4oDesc: '기존 고정확도 모델',
			gpt4oMini: 'GPT-4o Mini Transcribe',
			gpt4oMiniDesc: '가장 저렴한 GPT 전사 옵션',
			whisperNoTimestamp: 'Whisper-1 (타임스탬프 없음)',
			whisperWithTimestamp: 'Whisper-1(타임스탬프 있음, 2027년 2월 26일 종료)',
			gpt4oHigh: 'GPT-4o Transcribe',
			gpt4oMiniCost: 'GPT-4o Mini Transcribe'
		},
		saveUploadData: {
			name: '업로드 데이터 절약',
			desc: 'GPT Transcribe로 오디오를 보낼 때만 업로드 용량을 50% 이상이면서 5 MB 이상 줄일 수 있는 경우, 그대로 전송 가능한 약 12분 이내의 비압축 PCM WAV 또는 FLAC 파일을 Opus로 변환합니다. 이 설정은 이미 손실 압축된 오디오를 다시 압축하지 않습니다.'
		},
		vadMode: {
			name: '무음 감지(VAD) 방식',
			desc: '용도에 맞는 무음 감지 방식을 선택합니다.',
			options: {
				local: '로컬',
				disabled: '처리 안 함'
			},
			descriptions: {
				local: '무음이 많은 오디오는 비용을 줄일 수 있습니다. 작은 목소리와 짧은 발화가 누락되어 정확도가 낮아질 수 있습니다.',
				disabled: '정확도 우선. 작은 목소리와 짧은 발화를 포함한 전체 오디오를 처리합니다.'
			},
			missingWarning: "로컬 VAD 사용에는 서드파티 모듈이 필요합니다. fvad-wasm 저장소에서 'fvad.wasm'을 다운로드한 뒤, '파일 선택' 버튼을 눌러 플러그인 폴더로 복사하세요.",
			missingInlineNote: "로컬 VAD 사용에는 서드파티 모듈이 필요합니다. fvad-wasm 저장소에서 'fvad.wasm'을 다운로드한 뒤, '파일 선택' 버튼을 눌러 플러그인 폴더로 복사하세요.",
			installWasm: {
				name: 'fvad.wasm 배치',
				desc: '준비한 fvad.wasm 파일을 선택하면 플러그인 폴더에 자동 배치합니다',
				button: '파일 선택',
				success: 'fvad.wasm 배치 완료',
				invalidName: 'fvad.wasm 파일을 선택하세요',
				invalidType: '올바른 WASM 파일이 아닙니다',
				writeError: '배치에 실패했습니다: {error}'
			}
		},
		language: {
			name: '언어',
			desc: '전사의 기본 언어',
			autoDetect: '자동 감지',
			useObsidianLang: 'Obsidian 언어 사용',
			options: {
				ja: '일본어',
				en: '영어',
				zh: '중국어',
				ko: '한국어'
			}
		},
		outputFormat: {
			name: '출력 형식',
			desc: '전사 출력 형식 설정',
			callout: '콜아웃 블록',
			quote: '인용 블록',
			plain: '일반 텍스트'
		},
		postProcessing: {
			name: '후처리 활성화',
			desc: 'AI로 전사문을 읽기 쉽게 다듬습니다. 전사 비용과 별도로 API 요금이 적용됩니다.'
		},
		dictionaryCorrection: {
			name: '사전 교정 활성화',
			desc: '고정 보정은 추가 요금이 없습니다. 문맥 보정은 AI 후처리가 켜진 경우에만 적용됩니다.'
		},
		outputFolder: {
			name: '출력 폴더',
			desc: '전사 결과를 저장할 폴더 (비워두면 vault 루트)',
			placeholder: '예: Transcriptions',
			select: '폴더 선택'
		},
		advanced: {
			title: '고급 설정',
			chunkInfo: '청크 설정 가이드:',
			chunk180s: '180초 (3분): 권장 - 타임아웃 회피',
			chunk300s: '300초 (5분): 기본값 - 균형 잡힌 성능',
			chunk600s: '600초 (10분): 최대 - 타임아웃 가능성 있음',
			chunkNote: '주의: 작은 청크가 더 안정적이지만 API 호출이 증가할 수 있습니다'
		},
		progressUI: {
			title: '진행 상황 UI 설정',
			statusBar: '상태 표시줄 표시',
			statusBarDesc: '상태 표시줄에 전사 진행 상황을 표시합니다',
			autoOpen: '사이드 패널 자동 열기',
			autoOpenDesc: '전사 시작 시 사이드 패널을 자동으로 엽니다',
			maxHistory: '최대 기록 항목 수',
			maxHistoryDesc: '보관할 전사 기록 항목 수 (10-100)'
		},
		debug: {
			mode: '디버그 모드',
			modeDesc: '상세한 콘솔 로그를 출력합니다 (개발자용)'
		},
		dictionary: {
			name: '사용자 사전',
			desc: '음성 인식 오류를 수정하기 위한 사전을 편집할 수 있습니다',
			addButton: '+ 추가',
			deleteButton: '삭제',
			from: '변환원',
			to: '변환후',
			enabled: '활성화',
			category: '카테고리',
			priority: '우선순위',
			context: '컨텍스트',
			definiteCorrections: '고정 보정',
			definiteCorrectionsDesc: '일치하는 표기를 자동으로 바꿉니다. API를 사용하지 않아 추가 요금이 없습니다.',
			contextualCorrections: 'AI 문맥 보정',
			contextualCorrectionsDesc: 'AI 후처리가 켜진 경우에만 등록한 키워드와 주변 문맥을 사용해 보정합니다. AI 후처리 요금이 적용됩니다.',
			importExport: '가져오기/내보내기',
			importExportDesc: '사전 데이터를 JSON 형식으로 가져오기/내보내기 할 수 있습니다',
			import: '가져오기',
			export: '내보내기',
			importSuccess: '사전을 가져왔습니다',
			exportSuccess: '사전을 내보냈습니다',
			importError: '가져오기 오류: ',
			noDataToExport: '내보낼 데이터가 없습니다',
			exportError: '내보내기에 실패했습니다',
			importConfirm: '기존 사전 데이터를 어떻게 하시겠습니까?',
			replace: '바꾸기',
			merge: '통합',
			manageDictionary: '사전 관리',
			manageDictionaryDesc: '사용자 사전을 편집하고 관리합니다',
			openManager: '사전 관리',
			title: '사용자 사전 관리',
			fromPlaceholder: '변환원 (쉼표로 구분)',
			toPlaceholder: '변환후',
			autoModeDesc: '자동 감지 모드에서는 모든 언어 사전을 사용할 수 있습니다. 고정 보정은 자동 치환되며, AI 문맥 보정은 AI 후처리가 켜진 경우에만 적용됩니다.',
			languageModeDesc: '{lang} 사전만 사용합니다. 고정 보정은 자동 치환되며, AI 문맥 보정은 AI 후처리가 켜진 경우에만 적용됩니다.',
			contextPlaceholder: '키워드 (쉼표로 구분)',
			limitReached: '사전 항목 수가 제한({limit}개)에 도달했습니다',
			categories: {
				noun: '명사',
				person: '인물',
				place: '장소',
				org: '조직',
				proper: '고유명사',
				technical: '기술 용어',
				spoken: '구어체',
				symbol: '기호/단위'
			}
		},
		connection: {
			title: '연결 테스트',
			name: 'API 연결 테스트',
			desc: 'API 키와 연결 상태를 확인합니다',
			testButton: '연결 테스트',
			testing: '테스트 중...',
			successNotice: '✅ {provider} 연결에 성공했습니다!',
			successButton: '✅ 연결됨',
			failureNotice: '❌ {provider} 연결에 실패했습니다. API 키를 확인하세요.',
			failureButton: '❌ 실패',
			errorNotice: '❌ 연결 테스트 실패: {error}',
			errorButton: '❌ 오류',
			clearTitle: 'API 키 지우기',
			clearDesc: '저장된 모든 API 키를 삭제합니다 (문제 해결용)',
			clearButton: '모든 키 삭제',
			clearedNotice: 'API 키를 삭제했습니다'
		}
	},

	// 공급자 이름
	providers: {
		openai: 'OpenAI',
		gptTranscribe: 'GPT Transcribe',
		whisper: 'OpenAI Whisper',
		whisperTs: 'OpenAI Whisper (타임스탬프 포함)',
		gpt4o: 'GPT-4o Transcribe',
		gpt4oMini: 'GPT-4o Mini Transcribe'
	},

	// Commands
	commands: {
		transcribeAudio: '오디오 파일 전사 (API)',
		openPanel: '전사 패널 열기',
		contextMenu: 'AI로 전사'
	},

	// Ribbon
	ribbon: {
		tooltip: 'AI 전사'
	},

	// Status bar
	statusBar: {
		processing: '전사 중',
		completed: '전사 완료',
		failed: '전사 실패',
		cancelled: '전사 취소됨',
		clickToOpen: '클릭하여 상세 정보 보기'
	},

	// Notices
	notices: {
		apiKeyNotConfigured: 'API 키가 설정되지 않았습니다. 설정에서 OpenAI API 키를 추가하세요.',
		apiKeyMissing: 'API 키가 설정되지 않았습니다. 설정에서 OpenAI API 키를 추가하세요.',
		transcriptionComplete: '전사가 성공적으로 완료되었습니다',
		transcriptionFailed: '전사가 실패했습니다. 다시 시도해주세요.',
		transcriptionCancelled: '전사가 취소되었습니다',
		noAudioFile: '선택된 오디오 파일이 없습니다',
		processingFile: '파일 처리 중: {fileName}',
		vadInitError: 'VAD 초기화 오류: fvad.wasm 파일을 찾을 수 없습니다. 플러그인 폴더에 배치해주세요.',
		vadDisabledFallback: '로컬 VAD 모듈을 사용할 수 없어 무음을 제거하지 않고 계속 처리합니다.',
		vadProcessingError: 'VAD 처리 오류: {error}',
		vadUnavailable: 'VAD를 사용할 수 없어 무음 제거 없이 진행합니다.',
		externalFileNotSupported: '외부 파일 처리는 다음 단계에서 구현될 예정입니다',
		postProcessingComplete: '후처리 완료: {model}이 사용되었습니다',
		postProcessingSkipped: '시간 표시 또는 누락 구간을 유지하기 위해 AI 후처리를 건너뛰었습니다.',
		postProcessingFailed: '후처리 실패. 원본 전사를 사용합니다.',
		languageSet: '언어 설정: {language}',
		settingsSaved: '설정 저장됨',
		largeFileWarning: '큰 파일 ({size} MB) 처리에 시간이 걸릴 수 있습니다',
		unsupportedFormat: '지원되지 않는 오디오 형식: {format}',
		legacyHistoryItem: '레거시 기록 - 파일 경로가 기록되지 않음',
		backgroundProcessingStarted: '백그라운드에서 전사를 시작했습니다. 진행 상황은 상태 표시줄에서 확인하세요.',
		backgroundProcessingError: '백그라운드 처리 오류: {message}',
		partialTranscriptionComplete: '부분 전사가 완료되었습니다: {count}자 생성(일부 오류 있음).',
		transcriptionCompleteDetailed: '전사가 완료되었습니다: {count}자 생성{details}',
		postProcessingSuffix: ' (후처리: {model})',
		transcriptionAppendedFallback: '삽입 오류로 인해 전사를 파일 끝에 추가했습니다.',
		transcriptionSavedToNewFile: '전사를 새 파일에 저장했습니다: {fileName}',
		transcriptionManualRecovery: '전사를 저장하지 못했습니다. 복구 창에 생성된 내용이 표시됩니다.'
	},

	// Transcription Modal
	modal: {
		// Common modal buttons
		button: {
			ok: '확인',
			cancel: '취소'
		},
		audioFileSelection: {
			title: '오디오 파일 선택',
			searchPlaceholder: '파일명으로 검색...',
			sortBy: '정렬:',
			sortByCreated: '생성일',
			sortByModified: '수정일',
			sortByDate: '수정일',
			sortByName: '이름',
			sortByPath: '경로',
			fileName: '파일 이름',
			fileCreated: '생성일',
			filePath: '경로',
			noFiles: '오디오 파일을 찾을 수 없습니다',
			selectExternal: 'Vault 외부에서 선택',
			copying: '파일 복사 중...',
			externalFileNotice: 'Vault 외부에서 파일을 선택하면 Obsidian 제한으로 인해 vault 내의 폴더로 임시로 복사됩니다.\n복사된 파일은 처리 종료 시 삭제되며, 중단 후 남은 파일은 다음 시작 시 삭제됩니다.'
		},
		transcription: {
			title: 'AI 전사',
			fileInfo: '파일 정보',
			modelLabel: '전사 AI 모델',
			fileSize: '크기: {size}',
			fileType: '파일 유형: {type}',
			audioFile: '오디오 파일',
			videoFile: '비디오 파일',
			extractingAudio: '비디오에서 오디오 추출 중',
			largeFileWarning: '큰 파일 ({size} MB) 처리에 시간이 걸릴 수 있습니다',
			costEstimate: '예상 비용',
			costNote: '실제 비용은 처리에 따라 달라질 수 있습니다',
			costDetails: '모델: {model} • 요금: {rate}',
			additionalProcessingCostNote: '이 금액은 전사 비용만 포함합니다. AI 후처리는 추가 API 요청을 사용하므로 예상 비용을 초과할 수 있습니다.',
			timeRange: '시간 범위',
			selectTimeRange: '특정 시간 범위 선택 (선택사항)',
			startTime: '시작',
			endTime: '종료',
			duration: '지속시간: {duration}',
			timestampsNoEditing: '시간 표시 사용 시 비활성화',
			metaInfoButton: '이 파일에 대해 확인',
			metaInfoButtonFilled: '이 파일에 대해 확인됨',
			processingOptions: {
				title: '처리 옵션',
				enablePostProcessing: 'AI 후처리 활성화',
				enablePostProcessingDesc: '파일별로 확인하면 전사문을 OpenAI에 보내 다듬습니다. 추가 요금이 부과됩니다.',
				enableDictionaryCorrection: '사용자 사전 적용',
				enableDictionaryCorrectionDesc: '고정 보정은 API를 사용하지 않아 추가 요금이 없습니다. 문맥 보정은 AI 후처리가 켜진 경우에만 적용되며 해당 요금이 발생합니다.',
				dictionaryFixedOnlyDesc: '현재 고정 보정만 활성화되어 추가 요금이 없습니다. 문맥 보정을 사용하려면 AI 후처리를 켜세요.',
				outputFolder: '출력 폴더',
				relatedInfo: '관련 정보'
			},
			startButton: '전사 시작',
			cancelButton: '취소',
			processing: '처리 중',
			preparingAudio: '오디오 준비 중',
			transcribing: '전사 중',
			postProcessing: 'AI로 후처리 중',
			postProcessingCompleted: '후처리가 완료되었습니다',
			savingResults: '결과 저장 중',
			completed: '완료',
			partialResult: '[부분 전사 결과]',
			partialSummary: '{processed}/{total}개의 청크를 처리했습니다.',
			partialCancelled: '전사가 취소되었습니다. {total}개 중 {processed}개 청크가 완료되었습니다.',
			partialError: '오류로 인해 부분 전사만 완료되었습니다 ({error}). {total}개 중 {processed}개 청크가 완료되었습니다.',
			partialNoChunks: '전사는 시작 전에 취소되었으며 처리된 청크가 없습니다.',
			partialFailedChunks: '일부 청크({chunks})에서 실패했습니다.',
			chunkFailure: '[청크 {index} 실패: {error}]',
			chunkFailureSummary: '청크 {id}: {error}',
			audioUploadSize: '오디오 업로드 약 {size}',
			costEstimateSummary: '약 {minutes}분 @ {rate}/분',
			manualRecoveryTitle: '전사 복구',
			manualRecoveryDescription: '생성된 노트를 저장하지 못했습니다. 아래 텍스트를 사용해 전사를 수동으로 복구하세요.',
			manualRecoveryTarget: '대상 파일: {path}',
			manualRecoveryError: '저장 오류: {error}',
			manualRecoverySelectText: '텍스트 선택'
		},
		postProcessing: {
			titlePre: '전사 전 관련 정보',
			titlePost: '전사 후 처리',
			transcriptionPreview: '전사 미리보기',
			relatedInfo: '관련 정보',
			metaInfoPlaceholder: '예시: 화자 (김철수, 이영희), 주제 (AI 기술, 머신러닝), 기술 용어 (신경망, 딥러닝), 컨텍스트 (회의, 인터뷰), 또는 오디오 콘텐츠와 관련된 기타 정보',
			confirmProcessing: '이번 AI 후처리 허용',
			metaInfoDescription: '관련 정보는 선택 사항입니다. 허용하면 전사 후 본문과 입력한 정보를 OpenAI에 보냅니다. 추가 요금이 부과됩니다.',
			emptyInputError: '관련 정보를 입력해주세요.',
			templateOnlyError: '템플릿 예시를 참고하여 실제 정보를 입력해주세요.',
			options: '옵션',
			enablePostProcessing: '후처리에 관련 정보 사용',
			processButton: '처리',
			cancelButton: '취소',
			processing: '처리 중'
		}
	},

	// Errors
	errors: {
		general: '오류가 발생했습니다',
		audioLoad: '오디오 파일을 불러오지 못했습니다',
		audioProcess: '오디오 처리에 실패했습니다',
		apiError: 'API 오류: {error}',
		networkError: '네트워크 오류. 연결을 확인해주세요.',
		timeout: '요청 시간 초과',
		cancelled: '작업이 취소되었습니다',
		invalidResponse: '서버로부터 잘못된 응답을 받았습니다',
		vadInitFailed: 'VAD 초기화 실패: {error}',
		vadProcessFailed: 'VAD 처리 실패: {error}',
		apiKeyMissing: 'API 키가 없습니다',
		invalidApiKeyFormat: '잘못된 API 키 형식입니다. 키는 "sk-"로 시작해야 합니다',
		invalidApiKey: '잘못된 API 키',
		rateLimitExceeded: '요청 한도를 초과했습니다. 나중에 다시 시도해주세요',
		apiUnavailable: 'OpenAI API가 일시적으로 사용할 수 없습니다',
		apiConnectionFailed: 'API 연결 실패 (상태: {status})',
		chunkingFailed: '오디오 청크 분할 실패',
		mergingFailed: '전사 청크 병합 실패',
		saveFailed: '전사 저장 실패',
		createFileFailed: '전사 파일 생성 실패: {error}',
		validationFailed: '검증에 실패했습니다: {details}',
		transcriptionCancelledByUser: '사용자가 전사를 취소했습니다',
		unsupportedAudioFormat: '지원되지 않는 오디오 형식입니다: {extension}. 지원 형식: {formats}',
		audioValidationFailed: '오디오 검증에 실패했습니다: {error}',
		noTranscriptionResults: '전사 결과를 얻지 못했습니다',
		costEstimateUnavailable: '비용을 추정할 수 없습니다',
		settingsLoad: '설정 불러오기 실패',
		settingsSave: '설정 저장 실패',
		fileNotFound: '전사 파일을 찾을 수 없습니다',
		// Error Handler specific
		titles: {
			apiKeyCheck: 'API 키 확인',
			apiUsageLimit: 'API 사용 한도',
			apiConnection: 'API 연결',
			fileError: '파일 오류',
			fileAccessError: '파일 접근 오류',
			fileLoadError: '파일 로드 오류',
			networkError: '네트워크 오류',
			audioProcessError: '오디오 처리 오류',
			fileSizeError: '파일 크기 오류',
			unexpectedError: '예기치 않은 오류'
		},
		messages: {
			apiKeyRecheck: 'API 키를 다시 확인해주세요.',
			apiUsageLimitReached: 'API 사용 한도에 도달했습니다. 잠시 후 다시 시도해주세요.',
			apiConnectionIssue: '연결 문제가 있는 것 같습니다. API 키를 확인해주세요.',
			apiConnectionFailedDetailed: 'API 연결에 실패했습니다. API 키와 네트워크 연결을 확인하세요.',
			fileNotFound: '오디오 파일을 찾을 수 없습니다. 파일이 이동되거나 삭제되었는지 확인해주세요.',
			fileAccessDenied: '파일에 접근할 수 없습니다. 파일 권한을 확인해주세요.',
			fileLoadFailed: '오디오 파일을 로드하지 못했습니다. 파일 형식(MP3, WAV, M4A 등)을 확인해주세요.',
			networkConnectionIssue: '인터넷 연결을 확인하고 안정적일 때 다시 시도해주세요.',
			multipleAudioTracks: '오디오 트랙이 여러 개 있습니다. 전사하기 전에 오디오 트랙 하나를 선택해 추출하세요.',
			mediaWorkBudgetExceeded: '파일이 처리 한도를 초과했습니다. 오디오를 더 짧은 파일로 나눈 후 다시 시도하세요.',
			audioProcessFailed: '오디오 파일 처리에 실패했습니다. 파일이 손상되었거나 지원되지 않는 형식인지 확인해주세요.',
			fileSizeExceeded: '파일 크기가 한도를 초과했습니다 (최대 128MiB).',
			diskSpaceLow: '사용 가능한 공간이 부족합니다 (남은 공간: {available}GB).',
			unexpectedErrorOccurred: '처리 중 오류가 발생했습니다. 잠시 후 다시 시도해주세요.',
			noAudioTrack: '비디오 파일에 오디오 트랙이 없습니다.',
			unsupportedVideoCodec: '지원되지 않는 비디오 코덱입니다. 다른 형식으로 변환해주세요.',
			noTranscriptionText: '전사 텍스트가 생성되지 않았습니다. 오디오 상태를 확인한 뒤 다시 시도하세요.',
			invalidTimeRange: '시작 시간은 종료 시간보다 앞서야 합니다.',
			endTimeExceedsDuration: '종료 시간({end})이 오디오 길이({duration})를 초과합니다.',
			unableToOpenFile: '생성된 파일을 열 수 없습니다.',
			fileInsertionFailed: '파일에 쓰지 못했습니다. 복구 창에 전사 텍스트가 표시됩니다.'
		},
		recoveryActions: {
			openSettings: '설정 열기',
			connectionTest: '연결 테스트',
			checkSupportedFormats: '지원 형식 확인',
			retry: '재시도',
			tryOtherFormat: '다른 형식 시도',
			checkSizeLimit: '크기 제한 확인',
			enableDebugMode: '디버그 모드 활성화'
		},
		notices: {
			settingsCheck: '설정에서 API 키를 확인해주세요',
			settingsConnectionTest: '설정에서 "연결 테스트" 버튼을 시도해주세요',
			supportedFormats: '지원 형식: 오디오 (MP3, WAV, M4A, FLAC, AAC, OGG, WMA Standard), 비디오 (MP4, M4V, MOV, AVI, MKV, WebM)',
			networkRetry: '네트워크 연결을 확인하고 다시 시도해주세요',
			formatConversion: 'WAV 또는 MP3 형식으로 변환한 후 다시 시도해주세요',
			sizeLimit: 'OpenAI 전사 API의 업로드 한도는 파일당 25MB입니다. 더 큰 미디어는 작은 청크로 나누어 처리합니다.',
			debugModeEnable: '자세한 로그를 보려면 설정에서 디버그 모드를 활성화하세요'
		}
	},

	// Units
	units: {
		seconds: 's',
		minutes: 'min',
		hours: 'h',
		mb: 'MB',
		gb: 'GB'
	},

	// Audio Range Selection
	audioRange: {
		title: '오디오 범위 선택',
		description: '할루시네이션을 줄이고 처리 시간을 단축하기 위해 특정 시간 범위를 선택하세요',
		audioDuration: '오디오 길이',
		enableSelection: '시간 범위 선택 활성화',
		startTime: '시작',
		endTime: '종료'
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
		history: 'Transcription History',
		progressStatus: 'Progress Status',
		elapsedTime: 'Elapsed Time',
		searchForFile: 'Search for file with transcription timestamp "{timestamp}"?',
		search: 'Search',
		manualSearchRequired: 'Not found automatically. Please search manually.',
		multipleAudioFilesFound: 'Multiple audio files found',
		historyUpdated: 'History updated',
		selectFile: 'Select File',
		multipleFilesFound: 'Multiple files found. Please select:',
		fileSize: {
			zero: '0 바이트',
			units: {
				bytes: '바이트',
				kb: 'KB',
				mb: 'MB',
				gb: 'GB'
			}
		}
	},

	// Support section
	support: {
		message: '이 플러그인이 도움이 되었다면, 지속적인 개발을 위해 지원해 주세요:',
		imageAlt: 'Buy Me a Coffee로 AI Transcriber 지원'
	}
};

export default ko;
