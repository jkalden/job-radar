// Text helpers shared by the normalizers. Pure functions, no n8n globals.

const NAMED_ENTITIES = new Map([
  ['amp', '&'],
  ['lt', '<'],
  ['gt', '>'],
  ['quot', '"'],
  ['apos', "'"],
  ['nbsp', ' '],
  ['auml', 'ä'],
  ['ouml', 'ö'],
  ['uuml', 'ü'],
  ['Auml', 'Ä'],
  ['Ouml', 'Ö'],
  ['Uuml', 'Ü'],
  ['szlig', 'ß'],
  ['euro', '€'],
  ['ndash', '–'],
  ['mdash', '—'],
  ['hellip', '…'],
]);

/** Collapses all whitespace to single spaces. Non-strings become ''. */
export function squash(value) {
  return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
}

/** Decodes numeric entities and the named ones that show up in job postings. One pass only. */
export function decodeEntities(text) {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, body) => {
    if (body[0] !== '#') return NAMED_ENTITIES.get(body) ?? match;
    const code = /^#x/i.test(body) ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : match;
  });
}

/**
 * Turns an HTML job description into plain text with line breaks.
 * This is not a sanitizer: the result is only ever used as plain text
 * (keyword matching, model input), never rendered as HTML.
 */
export function htmlToText(html) {
  if (typeof html !== 'string') return '';
  const once = stripHtml(html);
  // Some postings arrive with their markup entity-encoded ("&lt;p&gt;"): the
  // first pass decodes it into tags, a second pass removes them.
  return /<\/?[a-z][a-z0-9]*\b[^>]*>/i.test(once) ? stripHtml(once) : once;
}

function stripHtml(html) {
  const text = html
    .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<li\b[^>]*>/gi, '\n- ')
    .replace(/<\/?(p|div|br|h[1-6]|ul|ol|li|tr|table|section|article|header|footer|blockquote)\b[^>]*>/gi, '\n')
    .replace(/<[^>]+>/g, ' ');
  return decodeEntities(text)
    .replace(/[^\S\n]+/g, ' ')
    .replace(/ ?\n ?/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * Lowercases and reduces text to plain ASCII-like letters for comparisons:
 * "Müller" and "Mueller" become the same, accents are dropped.
 */
export function fold(value) {
  return squash(value)
    .normalize('NFC')
    .toLowerCase()
    .replace(/ä/g, 'ae')
    .replace(/ö/g, 'oe')
    .replace(/ü/g, 'ue')
    .replace(/ß/g, 'ss')
    .normalize('NFKD')
    .replace(/\p{M}/gu, '');
}
