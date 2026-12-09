// Builds the local job list page (workflow 14, served on localhost only):
// one self-contained HTML document, no external scripts, styles or fonts.
// Job texts are untrusted data: every value is escaped, and only http(s)
// links become links.
import { escapeHtml } from './telegram.js';

const RESULTS = [
  ['treffer', 'Treffer'],
  ['prueffall', 'Prüffall'],
  ['kein_treffer', 'unter der Schwelle'],
  ['ausschluss', 'Ausschluss'],
];
const LABEL = Object.fromEntries(RESULTS);
// Tie-break for "best fit first": Treffer before Prüffall before the rest.
const RANK = Object.fromEntries(RESULTS.map(([key], i) => [key, i]));
const SHOWN_FIRST = new Set(['treffer', 'prueffall']);

function list(value) {
  return Array.isArray(value) ? value.filter((v) => v != null && String(v).trim() !== '').map(String) : [];
}

function safeUrl(value) {
  const url = String(value ?? '');
  return /^https?:\/\//i.test(url) ? url : null;
}

function day(value, timeZone) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', timeZone });
}

function row(job, timeZone) {
  const result = LABEL[job.result] ? job.result : 'kein_treffer';
  const sources = list(job.sources);
  const url = safeUrl(job.url);
  const title = escapeHtml(job.title);
  const badges = [
    job.title_only ? '<span class="badge">nur nach Titel</span>' : '',
    job.gone_at ? '<span class="badge gone">nicht mehr online</span>' : '',
  ].join('');
  const lines = [
    job.reason ? `<p>${escapeHtml(job.reason)}</p>` : '',
    job.proof ? `<p><b>Beleg:</b> ${escapeHtml(job.proof)}</p>` : '',
    job.gap ? `<p><b>Lücke:</b> ${escapeHtml(job.gap)}</p>` : '',
    list(job.exclusions).length ? `<p><b>Ausschluss:</b> ${escapeHtml(list(job.exclusions).join('; '))}</p>` : '',
    list(job.review_points).length ? `<p><b>Zu klären:</b> ${escapeHtml(list(job.review_points).join('; '))}</p>` : '',
    list(job.notes).length ? `<p><b>Hinweis:</b> ${escapeHtml(list(job.notes).join('; '))}</p>` : '',
  ].join('');
  const seen = new Date(job.first_seen_at).getTime();
  const sortKeys = `data-fit="${job.fit == null ? 0 : Number(job.fit)}" data-rank="${RANK[result]}" data-seen="${Number.isFinite(seen) ? seen : 0}" data-gone="${job.gone_at ? 1 : 0}"`;
  return `<tr data-result="${result}" data-sources="${escapeHtml(sources.join('|'))}" ${sortKeys}>
<td class="res"><span class="pill ${result}">${LABEL[result]}</span><span class="fit">${job.fit == null ? '–' : Number(job.fit)}</span></td>
<td><div class="title">${url ? `<a href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer">${title}</a>` : title}${badges}</div>
<div class="meta">${escapeHtml(job.company)}${job.location ? ` · ${escapeHtml(job.location)}` : ''}</div>
<details><summary>Begründung</summary>${lines || '<p>keine</p>'}</details></td>
<td class="src">${escapeHtml(sources.join(', '))}</td>
<td class="day">${day(job.first_seen_at, timeZone)}</td>
</tr>`;
}

/**
 * @param jobs rows of db/queries/jobs-page.sql
 * @param options { generatedAt (ISO), timeZone }
 * @returns the whole HTML document
 */
export function renderJobsPage(jobs, { generatedAt = new Date().toISOString(), timeZone = 'Europe/Berlin' } = {}) {
  const rows = Array.isArray(jobs) ? jobs.filter((job) => job && job.job_id != null) : [];
  const count = (result) => rows.filter((job) => job.result === result).length;
  const sources = [...new Set(rows.flatMap((job) => list(job.sources)))].sort((a, b) => a.localeCompare(b, 'de'));
  const stamp = new Date(generatedAt).toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'short', timeZone });
  const boxes = RESULTS.map(([key, label]) =>
    `<label><input type="checkbox" name="result" value="${key}"${SHOWN_FIRST.has(key) ? ' checked' : ''}> ${label} (${count(key)})</label>`).join('');
  const options = sources.map((s) => `<option value="${escapeHtml(s)}">${escapeHtml(s)}</option>`).join('');
  return `<!DOCTYPE html>
<html lang="de"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Job-Radar: Stellen</title>
<style>
:root{color-scheme:light dark;--bg:light-dark(#fff,#111614);--ink:light-dark(#10201c,#e6eee9);--mute:light-dark(#56665f,#9fb0a8);--line:light-dark(#dde6e1,#2a3733);--card:light-dark(#f3f7f5,#18211e)}
body{margin:0;background:var(--bg);color:var(--ink);font:15px/1.5 system-ui,sans-serif}
header{padding:20px 24px 12px;border-bottom:1px solid var(--line)}
h1{margin:0;font-size:24px}
.sub{color:var(--mute);margin:4px 0 12px}
.filters{display:flex;flex-wrap:wrap;gap:10px 18px;align-items:center}
.filters input[type=search],.filters select{font:inherit;padding:6px 10px;border:1px solid var(--line);border-radius:6px;background:var(--bg);color:var(--ink)}
.filters input[type=search]{min-width:240px}
main{padding:8px 24px 40px}
table{width:100%;border-collapse:collapse}
th{text-align:left;font-size:13px;color:var(--mute);font-weight:600;padding:8px;border-bottom:1px solid var(--line);position:sticky;top:0;background:var(--bg)}
td{padding:10px 8px;border-bottom:1px solid var(--line);vertical-align:top}
.res{white-space:nowrap;width:1%}
.pill{display:inline-block;padding:1px 8px;border-radius:10px;font-size:12px;font-weight:600;background:var(--card)}
.pill.treffer{background:#00463c;color:#e6f5c8}.pill.prueffall{background:#ffd9a8;color:#5a3300}.pill.ausschluss{background:#f6d2cc;color:#6b1a0e}
.fit{display:block;font-size:22px;font-weight:700;margin-top:4px}
.title{font-weight:600}
.title a{color:inherit}
.meta,.src,.day{color:var(--mute);font-size:14px}
.src{max-width:180px}.day{white-space:nowrap}
.badge{margin-left:8px;font-size:12px;font-weight:500;color:var(--mute);border:1px solid var(--line);border-radius:10px;padding:0 6px}
.badge.gone{color:#b3261e;border-color:#b3261e}
details{margin-top:4px;font-size:14px}summary{cursor:pointer;color:var(--mute)}details p{margin:4px 0}
#none{color:var(--mute);padding:20px 8px}
@media(max-width:700px){.src,.day,th.src,th.day{display:none}}
</style></head>
<body>
<header>
<h1>Job-Radar: Stellen</h1>
<p class="sub">${rows.length} bewertete Stellen der letzten 30 Tage, Stand ${escapeHtml(stamp)}. Neu laden holt den aktuellen Stand.</p>
<div class="filters">${boxes}
<select id="source"><option value="">alle Quellen</option>${options}</select>
<label><input type="checkbox" id="online"> nur noch online</label>
<select id="sort"><option value="new">Neueste zuerst</option><option value="fit">Beste Eignung zuerst</option></select>
<input type="search" id="q" placeholder="Firma, Titel, Begründung …">
<span id="shown" class="sub"></span></div>
</header>
<main><table><thead><tr><th>Ergebnis</th><th>Stelle</th><th class="src">Quellen</th><th class="day">gesehen</th></tr></thead>
<tbody>${rows.map((job) => row(job, timeZone)).join('\n')}</tbody></table><p id="none" hidden>Keine Stelle passt zum Filter.</p></main>
<script>
const rows=[...document.querySelectorAll('tbody tr')];
const sort=document.getElementById('sort');
if(new URLSearchParams(location.search).get('sort')==='fit')sort.value='fit';
const num=(tr,key)=>Number(tr.dataset[key]);
const apply=()=>{
  const results=new Set([...document.querySelectorAll('input[name=result]:checked')].map((b)=>b.value));
  const source=document.getElementById('source').value;
  const online=document.getElementById('online').checked;
  const q=document.getElementById('q').value.trim().toLowerCase();
  const order=sort.value==='fit'
    ?(a,b)=>num(b,'fit')-num(a,'fit')||num(a,'rank')-num(b,'rank')||num(b,'seen')-num(a,'seen')
    :(a,b)=>num(b,'seen')-num(a,'seen')||num(b,'fit')-num(a,'fit');
  document.querySelector('tbody').append(...[...rows].sort(order));
  let n=0;
  for(const tr of rows){
    const show=results.has(tr.dataset.result)&&(!source||tr.dataset.sources.split('|').includes(source))&&(!online||tr.dataset.gone==='0')&&(!q||tr.textContent.toLowerCase().includes(q));
    tr.hidden=!show;if(show)n++;
  }
  document.getElementById('shown').textContent=n+' angezeigt';
  document.getElementById('none').hidden=n>0;
};
document.querySelector('.filters').addEventListener('input',apply);
apply();
</script>
</body></html>`;
}
