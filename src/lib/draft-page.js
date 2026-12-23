// Builds the draft page (workflow 14, GET /webhook/stellen/entwurf?job=<id>):
// the cover letter as an A4 sheet to edit in place, print and copy, the short
// answers for forms, and "beworben" through the status webhook of the job
// list. Served like the list: localhost only, sandboxed by n8n, no external
// resources. Edits live in the open page only; nothing is sent or stored.
// Posting and model texts are untrusted: every value is escaped.
import { dateLabel } from './draft.js';
import { APPLICATION_STATUSES, safeUrl, TOKEN } from './jobs-page.js';
import { escapeHtml } from './telegram.js';

const LIST = '/webhook/stellen';
const TEXT = {
  de: { subject: 'Bewerbung als', greeting: 'Guten Tag', closing: 'Mit freundlichen Grüßen' },
  en: { subject: 'Application:', greeting: 'Dear', closing: 'Kind regards' },
};

function sentence({ text, evidence, notes }) {
  const list = Array.isArray(notes) ? notes : [];
  const quotes = (Array.isArray(evidence) ? evidence : []).map((e) => `„${e}“`).join(', ');
  if (list.length > 0) return `<mark title="${escapeHtml(list.join('; '))}">${escapeHtml(text)}</mark>`;
  return quotes ? `<span title="${escapeHtml(`Lebenslauf: ${quotes}`)}">${escapeHtml(text)}</span>` : escapeHtml(text);
}

const joined = (sentences) => sentences.map(sentence).join(' ');
const plainText = (sentences) => sentences.map((s) => s.text).join(' ');

function page(title, body, script = '') {
  return `<!DOCTYPE html>
<html lang="de"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escapeHtml(title)}</title>
<style>
:root{color-scheme:light dark;--bg:light-dark(#eef2f0,#111614);--ink:light-dark(#10201c,#e6eee9);--mute:light-dark(#56665f,#9fb0a8);--line:light-dark(#cfdad4,#2a3733);--card:light-dark(#fff,#18211e)}
body{margin:0;background:var(--bg);color:var(--ink);font:15px/1.5 system-ui,sans-serif}
header,main{padding:16px 24px}
header{background:var(--card);border-bottom:1px solid var(--line)}
h1{margin:4px 0;font-size:22px}h2{margin:0 0 8px;font-size:16px}
a{color:inherit}.sub{color:var(--mute);margin:4px 0}
.bar{display:flex;flex-wrap:wrap;gap:8px;margin-top:12px;align-items:center}
button{font:inherit;padding:6px 12px;border:1px solid var(--line);border-radius:6px;background:var(--bg);color:var(--ink);cursor:pointer}
button.main{background:#00463c;color:#fff;border-color:#00463c}
button:disabled{cursor:default;opacity:.7}
:focus-visible{outline:2px solid var(--ink);outline-offset:2px}
main{display:flex;flex-wrap:wrap;gap:24px;align-items:flex-start}
aside{flex:1 1 320px;max-width:560px;display:grid;gap:16px}
section{background:var(--card);border:1px solid var(--line);border-radius:8px;padding:14px}
section p{margin:6px 0}
section ul{margin:0;padding:0;list-style:none}section li{margin:0 0 10px}
textarea{box-sizing:border-box;width:100%;font:inherit;padding:8px;border:1px solid var(--line);border-radius:6px;background:var(--bg);color:var(--ink)}
.err{color:#b3261e}
.sheet{box-sizing:border-box;width:210mm;max-width:100%;min-height:297mm;padding:20mm 20mm 20mm 25mm;background:#fff;color:#000;color-scheme:light;border:1px solid var(--line);font:11pt/1.45 Calibri,Carlito,Arial,sans-serif}
.sheet p{margin:0 0 3.5mm;white-space:pre-line}
.sheet .from{text-align:right;margin-bottom:12mm}.sheet .to{margin-bottom:10mm}.sheet .date{text-align:right;margin-bottom:8mm}.sheet .subject{font-weight:700;margin-bottom:7mm}
.sheet .closing{margin-top:7mm}
mark{background:#ffe08a;color:inherit}
@page{size:A4;margin:0}
@media print{
  header,aside{display:none}body{background:#fff}main{display:block;padding:0}
  .sheet{border:0;width:auto;min-height:0}
  mark{background:none}
}
</style></head>
<body>
${body}
${script ? `<script>${script}</script>\n` : ''}</body></html>`;
}

const SCRIPT = `
const $=(id)=>document.getElementById(id);
const sheet=$('sheet');let edited=false;
// Placeholders such as [Gehaltsvorstellung] that still stand in the letter.
const open=()=>[...new Set(sheet.innerText.match(/\\[[^\\]\\n]{2,40}\\]/g)||[])];
const check=()=>{
  const marks=[...sheet.querySelectorAll('mark')];
  $('checks').replaceChildren(...marks.map((mark)=>{
    const li=document.createElement('li');const text=document.createElement('div');text.textContent='„'+mark.textContent.slice(0,110)+(mark.textContent.length>110?'…':'')+'“';
    const why=document.createElement('div');why.className='sub';why.textContent=mark.title;
    const done=document.createElement('button');done.type='button';done.textContent='Geprüft';
    done.onclick=()=>{mark.replaceWith(...mark.childNodes);check();};
    li.append(text,why,done);return li;
  }));
  $('nochecks').hidden=marks.length>0;
  const left=open();$('open').textContent=left.length?'Noch auszufüllen: '+left.join(', '):'';
  // 297 mm at 96 dpi, with 2 px for rounding.
  $('long').hidden=sheet.scrollHeight<=297/25.4*96+2;
};
sheet.addEventListener('input',()=>{edited=true;check();});
document.querySelectorAll('textarea').forEach((t)=>t.addEventListener('input',()=>{edited=true;}));
addEventListener('beforeunload',(event)=>{if(edited)event.preventDefault();});
$('print').onclick=()=>{
  const left=[...open(),...(sheet.querySelector('mark')?['markierte Aussagen']:[])];
  if(left.length&&!confirm('Noch offen: '+left.join(', ')+'. Trotzdem drucken?'))return;
  print();
};
const copy=async(text,button)=>{
  let ok=true;
  try{await navigator.clipboard.writeText(text);}catch{
    // The sandboxed page may have no clipboard access of its own.
    const area=document.createElement('textarea');area.value=text;document.body.append(area);area.select();ok=document.execCommand('copy');area.remove();
  }
  const label=button.dataset.label||(button.dataset.label=button.textContent);
  button.textContent=ok?'Kopiert':'Nicht kopiert';setTimeout(()=>{button.textContent=label;},1500);
};
$('copy').onclick=(event)=>copy([...sheet.querySelectorAll('.letter')].map((p)=>p.innerText.trim()).filter(Boolean).join('\\n\\n'),event.target);
document.querySelectorAll('button[data-copy]').forEach((b)=>{b.onclick=()=>copy($(b.dataset.copy).value,b);});
$('applied').onclick=async(event)=>{
  const button=event.target;button.disabled=true;$('err').textContent='';
  try{
    const res=await fetch('/webhook/stellen/status',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({job_id:Number(button.dataset.job),status:'beworben',token:button.dataset.token})});
    const answer=await res.json().catch(()=>({}));
    if(!res.ok||!answer.ok)throw new Error(answer.error||('Fehler '+res.status));
    $('status').textContent='Status: beworben';
  }catch(error){button.disabled=false;$('err').textContent='Nicht gespeichert: '+error.message;}
};
check();
`;

/**
 * @param row     the row of draft-page.sql, or an empty item for an unknown id
 * @param sender  config/application/sender.json: { name, street, city, phone, email, links }
 * @param options { generatedAt (ISO), timeZone }
 * @returns the whole HTML document
 */
export function renderDraftPage(row, sender, { generatedAt = new Date().toISOString(), timeZone = 'Europe/Berlin' } = {}) {
  const back = `<a href="${LIST}">Zur Stellenliste</a>`;
  if (row?.job_id == null || row.draft_status !== 'ready' || !row.draft) {
    const why = row?.job_id == null ? 'Diese Stelle gibt es nicht.'
      : row.draft_status === 'writing' ? 'Der Entwurf wird gerade geschrieben. In ein paar Minuten neu laden.' : 'Für diese Stelle gibt es keinen Entwurf.';
    return page('Job-Radar: Entwurf', `<header><h1>${escapeHtml(row?.title ?? 'Entwurf')}</h1><p>${why}</p><p>${back}</p></header>`);
  }
  const { draft } = row;
  const words = TEXT[draft.language] ?? TEXT.de;
  const me = sender && typeof sender === 'object' ? sender : {};
  const name = me.name || '[Name]';
  const from = [name, me.street || '[Straße]', me.city || '[Ort]', me.phone, me.email, ...(Array.isArray(me.links) ? me.links : [])].filter(Boolean);
  const today = dateLabel(new Date(generatedAt).toLocaleDateString('sv-SE', { timeZone }), draft.language);
  // "(m/w/d)" and its variants say nothing in a subject line.
  const title = String(row.title ?? '').replace(/\s*[([](?:[mwfdxagn*]|all genders?|div)(?:\s*[/|,]\s*(?:[mwfdxagn*]|div))*[)\]]/gi, '').trim();
  const url = safeUrl(row.url);
  const status = Object.fromEntries(APPLICATION_STATUSES)[row.application_status] ?? 'offen';
  const token = TOKEN.test(String(row.status_token ?? '')) ? row.status_token : '';
  const whyNotes = [...new Set(draft.answers.why.flatMap((s) => s.notes))];
  const answer = (id, label, value, rows) => `<p><label for="${id}">${label}</label> <button type="button" data-copy="${id}">Kopieren</button></p><textarea id="${id}" rows="${rows}">${escapeHtml(value)}</textarea>`;
  const detail = (label, value) => (value ? `<p><b>${label}:</b> ${escapeHtml(value)}</p>` : '');

  return page(`Anschreiben ${name} ${row.company ?? ''}`.trim(), `<header>
${back}
<h1>${url ? `<a href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(row.title)}</a>` : escapeHtml(row.title)}</h1>
<p class="sub">${escapeHtml(row.company)}${row.fit == null ? '' : ` · Passung ${Number(row.fit)}/10`} · <span id="status">Status: ${status}</span></p>
<div class="bar"><button type="button" class="main" id="print">Drucken / als PDF speichern</button><button type="button" id="copy">Text kopieren</button><button type="button" id="applied" data-job="${Number(row.job_id)}" data-token="${token}"${status === 'offen' ? '' : ' disabled'}>Als beworben markieren</button><span id="err" class="err" role="alert"></span></div>
<p class="sub">Der Brief lässt sich direkt im Blatt ändern. Änderungen gelten nur, solange diese Seite offen ist.</p>
</header>
<main>
<article class="sheet" id="sheet" contenteditable="plaintext-only" role="textbox" aria-multiline="true" aria-label="Anschreiben" lang="${draft.language === 'en' ? 'en' : 'de'}" spellcheck="true">${[
    `<p class="from">${from.map(escapeHtml).join('\n')}</p>`,
    `<p class="to">${escapeHtml(row.company)}</p>`,
    `<p class="date">${escapeHtml(today)}</p>`,
    `<p class="subject">${escapeHtml(`${words.subject} ${title}`)}</p>`,
    `<p class="letter">${escapeHtml(`${words.greeting} ${draft.contact || '[Ansprechperson]'},`)}</p>`,
    ...draft.paragraphs.map((p) => `<p class="letter">${joined(p)}</p>`),
    `<p class="letter closing">${escapeHtml(words.closing)}</p>`,
    `<p class="letter">${escapeHtml(name)}</p>`,
  ].join('') /* an editable plain-text element shows line breaks between its paragraphs */}</article>
<aside>
<section><h2>Vor dem Senden prüfen</h2><ul id="checks"></ul><p id="nochecks">Keine markierten Aussagen. Belegt heißt: Die genannte Stelle steht im Lebenslauf. Ob der Satz sie richtig wiedergibt, prüfst du.</p><p id="open"></p><p id="long" class="err" hidden>Der Brief ist länger als eine Seite.</p></section>
<section><h2>Antworten für Formulare</h2>
${answer('why', 'Warum diese Stelle?', plainText(draft.answers.why), 5)}${whyNotes.length ? `<p class="err">Prüfen: ${escapeHtml(whyNotes.join('; '))}</p>` : ''}
${answer('start', 'Frühester Start', draft.answers.start, 1)}
${answer('salary', 'Gehaltsvorstellung', draft.answers.salary, 1)}</section>
<section><h2>Aus der Bewertung</h2>${detail('Passt', row.reason)}${detail('Beleg', row.proof)}${detail('Lücke', row.gap)}</section>
</aside>
</main>`, SCRIPT);
}
