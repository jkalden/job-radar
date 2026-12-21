// Turns a checked model answer into one of three results (addendum 2 of
// 2026-12-08):
//   Treffer    fit >= threshold, nothing open that decides the job
//   Prüffall   fit >= threshold, but something decisive is open or unclear;
//              the digest shows it with the open question
//   Ausschluss a must-have is clearly broken; the reasons are stored
// Hints ("befristet", "Starttermin klären") stay with a Treffer and change
// nothing but, for a fixed-term contract, the fit.
// Pure functions, no n8n globals.
import { eurPerYear } from './fx.js';
import { isIntermediary, looksSwapped, partialHomeOffice, promisingTitle, requiredForeignLanguages } from './posting-checks.js';
import { placeOf } from './rules.js';
import { DEFAULT_FIT_THRESHOLD } from './scoring-schema.js';
import { isThinPosting } from './scoring.js';

// The agent search's own rating from which a posting is at least "Anzeige öffnen" (addendum 8).
const AGENT_FIT_TO_OPEN = 6;

const EXCLUDED_CONTRACTS = { freelance: 'freiberuflich', internship: 'Praktikum', working_student: 'Werkstudent', apprenticeship: 'Ausbildung' };

/** The salary range in EUR per year: what the model read in the text, else the source's own fields. */
export function salaryRange(evaluation, job, rates) {
  const fromModel = evaluation && (evaluation.salary_min > 0 || evaluation.salary_max > 0)
    ? { min: evaluation.salary_min, max: evaluation.salary_max, currency: evaluation.salary_currency, period: evaluation.salary_period, weeklyHours: evaluation.weekly_hours }
    : null;
  const fromJob = job && (job.salary_min != null || job.salary_max != null)
    ? { min: job.salary_min, max: job.salary_max, currency: job.salary_currency, period: job.salary_period, weeklyHours: 0 }
    : null;
  const stated = fromModel ?? fromJob;
  if (!stated) return { min: null, max: null };
  const options = { currency: stated.currency, period: stated.period, weeklyHours: stated.weeklyHours, rates };
  return { min: eurPerYear(stated.min, options), max: eurPerYear(stated.max, options) };
}

/** The calendar day in Berlin as YYYY-MM-DD; null for an unreadable value. */
export function berlinDay(value = new Date()) {
  if (value === null || value === '') return null;
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  // sv-SE writes dates as YYYY-MM-DD.
  return date.toLocaleDateString('sv-SE', { timeZone: 'Europe/Berlin' });
}

const dayNumber = (isoDay) => Date.UTC(Number(isoDay.slice(0, 4)), Number(isoDay.slice(5, 7)) - 1, Number(isoDay.slice(8, 10))) / 86400000;

/**
 * The application deadline as a full date. A deadline without a year
 * ("bis 20. Januar") is its next occurrence on or after `reference`, the day
 * the posting was published (addendum 4).
 * @param value     YYYY-MM-DD or MM-DD, as validateEvaluation keeps it; anything else gives null
 * @param reference YYYY-MM-DD
 */
export function resolveDeadline(value, reference) {
  const text = String(value ?? '');
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return text;
  if (!/^\d{2}-\d{2}$/.test(text) || !/^\d{4}-\d{2}-\d{2}$/.test(String(reference ?? ''))) return null;
  // Up to 8 years ahead: enough for 29 February.
  for (let year = Number(reference.slice(0, 4)), last = year + 8; year <= last; year += 1) {
    const candidate = `${year}-${text}`;
    const date = new Date(Date.UTC(year, Number(text.slice(0, 2)) - 1, Number(text.slice(3, 5))));
    if (date.getUTCDate() === Number(text.slice(3, 5)) && candidate >= reference) return candidate;
  }
  return null;
}

const dayLabel = (isoDay) => `${isoDay.slice(8, 10)}.${isoDay.slice(5, 7)}.`;

function monthLabel(month) {
  const [year, m] = month.split('-');
  return `${['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'][Number(m) - 1]} ${year}`;
}

/**
 * @param evaluation a checked model answer (validateEvaluation)
 * @param job        { title, location, salary_*, agent_fit } as the radar stored it
 * @param criteria   config/criteria.json
 * @param rates      ECB rates per 1 EUR ({ USD: 1.08, ... }); missing rates never exclude
 * @param options    { today: YYYY-MM-DD }, the scoring day (default: today in Berlin)
 * @returns { result: 'treffer' | 'prueffall' | 'ausschluss' | 'kein_treffer' | 'anzeige_oeffnen',
 *            fit, exclusions, review_points, notes, salary_eur, application_deadline }
 */
export function classify(evaluation, job, criteria, rates = {}, { today = berlinDay() } = {}) {
  const threshold = criteria?.fit_threshold ?? DEFAULT_FIT_THRESHOLD;
  const exclusions = [];
  const review = [];
  const notes = [];
  let fit = evaluation.fit;

  // Where the work happens.
  if (evaluation.remote_share === 'onsite') exclusions.push('vor Ort');
  if (evaluation.remote_share === 'hybrid' && criteria?.reject_weekly_office_days === true) exclusions.push('hybrid mit festen Bürotagen');
  if (evaluation.office_duty === 'monthly_or_more') exclusions.push('regelmäßige Pflicht-Bürotage');
  // Text silent on remote work, but the source's own data says remote (JSON-LD
  // TELECOMMUTE, an ATS or board flag): that counts as fully remote (decision of 2026-12-09).
  const fullRemote = evaluation.remote_share === 'full_remote' || (evaluation.remote_share === 'unknown' && job?.remote_model === 'remote');
  // Home office only on some days or by arrangement ("tageweise", "nach Absprache",
  // "Homeoffice möglich", "hybrid") excludes unless something says fully remote (2026-12-15).
  // "remote" in the title or the location field ("Dresden oder remote", "Remote, Deutschland") is a remote option.
  const remoteOption = /\bremote\b|100\s*%/i.test(`${job?.title ?? ''} ${job?.location ?? ''}`);
  const partial = !fullRemote && !remoteOption && evaluation.remote_share !== 'mostly_remote' && evaluation.remote_share !== 'onsite'
    && !(evaluation.remote_share === 'hybrid' && criteria?.reject_weekly_office_days === true)
    && partialHomeOffice(`${job?.description ?? ''}\n${evaluation.remote_evidence ?? ''}`);
  if (partial) exclusions.push('Homeoffice nur teilweise');
  else if (evaluation.office_duty === 'every_few_weeks') review.push('Präsenz in festem Rhythmus: Wie oft vor Ort, und wo?');
  // "Fully remote" next to an unclear office duty: the remote statement wins.
  else if (evaluation.office_duty === 'unclear' && !fullRemote) review.push('Homeoffice-Umfang klären');
  else if (evaluation.remote_share === 'unknown' && !fullRemote) review.push('Homeoffice klären');

  // Where the candidate may live.
  const place = placeOf(job?.location, criteria);
  if (evaluation.residence === 'other_countries_only') exclusions.push('nur aus dem Ausland');
  // A German place in the location field wins over any vagueness in the text (addendum 2: German beats foreign).
  else if (evaluation.residence !== 'germany_possible' && place !== 'germany') {
    if (place === 'region' || evaluation.residence === 'region_unclear') review.push('Arbeitsort: aus Deutschland möglich?');
    else if (place === 'unknown') review.push('Arbeitsort klären');
  }

  // Contract and hours.
  if (evaluation.schedule === 'part_time_only' && criteria?.reject_part_time_only === true) exclusions.push('nur Teilzeit');
  if (EXCLUDED_CONTRACTS[evaluation.contract]) exclusions.push(EXCLUDED_CONTRACTS[evaluation.contract]);
  if (evaluation.contract === 'fixed_term') {
    fit = Math.max(1, fit - (criteria?.fixed_term_fit_penalty ?? 1));
    notes.push('befristet');
  }
  // The source's own label ("Festanstellung" in a feed) answers what the text leaves open.
  // An unusual contract ("Projektvertrag", temporary agency work) is open; a posting
  // that names none is a hint only, most German postings never say "unbefristet" (2026-12-09).
  if (job?.employment_type !== 'permanent') {
    if (evaluation.contract === 'other') review.push('Vertragsart klären');
    else if (evaluation.contract === 'unknown') notes.push('Vertragsart nicht genannt');
  }

  // Salary: only a stated maximum below the minimum excludes; a range across it is a hint.
  const salary = salaryRange(evaluation, job, rates);
  const minimum = criteria?.salary_min_eur_per_year ?? null;
  if (minimum !== null) {
    if (salary.max !== null && salary.max < minimum) exclusions.push('Gehalt unter Mindestwert');
    else if (salary.min !== null && salary.min < minimum) notes.push('Gehaltsangebot klären');
  }

  // Start date: only a binding start before the earliest possible month excludes.
  const earliest = String(criteria?.earliest_start ?? '').slice(0, 7);
  if (earliest) {
    const month = evaluation.start_month;
    if (evaluation.start === 'date_fixed' && month && month < earliest) exclusions.push(`fester Start ${monthLabel(month)}`);
    else if (evaluation.start === 'asap' || (evaluation.start === 'date_flexible' && (!month || month < earliest))
      || (evaluation.start === 'date_fixed' && !month)) notes.push('Starttermin klären');
  }

  // The kind of work.
  if (evaluation.training_share === 'core') exclusions.push('Schulung als Kern');
  if (evaluation.client_contact === 'high') exclusions.push('viel Kundenkontakt');

  // A required language besides German and English (2026-12-15).
  const languages = requiredForeignLanguages(job?.description);
  if (languages.length > 0) exclusions.push(`Pflichtsprache ${languages.join(', ')}`);

  // Company and title swapped by a parser: the job may be something else entirely.
  if (looksSwapped(job)) review.push('Firma und Titel prüfen (vertauscht?)');
  // Recruiters and resellers post for an unnamed employer: a hint, not an exclusion.
  if (isIntermediary(job?.company, criteria)) notes.push('Personalvermittler, Arbeitgeber nicht genannt');
  const agentFit = Number(job?.agent_fit ?? 0);
  if (job?.agent_fit != null) notes.push(`Agentensuche: Passung ${String(agentFit).replace('.', ',')}/10`);

  // Application deadline (addendum 4): past on the scoring day excludes; within
  // a week it is the first hint, so the digest shows it before anything else.
  const published = berlinDay(job?.posted_at ?? job?.first_seen_at ?? null) ?? today;
  const deadline = resolveDeadline(evaluation.application_deadline, published);
  if (deadline) {
    const daysLeft = dayNumber(deadline) - dayNumber(today);
    if (daysLeft < 0) exclusions.push(`Bewerbungsfrist abgelaufen (${dayLabel(deadline)})`);
    else if (daysLeft <= 7) notes.unshift(`Bewerbungsfrist ${dayLabel(deadline)}`);
  }

  let result = 'kein_treffer';
  if (exclusions.length > 0) result = 'ausschluss';
  else if (fit >= threshold) result = review.length > 0 ? 'prueffall' : 'treffer';
  // Known only by its title (alert mails): a promising title is never dropped for
  // lack of detail; the candidate opens the posting (2026-12-15).
  // So is one the agent search, which read the posting itself, rates as fitting.
  else if (agentFit >= AGENT_FIT_TO_OPEN || (isThinPosting(job) && promisingTitle(job?.title))) {
    result = 'anzeige_oeffnen';
    if (isThinPosting(job)) review.push('Details fehlen – Anzeige öffnen');
  }
  return { result, fit, exclusions, review_points: review, notes, salary_eur: salary, application_deadline: deadline };
}
