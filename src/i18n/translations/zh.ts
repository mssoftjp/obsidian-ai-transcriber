/**
 * Chinese translations
 */

import type { TranslationKeys } from '../locales';

const zh: TranslationKeys = {
	// Plugin info
	plugin: {
		name: 'AI Transcriber' // Not translated
	},

	// Settings
	settings: {
		title: 'AI 转录设置',
		apiKey: {
			name: 'OpenAI API 密钥',
			desc: '输入您的 OpenAI API 密钥',
			placeholder: '输入您的 API 密钥',
			testButton: '测试连接',
			testSuccess: 'API 密钥有效',
			testFailed: 'API 密钥无效',
			insecureWarning: '操作系统加密不可用，因此未保存 API 密钥。',
			migrated: 'API密钥已自动迁移到新的加密格式。'
		},
		model: {
			name: '转录模型',
			desc: '选择用于转录的模型',
			comparison: '模型比较：',
			gptTranscribe: 'GPT Transcribe',
			gptTranscribeDesc: '最新高精度模型（推荐）',
			gptTranscribeDefault: 'GPT Transcribe（推荐）',
			whisper: 'Whisper-1',
			whisperDesc: '需要时间戳时使用（2027年2月26日停用）',
			gpt4o: 'GPT-4o Transcribe',
			gpt4oDesc: '现有的高精度模型',
			gpt4oMini: 'GPT-4o Mini Transcribe',
			gpt4oMiniDesc: '成本最低的 GPT 转录选项',
			whisperNoTimestamp: 'Whisper-1（无时间戳）',
			whisperWithTimestamp: 'Whisper-1（带时间戳，2027年2月26日停用）',
			gpt4oHigh: 'GPT-4o Transcribe',
			gpt4oMiniCost: 'GPT-4o Mini Transcribe'
		},
		saveUploadData: {
			name: '节省流量',
			desc: '仅在向GPT Transcribe发送音频时，如果能同时减少至少50%和5 MB的上传量，就将可直接发送且时长不超过约12分钟的未压缩PCM WAV文件或FLAC文件转换为Opus。此设置不会重新压缩已经过有损压缩的音频。'
		},
		vadMode: {
			name: '静音检测（VAD）方式',
			desc: '请根据用途选择静音检测方式。',
			options: {
				local: '本地',
				disabled: '不处理'
			},
			descriptions: {
				local: '对于静音较多的音频，可能降低费用。轻声和短句可能丢失，从而降低准确度。',
				disabled: '优先保证准确度。处理包括轻声和短句在内的完整音频。'
			},
			missingWarning: '使用本地 VAD 需要第三方模块。请从 fvad-wasm 仓库下载 fvad.wasm，然后点击“选择文件”按钮将其复制到插件文件夹。',
			missingInlineNote: '使用本地 VAD 需要第三方模块。请从 fvad-wasm 仓库下载 fvad.wasm，然后点击“选择文件”按钮将其复制到插件文件夹。',
			installWasm: {
				name: '放置 fvad.wasm',
				desc: '选择已获取的 fvad.wasm，自动复制到插件文件夹',
				button: '选择文件',
				success: '已放置 fvad.wasm',
				invalidName: '请选择 fvad.wasm',
				invalidType: '不是有效的 WASM 文件',
				writeError: '放置失败：{error}'
			}
		},
		language: {
			name: '语言',
			desc: '设置转录语言（留空为自动检测）',
			autoDetect: '自动检测',
			useObsidianLang: '使用 Obsidian 语言设置',
			options: {
				ja: '日语',
				en: '英语',
				zh: '中文',
				ko: '韩语'
			}
		},
		outputFormat: {
			name: '输出格式',
			desc: '选择转录结果的输出格式',
			callout: '标注框',
			quote: '引用块',
			plain: '纯文本'
		},
		postProcessing: {
			name: '启用后处理',
			desc: '使用AI提高转录文本的可读性。除转录费用外，还会产生API费用。'
		},
		dictionaryCorrection: {
			name: '启用字典校正',
			desc: '固定修正不会产生额外费用。上下文修正仅在启用AI后处理时应用。'
		},
		outputFolder: {
			name: '输出文件夹',
			desc: '设置保存转录结果的文件夹（留空使用当前文件夹）',
			placeholder: '示例：转录/',
			select: '选择文件夹'
		},
		advanced: {
			title: '高级设置',
			chunkInfo: '将长音频分割成小段以提高准确性',
			chunk180s: '3分钟段（推荐用于对话）',
			chunk300s: '5分钟段（平衡选项）',
			chunk600s: '10分钟段（长篇独白）',
			chunkNote: '较短的段提供更好的准确性但处理时间更长'
		},
		progressUI: {
			title: '进度显示设置',
			statusBar: '在状态栏显示进度',
			statusBarDesc: '在状态栏显示转录进度和状态',
			autoOpen: '自动打开进度面板',
			autoOpenDesc: '转录开始时自动打开进度面板',
			maxHistory: '最大历史记录',
			maxHistoryDesc: '保留的转录历史数量'
		},
		debug: {
			mode: '调试模式',
			modeDesc: '启用调试日志记录'
		},
		dictionary: {
			name: '用户词典',
			desc: '编辑词典以纠正语音识别错误',
			addButton: '+ 添加',
			deleteButton: '删除',
			from: '原文',
			to: '替换',
			enabled: '启用',
			category: '类别',
			priority: '优先级',
			context: '上下文',
			definiteCorrections: '固定修正',
			definiteCorrectionsDesc: '自动替换匹配的文字。不使用API，因此不会产生额外费用。',
			contextualCorrections: 'AI上下文修正',
			contextualCorrectionsDesc: '仅在启用AI后处理时，使用已登记的关键词和上下文进行修正。会产生AI后处理费用。',
			importExport: '导入/导出',
			importExportDesc: '以JSON格式导入/导出词典数据',
			import: '导入',
			export: '导出',
			importSuccess: '词典导入成功',
			exportSuccess: '词典导出成功',
			importError: '导入错误: ',
			noDataToExport: '没有要导出的数据',
			exportError: '导出失败',
			importConfirm: '如何处理现有的词典数据？',
			replace: '替换',
			merge: '合并',
			manageDictionary: '词典管理',
			manageDictionaryDesc: '编辑和管理用户词典',
			openManager: '管理词典',
			title: '用户词典管理',
			fromPlaceholder: '转换前 (逗号分隔)',
			toPlaceholder: '转换后',
			autoModeDesc: '自动检测语言时可使用所有语言的词典。固定修正会自动替换；AI上下文修正仅在启用AI后处理时应用。',
			languageModeDesc: '仅使用{lang}词典。固定修正会自动替换；AI上下文修正仅在启用AI后处理时应用。',
			contextPlaceholder: '关键词 (逗号分隔)',
			limitReached: '词典项目数已达上限({limit}个)',
			categories: {
				noun: '名词',
				person: '人名',
				place: '地名',
				org: '组织名',
				proper: '专有名词',
				technical: '专业术语',
				spoken: '口语',
				symbol: '符号/单位'
			}
		},
		connection: {
			title: '连接测试',
			name: '测试 API 连接',
			desc: '验证 API 密钥与连接状态',
			testButton: '测试连接',
			testing: '测试中...',
			successNotice: '✅ {provider} 连接成功！',
			successButton: '✅ 已连接',
			failureNotice: '❌ {provider} 连接失败。请检查 API 密钥。',
			failureButton: '❌ 失败',
			errorNotice: '❌ 连接测试失败: {error}',
			errorButton: '❌ 错误',
			clearTitle: '清除 API 密钥',
			clearDesc: '删除所有保存的 API 密钥（用于排查问题）',
			clearButton: '清除全部密钥',
			clearedNotice: '已清除 API 密钥'
		}
	},

	// 提供方名称
	providers: {
		openai: 'OpenAI',
		gptTranscribe: 'GPT Transcribe',
		whisper: 'OpenAI Whisper',
		whisperTs: 'OpenAI Whisper（含时间戳）',
		gpt4o: 'GPT-4o Transcribe',
		gpt4oMini: 'GPT-4o Mini Transcribe'
	},

	// Commands
	commands: {
		transcribeAudio: '转录音频文件',
		openPanel: '打开转录面板',
		contextMenu: '转录此音频文件'
	},

	// Ribbon
	ribbon: {
		tooltip: '转录音频文件'
	},

	// Status bar
	statusBar: {
		processing: '转录中',
		completed: '转录完成',
		failed: '转录失败',
		cancelled: '已取消',
		clickToOpen: '点击打开面板'
	},

	// Notices
	notices: {
		apiKeyNotConfigured: '请先在设置中配置 API 密钥',
		apiKeyMissing: '请输入您的 OpenAI API 密钥',
		transcriptionComplete: '转录完成',
		transcriptionFailed: '转录失败',
		transcriptionCancelled: '转录已取消',
		noAudioFile: '请选择音频文件',
		processingFile: '正在处理文件：',
		vadInitError: 'VAD 初始化失败',
		vadDisabledFallback: '本地 VAD 模块不可用。将继续处理且不移除静音。',
		vadProcessingError: 'VAD 处理失败',
		vadUnavailable: 'VAD 不可用，继续处理原始音频',
		externalFileNotSupported: '外部文件处理功能将在下一阶段实现',
		postProcessingComplete: '后处理完成',
		postProcessingSkipped: '为保留时间戳或缺失片段标记，已跳过AI后处理。',
		postProcessingFailed: '后处理失败',
		languageSet: '语言设置为：',
		settingsSaved: '设置已保存',
		largeFileWarning: '大文件可能需要更长时间处理',
		unsupportedFormat: '不支持的文件格式',
		legacyHistoryItem: '旧版本历史记录 - 未记录文件路径',
		backgroundProcessingStarted: '已在后台开始转录。请在状态栏查看进度。',
		backgroundProcessingError: '后台处理出错: {message}',
		partialTranscriptionComplete: '部分转录完成：生成 {count} 个字符（存在部分错误）。',
		transcriptionCompleteDetailed: '转录完成：生成 {count} 个字符{details}',
		postProcessingSuffix: '（后处理: {model}）',
		transcriptionAppendedFallback: '由于插入错误，已将转录附加在文件末尾。',
		transcriptionSavedToNewFile: '转录已保存为新文件：{fileName}',
		transcriptionManualRecovery: '保存转录失败。恢复窗口会显示生成的内容。'
	},

	// Transcription Modal
	modal: {
		// Common modal buttons
		button: {
			ok: '确定',
			cancel: '取消'
		},
		audioFileSelection: {
			title: '选择音频文件',
			searchPlaceholder: '按文件名搜索...',
			sortBy: '排序：',
			sortByCreated: '创建日期',
			sortByModified: '修改日期',
			sortByDate: '修改日期',
			sortByName: '文件名',
			sortByPath: '路径',
			fileName: '文件名',
			fileCreated: '创建日期',
			filePath: '路径',
			noFiles: '未找到音频文件',
			selectExternal: '从库外选择',
			copying: '正在复制文件...',
			externalFileNotice: '从库外选择文件时，由于Obsidian的限制，文件将被临时复制到库内的文件夹中进行处理。\n复制的文件将在处理结束时删除；中断后残留的文件将在下次启动时删除。'
		},
		transcription: {
			title: 'AI Transcriber',
			fileInfo: '文件信息',
			modelLabel: '转录AI模型',
			fileSize: '文件大小：',
			fileType: '文件类型：{type}',
			audioFile: '音频文件',
			videoFile: '视频文件',
			extractingAudio: '正在从视频中提取音频',
			largeFileWarning: '大文件可能需要更长时间处理',
			costEstimate: '预估成本',
			costNote: '基于文件大小的估算',
			costDetails: '详细说明',
			additionalProcessingCostNote: '此金额仅包含转录。AI后处理会额外调用API，最终费用可能高于该估算。',
			timeRange: '时间范围（可选）',
			selectTimeRange: '选择音频的特定部分进行转录',
			startTime: '开始时间',
			endTime: '结束时间',
			duration: '持续时间',
			timestampsNoEditing: '时间戳模式下不可用',
			metaInfoButton: '确认本次处理',
			metaInfoButtonFilled: '已确认本次处理',
			processingOptions: {
				title: '处理选项',
				enablePostProcessing: '启用AI后处理',
				enablePostProcessingDesc: '逐个文件确认后，将转录文本发送至OpenAI进行润色。需额外付费。',
				enableDictionaryCorrection: '应用用户字典',
				enableDictionaryCorrectionDesc: '固定修正不使用API，不会产生额外费用。上下文修正仅在启用AI后处理时应用，并会产生相应费用。',
				dictionaryFixedOnlyDesc: '当前仅启用固定修正，不会产生额外费用。要使用上下文修正，请启用AI后处理。',
				outputFolder: '输出文件夹',
				relatedInfo: '相关信息'
			},
			startButton: '开始转录',
			cancelButton: '取消',
			processing: '处理中',
			preparingAudio: '准备音频',
			transcribing: '转录中',
			postProcessing: '后处理中',
			postProcessingCompleted: '后处理已完成',
			savingResults: '保存结果',
			completed: '完成！',
			partialResult: '（部分结果）',
			partialSummary: '已处理 {processed}/{total} 个区块。',
			partialCancelled: '转录已取消，已完成 {processed}/{total} 个区块。',
			partialError: '发生错误导致部分转录（{error}）。{processed}/{total} 个区块完成。',
			partialNoChunks: '转录在开始前被取消，尚未处理任何区块。',
			partialFailedChunks: '部分区块失败（{chunks}）。',
			chunkFailure: '[区块 {index} 失败: {error}]',
			chunkFailureSummary: '区块 {id}: {error}',
			audioUploadSize: '上传音频约{size}',
			costEstimateSummary: '约 {minutes} 分钟 @ {rate}/分钟',
			manualRecoveryTitle: '恢复转录',
			manualRecoveryDescription: '插件无法保存生成的笔记。请使用下方文本手动恢复转录。',
			manualRecoveryTarget: '目标文件：{path}',
			manualRecoveryError: '保存错误：{error}',
			manualRecoverySelectText: '选择文本'
		},
		postProcessing: {
			titlePre: '相关信息预输入',
			titlePost: '转录后相关信息',
			transcriptionPreview: '转录预览',
			relatedInfo: '相关信息',
			metaInfoPlaceholder: '输入相关信息...\n示例：\n发言人（张三、李四）\n主题（AI技术、机器学习）\n专业术语（神经网络、深度学习）\n上下文（会议、访谈）',
			confirmProcessing: '允许本次AI后处理',
			metaInfoDescription: '相关信息为选填项。确认后，将在转录完成时把正文和输入的信息发送至OpenAI。需额外付费。',
			emptyInputError: '请输入相关信息。',
			templateOnlyError: '请根据模板示例输入实际信息。',
			options: '选项',
			enablePostProcessing: '使用 AI 模型进行后处理',
			processButton: '保存',
			cancelButton: '取消',
			processing: '处理中'
		}
	},

	// Errors
	errors: {
		general: '发生错误',
		audioLoad: '加载音频文件失败',
		audioProcess: '处理音频失败',
		apiError: 'API 错误',
		networkError: '网络错误',
		timeout: '请求超时',
		cancelled: '操作已取消',
		invalidResponse: '无效的响应',
		vadInitFailed: 'VAD 初始化失败',
		vadProcessFailed: 'VAD 处理失败',
		apiKeyMissing: '缺少API密钥',
		invalidApiKeyFormat: 'API密钥格式无效。密钥应以"sk-"开头',
		invalidApiKey: '无效的API密钥',
		rateLimitExceeded: '已达到速率限制。请稍后重试',
		apiUnavailable: 'OpenAI API暂时不可用',
		apiConnectionFailed: 'API连接失败 (状态: {status})',
		chunkingFailed: '音频分段失败',
		mergingFailed: '合并结果失败',
		saveFailed: '保存失败',
		createFileFailed: '创建文件失败',
		validationFailed: '校验失败：{details}',
		transcriptionCancelledByUser: '用户已取消转录',
		unsupportedAudioFormat: '不支持的音频格式：{extension}。支持格式：{formats}',
		audioValidationFailed: '音频校验失败：{error}',
		noTranscriptionResults: '未获得任何转录结果',
		costEstimateUnavailable: '无法估算成本',
		settingsLoad: '加载设置失败',
		settingsSave: '保存设置失败',
		fileNotFound: '转录文件未找到',
		// Error Handler specific
		titles: {
			apiKeyCheck: 'API 密钥确认',
			apiUsageLimit: 'API 使用限制',
			apiConnection: 'API 连接',
			fileError: '文件错误',
			fileAccessError: '文件访问错误',
			fileLoadError: '文件加载错误',
			networkError: '网络错误',
			audioProcessError: '音频处理错误',
			fileSizeError: '文件大小错误',
			unexpectedError: '意外错误'
		},
		messages: {
			apiKeyRecheck: '请再次检查 API 密钥。',
			apiUsageLimitReached: '达到 API 使用限制。请稍后再试。',
			apiConnectionIssue: '连接似乎有问题。请检查 API 密钥。',
			apiConnectionFailedDetailed: 'API 连接失败。请检查 API 密钥和网络连接。',
			fileNotFound: '找不到音频文件。请检查文件是否已移动或删除。',
			fileAccessDenied: '无法访问文件。请检查文件权限。',
			fileLoadFailed: '加载音频文件失败。请检查文件格式（MP3、WAV、M4A等）。',
			networkConnectionIssue: '请检查互联网连接。连接稳定后再试。',
			multipleAudioTracks: '文件包含多个音轨。请先选择并提取一个音轨，再进行转录。',
			mediaWorkBudgetExceeded: '文件超出处理上限。请将音频分割成较短的文件后重试。',
			audioProcessFailed: '处理音频文件失败。请检查文件是否损坏或格式是否支持。',
			fileSizeExceeded: '文件大小超出限制（最大128MiB）。',
			diskSpaceLow: '可用空间不足（剩余：{available}GB）。',
			unexpectedErrorOccurred: '处理过程中发生错误。请稍后再试。',
			noAudioTrack: '视频文件不包含音频轨道。',
			unsupportedVideoCodec: '不支持的视频编解码器。请转换为其他格式。',
			noTranscriptionText: '未生成任何转录文本。请检查音频质量后再试。',
			invalidTimeRange: '开始时间必须早于结束时间。',
			endTimeExceedsDuration: '结束时间（{end}）超过了音频时长（{duration}）。',
			unableToOpenFile: '无法打开创建的文件。',
			fileInsertionFailed: '写入文件失败。恢复窗口会显示转录文本。'
		},
		recoveryActions: {
			openSettings: '打开设置',
			connectionTest: '连接测试',
			checkSupportedFormats: '检查支持的格式',
			retry: '重试',
			tryOtherFormat: '尝试其他文件格式',
			checkSizeLimit: '检查大小限制',
			enableDebugMode: '启用调试模式'
		},
		notices: {
			settingsCheck: '请在设置界面检查 API 密钥',
			settingsConnectionTest: '请尝试设置界面的"连接测试"按钮',
			supportedFormats: '支持的格式：音频（MP3、WAV、M4A、FLAC、AAC、OGG、WMA Standard）、视频（MP4、M4V、MOV、AVI、MKV、WebM）',
			networkRetry: '检查网络连接后再试',
			formatConversion: '请转换为 WAV 或 MP3 格式后再试',
			sizeLimit: 'OpenAI 转录 API 每次上传的文件上限为 25MB。较大的媒体文件会分割为较小的片段处理。',
			debugModeEnable: '在设置界面启用调试模式可查看详细日志'
		}
	},

	// Units
	units: {
		seconds: '秒',
		minutes: '分钟',
		hours: '小时',
		mb: 'MB',
		gb: 'GB'
	},

	// Audio Range Selection
	audioRange: {
		title: '音频范围选择',
		description: '选择特定的时间范围以减少幻觉和处理时间',
		audioDuration: '音频时长',
		enableSelection: '启用时间范围选择',
		startTime: '开始',
		endTime: '结束'
	},

	// Common
	common: {
		noHistory: '无历史记录',
		noActiveTask: '无活动任务',
		loading: '加载中',
		idle: '待机',
		processing: '处理中',
		completed: '已完成',
		partial: '部分完成',
		failed: '失败',
		cancelled: '已取消',
		retry: '重试',
		close: '关闭',
		save: '保存',
		cancel: '取消',
		delete: '删除',
		confirm: '确认',
		yes: '是',
		no: '否',
		ok: '确定',
		error: '错误',
		warning: '警告',
		info: '信息',
		success: '成功',
		history: '历史',
		progressStatus: '进度状态',
		elapsedTime: '经过时间',
		searchForFile: '搜索带有转录时间戳"{timestamp}"的文件？',
		search: '搜索',
		manualSearchRequired: '未自动找到。请手动搜索。',
		multipleAudioFilesFound: '找到多个音频文件',
		historyUpdated: '历史已更新',
		selectFile: '选择文件',
		multipleFilesFound: '找到多个文件。请选择：',
		fileSize: {
			zero: '0 字节',
			units: {
				bytes: '字节',
				kb: 'KB',
				mb: 'MB',
				gb: 'GB'
			}
		}
	},

	// Support section
	support: {
		message: '如果这个插件对您有帮助，请支持我们的持续开发：',
		imageAlt: '通过 Buy Me a Coffee 支持 AI Transcriber'
	}
};

export default zh;
