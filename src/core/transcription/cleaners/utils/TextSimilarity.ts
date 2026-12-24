export function normalizeForComparison(text: string): string {
  // Signs, separators and unit capitalization can change the meaning of a measurement.
  if (/\p{N}/u.test(text)) {
    return text.trim().normalize('NFC');
  }
  const normalized = text.trim().normalize('NFKC').toLowerCase();
  let out = '';

  for (let i = 0; i < normalized.length; i++) {
    let ch = normalized[i] ?? '';
    if (!ch) {
      continue;
    }

    // Unify katakana to hiragana for comparison
    const code = ch.charCodeAt(0);
    if (code >= 0x30A1 && code <= 0x30F6) {
      ch = String.fromCharCode(code - 0x60);
    }

    // Drop whitespace / punctuation / symbols / format controls (e.g., zero-width chars)
    if (/[\p{White_Space}\p{P}\p{S}\p{Cf}]/u.test(ch)) {
      continue;
    }

    out += ch;
  }

  return out;
}
