// Hand labels for measuring the search (stage 3).
//
// The sample is drawn before the search exists, from a fixed seed, so it does
// not depend on any ranking. The labels belong to real postings and live in
// private/ only; the repo holds the code and, later, aggregate numbers.

/** Deterministic PRNG (mulberry32): same seed, same sequence. */
export function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Picks `size` distinct ids from `ids`, independent of the input order.
 * Partial Fisher-Yates over the ids sorted ascending.
 */
export function sampleIds(ids, size, seed) {
  const pool = [...new Set(ids.map(Number))].sort((a, b) => a - b);
  if (size > pool.length) throw new Error(`sample of ${size} from a pool of ${pool.length}`);
  const random = mulberry32(seed);
  for (let i = 0; i < size; i += 1) {
    const j = i + Math.floor(random() * (pool.length - i));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  return pool.slice(0, size);
}

export const LABEL_COLUMNS = ['job_id', 'passt', 'title', 'company', 'location', 'remote', 'url', 'excerpt'];
const LABEL_VALUES = new Map([
  ['ja', true],
  ['nein', false],
]);

/** CSV for Excel with German settings: semicolons, UTF-8 with BOM, CRLF. */
export function toLabelCsv(rows) {
  const cell = (value) => {
    const text = String(value ?? '').replace(/\s+/g, ' ').trim();
    return /[";]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
  };
  const lines = [LABEL_COLUMNS.join(';'), ...rows.map((row) => LABEL_COLUMNS.map((c) => cell(row[c])).join(';'))];
  return `\uFEFF${lines.join('\r\n')}\r\n`;
}

/** Reads the filled-in sheet. Every row needs "ja" or "nein" in column "passt". */
export function parseLabelCsv(text) {
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/).filter((l) => l.trim() !== '');
  // Excel writes ";" with German settings and "," with English ones.
  const delimiter = lines[0].includes(';') ? ';' : ',';
  const header = splitCsvLine(lines[0], delimiter).map((h) => h.trim().toLowerCase());
  const idCol = header.indexOf('job_id');
  const labelCol = header.indexOf('passt');
  if (idCol < 0 || labelCol < 0) throw new Error('columns "job_id" and "passt" are required');
  const labels = new Map();
  const problems = [];
  for (const [index, line] of lines.slice(1).entries()) {
    const cells = splitCsvLine(line, delimiter);
    const id = Number(cells[idCol]);
    const value = LABEL_VALUES.get(String(cells[labelCol] ?? '').trim().toLowerCase());
    if (!Number.isInteger(id)) problems.push(`row ${index + 2}: no job_id`);
    else if (value === undefined) problems.push(`row ${index + 2} (job ${id}): "passt" must be ja or nein`);
    else if (labels.has(id)) problems.push(`row ${index + 2}: job ${id} twice`);
    else labels.set(id, value);
  }
  if (problems.length) throw new Error(`label sheet is not complete:\n  ${problems.join('\n  ')}`);
  return labels;
}

function splitCsvLine(line, delimiter) {
  const cells = [];
  let current = '';
  let quoted = false;
  for (let i = 0; i < line.length; i += 1) {
    const char = line[i];
    if (quoted) {
      if (char === '"' && line[i + 1] === '"') {
        current += '"';
        i += 1;
      } else if (char === '"') quoted = false;
      else current += char;
    } else if (char === '"') quoted = true;
    else if (char === delimiter) {
      cells.push(current);
      current = '';
    } else current += char;
  }
  cells.push(current);
  return cells;
}
