// Fixed keyword tagger for the market statistics: which skills from
// config/skills.json a job asks for. Pure functions, no n8n globals, no model:
// it costs nothing and covers every stored job, including those the personal
// rules reject. Only the title, the tags and the requirements sections count
// when the description has them, so a company's self-description ("our
// agentic platform") does not count as a skill; without such sections the
// whole description counts.
import { createMatcher } from './keywords.js';
import { extractRequirements } from './requirements.js';
import { squash } from './text.js';

// Raise when the tagging logic changes, so every job is tagged again.
const TAGGER_REVISION = 2;

function checkConfig(config) {
  const skills = config?.skills;
  if (!Array.isArray(skills) || skills.length === 0) throw new Error('skills config: "skills" must be a non-empty list');
  for (const skill of skills) {
    if (typeof skill?.name !== 'string' || !skill.name.trim()) throw new Error('skills config: every skill needs a name');
    if (!Array.isArray(skill.keywords) || skill.keywords.length === 0) {
      throw new Error(`skills config: "${skill.name}" has no keywords`);
    }
  }
  return skills;
}

/**
 * A short fingerprint of the dictionary (FNV-1a, 32 bit, hex). Stored with
 * every tagged job, so a changed dictionary re-tags all jobs. The Code node
 * sandbox has no crypto module, hence the hand-rolled hash.
 */
export function skillsVersion(config) {
  const skills = checkConfig(config).map(({ name, keywords }) => ({ name, keywords }));
  const text = `${TAGGER_REVISION}:${JSON.stringify(skills)}`;
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}

/** Returns a function job -> skill names, in dictionary order. */
export function createSkillTagger(config) {
  const skills = checkConfig(config);
  const skillsByKeyword = new Map();
  const keywords = [];
  for (const { name, keywords: list } of skills) {
    for (const keyword of list) {
      const key = squash(keyword);
      if (!skillsByKeyword.has(key)) {
        skillsByKeyword.set(key, new Set());
        keywords.push(keyword);
      }
      skillsByKeyword.get(key).add(name);
    }
  }
  const match = createMatcher(keywords);
  const order = skills.map((s) => s.name);
  return (job) => {
    const tags = Array.isArray(job?.tags) ? job.tags : [];
    const requirements = extractRequirements(job?.description, { maxChars: Infinity });
    const body = requirements.found ? requirements.text : String(job?.description ?? '');
    const text = [job?.title ?? '', ...tags, body].join('\n');
    const found = new Set();
    for (const keyword of match(text)) for (const name of skillsByKeyword.get(keyword) ?? []) found.add(name);
    return order.filter((name) => found.has(name));
  };
}

/** Tags a list of jobs ({ job_id, title, tags, description }) for "Save skills". */
export function tagJobs(jobs, config) {
  const tag = createSkillTagger(config);
  const version = skillsVersion(config);
  return jobs
    .filter((job) => job && job.job_id != null)
    .map((job) => ({ job_id: Number(job.job_id), skills: tag(job), skills_version: version }));
}
