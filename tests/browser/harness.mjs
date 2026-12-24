import { APITranscriptionModal } from '../../src/ui/ApiTranscriptionModal';
import { DEFAULT_API_SETTINGS } from '../../src/ApiSettings';
import { readMediaDuration } from '../../src/infrastructure/audio/MediaDuration';
import { initializeTranslations } from '../../src/i18n';
import en from '../../src/i18n/translations/en';
import { Component } from './obsidian.mjs';

initializeTranslations({ en });
window.readMediaDuration = readMediaDuration;
const createApp = (resource, calls, metadataUnavailable = false) => ({ vault: {
  getResourcePath: () => metadataUnavailable ? '/missing.mp4' : resource,
  readBinary: async () => {
    calls.reads++;
    return (await fetch(resource)).arrayBuffer();
  },
  getAllFolders: () => [{ path: '' }, { path: 'Transcriptions' }],
  getAbstractFileByPath: () => null,
  createFolder: async () => undefined
} });
window.openMedia = async (name, size, { failDecode = false, closeImmediately = false, metadataUnavailable = false } = {}) => {
  const resource = `/fixtures/${name}`;
  const calls = { reads: 0, estimates: [] };
  const app = createApp(resource, calls, metadataUnavailable);
  const file = { name, path: name, extension: name.split('.').pop(), stat: { size } };
  const modal = new APITranscriptionModal(app, new Component(), {}, file, structuredClone(DEFAULT_API_SETTINGS));
  modal.timeRangeEl = modal.contentEl.createDiv();
  // Cost rendering is unrelated, but verify the duration fed to it is accurate.
  modal.displayCostEstimate = async () => { calls.estimates.push(modal.audioDuration); };
  window.activeModal = modal;
  const originalDecode = AudioContext.prototype.decodeAudioData;
  if (failDecode) AudioContext.prototype.decodeAudioData = async () => { throw new Error('Unsupported audio codec'); };
  const pending = modal.loadTimeRangeControls(modal.contentEl.createDiv({ text: 'Loading' }));
  if (closeImmediately) modal.onClose();
  try { await pending; } finally { AudioContext.prototype.decodeAudioData = originalDecode; }
  return { ...calls, duration: modal.audioDuration };
};

window.openStartScreen = async (name, size) => {
  document.body.replaceChildren();
  const resource = `/fixtures/${name}`;
  const calls = { reads: 0, estimates: [], saved: 0, updates: 0 };
  const settings = structuredClone(DEFAULT_API_SETTINGS);
  const transcriber = {
    estimateCost: async () => ({ cost: 0.03, details: { minutes: 5 } }),
    updateSettings: () => { calls.updates++; },
    isTranscribing: () => false,
    transcribe: async (file, start, end) => {
      window.startedTranscription = { name: file.name, start, end };
      return '';
    }
  };
  const file = { name, path: `Media/${name}`, extension: name.split('.').pop(), stat: { size } };
  const modal = new APITranscriptionModal(
    createApp(resource, calls),
    new Component(),
    transcriber,
    file,
    settings,
    undefined,
    async () => { calls.saved++; }
  );
  window.activeModal = modal;
  modal.onOpen();
  const deadline = performance.now() + 30000;
  while (!document.querySelector('.ait-time-field')) {
    if (performance.now() > deadline) throw new Error('Start screen did not finish loading');
    await new Promise(resolve => setTimeout(resolve, 10));
  }
  return { calls, settings };
};

// Exercise both production decoding routes, including the embedded WMA worker.
window.decodeMediaRange = async (name, route) => {
  const { WebAudioEngine } = await import('../../src/infrastructure/audio/WebAudioEngine');
  const { AudioConverter } = await import('../../src/vad/utils/AudioConverter');
  const buffer = await (await fetch(`/fixtures/${name}`)).arrayBuffer();
  const extension = name.split('.').pop();
  const engine = new WebAudioEngine({ targetSampleRate: 16000, targetChannels: 1, targetBitDepth: 16, enableVAD: false });
  const converter = new AudioConverter();
  try {
    if (route === 'engine') {
      const decoded = await engine.process({ data: buffer, extension, fileName: name, size: buffer.byteLength }, { startTime: 1, endTime: 2 });
      return { duration: decoded.duration, samples: decoded.pcmData.length, peak: Math.max(...decoded.pcmData.map(Math.abs)) };
    }
    const decoded = await converter.decodeAudioFile(buffer, extension, { rangeStart: 1, rangeEnd: 2, targetSampleRate: 16000 });
    return { duration: decoded.audioData.length / decoded.sampleRate, samples: decoded.audioData.length, peak: Math.max(...decoded.audioData.map(Math.abs)) };
  } finally {
    await engine.cleanup();
    await converter.cleanup();
  }
};

// Exercise the real browser codecs without making a transcription request.
window.checkUpload = async (name, route) => {
  const { optionalOpusUpload } = await import('../../src/infrastructure/audio/OptionalUpload');
  const { prepareVideoAudio } = await import('../../src/infrastructure/audio/VideoAudio');
  const { AudioPipeline } = await import('../../src/core/audio/AudioPipeline');
  const { WebAudioEngine } = await import('../../src/infrastructure/audio/WebAudioEngine');
  const { WebAudioChunkingService } = await import('../../src/infrastructure/audio/WebAudioChunkingService');
  const data = await (await fetch('/fixtures/' + name)).arrayBuffer();
  const extension = name.split('.').pop();
  const started = performance.now();
  const context = new AudioContext({ sampleRate: 16000 });
  const audioConfig = { targetSampleRate: 16000, targetChannels: 1, targetBitDepth: 16, enableVAD: false };
  const engine = new WebAudioEngine(audioConfig);
  try {
    if (route === 'chunks') {
      const service = new WebAudioChunkingService({ constraints: {
        maxSizeMB: 25, maxDurationSeconds: 1500, chunkDurationSeconds: 300, recommendedOverlapSeconds: 30
      }, optimizeBoundaries: true });
      service.setPreferredChunkDuration(300);
      const pipeline = new AudioPipeline({ model: 'gpt-transcribe', audioProcessor: engine, audioConfig, chunkingService: service });
      const { chunks } = await pipeline.process({ data, extension, size: data.byteLength, fileName: name });
      const ms = performance.now() - started;
      const results = [];
      for (const chunk of chunks) {
        const bytes = chunk.data.byteLength;
        const decoded = await context.decodeAudioData(chunk.data);
        results.push({ start: chunk.startTime, end: chunk.endTime, codec: chunk.codec, duration: decoded.duration, bytes });
      }
      return { ms, results };
    }
    const output = route === 'optional'
      ? await optionalOpusUpload(data, extension, 'gpt-transcribe')
      : prepareVideoAudio(data, extension);
    if (!output) return null;
    const body = output.data ?? output;
    const bytes = body.byteLength;
    const ms = performance.now() - started;
    const decoded = await context.decodeAudioData(body);
    return { bytes, ms, duration: decoded.duration, extension: output.extension, audioOnly: output.audioOnly };
  } finally {
    await engine.cleanup();
    await context.close();
  }
};
