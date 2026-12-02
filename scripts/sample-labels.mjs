// Draws the hand-label sample for the search measurement (stage 3, step 1).
//
//   npm run labels:sample     writes private/labels.csv and private/labels.meta.json
//   npm run labels:freeze     checks the filled-in sheet and records its SHA-256
//
// The pool is every job that passed the rules when the sample is drawn. The
// sample is drawn once; sampling again would overwrite your labels, so the
// script refuses when the sheet already exists.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { parseLabelCsv, sampleIds, toLabelCsv } from './lib/labels.mjs';
import { radarQuery } from './lib/stack.mjs';

const SHEET = 'private/labels.csv';
const META = 'private/labels.meta.json';
const SEED = 20261202;
const SIZE = 30;
const EXCERPT_CHARS = 400;

const command = process.argv[2];

if (command === 'sample') {
  if (existsSync(SHEET)) throw new Error(`${SHEET} exists already; delete it yourself to draw a new sample`);
  const pool = radarQuery("SELECT job_id FROM evaluations WHERE outcome = 'rules_passed' ORDER BY job_id").map((r) => r.job_id);
  const ids = sampleIds(pool, SIZE, SEED);
  const rows = radarQuery(`
    SELECT id AS job_id, title, company, location, remote_model AS remote, url,
           left(regexp_replace(description, '\\s+', ' ', 'g'), ${EXCERPT_CHARS}) AS excerpt
    FROM jobs WHERE id IN (${ids.join(',')})`);
  const byId = new Map(rows.map((r) => [r.job_id, r]));
  mkdirSync('private', { recursive: true });
  writeFileSync(SHEET, toLabelCsv(ids.map((id) => ({ ...byId.get(id), passt: '' }))));
  writeFileSync(
    META,
    `${JSON.stringify({ drawn_at: new Date().toISOString(), seed: SEED, size: SIZE, pool: 'evaluations.outcome = rules_passed', pool_size: pool.length, job_ids: ids }, null, 2)}\n`,
  );
  console.log(`${SHEET}: ${ids.length} jobs drawn from a pool of ${pool.length}. Fill in "passt" with ja or nein.`);
} else if (command === 'freeze') {
  const text = readFileSync(SHEET, 'utf8');
  const labels = parseLabelCsv(text);
  const meta = JSON.parse(readFileSync(META, 'utf8'));
  const missing = meta.job_ids.filter((id) => !labels.has(id));
  if (missing.length) throw new Error(`labels missing for drawn jobs: ${missing.join(', ')}`);
  const positives = [...labels.values()].filter(Boolean).length;
  meta.frozen_at = new Date().toISOString();
  meta.sha256 = createHash('sha256').update(text).digest('hex');
  meta.labeled = labels.size;
  meta.positives = positives;
  writeFileSync(META, `${JSON.stringify(meta, null, 2)}\n`);
  console.log(`frozen: ${labels.size} labels, ${positives} "ja", sha256 ${meta.sha256.slice(0, 12)}...`);
  if (positives < 8) console.log('Fewer than 8 "ja": draw additional jobs before measuring (see PLAN.md, stage 3).');
} else {
  console.error('Usage: node scripts/sample-labels.mjs sample | freeze');
  process.exit(2);
}
