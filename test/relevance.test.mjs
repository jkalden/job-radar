import assert from 'node:assert/strict';
import test from 'node:test';
import { agentMark, createRefMatcher, csvRecords, parseCsv, postingId, precisionOf, titleSimilarity, toCsv } from '../scripts/lib/relevance.mjs';

test('CSV: RFC 4180 quoting with semicolons, quotes and line breaks; round trip', () => {
  const text = 'firma;titel;url;passung\r\n"Musterwerk; Labs";"AI ""Agent"" Engineer";https://example.com/1;7\n"Beispiel AG";"Zeile 1\nZeile 2";;3\n';
  assert.deepEqual(parseCsv(text), [['firma', 'titel', 'url', 'passung'], ['Musterwerk; Labs', 'AI "Agent" Engineer', 'https://example.com/1', '7'], ['Beispiel AG', 'Zeile 1\nZeile 2', '', '3']]);
  const records = csvRecords(text, ['firma', 'titel', 'url', 'passung']);
  assert.equal(records[0].firma, 'Musterwerk; Labs');
  assert.deepEqual(parseCsv(toCsv(records, ['firma', 'titel', 'url', 'passung'])).slice(1), parseCsv(text).slice(1));
  assert.throws(() => csvRecords('firma;titel\nx;y', ['firma', 'url']), /missing column\(s\): url/);
});

test('posting numbers from links of every supported kind', () => {
  assert.equal(postingId('https://jobs.ashbyhq.com/musterwerk/1b2c3d4e-0000-4abc-8def-0123456789ab?utm=x'), 'ashby:1b2c3d4e-0000-4abc-8def-0123456789ab');
  assert.equal(postingId('https://musterwerk.jobs.personio.de/job/1000001?language=de'), 'personio:1000001');
  assert.equal(postingId('https://job-boards.eu.greenhouse.io/musterwerk/jobs/4000000101'), 'greenhouse:4000000101');
  assert.equal(postingId('https://musterwerk.example/careers?gh_jid=4000000101'), 'greenhouse:4000000101');
  assert.equal(postingId('https://musterwerk.recruitee.com/o/ai-engineer'), 'recruitee:musterwerk/ai-engineer');
  assert.equal(postingId('https://join.com/companies/musterwerk/12345678-ai-engineer'), 'join:12345678');
  assert.equal(postingId('https://www.linkedin.com/jobs/view/4000000001/'), 'linkedin:4000000001');
  assert.equal(postingId('https://www.linkedin.com/jobs/view/ai-engineer-at-musterwerk-4000000001'), 'linkedin:4000000001');
  assert.equal(postingId('https://example.com/jobs/ai-engineer'), null);
});

test('title similarity ignores gender marks and "remote"', () => {
  assert.equal(titleSimilarity('AI Engineer (m/w/d) – Remote', 'AI Engineer (all genders)'), 1);
  assert.ok(titleSimilarity('Senior AI Engineer', 'AI Engineer') < 0.85);
  assert.equal(titleSimilarity('', 'AI Engineer'), 0);
});

test('matching: the posting number first, then company and title similarity >= 0.85', () => {
  const refs = [
    { firma: 'Musterwerk GmbH', titel: 'Ganz anderer Titel', url: 'https://musterwerk.jobs.personio.de/job/1000001', passung: '8' },
    { firma: 'Beispiel Labs', titel: 'KI Automation Engineer (m/w/d)', url: '', passung: '4' },
    { firma: 'Beispiel Labs', titel: 'Senior KI Automation Engineer', url: '', passung: '9' },
  ];
  const match = createRefMatcher(refs);
  assert.equal(match({ company: 'Musterwerk', title: 'AI Engineer', urls: ['https://musterwerk.jobs.personio.de/job/1000001?language=de'] }).how, 'id');
  const byTitle = match({ company: 'beispiellabs', title: 'KI Automation Engineer – remote', urls: [] });
  assert.equal(byTitle.how, 'title');
  assert.equal(byTitle.ref.passung, '4');
  assert.equal(match({ company: 'Andere AG', title: 'KI Automation Engineer', urls: [] }), null, 'another company never matches by title');
  assert.equal(match({ company: 'Beispiel Labs', title: 'Data Analyst', urls: [] }), null);
});

test('agent marks: passung >= 6 is "ja"; a mark by hand ("jens") is never overwritten', () => {
  const hit = (passung) => ({ ref: { passung }, how: 'id' });
  assert.deepEqual(agentMark(null, hit('6')), { relevance: 'ja', source: 'agent' });
  assert.deepEqual(agentMark({ relevance: null, source: null }, hit('5')), { relevance: 'nein', source: 'agent' });
  assert.equal(agentMark({ relevance: 'nein', source: 'jens' }, hit('9')), null);
  assert.deepEqual(agentMark({ relevance: 'nein', source: 'agent' }, hit('9')), { relevance: 'ja', source: 'agent' }, 'a newer agent list may change an agent mark');
  assert.equal(agentMark({ relevance: 'ja', source: 'agent' }, hit('7')), null, 'no change, no write');
  assert.equal(agentMark(null, null), null);
  assert.equal(agentMark(null, hit('k.A.')), null);
});

test('precision: shares of agent, jens and open; provisional when more than 20 % are open', () => {
  const rows = [
    ...Array(6).fill({ relevance: 'ja', source: 'agent' }),
    ...Array(2).fill({ relevance: 'nein', source: 'jens' }),
    ...Array(2).fill({ relevance: null, source: null }),
  ];
  const p = precisionOf(rows);
  assert.deepEqual({ ...p, precision: Math.round(p.precision * 100) }, { total: 10, marked: 8, relevant: 6, agent: 6, jens: 2, open: 2, precision: 75, provisional: false });
  const moreOpen = precisionOf([...rows, { relevance: null, source: null }]);
  assert.equal(moreOpen.provisional, true, '3 of 11 open is more than 20 %');
  assert.deepEqual(precisionOf([]), { total: 0, marked: 0, relevant: 0, agent: 0, jens: 0, open: 0, precision: null, provisional: false });
});
