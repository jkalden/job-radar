// Builds Telegram messages (parse_mode "HTML"). Everything that comes from a
// posting, a model or an error is untrusted text: it is escaped and shortened
// here, and links are only taken from the stored URL.

const MAX_MESSAGE_LENGTH = 4000; // Telegram allows 4096
const MAX_LINK_LENGTH = 1500;

// Where the pages of workflow 14 are reached: on the machine n8n runs on, or
// through the SSH tunnel to the server (deploy/server-move.md), which uses the
// same port. Telegram drops a link to "localhost", so the address is the number.
const PAGES = 'http://127.0.0.1:5678/webhook/stellen';

const REMOTE_LABELS = { remote: 'remote', hybrid: 'hybrid', onsite: 'vor Ort' };

export function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** Shortens to at most `max` characters, on one line. */
export function truncate(value, max) {
  const text = String(value ?? '').replace(/\s+/g, ' ').trim();
  return text.length <= max ? text : `${text.slice(0, max - 1).trimEnd()}…`;
}

/**
 * Cuts query string and fragment off every URL in a text. Error messages can
 * quote request URLs, and links from alert mails carry tracking or login tokens.
 */
export function redactUrls(value) {
  return String(value ?? '').replace(/(https?:\/\/[^\s?#"'<>]+)[?#][^\s"'<>]*/gi, '$1?…');
}

const REMOTE_SHARE_LABELS = { full_remote: '100 % remote', mostly_remote: 'überwiegend remote', hybrid: 'hybrid', onsite: 'vor Ort' };

/** A list field of a job, each entry shortened; empty entries and non-lists give nothing. */
function shortList(value, max) {
  return (Array.isArray(value) ? value : []).map((item) => truncate(item, max)).filter(Boolean);
}

/** Decision-relevant gaps: the model's notes plus the two that always matter. */
function openPoints(job) {
  const points = shortList(job.open_points, 80);
  const has = (word) => points.some((p) => p.toLowerCase().includes(word));
  if (!job.salary_stated && !(Number(job.salary_max_eur_per_year) > 0) && !has('gehalt')) points.unshift('Gehalt unbekannt');
  if ((!job.remote_share || job.remote_share === 'unknown') && !has('homeoffice') && !has('remote')) points.push('Homeoffice-Anteil unklar');
  return points.slice(0, 5);
}

/** "Passung 8/10: <reason>", the review points and the hints, as far as the job has them. */
function fitLines(job) {
  const lines = [];
  // The reason comes from a model that read untrusted text: escaped like any posting text.
  const reason = truncate(job.reason, 320);
  const fit = Number(job.fit);
  // Low confidence is only accepted for thin postings (alert mails): the fit rests on the title.
  const basis = job.confidence === 'low' ? ', nur nach Titel' : '';
  if (reason) lines.push(`${Number.isInteger(fit) && fit >= 1 && fit <= 10 ? `Passung ${fit}/10${basis}: ` : ''}${escapeHtml(reason)}`);
  return lines;
}

function reviewLines(job) {
  const lines = [];
  const review = shortList(job.review_points, 100);
  if (review.length > 0) lines.push(`Zu klären: ${escapeHtml(review.join('; '))}`);
  const notes = shortList(job.notes, 60);
  if (notes.length > 0) lines.push(`Hinweis: ${escapeHtml(notes.join(', '))}`);
  return lines;
}

/** The link to the cover letter draft, when the posting has one. */
function draftLines(job) {
  return job.has_draft ? [`<a href="${PAGES}/entwurf?job=${Number(job.job_id)}">Entwurf fürs Anschreiben</a> (am Rechner)`] : [];
}

function jobBlock(job, number) {
  const title = escapeHtml(truncate(job.title, 150) || '(ohne Titel)');
  const url = typeof job.url === 'string' && /^https?:\/\//i.test(job.url) && job.url.length <= MAX_LINK_LENGTH ? job.url : null;
  const facts = [
    truncate(job.company, 80),
    REMOTE_SHARE_LABELS[job.remote_share] ?? REMOTE_LABELS[job.remote_model],
    // Source terms ask for attribution: every posting names where it came from.
    job.source_name ? `via ${truncate(job.source_name, 40)}` : null,
  ].filter(Boolean);

  const lines = [`<b>${number}. ${title}</b>`];
  if (facts.length > 0) lines.push(escapeHtml(facts.join(' · ')));
  const company = truncate(job.company_summary, 200);
  if (company) lines.push(`Firma: ${escapeHtml(company)}`);
  lines.push(...fitLines(job));
  // Addendum 2: which project proves the main requirement, and what gap remains.
  const proof = truncate(job.proof, 200);
  if (proof) lines.push(`Beleg: ${escapeHtml(proof)}`);
  const gap = truncate(job.gap, 200);
  if (gap) lines.push(`Lücke: ${escapeHtml(gap)}`);
  lines.push(...reviewLines(job));
  const open = openPoints(job);
  if (open.length > 0) lines.push(`Offen: ${escapeHtml(open.join(', '))}`);
  if (url) lines.push(`<a href="${escapeHtml(url)}">Zur Anzeige</a>`);
  lines.push(...draftLines(job));
  return lines.join('\n');
}

// What n8n and Google report when an OAuth token expired or was revoked.
const AUTH_ERROR = /invalid_grant|needs to be reconnected|\b401\b|unauthori[sz]ed|authorization failed|token (has been )?(expired|revoked)|check your credentials/i;

// The reconnect ends with a run of 12 by hand: that stores the time (gmail_connected_at).
const GMAIL_RECONNECT = 'in n8n bei „Google account“ auf „Connect my account“ klicken, danach „12 Fetch Alert Mails“ einmal von Hand ausführen';

/** Reminder before the weekly expiry of the Gmail access; see gmail in digest-status.sql. */
function gmailLines(gmail) {
  if (gmail?.due === 'unknown') {
    return [`ℹ️ Gmail-Zugang: Unbekannt, wann zuletzt verbunden wurde, deshalb keine Erinnerung vor dem Ablauf. Am besten jetzt neu verbinden: ${GMAIL_RECONNECT}.`];
  }
  const day = { today: 'heute', tomorrow: 'morgen' }[gmail?.due];
  return day ? [`⏰ Gmail-Zugang läuft ${day} ab (${escapeHtml(gmail.expires)} Uhr): ${GMAIL_RECONNECT}.`] : [];
}

/** Short block: title, company, source, the given lines (already escaped) and the link. */
function titleBlock(job, number, details = []) {
  const title = escapeHtml(truncate(job.title, 150) || '(ohne Titel)');
  const url = typeof job.url === 'string' && /^https?:\/\//i.test(job.url) && job.url.length <= MAX_LINK_LENGTH ? job.url : null;
  const facts = [truncate(job.company, 80), job.source_name ? `via ${truncate(job.source_name, 40)}` : null].filter(Boolean);
  const lines = [`<b>${number}. ${title}</b>`];
  if (facts.length > 0) lines.push(escapeHtml(facts.join(' · ')));
  lines.push(...details);
  if (url) lines.push(`<a href="${escapeHtml(url)}">Anzeige öffnen</a>`);
  return lines.join('\n');
}

/** The agent search's rating as its own line; the other hints say little about a posting still to be opened. */
function agentNote(job) {
  return shortList(job.notes, 60).filter((note) => note.startsWith('Agentensuche')).map((note) => `Hinweis: ${escapeHtml(note)}`);
}

/** Source and budget lines; `problems` tells whether "nothing new" can be trusted. */
function statusLines(status) {
  const lines = [];
  let problems = 0;
  const sources = Array.isArray(status?.sources) ? status.sources : [];
  const ok = sources.filter((s) => s.ok).map((s) => truncate(s.name, 40));
  for (const s of sources.filter((x) => !x.ok)) {
    problems += 1;
    const since = s.last_success ? `letzter erfolgreicher Abruf ${s.last_success}` : 'noch nie erfolgreich';
    lines.push(`⚠️ ${escapeHtml(truncate(s.name, 40))}: ${since}${s.error ? ` (${escapeHtml(truncate(redactUrls(s.error), 120))})` : ''}`);
    if (AUTH_ERROR.test(s.error ?? '')) {
      lines.push(s.name === 'Alert-Mails'
        ? `   → Gmail-Zugang abgelaufen: ${GMAIL_RECONNECT}.`
        : '   → Zugang abgelaufen oder ungültig: die Credential in n8n neu verbinden.');
    }
  }
  lines.push(...gmailLines(status?.gmail));
  const failedFeeds = Array.isArray(status?.feeds?.failed) ? status.feeds.failed : [];
  if (failedFeeds.length > 0) {
    lines.push(`⚠️ Firmenfeeds mit Fehler: ${escapeHtml(failedFeeds.map((n) => truncate(n, 40)).join(', '))}`);
  }
  const unreadable = Number(status?.mails?.unreadable ?? 0);
  if (unreadable > 0) {
    problems += 1;
    const providers = (Array.isArray(status.mails.providers) ? status.mails.providers : []).map((p) => truncate(p, 20)).join(', ');
    lines.push(`⚠️ ${unreadable} ${unreadable === 1 ? 'Alert-Mail' : 'Alert-Mails'} ohne erkennbare Stellen${providers ? ` (${escapeHtml(providers)})` : ''}: Format geändert?`);
  }
  if (ok.length > 0) lines.unshift(`Quellen ok: ${escapeHtml(ok.join(', '))}${status?.feeds?.active ? ` (${Number(status.feeds.active)} Firmenfeeds)` : ''}`);
  const budget = status?.budget;
  if (budget) {
    const money = (v) => Number(v ?? 0).toFixed(2).replace('.', ',');
    lines.push(`KI-Bewertung: ${money(budget.spent_usd)} $ von ${money(budget.budget_usd)} $ diesen Monat`);
    if (budget.exhausted) {
      problems += 1;
      const n = Number(status.waiting ?? 0);
      lines.push(`⚠️ Budget erschöpft: ${n} ${n === 1 ? 'Stelle wartet' : 'Stellen warten'} auf die Bewertung und ${n === 1 ? 'kommt' : 'kommen'}, sobald wieder Budget da ist.`);
    }
  }
  if (!budget?.exhausted && Number(status?.waiting) > 0) {
    problems += 1;
    const n = Number(status.waiting);
    lines.push(`⚠️ ${n} ${n === 1 ? 'Stelle ist' : 'Stellen sind'} noch nicht bewertet und ${n === 1 ? 'fehlt' : 'fehlen'} in dieser Meldung.`);
  }
  return { lines, problems };
}

/**
 * Morning digest. Returns one or more message texts; a long list is split
 * between postings. It always says something: "nothing new" only when every
 * source ran, otherwise which one did not.
 * @param jobs   rows of digest-jobs.sql (new ones first, then the "Erstbestand")
 * @param total  candidates in all, when only the first ones are listed
 * @param status the row of digest-status.sql
 * @param lateSince planned time ("08:00") when the digest goes out late
 */
export function formatDigest({ dateLabel, jobs, total = jobs.length, status = null, lateSince = null }) {
  const title = `Job-Radar · ${escapeHtml(truncate(dateLabel, 40))}`;
  const { lines: footer, problems } = statusLines(status);
  const instant = Number(status?.instant ?? 0);
  // Prüffälle get their own section with the open question; older answers without a result count as hits.
  const isReview = (j) => j.result === 'prueffall';
  // Alert postings known only by their title: never dropped, the candidate opens them (2026-12-15).
  const isOpen = (j) => j.result === 'anzeige_oeffnen';
  const fresh = jobs.filter((j) => !j.initial_load && !isReview(j) && !isOpen(j));
  const review = jobs.filter((j) => !j.initial_load && isReview(j));
  const toOpen = jobs.filter((j) => !j.initial_load && isOpen(j));
  const initial = jobs.filter((j) => j.initial_load);

  let summary;
  if (jobs.length === 0) {
    const more = instant > 0 ? 'weiteren' : 'neuen';
    summary = problems === 0
      ? `Heute keine ${more} passenden Stellen. Alle Quellen liefen.`
      : `Keine ${more} passenden Stellen gefunden. Achtung: nicht alles lief, siehe unten.`;
  } else {
    const noun = (n) => (n === 1 ? 'neue passende Stelle' : 'neue passende Stellen');
    const parts = [];
    if (fresh.length > 0) parts.push(`${fresh.length} ${noun(fresh.length)}`);
    if (review.length > 0) parts.push(`${review.length} ${review.length === 1 ? 'Prüffall' : 'Prüffälle'}`);
    if (toOpen.length > 0) parts.push(`${toOpen.length} × „Anzeige öffnen“`);
    if (initial.length > 0) parts.push(`${initial.length} aus dem Erstbestand neu beobachteter Firmen`);
    summary = parts.join(', ');
    if (Number.isInteger(total) && total > jobs.length) summary += ` (insgesamt ${total}, der Rest folgt morgen)`;
  }
  if (instant > 0) summary += `\nSeit der letzten Morgenmeldung schon sofort gemeldet: ${instant}`;
  if (lateSince) summary = `⚠️ Verspätet, geplant war ${escapeHtml(truncate(lateSince, 5))} Uhr (Rechner aus oder Zustellung fehlgeschlagen).
${summary}`;

  // Sections in order, numbered straight through; a section without jobs shows no heading.
  const sections = [
    [null, fresh],
    ['<b>Prüffälle</b> (passen, aber eine Angabe ist offen)', review],
    ['<b>Anzeige öffnen</b> (nur der Titel ist bekannt, oder die Agentensuche hält sie für passend)', toOpen],
    ['<b>Erstbestand (einmalig)</b>', initial],
  ];
  const blocks = [];
  let number = 0;
  for (const [heading, list] of sections) {
    if (list.length === 0) continue;
    if (heading) blocks.push(heading);
    for (const job of list) blocks.push(isOpen(job) ? titleBlock(job, ++number, agentNote(job)) : jobBlock(job, ++number));
  }
  if (footer.length > 0) blocks.push(footer.join('\n'));

  const groups = [[]];
  let length = 0;
  for (const block of blocks) {
    if (groups.at(-1).length > 0 && length + block.length + 2 > MAX_MESSAGE_LENGTH - 200) {
      groups.push([]);
      length = 0;
    }
    groups.at(-1).push(block);
    length += block.length + 2;
  }
  return groups.map((group, index) => {
    const part = groups.length > 1 ? ` (${index + 1}/${groups.length})` : '';
    const header = index === 0 ? `<b>${title}${part}</b>\n${summary}` : `<b>${title}${part}</b>`;
    return [header, ...group].join('\n\n');
  });
}

/**
 * Instant report: always one message, so delivery is all or nothing. Returns
 * its text and the ids of the jobs in it; jobs that do not fit stay unreported
 * and come with the next hourly run.
 * @param jobs rows of digest-jobs.sql with $2 = true, at least one
 */
export function formatInstant({ jobs }) {
  const blocks = [];
  let length = 0;
  for (const job of jobs) {
    const hours = Number(job.signal_hours);
    // agent_day: only the publication day is known, counted from 00:00.
    const age = job.signal_basis === 'agent_day' ? `ca. ${hours} h (veröffentlicht laut Agentensuche, nur der Tag)` : `${hours < 1 ? 'weniger als 1' : hours} h`;
    const signal = `Signal vor ${age} · ${job.apply_by_passed ? '24 h zum Bewerben schon vorbei' : `bewerben bis ${escapeHtml(job.apply_by)}`}`;
    const block = titleBlock(job, blocks.length + 1, [signal, ...fitLines(job), ...reviewLines(job), ...draftLines(job)]);
    if (blocks.length > 0 && length + block.length + 2 > MAX_MESSAGE_LENGTH - 200) break;
    blocks.push(block);
    length += block.length + 2;
  }
  const sent = jobs.slice(0, blocks.length);
  const review = sent.filter((j) => j.result === 'prueffall').length;
  const hits = sent.length - review;
  const parts = [];
  if (hits > 0) parts.push(`${hits} neue${hits === 1 ? 'r' : ''} Treffer`);
  if (review > 0) parts.push(`${review} ${review === 1 ? 'neuer Prüffall' : 'neue Prüffälle'}`);
  const rest = jobs.length - sent.length;
  const more = rest > 0 ? ` (${rest} weitere ${rest === 1 ? 'folgt' : 'folgen'} mit der nächsten Meldung)` : '';
  return {
    text: [`<b>Job-Radar · Sofortmeldung</b>\n${parts.join(', ')}${more}`, ...blocks].join('\n\n'),
    job_ids: sent.map((j) => j.job_id),
  };
}

/** Error report for the error workflow. Input: the item of n8n's Error Trigger. */
export function formatError(event) {
  const execution = event?.execution ?? {};
  const lines = [
    '<b>⚠️ Job-Radar: Fehler</b>',
    `Workflow: ${escapeHtml(truncate(event?.workflow?.name, 100) || 'unbekannt')}`,
    `Node: ${escapeHtml(truncate(execution.lastNodeExecuted, 100) || 'unbekannt')}`,
    `Meldung: ${escapeHtml(truncate(redactUrls(execution.error?.message), 500) || 'keine')}`,
  ];
  if (execution.id != null) lines.push(`Ausführung: ${escapeHtml(truncate(String(execution.id), 40))}`);
  return lines.join('\n');
}
