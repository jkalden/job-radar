import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { listFiles, pendingLists, readMarker, writeMarker } from '../scripts/lib/agent-pickup.mjs';

// Invented list content only.
const LIST = 'titel;firma;ort;url;quelle\nAI Engineer;Musterwerk GmbH;Remote;https://musterwerk.example/jobs/1;Karriereseite\n';

test('pickup: new and changed lists, oldest day first; an imported one is not read again', () => {
  const base = mkdtempSync(join(tmpdir(), 'pickup-'));
  mkdirSync(join(base, 'agent-search'));
  writeFileSync(join(base, 'agent-search', '2026-12-23.csv'), LIST);
  writeFileSync(join(base, 'agent-search', '2026-12-23.report.md'), 'not a list');
  writeFileSync(join(base, 'agent-search_2026-12-21.csv'), LIST);
  writeFileSync(join(base, 'agent_offen.csv'), LIST); // another list, not the agent search's
  const marker = join(base, 'imported.json');

  const files = listFiles(base);
  assert.deepEqual(pendingLists(files, readMarker(marker)).map((f) => f.path),
    [`${base}/agent-search_2026-12-21.csv`, `${base}/agent-search/2026-12-23.csv`]);

  // Imported: the same file is not picked up a second time.
  writeMarker(Object.fromEntries(files.map((f) => [f.path, f.hash])), marker);
  assert.deepEqual(pendingLists(listFiles(base), readMarker(marker)), []);

  // Changed after the import, e.g. rewritten by a second agent run that day: imported again.
  writeFileSync(join(base, 'agent-search', '2026-12-23.csv'), `${LIST}LLM Engineer;Beispiel Labs;Berlin;https://beispiel.example/1;Karriereseite\n`);
  assert.deepEqual(pendingLists(listFiles(base), readMarker(marker)).map((f) => f.path), [`${base}/agent-search/2026-12-23.csv`]);
});

test('pickup: no folder and no marker yet', () => {
  const base = mkdtempSync(join(tmpdir(), 'pickup-'));
  assert.deepEqual(listFiles(base), []);
  assert.deepEqual(readMarker(join(base, 'missing.json')), {});
});
