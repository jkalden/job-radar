// Builds the local job list page (workflow 14, served on localhost only):
// one self-contained HTML document, no external scripts, styles or fonts.
// Its only request goes back to the same n8n: the status webhook (addendum 4).
// Job texts are untrusted data: every value is escaped, and only http(s)
// links become links.
import { escapeHtml } from './telegram.js';

const RESULTS = [
  ['treffer', 'Treffer'],
  ['prueffall', 'Prüffall'],
  ['anzeige_oeffnen', 'Anzeige öffnen'],
  ['kein_treffer', 'unter der Schwelle'],
  ['ausschluss', 'Ausschluss'],
  ['geschlossen', 'geschlossen'],
];
const LABEL = Object.fromEntries(RESULTS);
// Tie-break for "best fit first": Treffer before Prüffall before the rest.
const RANK = Object.fromEntries(RESULTS.map(([key], i) => [key, i]));
const SHOWN_FIRST = new Set(['treffer', 'prueffall', 'anzeige_oeffnen']);

// Application status (addendum 4), set by hand on this page. 'offen' is no
// stored value: it clears the status. Same values as the CHECK on jobs.application_status.
export const APPLICATION_STATUSES = [
  ['offen', 'offen'],
  ['beworben', 'beworben'],
  ['gespraech', 'Gespräch'],
  ['angebot', 'Angebot'],
  ['absage', 'Absage'],
  ['kein_interesse', 'kein Interesse'],
];
const STATUS_LABEL = Object.fromEntries(APPLICATION_STATUSES);
// n8n serves the page in a sandbox without allow-same-origin, so its requests
// carry "Origin: null" in a real browser. Any sandboxed frame on another site
// sends that too, so the origin only keeps out plain foreign sites; the secret
// the page was built with (app_settings status_token) decides.
const PAGE_ORIGIN = /^(null|http:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d{1,5})?)$/;
export const TOKEN = /^[0-9a-f]{64}$/;

// The candidate's verdict for the weekly precision (2026-12-15); 'offen' clears it.
export const RELEVANCE = [['offen', 'relevant?'], ['ja', 'relevant: ja'], ['nein', 'relevant: nein']];
const RELEVANCE_LABEL = Object.fromEntries(RELEVANCE);

/**
 * Checks a request of the status webhook (POST /webhook/stellen/status).
 * Whether body.token is the stored secret is checked by the save query.
 * A request sets either the application status or the relevance verdict;
 * the other one is '-', which the save query leaves as it is.
 * @param request the item of n8n's Webhook node: { headers, body }
 * @returns { ok: true, job_id, status, relevant, token } or { ok: false, code, error }
 */
export function checkStatusRequest(request) {
  const origin = String(request?.headers?.origin ?? '');
  if (!PAGE_ORIGIN.test(origin)) return { ok: false, code: 403, error: 'Nur von der Stellenliste selbst.' };
  const body = request?.body && typeof request.body === 'object' ? request.body : {};
  const id = String(body.job_id ?? '');
  if (!/^[1-9]\d{0,14}$/.test(id)) return { ok: false, code: 400, error: 'Ungültige Stellen-ID.' };
  const hasStatus = body.status !== undefined;
  const hasRelevance = body.relevant !== undefined;
  if (hasStatus === hasRelevance) return { ok: false, code: 400, error: 'Unbekannter Status.' };
  if (hasStatus && (typeof body.status !== 'string' || !STATUS_LABEL[body.status])) return { ok: false, code: 400, error: 'Unbekannter Status.' };
  if (hasRelevance && (typeof body.relevant !== 'string' || !RELEVANCE_LABEL[body.relevant])) return { ok: false, code: 400, error: 'Unbekannte Bewertung.' };
  if (typeof body.token !== 'string' || !TOKEN.test(body.token)) return { ok: false, code: 403, error: 'Nur von der Stellenliste selbst.' };
  return { ok: true, job_id: id, status: hasStatus ? body.status : '-', relevant: hasRelevance ? body.relevant : '-', token: body.token };
}

/** The answer of the status webhook after "Save status" ran ({ token_ok, updated }). */
export function statusAnswer(check, { token_ok: tokenOk, updated } = {}) {
  if (!check.ok) return { code: check.code, body: { ok: false, error: check.error } };
  if (tokenOk !== true) return { code: 403, body: { ok: false, error: 'Nur von der Stellenliste selbst.' } };
  if (!(Number(updated) > 0)) return { code: 404, body: { ok: false, error: 'Stelle nicht gefunden.' } };
  return { code: 200, body: { ok: true, job_id: Number(check.job_id), status: check.status, relevant: check.relevant, updated: Number(updated) } };
}

function list(value) {
  return Array.isArray(value) ? value.filter((v) => v != null && String(v).trim() !== '').map(String) : [];
}

export function safeUrl(value) {
  const url = String(value ?? '');
  return /^https?:\/\//i.test(url) ? url : null;
}

function day(value, timeZone) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', timeZone });
}

function deadlineLabel(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value ?? ''));
  return match ? `${match[3]}.${match[2]}.${match[1]}` : '';
}

// Age since the first signal (addendum 8; first_signal in the database).
const SIGNAL_BASIS = { mail: 'seit Maileingang', feed: 'seit erstem Abruf', agent: 'seit Import der Agentensuche', agent_day: 'seit Veröffentlichung laut Agentensuche (nur der Tag, ab 00:00)' };

/** Whole hours from the first signal to the page's time; null when unknown. */
export function ageHours(signalAt, generatedAt) {
  const ms = new Date(generatedAt).getTime() - new Date(signalAt).getTime();
  return signalAt == null || !Number.isFinite(ms) ? null : Math.max(0, Math.floor(ms / 3600000));
}

/** 5 -> "5 h", 50 -> "2 T"; null -> "–". */
export function ageLabel(hours) {
  if (hours == null) return '–';
  return hours < 48 ? `${hours} h` : `${Math.floor(hours / 24)} T`;
}

function statusSelect(jobId, status) {
  const options = APPLICATION_STATUSES.map(([key, label]) => `<option value="${key}"${key === status ? ' selected' : ''}>${label}</option>`).join('');
  return `<select class="status" data-job="${Number(jobId)}" data-v="${status}" aria-label="Bewerbungsstatus">${options}</select>`;
}

function relevanceSelect(jobId, relevance) {
  const options = RELEVANCE.map(([key, label]) => `<option value="${key}"${key === relevance ? ' selected' : ''}>${label}</option>`).join('');
  return `<select class="rel" data-job="${Number(jobId)}" data-v="${relevance}" aria-label="Relevant für dich?">${options}</select>`;
}

function row(job, timeZone, generatedAt) {
  const result = LABEL[job.result] ? job.result : 'kein_treffer';
  const status = STATUS_LABEL[job.application_status] && job.application_status !== 'offen' ? job.application_status : 'offen';
  const deadline = deadlineLabel(job.application_deadline);
  // A passed deadline counts like a posting that is no longer online.
  const gone = Boolean(job.gone_at || job.deadline_passed);
  const sources = list(job.sources);
  const url = safeUrl(job.url);
  const title = escapeHtml(job.title);
  const badges = [
    job.has_draft ? `<a class="badge" href="/webhook/stellen/entwurf?job=${Number(job.job_id)}" target="_blank">Entwurf</a>` : '',
    job.title_only ? '<span class="badge">nur nach Titel</span>' : '',
    job.gone_at ? '<span class="badge gone">nicht mehr online</span>' : '',
    job.deadline_passed && !job.gone_at ? '<span class="badge gone">Frist abgelaufen</span>' : '',
  ].join('');
  const lines = [
    job.reason ? `<p>${escapeHtml(job.reason)}</p>` : '',
    job.proof ? `<p><b>Beleg:</b> ${escapeHtml(job.proof)}</p>` : '',
    job.gap ? `<p><b>Lücke:</b> ${escapeHtml(job.gap)}</p>` : '',
    job.closed_reason ? `<p><b>Geschlossen:</b> ${escapeHtml(job.closed_reason)}</p>` : '',
    list(job.exclusions).length ? `<p><b>Ausschluss:</b> ${escapeHtml(list(job.exclusions).join('; '))}</p>` : '',
    list(job.review_points).length ? `<p><b>Zu klären:</b> ${escapeHtml(list(job.review_points).join('; '))}</p>` : '',
    list(job.notes).length ? `<p><b>Hinweis:</b> ${escapeHtml(list(job.notes).join('; '))}</p>` : '',
  ].join('');
  const seen = new Date(job.first_seen_at).getTime();
  const age = ageHours(job.signal_at, generatedAt);
  const basis = SIGNAL_BASIS[job.signal_basis] ?? 'kein Signal in den letzten 14 Tagen';
  const sortKeys = `data-fit="${job.fit == null ? 0 : Number(job.fit)}" data-rank="${RANK[result]}" data-seen="${Number.isFinite(seen) ? seen : 0}" data-gone="${gone ? 1 : 0}"`;
  return `<tr data-result="${result}" data-sources="${escapeHtml(sources.join('|'))}" ${sortKeys} data-status="${status}" data-age="${age ?? -1}">
<td class="res"><span class="pill ${result}">${LABEL[result]}</span><span class="fit">${job.fit == null ? '–' : Number(job.fit)}</span></td>
<td><div class="title">${url ? `<a href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer">${title}</a>` : title}${badges}</div>
<div class="meta">${escapeHtml(job.company)}${job.location ? ` · ${escapeHtml(job.location)}` : ''}</div>
<details><summary>Begründung</summary>${lines || '<p>keine</p>'}</details></td>
<td class="st">${statusSelect(job.job_id, status)}${relevanceSelect(job.job_id, RELEVANCE_LABEL[job.relevance] ? job.relevance : 'offen')}${job.relevance_source === 'agent' && RELEVANCE_LABEL[job.relevance] ? '<span class="agentmark" title="vorbelegt aus der Agentenliste; eine eigene Auswahl ersetzt sie">Agent</span>' : ''}</td>
<td class="src">${escapeHtml(sources.join(', '))}</td>
<td class="day">${deadline ? `<span class="${job.deadline_passed ? 'late' : ''}">${deadline}</span>` : '–'}</td>
<td class="day">${day(job.first_seen_at, timeZone)}</td>
<td class="day age${age != null && age < 24 ? ' fresh' : ''}" title="${basis}">${ageLabel(age)}</td>
</tr>`;
}

/**
 * @param jobs rows of db/queries/jobs-page.sql
 * @param options { generatedAt (ISO), timeZone }
 * @returns the whole HTML document
 */
export function renderJobsPage(jobs, { generatedAt = new Date().toISOString(), timeZone = 'Europe/Berlin' } = {}) {
  const rows = Array.isArray(jobs) ? jobs.filter((job) => job && job.job_id != null) : [];
  // Only a well-formed secret goes into the page's script.
  const token = TOKEN.test(String(rows[0]?.status_token ?? '')) ? rows[0].status_token : '';
  const count = (result) => rows.filter((job) => job.result === result).length;
  const sources = [...new Set(rows.flatMap((job) => list(job.sources)))].sort((a, b) => a.localeCompare(b, 'de'));
  const stamp = new Date(generatedAt).toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'short', timeZone });
  const boxes = RESULTS.map(([key, label]) =>
    `<label><input type="checkbox" name="result" value="${key}"${SHOWN_FIRST.has(key) ? ' checked' : ''}> ${label} (${count(key)})</label>`).join('');
  const options = sources.map((s) => `<option value="${escapeHtml(s)}">${escapeHtml(s)}</option>`).join('');
  const withStatus = rows.filter((job) => STATUS_LABEL[job.application_status] && job.application_status !== 'offen').length;
  const statusOptions = APPLICATION_STATUSES.map(([key, label]) => `<option value="${key}">${label}</option>`).join('');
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
.pill.treffer{background:#00463c;color:#e6f5c8}.pill.prueffall{background:#ffd9a8;color:#5a3300}.pill.ausschluss{background:#f6d2cc;color:#6b1a0e}.pill.anzeige_oeffnen{background:#dbe8ff;color:#0b2e6b}.pill.geschlossen{background:#e4e4e4;color:#444}
.fit{display:block;font-size:22px;font-weight:700;margin-top:4px}
.title{font-weight:600}
.title a{color:inherit}
.meta,.src,.day{color:var(--mute);font-size:14px}
.src{max-width:180px}.day{white-space:nowrap}
.badge{margin-left:8px;font-size:12px;font-weight:500;color:var(--mute);border:1px solid var(--line);border-radius:10px;padding:0 6px}
.badge.gone{color:#b3261e;border-color:#b3261e}
.st select{font:inherit;font-size:13px;padding:3px 6px;border:1px solid var(--line);border-radius:6px;background:var(--bg);color:var(--ink)}
.st select:not([data-v=offen]){border-color:var(--ink);font-weight:600}
.st select.rel{display:block;margin-top:4px}
.agentmark{font-size:12px;color:var(--mute)}
.st .err{display:block;color:#b3261e;font-size:12px}
.late{color:#b3261e;text-decoration:line-through}
.age.fresh{color:var(--ink);font-weight:600}
:focus-visible{outline:2px solid var(--ink);outline-offset:2px}
details{margin-top:4px;font-size:14px}summary{cursor:pointer;color:var(--mute)}details p{margin:4px 0}
#none{color:var(--mute);padding:20px 8px}
@media(max-width:700px){.src,.day,th.src,th.day{display:none}}
</style></head>
<body>
<header>
<h1>Job-Radar: Stellen</h1>
<p class="sub">${rows.length} bewertete Stellen der letzten 30 Tage${withStatus ? ` und älter mit Bewerbungsstatus (${withStatus} mit Status)` : ''}, Stand ${escapeHtml(stamp)}. Neu laden holt den aktuellen Stand.</p>
<div class="filters">${boxes}
<select id="source"><option value="">alle Quellen</option>${options}</select>
<select id="status"><option value="">jeder Status</option>${statusOptions}<option value="any">mit Status</option></select>
<label><input type="checkbox" id="online"> nur noch offen (online, Frist nicht vorbei)</label>
<label title="seit dem ersten Signal: Maileingang, erster Abruf oder Import der Agentensuche"><input type="checkbox" id="fresh"> jünger als 24 h</label>
<select id="sort"><option value="new">Neueste zuerst</option><option value="fit">Beste Eignung zuerst</option></select>
<input type="search" id="q" placeholder="Firma, Titel, Begründung …">
<span id="shown" class="sub"></span></div>
</header>
<main><table><thead><tr><th>Ergebnis</th><th>Stelle</th><th>Status</th><th class="src">Quellen</th><th class="day">Frist</th><th class="day">gesehen</th><th class="day" title="seit dem ersten Signal: Maileingang, erster Abruf oder Import der Agentensuche">Alter</th></tr></thead>
<tbody>${rows.map((job) => row(job, timeZone, generatedAt)).join('\n')}</tbody></table><p id="none" hidden>Keine Stelle passt zum Filter.</p></main>
<script>
const rows=[...document.querySelectorAll('tbody tr')];
const sort=document.getElementById('sort');
if(new URLSearchParams(location.search).get('sort')==='fit')sort.value='fit';
const num=(tr,key)=>Number(tr.dataset[key]);
const apply=()=>{
  const results=new Set([...document.querySelectorAll('input[name=result]:checked')].map((b)=>b.value));
  const source=document.getElementById('source').value;
  const online=document.getElementById('online').checked;
  const fresh=document.getElementById('fresh').checked;
  const status=document.getElementById('status').value;
  const q=document.getElementById('q').value.trim().toLowerCase();
  const order=sort.value==='fit'
    ?(a,b)=>num(b,'fit')-num(a,'fit')||num(a,'rank')-num(b,'rank')||num(b,'seen')-num(a,'seen')
    :(a,b)=>num(b,'seen')-num(a,'seen')||num(b,'fit')-num(a,'fit');
  document.querySelector('tbody').append(...[...rows].sort(order));
  let n=0;
  for(const tr of rows){
    const show=results.has(tr.dataset.result)&&(!source||tr.dataset.sources.split('|').includes(source))&&(!online||tr.dataset.gone==='0')&&(!fresh||(num(tr,'age')>=0&&num(tr,'age')<24))&&(!status||(status==='any'?tr.dataset.status!=='offen':tr.dataset.status===status))&&(!q||tr.textContent.toLowerCase().includes(q));
    tr.hidden=!show;if(show)n++;
  }
  document.getElementById('shown').textContent=n+' angezeigt';
  document.getElementById('none').hidden=n>0;
};
document.querySelector('.filters').addEventListener('input',apply);
document.querySelector('tbody').addEventListener('change',async(event)=>{
  const sel=event.target.closest('select.status,select.rel');if(!sel)return;
  const isRel=sel.classList.contains('rel');
  const tr=sel.closest('tr');const before=isRel?sel.dataset.v:tr.dataset.status;
  sel.parentElement.querySelector('.err')?.remove();sel.disabled=true;
  try{
    const res=await fetch('/webhook/stellen/status',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(isRel?{job_id:Number(sel.dataset.job),relevant:sel.value,token:'${token}'}:{job_id:Number(sel.dataset.job),status:sel.value,token:'${token}'})});
    const answer=await res.json().catch(()=>({}));
    if(!res.ok||!answer.ok)throw new Error(answer.error||('Fehler '+res.status));
    if(!isRel)tr.dataset.status=sel.value;sel.dataset.v=sel.value;
  }catch(error){
    sel.value=before;
    const note=document.createElement('span');note.className='err';note.textContent='Nicht gespeichert: '+error.message;sel.after(note);
  }finally{sel.disabled=false;apply();}
});
apply();
</script>
</body></html>`;
}
