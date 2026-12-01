// Keyword matching on whole words, used for the market scope and later for
// the rules and the skill tagger.
//
//   "ki"               matches "KI-Entwickler", not "Kiel"
//   "automatisier*"    matches any word that starts with it
//   "*automatisierung" matches any word that ends with it ("Prozessautomatisierung")
//   "prompt engineer"  also matches "Prompt-Engineer"
//
// Matching ignores case, umlaut spelling and accents (see fold in text.js).
import { fold, squash } from './text.js';

const WORD_CHAR = '[\\p{L}\\p{N}]';

function escapeRegex(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function compile(keyword) {
  const raw = squash(keyword);
  const core = fold(raw.replace(/^\*+|\*+$/g, ''));
  const parts = core.split(/[\s-]+/).filter(Boolean).map(escapeRegex);
  if (parts.length === 0) return null;
  const left = raw.startsWith('*') ? '' : `(?<!${WORD_CHAR})`;
  const right = raw.endsWith('*') ? '' : `(?!${WORD_CHAR})`;
  return { keyword: raw, pattern: new RegExp(left + parts.join('[\\s-]+') + right, 'u') };
}

/**
 * Compiles a keyword list once and returns a function that lists the
 * keywords found in a text, in the order of the list.
 */
export function createMatcher(keywords) {
  const compiled = (Array.isArray(keywords) ? keywords : []).map(compile).filter(Boolean);
  return (text) => {
    const folded = fold(text);
    return compiled.filter(({ pattern }) => pattern.test(folded)).map(({ keyword }) => keyword);
  };
}
