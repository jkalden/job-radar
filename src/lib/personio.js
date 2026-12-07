// Company job feeds on Personio: https://<slug>.jobs.personio.de/xml
// The XML feed is Personio's public interface for job portals and career
// sites (robots.txt allows everything, checked 2026-12-07). It lists every
// open position of the company, so a position missing from a complete feed is
// a closing signal. Pure functions, no n8n globals; the Code node sandbox has
// no XML parser, so the few fields we need are read with patterns.
import { dedupeKey, normalizeCompany } from './dedupe-key.js';
import { decodeEntities, htmlToText, squash } from './text.js';

const EMPLOYMENT = { permanent: 'permanent', intern: 'internship', trainee: 'other', freelance: 'freelance', temporary: 'fixed_term', working_student: 'working_student' };
const SCHEDULE = { 'full-time': 'Vollzeit', 'part-time': 'Teilzeit', 'full-or-part-time': 'Voll- oder Teilzeit' };

function field(block, tag) {
  const match = new RegExp(`<${tag}>([^]*?)</${tag}>`).exec(block);
  if (!match) return '';
  const cdata = /^\s*<!\[CDATA\[([^]*?)\]\]>\s*$/.exec(match[1]);
  return cdata ? cdata[1] : decodeEntities(match[1]).trim();
}

/**
 * @returns { complete, positions } - complete is false for anything that is
 *   not a whole Personio feed (error page, cut-off answer): such an answer must
 *   never count as "these positions are gone".
 */
export function parsePersonioXml(xml) {
  const text = typeof xml === 'string' ? xml : '';
  const complete = /<workzag-jobs>/.test(text) && /<\/workzag-jobs>\s*$/.test(text);
  if (!complete) return { complete: false, positions: [] };
  const positions = text.split('<position>').slice(1).map((block) => {
    const descriptions = block.split('<jobDescription>').slice(1).map((part) => {
      const heading = squash(field(part, 'name'));
      const body = htmlToText(field(part, 'value'));
      return heading ? `${heading}\n\n${body}` : body;
    });
    const offices = [field(block, 'office'), ...[...block.matchAll(/<additionalOffices>([^]*?)<\/additionalOffices>/g)]
      .flatMap((m) => [...m[1].matchAll(/<office>([^]*?)<\/office>/g)].map((o) => decodeEntities(o[1]).trim()))];
    return {
      id: squash(field(block, 'id')),
      name: squash(decodeEntities(field(block, 'name'))),
      offices: offices.map(squash).filter(Boolean),
      employmentType: squash(field(block, 'employmentType')),
      schedule: squash(field(block, 'schedule')),
      seniority: squash(field(block, 'seniority')),
      yearsOfExperience: squash(field(block, 'yearsOfExperience')),
      createdAt: squash(field(block, 'createdAt')),
      applyUrl: squash(field(block, 'applyUrl')),
      description: descriptions.join('\n\n').trim(),
    };
  });
  return { complete: true, positions: positions.filter((p) => p.id) };
}

function remoteModel(offices) {
  const text = offices.join(' ').toLowerCase();
  if (/hybrid/.test(text)) return 'hybrid';
  if (/remote|home\s?office|mobil/.test(text)) return 'remote';
  return 'unknown';
}

/** One position -> unified job. The feed does not name the company; the watchlist does. */
export function normalizePersonio(position, { slug, company, initialLoad }) {
  const title = position.name;
  const url = /^https:\/\/\S+$/.test(position.applyUrl) ? position.applyUrl : `https://${slug}.jobs.personio.de/job/${position.id}`;
  const created = new Date(position.createdAt);
  const facts = [
    SCHEDULE[position.schedule],
    position.seniority,
    position.yearsOfExperience ? `${position.yearsOfExperience} Jahre Erfahrung` : '',
  ].filter(Boolean);
  return {
    source: 'personio',
    source_job_id: `${slug}:${position.id}`,
    company,
    title,
    location: position.offices.join(', ') || null,
    remote_model: remoteModel(position.offices),
    employment_type: EMPLOYMENT[position.employmentType] ?? 'unknown',
    salary_min: null,
    salary_max: null,
    salary_currency: null,
    salary_period: null,
    url,
    description: position.description,
    tags: facts,
    posted_at: Number.isNaN(created.getTime()) ? null : created.toISOString(),
    initial_load: Boolean(initialLoad),
    dedupe_key: dedupeKey(company, title) ?? `personio:${slug}:${position.id}`,
  };
}

/**
 * The HTTP answers of one run, in the order of the watchlist rows.
 * @param responses [{ data } | { error }] - the feed as text, or the request error
 * @param companies [{ company_id, name, slug, initial }]
 * @param inScope   market scope filter
 * @returns { jobs, results } - jobs in scope for "Upsert job"; one result per company for save_feed_results
 */
export function readPersonioFeeds(responses, companies, inScope) {
  const jobs = [];
  const results = companies.map((company, i) => {
    const response = responses[i] ?? {};
    const parsed = parsePersonioXml(response.data);
    if (!parsed.complete) {
      const error = response.error ? String(response.error.message ?? response.error) : 'answer is not a complete Personio feed';
      return { company_id: company.company_id, slug: company.slug, ok: false, error: error.slice(0, 300), ids: [] };
    }
    for (const position of parsed.positions) {
      const job = normalizePersonio(position, { slug: company.slug, company: company.name, initialLoad: company.initial });
      const { in_scope: isInScope, matched } = inScope(job);
      if (isInScope) jobs.push({ ...job, scope_keywords: matched });
    }
    return { company_id: company.company_id, slug: company.slug, ok: true, error: null, ids: parsed.positions.map((p) => p.id) };
  });
  return { jobs, results };
}

/** Personio slugs named in a text or link ("acme-gmbh.jobs.personio.de/job/1"). */
export function personioSlugs(text) {
  return [...new Set([...String(text ?? '').toLowerCase().matchAll(/\b([a-z0-9][a-z0-9-]{1,60})\.jobs\.personio\.(?:de|com)\b/g)].map((m) => m[1]))];
}

/**
 * Feed addresses to try for a company name, most specific first. Only whole
 * names, never a single word: "dpt" could be any company, "dpt-deutsche-prueftechnik" not.
 */
export function personioCandidates(name) {
  const words = normalizeCompany(name).split(' ').filter(Boolean);
  if (words.length === 0) return [];
  const dashed = words.join('-');
  const joined = words.join('');
  const slugs = words.length === 1 && words[0].length < 5
    ? [`${joined}-gmbh`, `${joined}gmbh`]
    : [dashed, joined, `${dashed}-gmbh`, `${joined}gmbh`];
  return [...new Set(slugs)].map((slug) => ({ slug, url: `https://${slug}.jobs.personio.de/xml?language=de` }));
}
