// Fixed checks on the posting text that the model answer does not cover well
// (comparison with the agent search, 2026-12-15). Pure functions, no n8n globals.

// Home office only on some days or by arrangement: the candidate needs full remote.
const PARTIAL_HOME_OFFICE = [
  /tageweise[sn]?\s+(im\s+|ins\s+)?(home.?office|mobil|remote)/i,
  /(home.?office|mobiles?\s+arbeiten|remote)\s+(ist\s+)?(nach|in)\s+(absprache|vereinbarung|abstimmung)/i,
  /an\s+einzelnen\s+tagen/i,
  /einzelne\s+tage\s+(ganz\s+|im\s+|von\s+zu\s+hause|mobil|remote)/i,
  /\b\d\s*(bis\s*\d\s*)?tage?\s+(pro\s+woche\s+|die\s+woche\s+|wöchentlich\s+)?(im\s+)?home.?office/i,
  /\b\d\s*(bis\s*\d\s*)?tage?\s+(pro\s+woche\s+|die\s+woche\s+)?(vor\s+ort|im\s+büro|ins\s+büro|in\s+the\s+office|on.?site)/i,
  /\b(\d|two|three|four)\s+days?\s+(a|per)\s+week\s+(in\s+(the\s+)?office|on.?site)/i,
  /(home.?office|mobiles\s+arbeiten)\s+(ist\s+)?möglich(?!\p{L})/iu,
  /\bhybrid(e[nrs]?)?\s+(arbeit|arbeiten|work|working|modell|model|setup|set-up|role|rolle|position|stelle)/i,
];
// Statements that full remote is possible win over the phrases above.
const FULL_REMOTE = /100\s*%\s*(remote|home.?office|mobil)|(vollständig|komplett|ausschließlich|rein|voll)\s*(im\s+)?(remote|home.?office|mobil)|fully[\s-]remote|full[\s-]remote|remote[\s-]first|ortsunabhängig|work from anywhere|von überall|(work|working)\s+remotely|remote\s+o(der|r)\s+(in\s+)?(a\s+|einem\s+)?hybrid|hybrid\s+o(der|r)\s+(100\s*%\s+)?remote/i;

/** True when the text offers home office only partly (days, by arrangement, hybrid) and nowhere full remote. */
export function partialHomeOffice(text) {
  const value = String(text ?? '');
  return !FULL_REMOTE.test(value) && PARTIAL_HOME_OFFICE.some((re) => re.test(value));
}

const LANGUAGES = [
  ['Französisch', 'französisch|french|français'], ['Spanisch', 'spanisch|spanish|español'],
  ['Italienisch', 'italienisch|italian|italiano'], ['Niederländisch', 'niederländisch|dutch|nederlands'],
  ['Polnisch', 'polnisch|polish'], ['Portugiesisch', 'portugiesisch|portuguese'],
  ['Schwedisch', 'schwedisch|swedish'], ['Dänisch', 'dänisch|danish'], ['Norwegisch', 'norwegisch|norwegian'],
  ['Finnisch', 'finnisch|finnish'], ['Tschechisch', 'tschechisch|czech'], ['Türkisch', 'türkisch|turkish'],
  ['Russisch', 'russisch|russian'], ['Arabisch', 'arabisch|arabic'], ['Chinesisch', 'chinesisch|chinese|mandarin'],
  ['Japanisch', 'japanisch|japanese'], ['Koreanisch', 'koreanisch|korean'], ['Hebräisch', 'hebräisch|hebrew'],
];
const LEVEL = '(fließend(e[nrs]?)?|verhandlungssicher(e[nrs]?)?|sehr\\s+gute?[nrs]?|exzellente?[nrs]?|fluent|fluency\\s+in|native|proficient|proficiency\\s+in|excellent|strong|business[\\s-]level)';
const REQUIRED = '(required|mandatory|is\\s+a\\s+must|erforderlich|vorausgesetzt|voraussetzung|zwingend|pflicht|notwendig)';
// A sentence that calls the language a plus does not require it.
const OPTIONAL = /von\s+vorteil|wünschenswert|ein\s+plus|nice[\s-]to[\s-]have|is\s+a\s+plus|a\s+bonus|bonus|preferred|optional|idealerweise|gerne|ideally/i;

/** Languages other than German and English the posting requires, in German, e.g. ["Französisch"]. */
export function requiredForeignLanguages(text) {
  const sentences = String(text ?? '').split(/(?<=[.!?;•\n])\s*/);
  const found = new Set();
  for (const sentence of sentences) {
    if (OPTIONAL.test(sentence)) continue;
    // "Native German | French | Italian": German is one of the choices.
    if (/\b(german|deutsch)/i.test(sentence) && /\b(oder|or)\b|\|/i.test(sentence)) continue;
    for (const [name, words] of LANGUAGES) {
      const lang = `(${words})`;
      const near = new RegExp(`${LEVEL}[^.;\\n]{0,40}?\\b${lang}|\\b${lang}[^.;\\n]{0,30}?(${REQUIRED}|${LEVEL})|${REQUIRED}[^.;\\n]{0,30}?\\b${lang}`, 'i');
      if (near.test(sentence)) found.add(name);
    }
  }
  return [...found];
}

const LEGAL_FORM_AT_END = /\b(gmbh(\s*&\s*co\.?\s*kg)?|ag|se|ug(\s*\(haftungsbeschränkt\))?|kg|kgaa|e\.\s?v\.|inc\.?|ltd\.?|llc)\s*$/i;
const POSTCODE_FIRST = /^\s*\d{5}\s+\p{L}/u;

/** True when company and title look swapped: a postcode as company, or a company name as title. */
export function looksSwapped(job) {
  return POSTCODE_FIRST.test(String(job?.company ?? '')) || LEGAL_FORM_AT_END.test(String(job?.title ?? ''));
}

// Title words that make a posting worth opening even when nothing else is known.
const PROMISING_TITLE = /(?<![\p{L}])(ai|ki|llm|genai|gen ai|rpa|n8n|python|revops|ops)(?![\p{L}])|künstliche\s+intelligenz|artificial intelligence|automati|agent|workflow|prozess|process|machine learning|daten|data/iu;

/** True when the title alone names work the candidate looks for (AI, automation, workflows, data, ops). */
export function promisingTitle(title) {
  return PROMISING_TITLE.test(String(title ?? ''));
}

// Company names that say recruiting rather than employing.
const RECRUITER_WORDS = /personalvermittlung|personalberatung|personaldienstleist|zeitarbeit|arbeitnehmerüberlassung|recruiting|recruitment|staffing|headhunt|talent\s+(acquisition|partners?)\b/i;

/** True for a recruiter or reseller: generic words in the name, or a name from criteria.recruiter_companies. */
export function isIntermediary(company, criteria) {
  const name = String(company ?? '').trim().toLowerCase();
  if (!name) return false;
  const known = Array.isArray(criteria?.recruiter_companies) ? criteria.recruiter_companies : [];
  return RECRUITER_WORDS.test(name) || known.some((entry) => {
    const word = String(entry ?? '').trim().toLowerCase();
    return word && (name === word || name.startsWith(`${word} `));
  });
}
