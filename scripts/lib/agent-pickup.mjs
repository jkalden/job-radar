// Which lists of the agent search still wait for the import (plan addendum 8).
// The agent search's scheduled run drops its list as
// data/private/agent-search/<YYYY-MM-DD>.csv, or as
// data/private/agent-search_<YYYY-MM-DD>.csv when it cannot create the folder.
// `npm run agent:import` without a file takes every list that is new or changed
// since its last successful import, oldest day first.
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';

export const MARKER = 'data/private/agent-search-imported.json';

/** Every list file with the hash of its content. */
export function listFiles(base = 'data/private') {
  const inFolder = existsSync(`${base}/agent-search`)
    ? readdirSync(`${base}/agent-search`).filter((name) => name.endsWith('.csv')).map((name) => `${base}/agent-search/${name}`)
    : [];
  const fallback = readdirSync(base).filter((name) => /^agent-search_\d{4}-\d{2}-\d{2}\.csv$/.test(name)).map((name) => `${base}/${name}`);
  return [...inFolder, ...fallback].map((path) => ({ path, hash: createHash('sha256').update(readFileSync(path)).digest('hex') }));
}

const day = (path) => /(\d{4}-\d{2}-\d{2})\.csv$/.exec(path)?.[1] ?? path;

/**
 * @param files    [{ path, hash }] from listFiles
 * @param imported { path: hash } of the last successful import of each file
 * @returns the files to import, by the day in their name
 */
export function pendingLists(files, imported) {
  return files.filter((file) => imported[file.path] !== file.hash)
    .sort((a, b) => day(a.path).localeCompare(day(b.path)) || a.path.localeCompare(b.path));
}

export function readMarker(path = MARKER) {
  return existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : {};
}

/** Written whole and then renamed, so an abort never leaves half a marker. */
export function writeMarker(imported, path = MARKER) {
  writeFileSync(`${path}.tmp`, `${JSON.stringify(imported, null, 2)}\n`);
  renameSync(`${path}.tmp`, path);
}
