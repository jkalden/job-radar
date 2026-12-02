// Cuts the requirements out of a job description, for the semantic search.
//
// Descriptions come from htmlToText: headings stand on their own line with a
// blank line before and after, list items follow a line holding only "-".
// A requirements section starts at a heading such as "Requirements",
// "Dein Profil" or "What we're looking for" and runs until the next heading
// that is not about requirements. Without such a heading, the start of the
// description is used instead.
import { fold } from './text.js';

const REQUIREMENT_HEADING = new RegExp(
  [
    'requirement', 'qualification', 'looking for', 'what you bring', 'you bring', 'who you are',
    'about you', 'your profile', 'your background', 'your skills', 'skills', 'must[- ]?have',
    'nice[- ]to[- ]have', "you'?ll need", 'you need', 'you have', 'what we need', 'what we expect',
    'ideal candidate', 'kind of builder', 'experience',
    'profil', 'anforderung', 'qualifikation', 'mitbring', 'bringst du', 'was du kannst',
    'was wir erwarten', 'wir erwarten', 'dein hintergrund', 'deine erfahrung', 'kenntnisse',
    'cherche', 'recherche', 'competences',
  ].join('|'),
);

// Headings that contain a requirement word but describe the company.
const COMPANY_HEADING = /unternehmensprofil|firmenprofil|company profile|our profile|unser profil/;

const MAX_HEADING_CHARS = 70;
export const MAX_MATCH_CHARS = 2000;

function headingIndexes(lines) {
  const result = new Set();
  lines.forEach((line, i) => {
    if (!line || line.length > MAX_HEADING_CHARS) return;
    if (/^[-*•]$/.test(line) || /[.!?,;]$/.test(line)) return;
    const before = i === 0 || lines[i - 1] === '';
    const after = i === lines.length - 1 || lines[i + 1] === '';
    if (before && after) result.add(i);
  });
  return result;
}

/** Returns { text, found }: the requirements sections, or the start of the description. */
export function extractRequirements(description, { maxChars = MAX_MATCH_CHARS } = {}) {
  const lines = String(description ?? '')
    .split('\n')
    .map((l) => l.trim());
  const headings = headingIndexes(lines);
  const parts = [];
  let inside = false;
  lines.forEach((line, i) => {
    if (headings.has(i)) {
      const folded = fold(line);
      inside = REQUIREMENT_HEADING.test(folded) && !COMPANY_HEADING.test(folded);
      if (inside) parts.push(line.replace(/:$/, ''));
      return;
    }
    if (inside && line && !/^[-*•]$/.test(line)) parts.push(line);
  });
  const found = parts.length > 0;
  const source = found ? parts : lines.filter((l) => l && !/^[-*•]$/.test(l));
  return { text: truncate(source.join('\n'), maxChars), found };
}

/** Text for the embedding and the full-text index: title plus requirements. */
export function buildMatchText(job, options) {
  const title = String(job.title ?? '').trim();
  const { text, found } = extractRequirements(job.description, options);
  const match = [title, text].filter(Boolean).join('\n');
  return { match_text: match, fts_text: fold(match), requirements_found: found };
}

function truncate(text, maxChars) {
  if (text.length <= maxChars) return text;
  const cut = text.slice(0, maxChars);
  const lastBreak = Math.max(cut.lastIndexOf('\n'), cut.lastIndexOf(' '));
  return (lastBreak > maxChars * 0.8 ? cut.slice(0, lastBreak) : cut).trim();
}
