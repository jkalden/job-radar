// Compares the job radar with a list of jobs that an agent-based search
// (Claude with web search) found: does the radar know every one of them, and
// would it show them? Pure functions; scripts/compare-agent.mjs does the I/O.
//
// The agent's list holds real postings, so lists and reports stay in private/.
import { canonicalUrl, hostOf } from '../../src/lib/canonical-url.js';
import { normalizeCompany, normalizeTitle } from '../../src/lib/dedupe-key.js';
import { splitCsvLine } from './csv.mjs';

// ---------------------------------------------------------------------------
// Reading the agent's list: CSV (";" or ","), a Markdown table, or any text
// with links (then only the links count).

const HEADERS = {
  title: ['titel', 'title', 'stelle', 'position', 'job'],
  company: ['firma', 'company', 'unternehmen', 'arbeitgeber', 'employer'],
  location: ['ort', 'location', 'standort'],
  url: ['url', 'link', 'anzeige'],
  source: ['quelle', 'source', 'portal', 'börse', 'boerse'],
  published: ['veroeffentlicht', 'veröffentlicht', 'published'],
  fit: ['passung', 'fit'],
};

const URL_IN_TEXT = /https?:\/\/[^\s<>"'()[\]|]+/g;

function columnIndexes(cells) {
  const names = cells.map((c) => c.trim().toLowerCase());
  const index = {};
  for (const [field, aliases] of Object.entries(HEADERS)) {
    const i = names.findIndex((n) => aliases.includes(n));
    if (i >= 0) index[field] = i;
  }
  return index.url !== undefined && (index.title !== undefined || index.company !== undefined) ? index : null;
}

function firstUrl(text) {
  const markdownLink = /\]\((https?:\/\/[^)\s]+)\)/.exec(text);
  if (markdownLink) return markdownLink[1];
  return (String(text).match(URL_IN_TEXT) ?? [])[0] ?? '';
}

function stripMarkdown(text) {
  return String(text ?? '').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/[*_`]/g, '').trim();
}

function rowsToEntries(rows, index) {
  return rows
    .map((cells) => {
      const get = (field) => (index[field] === undefined ? '' : stripMarkdown(cells[index[field]]));
      const url = firstUrl(cells[index.url] ?? '') || firstUrl(cells.join(' '));
      return {
        title: get('title'), company: get('company'), location: get('location'), source: get('source'), url,
        // Optional columns: only there when the list has them.
        ...(index.published !== undefined && { published: get('published') }),
        ...(index.fit !== undefined && { fit: get('fit') }),
      };
    })
    .filter((e) => e.url || e.title);
}

/** Text of the agent's list -> [{ title, company, location, source, url, published?, fit? }]. */
export function parseAgentList(text) {
  const lines = String(text ?? '').replace(/^﻿/, '').split(/\r?\n/);

  // Markdown table: | Titel | Firma | Link |
  const tableLines = lines.filter((l) => l.trim().startsWith('|'));
  if (tableLines.length >= 2) {
    const rows = tableLines
      .map((l) => l.trim().replace(/^\||\|$/g, '').split('|'))
      .filter((cells) => !cells.every((c) => /^\s*:?-{2,}:?\s*$/.test(c)));
    const index = columnIndexes(rows[0]);
    if (index) return rowsToEntries(rows.slice(1), index);
  }

  // CSV with a header line (possibly inside a ``` block)
  const csvLines = lines.filter((l) => l.trim() && !l.trim().startsWith('```'));
  for (const delimiter of [';', ',', '\t']) {
    const headerAt = csvLines.findIndex((l) => columnIndexes(splitCsvLine(l, delimiter)));
    if (headerAt >= 0) {
      const index = columnIndexes(splitCsvLine(csvLines[headerAt], delimiter));
      return rowsToEntries(csvLines.slice(headerAt + 1).map((l) => splitCsvLine(l, delimiter)), index);
    }
  }

  // Anything else: one entry per distinct link
  const urls = [...new Set((String(text).match(URL_IN_TEXT) ?? []).map((u) => u.replace(/[.,;:!?]+$/, '')))];
  return urls.map((url) => ({ title: '', company: '', location: '', source: '', url }));
}

// ---------------------------------------------------------------------------
// Matching against the radar's jobs

/**
 * Did the radar find the job itself? Not when it only has it from the agent's
 * list ('agent') or looked its text up afterwards ('lookup'): counting those
 * would measure the import against itself.
 */
export const foundByRadar = (job) => (job.sources ?? []).some((source) => source !== 'agent' && source !== 'lookup');

const tokens = (title) => new Set(normalizeTitle(title).split(' ').filter((t) => t.length > 1));

function titleSimilarity(a, b) {
  const x = tokens(a);
  const y = tokens(b);
  if (x.size === 0 || y.size === 0) return 0;
  let shared = 0;
  for (const t of x) if (y.has(t)) shared += 1;
  // Overlap relative to the shorter title: "AI Engineer" vs "AI Engineer (n8n, Remote)".
  return shared / Math.min(x.size, y.size);
}

function sameCompany(a, b) {
  const x = normalizeCompany(a);
  const y = normalizeCompany(b);
  if (!x || !y) return false;
  return x === y || x.startsWith(`${y} `) || y.startsWith(`${x} `);
}

/**
 * @param jobs radar jobs: [{ job_id, title, company, urls: [..], ... }]
 * @returns entry -> { job, how: 'url' | 'company+title' } or null
 */
export function createJobMatcher(jobs, { minTitleSimilarity = 0.75 } = {}) {
  const byUrl = new Map();
  for (const job of jobs) {
    for (const url of job.urls ?? []) {
      const key = canonicalUrl(url);
      if (key) byUrl.set(key, job);
    }
  }
  return (entry) => {
    const url = canonicalUrl(entry.url);
    if (url && byUrl.has(url)) return { job: byUrl.get(url), how: 'url' };
    if (!entry.title || !entry.company) return null;
    let best = null;
    for (const job of jobs) {
      if (!sameCompany(entry.company, job.company)) continue;
      const score = titleSimilarity(entry.title, job.title);
      if (score >= minTitleSimilarity && (!best || score > best.score)) best = { job, score };
    }
    return best ? { job: best.job, how: 'company+title' } : null;
  };
}

// ---------------------------------------------------------------------------
// Why the radar does not have a job

const MAIL_ONLY = [
  [/(^|\.)linkedin\.com$/, 'LinkedIn'],
  [/(^|\.)stepstone\.[a-z]+$/, 'StepStone'],
  [/(^|\.)indeed\.[a-z.]+$/, 'Indeed'],
  [/(^|\.)arbeitsagentur\.de$/, 'Bundesagentur'],
  [/(^|\.)xing\.com$/, 'XING'],
  [/(^|\.)glassdoor\.[a-z.]+$/, 'Glassdoor'],
];
const CONNECTED = [
  [/(^|\.)arbeitnow\.(com|co\.uk)$/, 'arbeitnow'],
  [/(^|\.)jobicy\.com$/, 'jobicy'],
  [/(^|\.)himalayas\.app$/, 'himalayas'],
];

function host(url) {
  return hostOf(canonicalUrl(url)) ?? '';
}

/**
 * @param entry   a job of the agent's list that the radar does not have
 * @param inScope market scope filter (src/lib/scope.js) for a title-only check
 * @returns { reason, detail }
 */
export function explainMiss(entry, inScope) {
  const h = host(entry.url);
  const mailOnly = MAIL_ONLY.find(([pattern]) => pattern.test(h));
  if (mailOnly) {
    return { reason: 'mail_only', detail: `${mailOnly[1]}: nur über Job-Alert-Mails erreichbar (Stufe 7/8), Seiten werden nicht abgerufen` };
  }
  const titleInScope = entry.title ? inScope({ title: entry.title, tags: [], description: '' }).in_scope : null;
  const connected = CONNECTED.find(([pattern]) => pattern.test(h));
  if (connected) {
    if (titleInScope === false) {
      return { reason: 'scope', detail: `${connected[1]} ist angebunden, aber der Titel trifft kein Stichwort des Marktausschnitts (vielleicht nur der Text)` };
    }
    return { reason: 'not_fetched', detail: `${connected[1]} ist angebunden, die Stelle kam aber in keinem Abruf vor (Abruffenster, Suchbegriffe oder Land)` };
  }
  return { reason: 'other_source', detail: h ? `${h}: Quelle nicht angebunden (z. B. Karriereseite oder andere Börse)` : 'kein Link' };
}

// ---------------------------------------------------------------------------
// The whole comparison

/**
 * @param entries agent list (parseAgentList)
 * @param jobs    radar jobs with { job_id, title, company, urls, sources, outcome, rule_reasons, first_seen_at }
 * @param inScope market scope filter
 */
export function compareWithAgent(entries, jobs, inScope) {
  const match = createJobMatcher(jobs);
  const rows = entries.map((entry) => {
    const found = match(entry);
    if (!found) return { entry, status: 'missing', ...explainMiss(entry, inScope) };
    const { job, how } = found;
    const status = job.outcome === 'rules_passed' || job.outcome === 'model_scored' || job.outcome === 'unclear'
      ? 'shown'
      : job.outcome === 'rules_rejected' ? 'rejected' : 'pending';
    const reasons = (job.rule_reasons ?? []).map((r) => `${r.rule}: ${r.detail}`).join(', ');
    return { entry, status, how, job, detail: status === 'rejected' ? `von den Regeln aussortiert (${reasons})` : '' };
  });
  const count = (status) => rows.filter((r) => r.status === status).length;
  const missing = rows.filter((r) => r.status === 'missing');
  const byReason = {};
  for (const r of missing) byReason[r.reason] = (byReason[r.reason] ?? 0) + 1;
  return {
    total: rows.length,
    known: rows.length - missing.length,
    shown: count('shown'),
    rejected: count('rejected'),
    pending: count('pending'),
    missing: missing.length,
    missingByReason: byReason,
    rows,
  };
}

const MISS_LABELS = {
  mail_only: 'nur per Mail-Alert erreichbar',
  scope: 'außerhalb des Marktausschnitts',
  not_fetched: 'angebundene Quelle, nicht abgerufen',
  other_source: 'Quelle nicht angebunden',
};

const cell = (value) => String(value ?? '').replace(/\|/g, '/').replace(/\s+/g, ' ').trim();
const pct = (n, total) => (total ? `${Math.round((n / total) * 100)} %` : '–');

/** Markdown report for private/. */
export function formatReport(result, { listName, date }) {
  const { total } = result;
  const lines = [
    `# Job-Radar vs. Agenten-Suche: ${listName}`,
    '',
    `Erstellt ${date}. Ziel: Das Radar kennt jede Stelle der Agenten-Suche und zeigt sie an.`,
    '',
    '| | Stellen | Anteil |',
    '|---|---:|---:|',
    `| Agenten-Suche gesamt | ${total} | |`,
    `| Radar kennt die Stelle | ${result.known} | ${pct(result.known, total)} |`,
    `| … und würde sie zeigen (Regeln bestanden) | ${result.shown} | ${pct(result.shown, total)} |`,
    `| … aber Regeln sortieren sie aus | ${result.rejected} | ${pct(result.rejected, total)} |`,
    `| … noch nicht geprüft | ${result.pending} | ${pct(result.pending, total)} |`,
    `| Radar kennt die Stelle nicht | ${result.missing} | ${pct(result.missing, total)} |`,
  ];
  for (const [reason, n] of Object.entries(result.missingByReason)) {
    lines.push(`| … davon ${MISS_LABELS[reason] ?? reason} | ${n} | ${pct(n, total)} |`);
  }
  lines.push('', '## Einzelne Stellen', '', '| Status | Titel | Firma | Link | Radar | Hinweis |', '|---|---|---|---|---|---|');
  const order = { missing: 0, rejected: 1, pending: 2, shown: 3 };
  const label = { missing: 'fehlt', rejected: 'aussortiert', pending: 'ungeprüft', shown: 'gefunden' };
  for (const r of [...result.rows].sort((a, b) => order[a.status] - order[b.status])) {
    const radar = r.job ? `#${r.job.job_id} via ${(r.job.sources ?? []).join(', ')} (${r.how})` : '';
    lines.push(`| ${label[r.status]} | ${cell(r.entry.title)} | ${cell(r.entry.company)} | ${cell(r.entry.url)} | ${cell(radar)} | ${cell(r.detail)} |`);
  }
  return `${lines.join('\n')}\n`;
}
