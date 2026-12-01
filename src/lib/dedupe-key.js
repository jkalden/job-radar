// Builds the key that recognizes the same posting across sources:
// normalized company + normalized title. Location is deliberately not part
// of it, because sources spell locations too differently ("Berlin",
// "Berlin, Deutschland", "Remote"). Trade-off: the same title at the same
// company in two cities counts as one posting.
import { fold } from './text.js';

// Legal forms that sources add or leave out at will.
const LEGAL_FORMS = new Set([
  'gmbh',
  'mbh',
  'ggmbh',
  'ag',
  'se',
  'kg',
  'kgaa',
  'ohg',
  'ug',
  'haftungsbeschraenkt',
  'gbr',
  'ev',
  'eg',
  'co',
  'inc',
  'ltd',
  'limited',
  'llc',
  'plc',
  'corp',
  'bv',
  'nv',
  'sa',
  'sas',
  'sarl',
  'srl',
]);

// (m/w/d), (w/m/d), (f/m/x), m|w|d ... with or without brackets.
const GENDER_LETTERS = /\(?(?<![\p{L}\p{N}])(?:[mwfdx]\s*[/|,]\s*){1,3}[mwfdx](?![\p{L}\p{N}])\)?/gu;
const GENDER_WORDS = /\(\s*(?:all genders|alle geschlechter|gn|divers)\s*\)/g;
// Entwickler:in, Entwickler*innen, Entwickler/in, Entwickler/-in
const GENDER_SUFFIX = /(?<=\p{L})[*:_/]-?in(?:nen)?(?![\p{L}\p{N}])/gu;

export function normalizeCompany(company) {
  const tokens = fold(company)
    .replace(/[.'’]/g, '') // "e.V." -> "ev", "Co." -> "co"
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .split(' ')
    .filter(Boolean);
  // Strip legal forms from the end, but never the whole name.
  while (tokens.length > 1 && LEGAL_FORMS.has(tokens.at(-1))) tokens.pop();
  return tokens.join(' ');
}

export function normalizeTitle(title) {
  return fold(title)
    .replace(GENDER_LETTERS, ' ')
    .replace(GENDER_WORDS, ' ')
    .replace(GENDER_SUFFIX, '')
    .replace(/[^\p{L}\p{N}+#]+/gu, ' ') // keep "c++" and "c#" apart
    .trim();
}

/** Returns "company|title", or null when either part is empty. */
export function dedupeKey(company, title) {
  const companyPart = normalizeCompany(company);
  const titlePart = normalizeTitle(title);
  return companyPart && titlePart ? `${companyPart}|${titlePart}` : null;
}
