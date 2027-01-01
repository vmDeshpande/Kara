const ZERO_WIDTH = /[\u200B-\u200F\u2060-\u2064\uFEFF]/g;

const EMOJI_SEQUENCE = new RegExp(
  [
    "\\p{RI}{2}",
    "\\p{Extended_Pictographic}(?:\\uFE0F|\\p{Emoji_Modifier}|\\u200D\\p{Extended_Pictographic})*",
    "(?:[\\p{Extended_Pictographic}0-9#*])\\uFE0F?\\u20E3",
    "[\\u{1F1E6}-\\u{1F1FF}]{2}",
    "[\\u{E0020}-\\u{E007E}]",
  ].join("|"),
  "gu",
);

const LEFTOVER_EMOJI_PARTS = /[\uFE0F\u{E0020}-\u{E007E}\p{Emoji_Modifier}]/gu;

const IMAGE_OR_LINK = /!?\[([^\]]*)\]\([^)]*\)/g;
const REFERENCE_LINK = /!?\[([^\]]*)\]\[[^\]]*\]/g;
const LINK_DEFINITION = /^\s{0,3}\[[^\]\n]+\]:\s*\S.*$/gm;
const AUTOLINK = /<(https?:\/\/[^>\s]+)>/g;
const CODE_FENCE = /```[^\n]*\n?([\s\S]*?)```/g;
const INLINE_CODE = /(`+)([^`\n]*)\1/g;
const HEADING = /^\s{0,3}#{1,6}\s+/gm;
const LIST_ITEM = /^\s*(?:[-*+]|\d+[.)])\s+/gm;
const BLOCK_QUOTE = /^\s*>\s?/gm;
const HORIZONTAL_RULE = /^\s{0,3}(?:-{3,}|\*{3,}|_{3,})\s*$/gm;
const STRIKETHROUGH = /~~([^~\n]+)~~/g;
const STRONG = /(?<![\w*])\*\*(?!\s)([^\n*]+?)(?<!\s)\*\*(?![\w*])/g;
const ITALIC = /(?<![\w*])\*(?!\s)([^\n*]+?)(?<!\s)\*(?![\w*])/g;
const STRONG_UNDERSCORE = /(?<![\w])__(?!\s)([^\n_]+?)(?<!\s)__(?![\w])/g;
const ITALIC_UNDERSCORE = /(?<![\w])_(?!\s)([^\n_]+?)(?<!\s)_(?![\w])/g;

const PROTECTED_PERIODS: readonly RegExp[] = [
  /\b(?:e\.g|i\.e|etc|vs|cf|al|et al)\./gi,
  /\b(?:Mr|Mrs|Ms|Dr|Prof|Sr|Jr|St)\./g,
  /(\d)\.(\d)/g,
];

const RESTORE: readonly [token: string, value: string][] = [["\u0000DOT\u0000", "."]];

function protectPeriods(value: string): string {
  return PROTECTED_PERIODS.reduce((current, pattern) => current.replace(pattern, (match) => match.replace(/\.$/, "\u0000DOT\u0000")), value);
}

function stripEmoji(value: string): string {
  return value.replace(EMOJI_SEQUENCE, "").replace(LEFTOVER_EMOJI_PARTS, "");
}

function restoreProtections(value: string): string {
  return RESTORE.reduce((current, [token, replacement]) => current.split(token).join(replacement), value);
}

export function normalizeForSpeech(input: string): string {
  if (typeof input !== "string") return "";
  let value = input.replace(ZERO_WIDTH, "");
  value = value.replace(IMAGE_OR_LINK, "$1");
  value = value.replace(REFERENCE_LINK, "$1");
  value = value.replace(LINK_DEFINITION, "");
  value = value.replace(AUTOLINK, "$1");
  value = value.replace(CODE_FENCE, (_match, content: string) => content.trim());
  value = value.replace(INLINE_CODE, (_match, _markers: string, content: string) => content);
  value = value.replace(HEADING, "");
  value = value.replace(LIST_ITEM, "");
  value = value.replace(BLOCK_QUOTE, "");
  value = value.replace(HORIZONTAL_RULE, "");
  value = value.replace(STRIKETHROUGH, "$1");
  value = value.replace(STRONG, "$1");
  value = value.replace(ITALIC, "$1");
  value = value.replace(STRONG_UNDERSCORE, "$1");
  value = value.replace(ITALIC_UNDERSCORE, "$1");
  value = stripEmoji(value);
  value = protectPeriods(value);
  value = value.replace(/\s+/g, " ").trim();
  value = restoreProtections(value);
  value = value.replace(/\s+/g, " ").trim();
  return value;
}

export interface SpeechChunkOptions {
  readonly maxChars?: number;
  readonly minChars?: number;
}

export function planSpeechChunks(input: string, options: SpeechChunkOptions = {}): readonly string[] {
  const maxChars = Math.max(80, Math.floor(options.maxChars ?? 360));
  const minChars = Math.max(1, Math.min(options.minChars ?? 140, maxChars));
  const text = normalizeForSpeech(input).replace(/\s+/g, " ").trim();
  if (!text) return [];

  const sentences = text.split(/(?<=[.!?…])\s+/);
  const chunks: string[] = [];
  let current = "";

  const flush = (): void => {
    if (current.trim()) chunks.push(current.trim());
    current = "";
  };

  for (const sentence of sentences) {
    const part = sentence.trim();
    if (!part) continue;
    if (part.length > maxChars) {
      flush();
      let remaining = part;
      while (remaining.length > maxChars) {
        const slice = remaining.slice(0, maxChars);
        const splitAt = slice.lastIndexOf(" ");
        const breakpoint = splitAt > Math.floor(maxChars * 0.6) ? splitAt : maxChars;
        chunks.push(remaining.slice(0, breakpoint).trim());
        remaining = remaining.slice(breakpoint).trimStart();
      }
      if (remaining) chunks.push(remaining);
      continue;
    }
    if (current && current.length + part.length + 1 > maxChars) {
      if (current.length >= minChars) flush();
      else if (chunks.length === 0) {
        const splitAt = current.lastIndexOf(" ");
        const breakpoint = splitAt > Math.floor(current.length * 0.6) ? splitAt : current.length;
        chunks.push(current.slice(0, breakpoint).trim());
        current = current.slice(breakpoint).trimStart();
      }
    }
    current = current ? `${current} ${part}` : part;
  }
  if (current.trim()) {
    const last = chunks[chunks.length - 1];
    if (last && current.length < minChars && last.length + current.length + 1 <= maxChars) {
      chunks[chunks.length - 1] = `${last} ${current}`;
    } else {
      flush();
    }
  }
  return chunks.filter((chunk) => chunk.length > 0);
}

export const normalizeSpeechText = normalizeForSpeech;
export const normalizeTextForSpeech = normalizeForSpeech;
export const splitSpeechChunks = planSpeechChunks;