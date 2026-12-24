import assert from 'node:assert/strict';
import test from 'node:test';

import { verifyHistory, verifyTranscript } from './verify-long-form-transcript.mjs';

const completeTranscript = [
  ...Array.from({ length: 20 }, (_, index) => `識別番号は${1001 + index}です。`),
  '最後の合言葉はシリウスです。',
  'これで合成音声を終了します。'
].join('\n');

test('accepts a complete ordered long-form transcript', () => {
  assert.deepEqual(verifyTranscript(completeTranscript), []);
  assert.deepEqual(verifyTranscript(completeTranscript.replace('は1001', 'は、１００１')), []);
});

test('rejects repeated or reordered markers at chunk boundaries', () => {
  const duplicate = completeTranscript.replace('は1015です。', 'は1015です。識別番号は1015です。');
  assert.ok(verifyTranscript(duplicate).some((failure) => failure.includes('1015')));
  const swapped = completeTranscript.replace(/101[45]/g, (id) => id === '1014' ? '1015' : '1014');
  assert.ok(verifyTranscript(swapped).some((failure) => failure.includes('順序')));
});

test('ignores filenames, longer numbers and the spoken closing range', () => {
  const missing = completeTranscript.replace('識別番号は1001です。', 'source: 1001.wav')
    .replace('は1020です', 'は10200です');
  const failures = verifyTranscript(missing + '識別番号1001から1020まで');
  assert.equal(failures.length, 2);
  assert.ok(failures[0].includes('1001'));
  assert.ok(failures[1].includes('1020'));
});

test('requires whole identifiers and ignores the closing range even with a topic marker', () => {
  assert.deepEqual(verifyTranscript(completeTranscript + '識別番号は1001から1020まで'), []);
  assert.ok(verifyTranscript(completeTranscript.replace('1001', '1001.5')).some(failure => failure.includes('1001')));
});

test('accepts equivalent spoken numbers while detecting mixed-script duplicates', () => {
  const spoken = completeTranscript.replace('1001', '千一').replace('1010', '千十')
    .replace('1015', '千十五').replace('1020', '千二十');
  assert.deepEqual(verifyTranscript(spoken), []);
  assert.ok(verifyTranscript(spoken + '識別番号は1015です。').some(failure => failure.includes('重複')));
});

test('detects missing identifiers and truncation', () => {
  const failures = verifyTranscript(completeTranscript.replace('識別番号は1013です。', ''));
  assert.ok(failures.some((failure) => failure.includes('1013')));
});

test('detects a missing-placeholder marker', () => {
  const failures = verifyTranscript(`${completeTranscript}\n【欠損: 120.0秒】`);
  assert.ok(failures.some((failure) => failure.includes('欠損プレースホルダー')));
});

test('accepts a completed multi-chunk history item', () => {
  const state = {
    history: {
      items: [{
        inputFileName: 'sample.wav',
        status: 'completed',
        totalChunks: 3,
        completedChunks: 3
      }]
    }
  };
  assert.deepEqual(verifyHistory(state, 'sample.wav'), []);
});

test('detects incomplete or single-chunk history', () => {
  const state = {
    history: {
      items: [{
        inputFileName: 'sample.wav',
        status: 'partial',
        totalChunks: 1,
        completedChunks: 0
      }]
    }
  };
  assert.equal(verifyHistory(state, 'sample.wav').length, 3);
});
