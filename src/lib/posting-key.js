// Recognizes the same posting across portals and title variants:
// "AI Engineer (m/w/d) – remote & deutschlandweit" at "Musterwerk GmbH" and
// "AI Engineer (m/w/d)" at "Musterwerk" share one key. Rank and role words stay,
// so "Automation Engineer" and "Senior Automation Engineer" do not.
// Pure function, no n8n globals.
import { normalizeCompany, normalizeTitle } from './dedupe-key.js';

// Words that say how or where, not what the job is.
const NOISE = new Set([
  'm', 'w', 'd', 'f', 'x', 'gn', 'mwd', 'wmd', 'fmd', 'mfd', 'all', 'genders', 'div', 'divers',
  'remote', 'hybrid', 'homeoffice', 'home', 'office', 'mobile', 'onsite', 'vollzeit', 'teilzeit', 'full', 'part', 'time',
  'deutschlandweit', 'bundesweit', 'germany', 'deutschland', 'de', 'dach', 'europe', 'eu', 'emea', 'ortsunabhaengig',
  'berlin', 'hamburg', 'muenchen', 'munich', 'koeln', 'cologne', 'frankfurt', 'stuttgart', 'duesseldorf', 'leipzig',
  'dresden', 'hannover', 'nuernberg', 'bremen',
  // Countries in titles ("… | United Kingdom | Remote"): the same posting per country (2026-12-15).
  'united', 'kingdom', 'uk', 'ireland', 'netherlands', 'spain', 'portugal', 'france', 'poland', 'austria', 'oesterreich',
  'switzerland', 'schweiz', 'sweden', 'denmark', 'usa', 'us', 'states', 'canada',
  'in', 'im', 'and', 'und', 'or', 'oder', 'with', 'mit', 'ab', 'sofort',
]);

/** "company|title words", or null when company or title is missing. */
export function postingKey(company, title) {
  // Spaces do not tell companies apart: "musterwerklabs" and "Musterwerk Labs" are one (2026-12-15).
  const companyPart = normalizeCompany(company).replaceAll(' ', '');
  // shortcut: plain numbers count as noise ("80-100 %"); titles that differ only by a number would merge, revisit if that shows up
  const words = normalizeTitle(title)
    .split(' ')
    .filter((word) => word && !NOISE.has(word) && !/^\d+$/.test(word));
  return companyPart && words.length > 0 ? `${companyPart}|${words.join(' ')}` : null;
}
