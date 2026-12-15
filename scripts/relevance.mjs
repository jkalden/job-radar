// Relevance marks for the precision measurement (2026-12-15). Needs the running radar.
//
//   npm run relevance -- prefill            marks Treffer and Prüffälle from data/private/agent_ref.csv
//                                            (passung >= 6: ja, else nein; source "agent") and writes
//                                            the unmatched ones (at most 30, best score first) to
//                                            data/private/zu_bewerten_<date>.csv
//   npm run relevance -- import <file.csv>  takes the column "relevant" (ja/nein) of that file back
//                                            as marks by hand (source "jens")
//
// A mark by hand is never overwritten by the agent list. A mark applies to the
// posting, so to every stored variant of it (posting_key). The files hold real
// postings and stay in data/private/.
import { readFileSync, writeFileSync } from 'node:fs';
import { agentMark, createRefMatcher, csvRecords, toCsv } from './lib/relevance.mjs';
import { radarExecute, radarQuery } from './lib/stack.mjs';

const [command, file] = process.argv.slice(2);
const date = new Date().toISOString().slice(0, 10);

// Why a posting needs the candidate's verdict: it is not in the agent list, plus
// what the radar left open and the model's own reason (untrusted text, data only).
function whyToRate(p) {
  const clip = (text, n) => { const t = String(text ?? '').replace(/\s+/g, ' ').trim(); return t.length > n ? `${t.slice(0, n - 1)}…` : t; };
  const list = (v) => (Array.isArray(v) ? v.filter(Boolean) : []);
  return [
    'nicht in der Agentenliste',
    list(p.review_points).length ? `zu klären: ${list(p.review_points).join(', ')}` : '',
    list(p.notes).length ? `Hinweis: ${list(p.notes).join(', ')}` : '',
    p.confidence === 'low' ? 'nur nach Titel bewertet' : '',
    p.reason ? `Radar: ${clip(p.reason, 160)}` : '',
  ].filter(Boolean).join(' | ');
}

function writeMarks(marks) {
  if (marks.length === 0) return;
  const payload = JSON.stringify(marks);
  if (payload.includes('$rows$')) throw new Error('delimiter inside the data');
  // The guard on relevance_source keeps a mark by hand when the agent list writes.
  radarExecute(`
    UPDATE jobs j
    SET relevance = m.relevance, relevance_at = now(), relevance_source = m.source
    FROM jsonb_to_recordset($rows$${payload}$rows$::jsonb) AS m (posting text, relevance text, source text)
    WHERE COALESCE(j.posting_key, j.id::text) = m.posting
      AND (m.source = 'jens' OR j.relevance_source IS DISTINCT FROM 'jens');`);
}

if (command === 'prefill') {
  const refs = csvRecords(readFileSync('data/private/agent_ref.csv', 'utf8'), ['firma', 'titel', 'url', 'passung']);
  const match = createRefMatcher(refs);
  const postings = radarQuery(`
    SELECT DISTINCT ON (COALESCE(j.posting_key, j.id::text))
           COALESCE(j.posting_key, j.id::text) AS posting, j.id AS job_id, j.company, j.title, j.url,
           e.result, e.fit, e.review_points, e.notes, e.reason, e.confidence,
           (SELECT array_agg(DISTINCT x.url) FROM jobs x JOIN job_sources s ON s.job_id = x.id
            WHERE COALESCE(x.posting_key, x.id::text) = COALESCE(j.posting_key, j.id::text)) || j.url AS urls,
           (SELECT relevance FROM jobs x WHERE COALESCE(x.posting_key, x.id::text) = COALESCE(j.posting_key, j.id::text)
              AND x.relevance IS NOT NULL ORDER BY x.relevance_at DESC LIMIT 1) AS relevance,
           (SELECT relevance_source FROM jobs x WHERE COALESCE(x.posting_key, x.id::text) = COALESCE(j.posting_key, j.id::text)
              AND x.relevance IS NOT NULL ORDER BY x.relevance_at DESC LIMIT 1) AS source
    FROM jobs j JOIN evaluations e ON e.job_id = j.id
    WHERE e.outcome = 'model_scored' AND e.result IN ('treffer', 'prueffall')
    ORDER BY COALESCE(j.posting_key, j.id::text), e.fit DESC, j.id`);

  const marks = [];
  const unmatched = [];
  const count = { id: 0, title: 0, jens: 0, unchanged: 0 };
  for (const p of postings) {
    const found = match({ company: p.company, title: p.title, urls: p.urls ?? [] });
    if (found) count[found.how] += 1;
    const mark = agentMark({ relevance: p.relevance, source: p.source }, found);
    if (mark) marks.push({ posting: p.posting, ...mark });
    else if (found && p.source === 'jens') count.jens += 1;
    else if (found) count.unchanged += 1;
    if (!found && !p.relevance) unmatched.push(p);
  }
  writeMarks(marks);

  const out = `data/private/zu_bewerten_${date}.csv`;
  const toRate = unmatched.sort((a, b) => b.fit - a.fit || a.job_id - b.job_id).slice(0, 30)
    .map((p) => ({ id: p.job_id, firma: p.company, titel: p.title, url: p.url, klasse: p.result === 'prueffall' ? 'Prüffall' : 'Treffer', score: p.fit, warum: whyToRate(p), relevant: '' }));
  writeFileSync(out, toCsv(toRate, ['id', 'firma', 'titel', 'url', 'klasse', 'score', 'warum', 'relevant']), 'utf8');
  console.log(`${postings.length} Treffer/Prüffälle; matched by number ${count.id}, by title ${count.title}`);
  console.log(`marks written: ${marks.length} (ja ${marks.filter((m) => m.relevance === 'ja').length}, nein ${marks.filter((m) => m.relevance === 'nein').length}); kept your own: ${count.jens}; unchanged: ${count.unchanged}`);
  console.log(`not matched and not marked: ${unmatched.length}; to rate: ${toRate.length} -> ${out}`);
} else if (command === 'import' && file) {
  const rows = csvRecords(readFileSync(file, 'utf8'), ['id', 'relevant']);
  const bad = rows.filter((r) => r.relevant && !['ja', 'nein'].includes(r.relevant.toLowerCase()));
  if (bad.length) throw new Error(`"relevant" must be ja or nein: ids ${bad.map((r) => r.id).join(', ')}`);
  const wanted = rows.filter((r) => r.relevant && /^\d+$/.test(r.id));
  const known = wanted.length ? radarQuery(`SELECT id::text AS id, COALESCE(posting_key, id::text) AS posting FROM jobs WHERE id IN (${wanted.map((r) => Number(r.id)).join(',')})`) : [];
  const posting = new Map(known.map((k) => [k.id, k.posting]));
  const marks = wanted.filter((r) => posting.has(r.id)).map((r) => ({ posting: posting.get(r.id), relevance: r.relevant.toLowerCase(), source: 'jens' }));
  writeMarks(marks);
  const unknown = wanted.filter((r) => !posting.has(r.id)).map((r) => r.id);
  console.log(`imported ${marks.length} marks as your own${unknown.length ? `; unknown ids: ${unknown.join(', ')}` : ''}; rows without a mark: ${rows.length - wanted.length}`);
} else {
  console.error('Usage: npm run relevance -- prefill | import <file.csv>');
  process.exit(2);
}
