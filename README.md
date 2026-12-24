# AI Transcriber

Transcribe recorded audio and video in Obsidian with GPT Transcribe. For segment timestamps, the plugin also supports Whisper until its scheduled shutdown.

## Features

- **File Transcription**: Transcribe existing audio and video files (see supported formats below)
- **Post-Processing**: Optional word correction to improve transcription accuracy
- **Multi-Language**: Supports multiple languages with automatic detection

## Screenshots

| Transcription dialog | File picker | Settings panel |
| --- | --- | --- |
| <img src="docs/screenshots/transcription-dialog.png" width="312" alt="Transcription dialog"> | <img src="docs/screenshots/file-picker.png" width="312" alt="File picker"> | <img src="docs/screenshots/settings-panel.png" width="520" alt="Settings panel"> |

## Supported file formats

Supported extensions:
- **Audio**: `mp3`, `m4a`, `wav`, `flac`, `ogg`, `aac`, `wma`
- **Video**: `mp4`, `m4v`, `mov`, `avi`, `mkv`, `webm`

Notes:
- WMA support is limited to unencrypted WMA Standard (`wmav1`/`wmav2`) in an ASF container. WMA Pro, WMA Lossless, WMA Voice, and DRM-protected files are not supported.
- For compatible MP4 and MOV files, the plugin copies the AAC track into an audio-only M4A without recompression. Other videos require local audio decoding. When multiple audio tracks are detected, extract the desired track first. Codec, container, and DRM restrictions may prevent detection or decoding.
- AVI is accepted by the picker, but common AVI codec combinations may not decode in Chromium/Obsidian. Convert an AVI that fails to `m4a`, `wav`, or `mp3`.
- Files up to **128 MiB** can be selected. Local decoding is limited to **2 hours** of source audio and a memory budget, even for a selected range. Eligible direct uploads bypass the decoding limit and must fit within **25 MB**.

## Requirements

- Obsidian v1.8.7 or higher (Desktop only)
- OpenAI API account with API key
- Internet connection for API calls

## Installation

### From Obsidian Community Plugins

1. Open Obsidian Settings
2. Navigate to "Community plugins"
3. Click "Browse" and search for "AI Transcriber"
4. Click "Install"
5. Enable the plugin

### Manual Installation

1. Download the latest release from the [GitHub releases page](https://github.com/mssoftjp/obsidian-ai-transcriber/releases)
2. Extract `main.js`, `manifest.json`, and `styles.css` to the AI Transcriber folder inside your vault's community plugins folder.
3. Reload Obsidian
4. Enable the plugin in Settings → Community plugins

## Setup

### Getting an OpenAI API Key

1. Visit [OpenAI Platform](https://platform.openai.com/)
2. Sign up or log in to your account
3. Navigate to API keys section
4. Create a new API key
5. Copy the key (you won't be able to see it again!)

**Important**: OpenAI API is a paid service. You will be charged based on usage. Please check [OpenAI's pricing page](https://openai.com/api/pricing) for current rates.

### Configuring the Plugin

1. Open Obsidian Settings → AI Transcriber
2. Enter your OpenAI API key
3. Choose your preferred transcription model:
   - **GPT Transcribe** (`gpt-transcribe`): Default and recommended for recorded speech
   - **Whisper with timestamps** (`whisper-1-ts`): Requests segment timestamps from `whisper-1`. Times refer to the original recording, including when a range is selected or local VAD removes silence. OpenAI [plans to retire this model on February 26, 2027](https://developers.openai.com/api/docs/deprecations#2026-08-26-transcription-models).

Saved GPT-4o Transcribe, GPT-4o Mini Transcribe and non-timestamp Whisper selections switch to `gpt-transcribe` automatically. This changes estimated audio costs, including an increase for former Mini users. Check the estimate before starting. The timestamp option stays selected if you used it previously. GPT Transcribe does not return equivalent segment timestamps.

#### Optional: Local VAD (fvad.wasm)

By default, the plugin does not remove silence, prioritizing quiet voices and short utterances. To use local VAD (WebRTC VAD) for on-device speech/silence detection:

1. Download `fvad.wasm` from the echogarden project: https://github.com/echogarden-project/fvad-wasm
2. In the plugin settings, select "Local" from the VAD Mode dropdown and load the file using the file loader. For manual installs, this places `fvad.wasm` in the same plugin folder that contains `manifest.json`.
3. Set VAD Mode to "Local" in the plugin settings

Local VAD can reduce uploaded audio and may reduce transcription cost when recordings contain substantial silence, but quiet voices and short utterances can be lost. If `fvad.wasm` is unavailable, processing continues without silence removal.

## Usage

### Transcribing Audio/Video Files

1. Use the command palette: "AI Transcriber: Transcribe audio file"
2. Select an audio or video file from your device
3. Choose transcription settings
4. Wait for processing
5. The transcription text will be saved to your specified folder

## Settings

### API Settings
- **API Key**: Your OpenAI API key (saved only when Electron safeStorage is available)
- **Model Selection**: GPT Transcribe for recorded speech or Whisper for segment timestamps
- **Language**: Specify a language (settings serve as a baseline, but the API will detect as appropriate)

### Output Settings
- **Save Location**: Folder for transcribed notes
- **Post-Processing**: Enable/disable transcript enhancement

### Dictionary Settings
- **Custom Dictionary**: Improve transcription accuracy with personalized corrections
  - Register commonly mistranscribed words or proper nouns
  - Support for multiple languages (Japanese, English, Chinese, Korean)


## Network Usage Disclosure

This plugin requires an internet connection and communicates with the following services:

- **OpenAI API** (api.openai.com): Used for audio transcription and text processing
  - Audio data is sent to OpenAI for transcription
  - AI post-processing requires confirmation for each file. Related information is optional. Partial and timestamped results skip post-processing to preserve missing sections and times. For complete text, this sends the transcript and related information to `gpt-6.1-terra` via the Responses API with `store: false`. This incurs additional token charges.
  - Definite dictionary corrections use no API and have no additional charge
  - When both features are enabled, only relevant contextual dictionary entries are sent with the existing AI post-processing request; AI post-processing charges apply
  - API key is sent with each request for authentication
  - Plugin data stores settings, dictionaries, and up to 50 transcription-history items. History can include input/output file names and paths, status, timestamps, progress, provider, estimated cost, error details, and a transcript preview of up to 50 characters. Completed full transcripts are not retained as another copy in plugin data

Links to GitHub, OpenAI documentation, and Buy Me a Coffee are documentation or support links. They are not contacted by the plugin during transcription unless you open those links yourself.

## Local data and permissions

- **Vault file lists**: The file picker uses the Obsidian Vault API to list supported audio and video files. If a transcript has moved, you can search Markdown notes by their cached transcription timestamp and choose the matching note. Recovery never links a recording by filename alone.
- **Vault writes**: The plugin creates a new transcription note with its complete body in the output folder you choose. Files selected outside the vault are copied into the plugin-owned `ai-transcriber-temp` folder (or an owned `ai-transcriber-temp-managed` / numbered alternative when that path is occupied), removed when processing or cancellation ends, and recovered for cleanup after an interrupted session on the next startup. The plugin may also place `fvad.wasm` in its plugin folder when you explicitly choose a local VAD file.
- **Manual recovery display**: If creating a transcription note fails, the plugin shows the complete generated Markdown in a visible recovery window so you can restore it manually.
- **Local VAD WASM**: `fvad.wasm` is an optional WebRTC VAD module from `@echogarden/fvad-wasm`. It is used only for local voice activity detection when configured.
- **Base64 encoding**: Base64 is used for API-key storage wrappers. It is not used to hide network endpoints or telemetry.

## Privacy and Security

- New OpenAI API keys are saved only when Electron safeStorage is available. If OS encryption is unavailable, the plugin warns you and does not persist the new key. Legacy XOR-wrapped values remain readable for migration but are not used for new storage
- Eligible GPT Transcribe files may be uploaded directly as an automatic transport optimization; time ranges, local VAD, large files, and unsupported direct-upload formats are processed locally before upload. Ordinary file-transcription requests do not request server-side chunking
- **Reduce upload data** is off by default. For eligible whole PCM WAV and FLAC files up to about 12 minutes, GPT Transcribe can convert to mono 16 kHz Opus (48 kbps target) when both estimated and actual savings reach 50% and 5 MB. If optional conversion fails, the original is used. Lossy files are never recompressed for savings alone. Raw AAC requires local processing.
- GPT Transcribe sends locally processed audio up to about 12 minutes in one request when it fits. Longer local jobs use roughly five-minute chunks. These are plugin choices, not API duration limits.
- Locally processed chunks use WebCodecs Opus in an audio-only WebM container when the current Obsidian runtime supports it, reducing uploaded bytes. If capability detection, encoding, or container creation fails, the plugin falls back to 16 kHz mono WAV before making the request
- For long recordings split locally, GPT Transcribe processes up to two chunks at a time and merges them in recording order. The cost estimate includes the planned 30 seconds of repeated audio at each boundary. Actual upload duration can vary with voice activity detection.
- For a selected time range, only that processed range is encoded into upload chunks; the full original recording is not attached to the range request
- No telemetry or usage data is collected by this plugin
- Completed transcription notes are saved to your local vault. Plugin data retains only the bounded history fields described above, including the short preview

## Troubleshooting

### Common Issues

**"Invalid API Key" error**
- Verify your API key is correct and active
- Check if you have sufficient credits in your OpenAI account

**Transcription is cut off or incomplete**
- Large audio files may hit token limits
- Try using shorter recordings or split long files

**Poor transcription quality**
- Ensure good audio quality (minimal background noise)
- Speak clearly and at a moderate pace
- Start with the default GPT Transcribe model for recorded speech

### Getting Help

If you encounter issues:
1. Check the console for error messages (Ctrl/Cmd + Shift + I)
2. Disable other plugins to test for conflicts
3. Report issues on [GitHub](https://github.com/mssoftjp/obsidian-ai-transcriber/issues)

## Support

If you find this plugin helpful, consider:
- Starring the repository on [GitHub](https://github.com/mssoftjp/obsidian-ai-transcriber)
- Reporting bugs or suggesting features
- Contributing to documentation

## License

This plugin is licensed under the MIT License. See [LICENSE](LICENSE) for details.

### Third-Party Software

This plugin includes third-party software with their own licenses. See [THIRD-PARTY-LICENSES.md](THIRD-PARTY-LICENSES.md) for details.

Notable third-party components:
- **WebRTC VAD (@echogarden/fvad-wasm)**: Used for voice activity detection
- **libav.js / FFmpeg**: A narrowly configured local decoder for WMA Standard audio

## Acknowledgments

- The wonderful Obsidian team for providing an excellent platform
- OpenAI for providing powerful AI models

### Open Source Libraries

- **WebRTC VAD** - Google's voice activity detection algorithm
- **@echogarden/fvad-wasm** - WASM port of WebRTC VAD

### Development Tools

- **Node.js** - JavaScript runtime
- **TypeScript** - Type-safe JavaScript
- **esbuild** - Fast JavaScript bundler
- **Jest** - Testing framework

---

# AI Transcriber

Obsidianで録音・録画ファイルをGPT Transcribeで文字起こしするプラグインです。区間ごとのタイムスタンプが必要な場合は、提供終了までWhisperも利用できます。

## 機能

- **ファイル文字起こし**: 音声ファイル・動画ファイルを文字起こし（対応形式は下記）
- **後処理**: 文字起こし精度を向上させるオプションの単語校正機能
- **多言語対応**: 自動検出による複数言語のサポート

## スクリーンショット

| 文字起こしダイアログ | ファイル選択 | 設定画面 |
| --- | --- | --- |
| <img src="docs/screenshots/transcription-dialog.png" width="312" alt="文字起こしダイアログ"> | <img src="docs/screenshots/file-picker.png" width="312" alt="ファイル選択"> | <img src="docs/screenshots/settings-panel.png" width="520" alt="設定画面"> |

## 対応ファイル形式

対応している拡張子:
- **音声**: `mp3`, `m4a`, `wav`, `flac`, `ogg`, `aac`, `wma`
- **動画**: `mp4`, `m4v`, `mov`, `avi`, `mkv`, `webm`

補足:
- WMAは、ASFコンテナ内の暗号化されていないWMA Standard（`wmav1`/`wmav2`）のみ対応します。WMA Pro、WMA Lossless、WMA Voice、DRM保護ファイルには対応していません。
- 対応するMP4・MOVはAAC音声を再圧縮せずにM4Aへ取り出します。それ以外の動画はローカルで音声をデコードします。複数の音声トラックを検出した場合は、必要なトラックを先に取り出してください。ファイル構成やコーデック、DRMによっては検出・デコードできない場合があります。
- AVIはファイル選択の対象ですが、一般的なAVIのコーデック構成でもChromium/Obsidianでデコードできない場合があります。失敗するAVIは`m4a`、`wav`、`mp3`へ変換してください。
- ファイルの上限は**128MiB**です。ローカルでデコードする場合は、範囲指定時も元の音声が**2時間以内**で、メモリ使用量の上限に収まる必要があります。直接送信できる音声にはこの時間制限はなく、送信容量の上限は**25MB**です。

## 必要条件

- Obsidian v1.8.7以上（デスクトップ版のみ）
- OpenAI APIキー
- API呼び出し用のインターネット接続

## インストール

### Obsidian Community Pluginsから

1. Obsidianの設定を開く
2. 「Community plugins」に移動
3. 「閲覧」をクリックして「AI Transcriber」を検索
4. 「インストール」をクリック
5. プラグインを有効化

### 手動インストール

1. [GitHubリリースページ](https://github.com/mssoftjp/obsidian-ai-transcriber/releases)から最新リリースをダウンロード
2. `main.js`、`manifest.json`、`styles.css` を、vault内のCommunity plugin用AI Transcriberフォルダに展開
3. Obsidianを再読み込み
4. 設定 → Community pluginsでプラグインを有効化

## セットアップ

### OpenAI APIキーの取得

1. [OpenAI Platform](https://platform.openai.com/)にアクセス
2. アカウントにサインアップまたはログイン
3. APIキーセクションに移動
4. 新しいAPIキーを作成
5. キーをコピー（再度表示されません！）

**重要**: OpenAI APIは有料サービスです。使用量に基づいて課金されます。現在の料金は[OpenAIの価格ページ](https://openai.com/api/pricing)をご確認ください。

### プラグインの設定

1. Obsidian設定 → AI Transcriberを開く
2. OpenAI APIキーを入力
3. 希望の文字起こしモデルを選択:
   - **GPT Transcribe** (`gpt-transcribe`): 録音済み音声向けの推奨モデルで、新規設定の既定値
   - **Whisper（タイムスタンプあり）**（`whisper-1-ts`）は、`whisper-1`から区間ごとの時刻を取得します。範囲指定やローカルVADでの無音除去を使った場合も、元の録音を基準に時刻を表示します。[OpenAIは2027年2月26日に提供を終了する予定です](https://developers.openai.com/api/docs/deprecations#2026-08-26-transcription-models)。

従来のGPT-4o Transcribe、GPT-4o Mini Transcribe、タイムスタンプなしのWhisperを選択していた場合は、`gpt-transcribe`に自動で切り替わります。特にMiniからの移行では費用が上がるため、開始前に見積額をご確認ください。タイムスタンプありの設定は維持します。GPT Transcribeでは同等の区間時刻を取得できません。

#### ローカルVAD（任意 / fvad.wasm）

既定では無音を除去せず、小さな声や短い発話を含む音声全体を処理します。端末内で音声/無音判定（WebRTC VAD）を行いたい場合は、以下の手順でローカルVADを有効化できます。

1. echogardenプロジェクトから `fvad.wasm` をダウンロード: https://github.com/echogarden-project/fvad-wasm
2. 設定の無音検出方式のプルダウンでローカルを選択し、ファイルの読み込みで `fvad.wasm` を導入。手動インストールでは、`manifest.json` と同じプラグインフォルダに配置されます。
3. プラグイン設定で VAD モードを「ローカル」に設定

無音が多い録音では、ローカルVADにより送信音声が減り、文字起こし料金を削減できる場合があります。ただし、小さな声や短い発話が欠ける可能性があります。`fvad.wasm` を利用できない場合は、無音を除去せずに処理を続行します。

## 使用方法

### 音声/動画ファイルの文字起こし

1. コマンドパレット: 「AI Transcriber: 音声ファイルを文字起こし」を使用
2. デバイスから音声/動画ファイルを選択
3. 文字起こし設定を選択
4. 処理を待つ
5. 文字起こしテキストが指定されたフォルダに保存されます

## 設定

### API設定
- **APIキー**: OpenAI APIキー（Electron safeStorageを利用できる場合にのみ保存）
- **モデル選択**: 録音の文字起こしにはGPT Transcribe、区間時刻が必要な場合はWhisperを選択
- **言語**: 言語を指定（設定を基本としつつもAPI側で適宜判別）

### 出力設定
- **保存場所**: 文字起こしノートのフォルダ
- **後処理**: transcript強化の有効/無効

### 辞書設定
- **カスタム辞書**: 個人用の補正辞書で文字起こし精度を向上
  - よく誤認識される単語や固有名詞を登録
  - 複数言語対応（日本語、英語、中国語、韓国語）


## ネットワーク使用の開示

このプラグインはインターネット接続が必要で、以下のサービスと通信します：

- **OpenAI API** (api.openai.com): 音声の文字起こしとテキスト処理に使用
  - 音声データは文字起こしのためOpenAIに送信されます
  - AI後処理はファイルごとに許可が必要です。関連情報の入力は任意です。部分結果やタイムスタンプ付きの結果では、欠損表示や時刻を保つため後処理を省略します。許可した通常の結果では、文字起こし結果と関連情報をResponses API経由で`gpt-6.1-terra`に送信します（`store: false`）。別途トークン料金がかかります。
  - 固定補正はAPIを使わないため、追加料金はかかりません
  - 両方を有効にした場合、関連する文脈補正だけを既存のAI後処理リクエストに含めます。AI後処理の料金がかかります
  - APIキーは認証のため各リクエストと共に送信されます
  - プラグインデータには、設定、辞書、最大50件の文字起こし履歴を保存します。履歴には入出力ファイル名とパス、状態、日時、進捗、プロバイダー、推定料金、エラー詳細、最大50文字の文字起こしプレビューが含まれる場合があります。完了した文字起こし全文を別のコピーとしてプラグインデータに保持することはありません

GitHub、OpenAIドキュメント、Buy Me a Coffeeへのリンクは、ドキュメントまたはサポート用リンクです。ユーザーがリンクを開かない限り、文字起こし処理中にプラグインがそれらへ通信することはありません。

## ローカルデータと権限

- **Vaultファイル一覧**: ファイル選択時にObsidianのVault APIで対応する音声・動画ファイルを一覧表示します。文字起こしノートを移動した場合は、履歴からキャッシュ内の文字起こし日時を使ってMarkdownノートを検索し、該当するノートを選べます。復旧時にファイル名だけで元の録音を紐付けることはありません。
- **Vaultへの書き込み**: 選択した出力フォルダに、完全な本文を含む新しい文字起こしノートを一度で作成します。Vault外から選択したファイルはプラグイン所有の `ai-transcriber-temp` フォルダ（既存データがある場合は所有権を明示した `ai-transcriber-temp-managed` または連番の代替フォルダ）へ一時コピーし、処理完了時またはキャンセル時に削除します。中断による残存ファイルは次回起動時に清掃します。また、ユーザーがローカルVADファイルを明示的に選択した場合は `fvad.wasm` をプラグインフォルダへ配置することがあります。
- **手動復旧表示**: 文字起こしノートの作成に失敗した場合、生成済みの完全なMarkdownを復旧用ウィンドウに表示し、手動で復元できるようにします。
- **ローカルVAD WASM**: `fvad.wasm` は `@echogarden/fvad-wasm` 由来の任意のWebRTC VADモジュールです。ローカル音声区間検出を設定した場合にのみ使用します。
- **Base64エンコード**: Base64はAPIキー保存用ラッパーに使用します。通信先やテレメトリーを隠す目的では使用していません。

## プライバシーとセキュリティ

- 新しいOpenAI APIキーはElectron safeStorageを利用できる場合にのみ保存します。OS暗号化を利用できない場合は警告を表示し、新しいキーを永続化しません。旧XOR形式は移行のため読み取り互換性だけを維持します
- 条件を満たすGPT Transcribe文字起こし向けファイルは、通信経路の最適化として自動的に直接送信する場合があります。時間範囲・ローカルVAD・大容量・直接送信非対応形式は送信前にローカル処理します。通常のファイル文字起こしでは、サーバー側チャンク処理を要求しません
- 「通信量を節約」は初期設定でオフです。オンの場合、GPT Transcribeで直接送信できる約12分以内のPCM WAV・FLACを、予測と実測の両方で50%以上かつ5MB以上削減できる場合に限り16kHzモノラルのOpus（目標48kbps）に変換します。任意の変換に失敗した場合は原本を使います。節約だけを目的に非可逆圧縮済みの音声を再圧縮することはありません。単体のAACはローカル処理が必要です。
- GPT Transcribeでは、ローカル処理後の音声が約12分以内で容量上限に収まれば一括で送り、それを超える場合は約5分ずつに分割します。この時間はプラグイン側の目安です。
- ローカル処理したチャンクでは、現在のObsidianランタイムが対応している場合、音声専用WebMコンテナのWebCodecs Opusを使用します。機能検出、エンコード、コンテナ作成に失敗した場合は、APIリクエスト前に16 kHzモノラルWAVへフォールバックします
- 長い録音をローカルで分割する場合、GPT Transcribeでは最大2チャンクを同時に処理し、録音順に結合します。料金の見積もりには、境界ごとに重ねて送る約30秒の音声も含みます。音声区間の検出により、実際の送信時間は変わることがあります。
- 時間範囲を選択した場合、その処理範囲だけをアップロード用チャンクへエンコードし、元ファイル全体を範囲指定リクエストへ添付することはありません
- このプラグインによるテレメトリーや使用データの収集はありません
- 完了した文字起こしノートはローカルのVaultに保存します。プラグインデータに保持するのは、上記の件数制限付き履歴項目（短いプレビューを含む）だけです

## トラブルシューティング

### よくある問題

**「無効なAPIキー」エラー**
- APIキーが正しく、アクティブであることを確認
- OpenAIアカウントに十分なクレジットがあるか確認

**文字起こしが途切れるまたは不完全**
- 大きな音声ファイルはトークン制限に達する可能性があります
- より短い録音を使用するか、長いファイルを分割してください

**文字起こし品質が悪い**
- 良好な音質を確保（背景ノイズを最小限に）
- はっきりと、適度なペースで話す
- 録音済み音声では、既定のGPT Transcribeモデルから試す

### ヘルプを得る

問題が発生した場合：
1. エラーメッセージのコンソールを確認（Ctrl/Cmd + Shift + I）
2. 競合をテストするため他のプラグインを無効化
3. [GitHub](https://github.com/mssoftjp/obsidian-ai-transcriber/issues)で問題を報告

## サポート

このプラグインが役立つと思われた場合：
- [GitHub](https://github.com/mssoftjp/obsidian-ai-transcriber)でリポジトリにスターを付ける
- バグの報告や機能の提案
- ドキュメントへの貢献

## ライセンス

このプラグインはMITライセンスの下でライセンスされています。詳細は[LICENSE](LICENSE)をご覧ください。

### サードパーティソフトウェア

このプラグインには独自のライセンスを持つサードパーティソフトウェアが含まれています。詳細は[THIRD-PARTY-LICENSES.md](THIRD-PARTY-LICENSES.md)をご覧ください。

主なサードパーティコンポーネント：
- **WebRTC VAD (@echogarden/fvad-wasm)**: - 音声区間検出に使用
- **libav.js / FFmpeg**: WMA Standard音声のローカルデコードに限定構成して使用

## 謝辞

- 素晴らしいプラットフォームを提供してくれたObsidianチーム
- 強力なAIモデルを提供してくれたOpenAI

### オープンソースライブラリ

- **WebRTC VAD** - Googleの音声区間検出アルゴリズム
- **@echogarden/fvad-wasm** - WebRTC VADのWASMポート

### 開発ツール

- **Node.js** - JavaScriptランタイム
- **TypeScript** - 型安全なJavaScript
- **esbuild** - 高速JavaScriptバンドラー
- **Jest** - テスティングフレームワーク

### Transcription rate-limit recovery / 文字起こしのレート制限対応

Temporary HTTP 429 errors are retried at most twice, with at most 60 seconds of automatic waiting per call. Server `retry-after-ms` and `Retry-After` delays also apply to following chunks. Quota/billing errors, local timeouts, network errors and HTTP 408/5xx are not automatically resubmitted; a failed chunk may leave a partial transcript.

一時的な HTTP 429 エラーは最大2回、1回の呼び出しにつき合計60秒以内の待機で再試行します。サーバーの `retry-after-ms` と `Retry-After` は後続チャンクにも適用します。残高・利用枠不足、ローカルタイムアウト、通信障害、HTTP 408/5xx は自動再送しないため、一部の文字起こしが未完了になる場合があります。
