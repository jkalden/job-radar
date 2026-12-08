// Turns a checked model answer into one of three results (addendum 2 of
// 2026-12-08):
//   Treffer    fit >= threshold, nothing open that decides the job
//   Prüffall   fit >= threshold, but something decisive is open or unclear;
//              the digest shows it with the open question
//   Ausschluss a must-have is clearly broken; the reasons are stored
// Hints ("befristet", "Starttermin klären") stay with a Treffer and change
// nothing but, for a fixed-term contract, the fit.
// Pure functions, no n8n globals.
import { placeOf } from './rules.js';

const PER_YEAR = { year: 1, month: 12, hour: 1700 };
const FULL_TIME_HOURS = 40;
const EXCLUDED_CONTRACTS = { freelance: 'freiberuflich', internship: 'Praktikum', working_student: 'Werkstudent', apprenticeship: 'Ausbildung' };

/**
 * One salary figure -> EUR per year for full-time work, or null when it
 * cannot be converted (no figure, unknown period, no exchange rate).
 * @param rates units of a currency per 1 EUR, as the ECB publishes them
 */
export function eurPerYear(amount, { currency, period, weeklyHours = 0, rates = {} }) {
  const factor = PER_YEAR[period];
  if (!(Number(amount) > 0) || !factor) return null;
  const code = String(currency || 'EUR').toUpperCase();
  const rate = code === 'EUR' ? 1 : Number(rates?.[code]);
  if (!(rate > 0)) return null;
  let value = (Number(amount) * factor) / rate;
  // A part-time figure counts as what the same job pays full-time; an hourly rate already does.
  if (period !== 'hour' && weeklyHours > 0 && weeklyHours < 35) value = (value * FULL_TIME_HOURS) / weeklyHours;
  // A yearly figure under 1,000 is a typo or thousands, never a salary.
  return value >= 1000 ? Math.round(value) : null;
}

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

function monthLabel(month) {
  const [year, m] = month.split('-');
  return `${['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'][Number(m) - 1]} ${year}`;
}

/**
 * @param evaluation a checked model answer (validateEvaluation)
 * @param job        { title, location, salary_* } as the radar stored it
 * @param criteria   config/criteria.json
 * @param rates      ECB rates per 1 EUR ({ USD: 1.08, ... }); missing rates never exclude
 * @returns { result: 'treffer' | 'prueffall' | 'ausschluss' | 'kein_treffer',
 *            fit, exclusions, review_points, notes, salary_eur }
 */
export function classify(evaluation, job, criteria, rates = {}) {
  const threshold = criteria?.fit_threshold ?? 6;
  const exclusions = [];
  const review = [];
  const notes = [];
  let fit = evaluation.fit;

  // Where the work happens.
  if (evaluation.remote_share === 'onsite') exclusions.push('vor Ort');
  if (evaluation.remote_share === 'hybrid' && criteria?.reject_weekly_office_days === true) exclusions.push('hybrid mit festen Bürotagen');
  if (evaluation.office_duty === 'monthly_or_more') exclusions.push('regelmäßige Pflicht-Bürotage');
  if (evaluation.office_duty === 'every_few_weeks') review.push('Präsenz in festem Rhythmus: Wie oft vor Ort, und wo?');
  // "Fully remote" next to an unclear office duty: the remote statement wins.
  else if (evaluation.office_duty === 'unclear' && evaluation.remote_share !== 'full_remote') review.push('Homeoffice-Umfang klären');
  else if (evaluation.remote_share === 'unknown') review.push('Homeoffice klären');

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
  if ((evaluation.contract === 'unknown' || evaluation.contract === 'other') && job?.employment_type !== 'permanent') review.push('Vertragsart klären');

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

  let result = 'kein_treffer';
  if (exclusions.length > 0) result = 'ausschluss';
  else if (fit >= threshold) result = review.length > 0 ? 'prueffall' : 'treffer';
  return { result, fit, exclusions, review_points: review, notes, salary_eur: salary };
}
