// Reads job alert mails (LinkedIn, StepStone, Bundesagentur) as the Gmail API
// returns them (users.messages.get, format=full) and turns them into postings
// in the unified format (see normalize.js).
//
// Only the mail itself is read: no page of LinkedIn, StepStone or the
// Bundesagentur is ever fetched (their terms). Links in the mails carry
// tracking and profile tokens, so none of them is stored: LinkedIn postings
// keep the bare job URL (the id is in the link), StepStone links are encrypted
// redirects, so a StepStone posting links to the alert mail in Gmail instead.
// Bundesagentur links hold only the posting's reference number.
import { dedupeKey } from './dedupe-key.js';
import { looksSwapped } from './posting-checks.js';
import { employmentType, unifiedJob } from './normalize.js';
import { squash } from './text.js';

const LINKEDIN_JOB = /linkedin\.com\/(?:comm\/)?jobs\/view\/(\d+)/;
const BA_JOB = /arbeitsagentur\.de\/jobsuche\/jobdetail\/([A-Za-z0-9-]+)/;
const URL_LINE =/^<?https?:\/\/\S+>?$/;
const TRUNCATED = /(\.\.\.|…)$/;

function header(message, name) {
  const found = (message?.payload?.headers ?? []).find((h) => String(h.name).toLowerCase() === name);
  return found ? String(found.value) : '';
}

function decodeBody(data) {
  return Buffer.from(String(data).replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8');
}

function partText(part, mimeType) {
  if (!part) return null;
  if (part.mimeType === mimeType && part.body?.data) return decodeBody(part.body.data);
  for (const child of part.parts ?? []) {
    const text = partText(child, mimeType);
    if (text) return text;
  }
  return null;
}

/** Sender domain, subject, date and plain text of a Gmail API message. */
export function mailParts(message) {
  const from = header(message, 'from');
  const domain = (/@([a-z0-9.-]+)/i.exec(from)?.[1] ?? '').toLowerCase();
  const millis = Number(message?.internalDate);
  return {
    id: String(message?.id ?? ''),
    domain,
    subject: header(message, 'subject'),
    received_at: Number.isFinite(millis) && millis > 0 ? new Date(millis).toISOString() : null,
    text: (partText(message?.payload, 'text/plain') ?? '').replace(/\r\n?/g, '\n'),
  };
}

export function gmailLink(messageId) {
  return `https://mail.google.com/mail/#all/${encodeURIComponent(messageId)}`;
}

function cleanLines(text) {
  return text.split('\n').map((line) => line.replace(/ /g, ' ').trim());
}

// ------------------------------------------------------------- LinkedIn

/**
 * Alert and "alert created" mails list postings as blocks between lines of
 * dashes: title, company, location, sometimes a note, then the job link.
 */
function linkedInJobs(text) {
  const jobs = [];
  for (const block of text.split(/\n\s*-{5,}\s*\n/)) {
    const id = LINKEDIN_JOB.exec(block)?.[1];
    if (!id) continue;
    const paragraphs = block.split(/\n\s*\n/).map((p) => cleanLines(p).filter(Boolean)).filter((p) => p.length > 0);
    const at = paragraphs.findIndex((p) => p.some((line) => LINKEDIN_JOB.test(line)));
    const own = paragraphs[at].filter((line) => !LINKEDIN_JOB.test(line));
    // Title, company and location stand together, either in the link's own paragraph or just before it.
    const lines = own.length >= 3 ? own : paragraphs[at - 1] ?? [];
    const [title, company, location] = lines.slice(own.length >= 3 ? 0 : -3);
    if (!title || !company) continue;
    jobs.push({ id, title, company, location: location ?? null });
  }
  return jobs.map((j) => ({
    source: 'linkedin',
    source_job_id: `linkedin:${j.id}`,
    company: squash(j.company),
    title: squash(j.title),
    location: j.location ? squash(j.location) : null,
    remote_model: 'unknown',
    employment_type: 'unknown',
    url: `https://www.linkedin.com/jobs/view/${j.id}/`,
    description: '',
    tags: [],
  }));
}

// ------------------------------------------------------------ StepStone

/**
 * The detail lines under a StepStone posting: company size, contract,
 * "Homeoffice möglich, Vollzeit", an estimated salary, the posting age.
 * StepStone's salaries are its own estimates ("geschätzt"), never the
 * employer's figure, so they only go into the text the model reads.
 */
function stepstoneDetails(lines) {
  const labels = [];
  const notes = [];
  let cut = false;
  for (const line of lines) {
    if (/€|eur\b/i.test(line)) notes.push(`Gehalt laut StepStone ${/geschätzt/i.test(line) ? 'geschätzt' : 'angegeben'}: ${line}`);
    else if (/mitarbeiter|^vor \d|^heute|^gestern|bewerber|^früh bewerben/i.test(line)) continue;
    else {
      // A cut-off line ("Homeoffice möglich, Teilzeit, Vo...") loses its last item.
      const items = line.split(',').map((s) => s.trim()).filter(Boolean);
      if (TRUNCATED.test(line)) {
        items.pop();
        cut = true;
      }
      labels.push(...items);
    }
  }
  const has = (word) => labels.some((l) => l.toLowerCase() === word);
  const tags = [];
  // "Teilzeit" alone means part-time only, which excludes; after a cut, "Vollzeit" may be what was lost.
  if (has('teilzeit')) tags.push(has('vollzeit') ? 'Voll- oder Teilzeit' : cut ? null : 'Teilzeit');
  else if (has('vollzeit')) tags.push('Vollzeit');
  if (labels.some((l) => /homeoffice/i.test(l))) tags.push('Homeoffice möglich');
  return {
    tags: tags.filter(Boolean),
    notes,
    employment_type: employmentType(labels.map((l) => l.replace(/^feste anstellung$/i, 'Festanstellung'))),
  };
}

/** A cut-off title ("Senior AI Engineer (all gende...") gets its full form from the subject or the text, when one is there. */
function fullTitle(title, candidates) {
  if (!TRUNCATED.test(title)) return title;
  const stem = title.replace(TRUNCATED, '').trim();
  const full = candidates.map((c) => squash(c)).find((c) => c.length > stem.length && c.startsWith(stem) && !TRUNCATED.test(c));
  return full ?? `${stem}…`;
}

function stepstonePosting({ title, company, location, details, description, messageId }) {
  const { tags, notes, employment_type: type } = stepstoneDetails(details);
  const text = [description, notes.join('\n'), tags.length ? `Angaben bei StepStone: ${tags.join(', ')}` : ''].filter(Boolean).join('\n\n');
  return {
    source: 'stepstone',
    // StepStone links hide the job id; company, title and place identify the posting within StepStone.
    source_job_id: `stepstone:${dedupeKey(company, title) ?? squash(title).toLowerCase()}|${squash(location ?? '').toLowerCase()}`,
    company: squash(company),
    title: squash(title),
    location: location ? squash(location) : null,
    remote_model: 'unknown',
    employment_type: type,
    url: gmailLink(messageId),
    description: text,
    tags,
  };
}

/** "Für dich empfohlen", "Beliebter Job" and the like: one posting with its full text. */
const CONTRACT_LINE = /^(feste anstellung|festanstellung|befristet|vollzeit|teilzeit|homeoffice möglich|\d+-\d+ mitarbeiter)/i;

function stepstoneSingle(lines, { subject, messageId }) {
  const interest = lines.findIndex((l) => /^ich bin interessiert$/i.test(l));
  const hello = lines.findIndex((l) => /^hallo\b/i.test(l));
  if (interest < 0 || hello < 0) return [];
  const head = lines.slice(hello + 1, interest).filter(Boolean);
  // head: intro sentence, marker ("Für dich empfohlen"), title, company, location, details...
  let [intro, marker, title, company, location, ...details] = head;
  // Some mails have no marker line: then the title is where the marker would be, and
  // the place and the contract slip into company and location (2026-12-15).
  if (looksSwapped({ company, title }) || CONTRACT_LINE.test(location ?? '')) {
    [intro, title, company, location, ...details] = head;
    marker = 'ohne Hinweiszeile';
  }
  if (!intro || !marker || marker.length > 40 || !title || !company) return [];
  const end = lines.findIndex((l, i) => i > interest && /^die vollständige stellenbeschreibung/i.test(l));
  const body = lines
    .slice(interest + 1, end > 0 ? end : undefined)
    .filter((l) => !URL_LINE.test(l) && !/^download stellenanzeige pdf$/i.test(l))
    .join('\n')
    .replace(/https?:\/\/\S+/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  const subjectTitle = subject.includes(':') ? subject.slice(subject.indexOf(':') + 1) : '';
  return [stepstonePosting({
    title: fullTitle(title, [subjectTitle, ...body.split('\n')]),
    company,
    location,
    details,
    description: body,
    messageId,
  })];
}

/** "Neue Job-Matches": up to ten short entries (title, link, company, place, details). */
function stepstoneMatches(lines, { messageId }) {
  const start = lines.findIndex((l) => /^neue job-matches$/i.test(l));
  const end = lines.findIndex((l, i) => i > start && /^alle jobs ansehen$/i.test(l));
  if (start < 0) return [];
  const section = lines.slice(start + 1, end > 0 ? end : undefined);
  const jobs = [];
  for (let i = 0; i < section.length - 1; i += 1) {
    if (!section[i] || URL_LINE.test(section[i]) || !URL_LINE.test(section[i + 1])) continue;
    const rest = [];
    for (let k = i + 2; k < section.length && section[k] && !URL_LINE.test(section[k]); k += 1) rest.push(section[k]);
    const [company, location, ...details] = rest;
    if (company) jobs.push(stepstonePosting({ title: fullTitle(section[i], []), company, location, details, description: '', messageId }));
  }
  return jobs;
}

// --------------------------------------------------------- Bundesagentur

/**
 * Saved-search mails ("zu Ihrer gespeicherten Stellensuche ... liegt 1 neuer
 * Treffer vor"): per posting title, employer, place with distance, working
 * time, contract, sometimes a home office line, then the job link. The mail
 * says how many postings it holds, so a changed layout shows as a mismatch.
 */
function baJobs(text) {
  const lines = cleanLines(text);
  const start = lines.findIndex((l) => /\bneue[rn]? treffer vor/i.test(l));
  if (start < 0) return { jobs: [], announced: null };
  const announced = Number(/(\d+)\s+neue/i.exec(lines[start])?.[1]) || null;
  const end = lines.findIndex((l, i) => i > start && /^alle aktuellen stellenangebote/i.test(l));
  const jobs = [];
  let block = [];
  for (const line of lines.slice(start + 1, end > 0 ? end : undefined)) {
    const id = BA_JOB.exec(line)?.[1];
    if (!id) {
      if (line) block.push(squash(line));
      continue;
    }
    const [title, company, place, ...details] = block;
    block = [];
    if (!title || !company) continue;
    jobs.push({
      source: 'arbeitsagentur',
      source_job_id: `arbeitsagentur:${id}`,
      company,
      title: title.replace(/^\d+\.\s+/, ''),
      location: place ? place.replace(/\s*\(\d+\s*km\)$/i, '') || null : null,
      remote_model: 'unknown',
      employment_type: employmentType(details),
      url: `https://www.arbeitsagentur.de/jobsuche/jobdetail/${id}`,
      description: details.length ? `Angaben der Bundesagentur: ${details.join(', ')}` : '',
      tags: details.filter((d) => /^(vollzeit|teilzeit)$|homeoffice/i.test(d)),
    });
  }
  return { jobs, announced };
}

// ----------------------------------------------------------------- mail

/**
 * @returns { message_id, provider, kind, received_at, jobs, problems }
 *   kind: 'alert' (postings expected), 'ignored' (account or marketing mail
 *   of a known provider), 'unknown' (sender we cannot read). An alert without
 *   a single posting is a problem: the format may have changed.
 */
export function parseAlertMail(message) {
  const mail = mailParts(message);
  const base = { message_id: mail.id, received_at: mail.received_at, jobs: [], problems: [] };
  if (!mail.id) return { ...base, provider: null, kind: 'unknown', problems: ['no_message_id'] };

  if (/(^|\.)linkedin\.com$/.test(mail.domain)) {
    const jobs = linkedInJobs(mail.text);
    return { ...base, provider: 'linkedin', kind: 'alert', jobs, problems: jobs.length ? [] : ['no_postings_found'] };
  }
  if (mail.domain === 'jobagent.stepstone.de') {
    const lines = cleanLines(mail.text);
    const jobs = lines.some((l) => /^neue job-matches$/i.test(l))
      ? stepstoneMatches(lines, { messageId: mail.id })
      : stepstoneSingle(lines, { subject: mail.subject, messageId: mail.id });
    return { ...base, provider: 'stepstone', kind: 'alert', jobs, problems: jobs.length ? [] : ['no_postings_found'] };
  }
  if (/(^|\.)arbeitsagentur\.de$/.test(mail.domain)) {
    const { jobs, announced } = baJobs(mail.text);
    const problems = jobs.length === 0 ? ['no_postings_found']
      : announced && announced !== jobs.length ? [`count_mismatch:${jobs.length}/${announced}`] : [];
    return { ...base, provider: 'arbeitsagentur', kind: 'alert', jobs, problems };
  }
  if (/(^|\.)stepstone\.de$/.test(mail.domain)) return { ...base, provider: 'stepstone', kind: 'ignored' };
  return { ...base, provider: null, kind: 'unknown', problems: [`unknown_sender:${mail.domain || 'none'}`] };
}

/** Postings of one mail with the fields upsert_job needs; one entry per posting. */
export function alertPostings(parsed) {
  const seen = new Set();
  return parsed.jobs
    .filter((job) => !seen.has(job.source_job_id) && seen.add(job.source_job_id))
    .map((job) => unifiedJob({ ...job, posted_at: parsed.received_at }));
}
