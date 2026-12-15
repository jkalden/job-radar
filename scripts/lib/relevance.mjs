// Relevance marks for the precision measurement (2026-12-15): pre-filled from
// the agent job list, completed by hand. Pure functions, no file system, no database.
import { normalizeCompany, normalizeTitle } from '../../src/lib/dedupe-key.js';

/** RFC 4180 text -> rows of cells; quoted cells may hold the delimiter, line breaks and "" for a quote. */
export function parseCsv(text, delimiter = ';') {
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  const value = String(text ?? '').replace(/^﻿/, '');
  for (let i = 0; i < value.length; i += 1) {
    const char = value[i];
    if (quoted) {
      if (char === '"' && value[i + 1] === '"') { cell += '"'; i += 1; } else if (char === '"') quoted = false;
      else cell += char;
    } else if (char === '"') quoted = true;
    else if (char === delimiter) { row.push(cell); cell = ''; }
    else if (char === '\n' || char === '\r') {
      if (char === '\r' && value[i + 1] === '\n') i += 1;
      row.push(cell); rows.push(row); row = []; cell = '';
    } else cell += char;
  }
  if (cell !== '' || row.length > 0) { row.push(cell); rows.push(row); }
  return rows.filter((r) => r.some((c) => c.trim() !== ''));
}

/** Rows with a header line -> objects keyed by the lower-case header; throws when a required column is missing. */
export function csvRecords(text, required, delimiter = ';') {
  const [header = [], ...rows] = parseCsv(text, delimiter);
  const keys = header.map((h) => h.trim().toLowerCase());
  const missing = required.filter((name) => !keys.includes(name));
  if (missing.length) throw new Error(`missing column(s): ${missing.join(', ')} (header: ${keys.join(';')})`);
  return rows.map((cells) => Object.fromEntries(keys.map((k, i) => [k, (cells[i] ?? '').trim()])));
}

/** Objects -> RFC 4180 text with the given columns. */
export function toCsv(records, columns, delimiter = ';') {
  const cell = (v) => { const s = String(v ?? ''); return /[";\r\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s; };
  return `${[columns.join(delimiter), ...records.map((r) => columns.map((c) => cell(r[c])).join(delimiter))].join('\n')}\n`;
}

/**
 * The posting's own number in its link, as "kind:id", or null:
 * Ashby UUID, Personio, Greenhouse, Recruitee, JOIN and LinkedIn ids.
 */
export function postingId(url) {
  const value = String(url ?? '').trim();
  let m;
  if ((m = /jobs\.ashbyhq\.com\/[^/]+\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i.exec(value))) return `ashby:${m[1].toLowerCase()}`;
  if ((m = /\.jobs\.personio\.(?:de|com)\/job\/(\d+)/i.exec(value))) return `personio:${m[1]}`;
  if ((m = /greenhouse\.io\/[^?#]*?\/jobs\/(\d+)/i.exec(value)) || (m = /[?&]gh_jid=(\d+)/i.exec(value))) return `greenhouse:${m[1]}`;
  if ((m = /([a-z0-9-]+)\.recruitee\.com\/o\/([a-z0-9-]+)/i.exec(value))) return `recruitee:${m[1].toLowerCase()}/${m[2].toLowerCase()}`;
  if ((m = /join\.com\/companies\/[^/]+\/(\d+)/i.exec(value))) return `join:${m[1]}`;
  if ((m = /linkedin\.com\/(?:comm\/)?jobs\/view\/(?:[^/?#]*-)?(\d{6,})/i.exec(value))) return `linkedin:${m[1]}`;
  return null;
}

/** Company key: legal forms and spaces do not tell companies apart. */
export const companyKey = (company) => normalizeCompany(company).replaceAll(' ', '');

const titleWords = (title) => normalizeTitle(title).split(' ').filter((w) => w && w !== 'remote');

/** Dice similarity of two titles, without gender marks and "remote": 1 for the same words. */
export function titleSimilarity(a, b) {
  const x = new Set(titleWords(a));
  const y = new Set(titleWords(b));
  if (x.size === 0 || y.size === 0) return 0;
  let shared = 0;
  for (const w of x) if (y.has(w)) shared += 1;
  return (2 * shared) / (x.size + y.size);
}

export const MIN_TITLE_SIMILARITY = 0.85;

/**
 * Finds the agent list entry of a radar job: first by the posting's number in
 * any of its links, then by company key and title similarity >= 0.85.
 * @param refs [{ firma, titel, url, passung }]
 * @returns (job: { company, title, urls: [..] }) -> { ref, how: 'id' | 'title', similarity } | null
 */
export function createRefMatcher(refs) {
  const byId = new Map();
  const byCompany = new Map();
  for (const ref of refs) {
    const id = postingId(ref.url);
    if (id && !byId.has(id)) byId.set(id, ref);
    const key = companyKey(ref.firma);
    if (key) (byCompany.get(key) ?? byCompany.set(key, []).get(key)).push(ref);
  }
  return (job) => {
    for (const url of job.urls ?? []) {
      const id = postingId(url);
      if (id && byId.has(id)) return { ref: byId.get(id), how: 'id', similarity: 1 };
    }
    let best = null;
    for (const ref of byCompany.get(companyKey(job.company)) ?? []) {
      const similarity = titleSimilarity(job.title, ref.titel);
      if (similarity >= MIN_TITLE_SIMILARITY && (!best || similarity > best.similarity)) best = { ref, how: 'title', similarity };
    }
    return best;
  };
}

/**
 * What a match from the agent list does to a job's mark. A mark set by hand
 * (source "jens") is never overwritten; no match changes nothing.
 * @returns { relevance: 'ja' | 'nein', source: 'agent' } or null for "leave as it is"
 */
export function agentMark(current, match) {
  if (current?.source === 'jens' || !match) return null;
  const fit = Number(String(match.ref.passung ?? '').replace(',', '.'));
  if (!Number.isFinite(fit)) return null;
  const relevance = fit >= 6 ? 'ja' : 'nein';
  if (current?.relevance === relevance && current?.source === 'agent') return null;
  return { relevance, source: 'agent' };
}

export const PROVISIONAL_OPEN_SHARE = 0.2;

/**
 * Precision of a set of postings from their marks.
 * @param rows [{ relevance: 'ja' | 'nein' | null, source: 'agent' | 'jens' | null }]
 * @returns { total, marked, relevant, agent, jens, open, precision (null when nothing is marked), provisional }
 *          provisional: more than 20 % of the set is not marked yet.
 */
export function precisionOf(rows) {
  const total = rows.length;
  const marked = rows.filter((r) => r.relevance === 'ja' || r.relevance === 'nein');
  const relevant = marked.filter((r) => r.relevance === 'ja').length;
  const agent = marked.filter((r) => r.source === 'agent').length;
  const jens = marked.filter((r) => r.source !== 'agent').length;
  const open = total - marked.length;
  return {
    total, marked: marked.length, relevant, agent, jens, open,
    precision: marked.length > 0 ? relevant / marked.length : null,
    provisional: total > 0 && open / total > PROVISIONAL_OPEN_SHARE,
  };
}
