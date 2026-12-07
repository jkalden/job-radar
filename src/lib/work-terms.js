// Recognizes two hard criteria in a posting's own words, conservatively:
// only an explicit statement counts, anything vague stays "unknown" and is
// left to the model and to the person reading the digest.
// Pure functions, no n8n globals.
import { fold } from './text.js';

const PART_TIME = /teilzeit|part[\s-]?time|minijob|\(\s*\d{1,2}\s*(h|std\.?|stunden)\s*\)/;
const FULL_TIME = /vollzeit|voll-\s*(oder|\/|und)\s*teilzeit|full[\s-]?time|\b(80|90)\s*[-–]\s*100\s*%/;
const PART_TIME_ONLY_TEXT = /(ausschliesslich|nur) in teilzeit|\bteilzeitstelle\b|this (is a|role is a?) part[\s-]?time|part[\s-]?time (position|role) only/;

/**
 * 'part_time' only when the title says part-time without a full-time option,
 * or the text says part-time only and never mentions full-time.
 * "Voll- oder Teilzeit", "80–100 %" and silence never count as part-time.
 */
export function workSchedule({ title, description, tags }) {
  // Structured labels ("Teilzeit", "Voll- oder Teilzeit" from a feed) count like the title.
  const t = fold([title ?? '', ...(Array.isArray(tags) ? tags : [])].join(' '));
  const d = fold(description ?? '');
  if (PART_TIME.test(t) && !FULL_TIME.test(t)) return 'part_time';
  if (PART_TIME_ONLY_TEXT.test(d) && !FULL_TIME.test(`${t} ${d}`)) return 'part_time';
  if (FULL_TIME.test(t) || FULL_TIME.test(d)) return /teilzeit|part[\s-]?time/.test(`${t} ${d}`) ? 'full_or_part' : 'full_time';
  return 'unknown';
}

const NUMBER = '(\\d|ein|einen|zwei|drei|vier|fuenf|one|two|three|four|five)';
const WEEKLY_OFFICE = [
  // "3 days a week in the office", "two days per week on-site", "3 days per week (Mon, Tue, Thu)" near "office"
  new RegExp(`${NUMBER}(\\s*(-|–|to|bis)\\s*${NUMBER})?\\s+days?\\s+(a|per|each)\\s+week\\s+(in|at|from|on)[\\s-]*(the\\s+|our\\s+|an\\s+)?([a-z]+\\s+){0,2}(office|hq|headquarters|site)`),
  new RegExp(`(office|on[\\s-]?site|in[\\s-]office|in person)\\s+(around\\s+|an average of\\s+|at least\\s+|minimum\\s+)?${NUMBER}(\\s*(-|–|to)\\s*${NUMBER})?\\s+days?\\s+(a|per|each)\\s+week`),
  new RegExp(`(minimum|at least)\\s+${NUMBER}\\s+days?\\s+(a|per)\\s+week\\s+in[\\s-]office`),
  // "3–4 Tage die Woche im Büro", "zwei Tage pro Woche vor Ort", "ein fester Bürotag pro Woche"
  new RegExp(`${NUMBER}(\\s*(-|–|bis)\\s*${NUMBER})?\\s+(feste[nrs]?\\s+)?tage?n?\\s+(pro|je|in der|die)\\s+woche\\s+(im|ins|vor ort|in praesenz|am standort|in unserem)`),
  new RegExp(`${NUMBER}(\\s*(-|–|bis)\\s*${NUMBER})?\\s+(feste[nrs]?\\s+)?(buero|praesenz)tage?n?\\s+(pro|je|in der|die)\\s+woche`),
];
// The office part itself is optional: "office optional", "optionally 1 day a week in the office".
const OPTIONAL_OFFICE = /(optional(ly)?|freiwillig|if you (like|want|wish)|wenn du (magst|moechtest|willst))[^.]{0,40}(?<!home\s)(office|buero)|(office|buero)[^.]{0,25}(optional|freiwillig)/;

/** The first explicit statement of fixed office days every week, or null. */
export function weeklyOfficeDays(description) {
  for (const sentence of fold(description ?? '').split(/[.!?\n]+/)) {
    // "2 days optional home office" makes home office optional, not the office.
    if (OPTIONAL_OFFICE.test(sentence.replace(/optional(ly)?\s+(home\s?office|remote|mobiles? arbeiten)/g, ''))) continue;
    for (const pattern of WEEKLY_OFFICE) {
      const match = pattern.exec(sentence);
      if (match) return match[0].trim();
    }
  }
  return null;
}
