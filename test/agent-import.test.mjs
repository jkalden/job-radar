import assert from 'node:assert/strict';
import { test } from 'node:test';
import { foundByRadar, parseAgentList } from '../scripts/lib/agent-compare.mjs';
import { agentFit, employerPage, employersToWatch, importRow, importSql, planImport, publishedDay, readEmployerPage } from '../scripts/lib/agent-import.mjs';

// Invented companies and postings only.
const TEXT = 'Wir bauen KI-Agenten und Workflows mit n8n und Python. '.repeat(10);
const posting = (title) => `<html><script type="application/ld+json">${JSON.stringify({ '@type': 'JobPosting', title, description: `<p>${TEXT}</p>`, datePosted: '2026-12-18', jobLocationType: 'TELECOMMUTE' })}</script></html>`;

/** A stand-in for fetch: answers from `pages`, records every requested link. */
function web(pages) {
  const requested = [];
  const fetchPage = async (url) => {
    requested.push(url);
    const { status = 200, body = '', location } = pages[url] ?? { status: 404 };
    return { status, headers: { get: () => location ?? null }, text: async () => body };
  };
  return { fetchPage, requested };
}

const known = (fields) => ({ job_id: 1, title: 'LLM Engineer', company: 'Beispiel Labs', dedupe_key: 'beispiel labs|llm engineer', urls: ['https://jobicy.com/jobs/2-llm-engineer'], has_text: true, closed: false, agent_ids: null, ...fields });

test('reads the optional columns veroeffentlicht and passung', () => {
  const [entry] = parseAgentList('titel;firma;ort;url;quelle;veroeffentlicht;passung\nAI Engineer;Musterwerk GmbH;Remote;https://musterwerk.example/jobs/1;Karriereseite;19.12.2026;7,5\n');
  assert.deepEqual([entry.published, entry.fit], ['19.12.2026', '7,5']);
  assert.deepEqual(['7,5', '8/10', '9', '', 'hoch', '11', null].map(agentFit), [7.5, 8, 9, null, null, null, null]);
  const now = new Date('2026-12-20T10:00:00Z');
  // A day, no time; a day after today and an impossible day are ignored.
  assert.deepEqual(['19.12.2026', '2026-12-19', '20.12.2026', '2027-01-05', '31.02.2026', 'gestern', ''].map((d) => publishedDay(d, now)),
    ['2026-12-19', '2026-12-19', '2026-12-20', null, null, null, null]);
});

test('only the employer\'s own site or a known ATS may be read', () => {
  for (const [url, company] of [
    ['https://musterwerk.jobs.personio.de/job/1', 'Musterwerk GmbH'],
    ['https://jobs.ashbyhq.com/beispiel/1', 'Beispiel Labs'],
    ['https://join.com/companies/fiktiv/1-ai-engineer', 'Fiktiv AG'],
    ['https://karriere.muster-werk.de/jobs/1', 'Muster Werk GmbH'],
    ['https://www.jobmuster.de/karriere/1', 'Jobmuster GmbH'],
  ]) assert.equal(employerPage(url, company), url);
  for (const [url, company] of [
    ['https://www.linkedin.com/jobs/view/1', 'Musterwerk GmbH'],
    ['https://de.linkedin.com/jobs/view/1', 'LinkedIn'],
    ['https://www.stepstone.de/stellenangebote--x-1-inline.html', 'StepStone GmbH'],
    ['https://www.arbeitsagentur.de/jobsuche/jobdetail/1', 'Bundesagentur für Arbeit'],
    ['https://www.arbeitnow.com/jobs/1', 'Arbeitnow'],
    ['https://jobs.workable.com/view/1', 'Musterwerk GmbH'],
    ['https://musterstadtstartupjobs.com/1', 'Musterstadt Robotics'], // a board the block list does not know
    ['https://unbekanntes-portal.de/1', 'Musterwerk GmbH'],
    ['http://musterwerk.de/jobs/1', 'Musterwerk GmbH'],
    ['https://musterwerk.de:@www.linkedin.com/jobs/view/1', 'Musterwerk GmbH'],
    ['https://www.\uFF4Cinkedin.com/jobs/view/1', 'LinkedIn'], // a full-width letter: the browser resolves it to linkedin.com
    ['https://localhost/1', ''],
    ['https://127.0.0.1/1', 'Musterwerk GmbH'],
    ['mailto:jobs@example.com', 'Musterwerk GmbH'],
  ]) assert.equal(employerPage(url, company), null, url);
});

test('employers with a readable job list go to the watchlist, job boards never', () => {
  const entry = (company, url) => ({ title: 'AI Engineer', company, url });
  const rows = employersToWatch([
    entry('Musterwerk GmbH', 'https://musterwerk.jobs.personio.de/job/1'),
    entry('Musterwerk GmbH', 'https://musterwerk.jobs.personio.de/job/2'),
    entry('Beispiel Labs', 'https://jobs.lever.co/beispiel/1'),
    entry('Muster Werkstatt GmbH', 'https://www.muster-werkstatt.de/karriere/ai-engineer'),
    entry('Fiktiv AG', 'https://www.linkedin.com/jobs/view/1'),
    entry('Fiktiv AG', 'https://www.stepstone.de/x.html'),
    entry('Fiktiv AG', 'https://www.arbeitsagentur.de/jobsuche/jobdetail/1'),
    entry('Fiktiv AG', 'https://unbekanntes-portal.de/jobs/1'),
    entry('Fiktiv AG', 'https://join.com/companies/fiktiv/1-ai'),
    entry('Fiktiv AG', 'https://jobs.smartrecruiters.com/Fiktiv/1'),
  ]);
  assert.deepEqual(rows.map((r) => [r.name, r.ats, r.feed_url, r.origin]), [
    ['Musterwerk GmbH', 'personio', 'https://musterwerk.jobs.personio.de/xml?language=de', 'agent'],
    ['Beispiel Labs', 'lever', 'https://api.lever.co/v0/postings/beispiel?mode=json', 'agent'],
    ['Muster Werkstatt GmbH', 'careers', 'https://www.muster-werkstatt.de/karriere/', 'agent'],
  ]);
});

test('a page is read once, after its robots.txt', async () => {
  const link = 'https://musterwerk.jobs.personio.de/job/1';
  const { fetchPage, requested } = web({ [link]: { body: posting('AI Engineer') } });
  const page = await readEmployerPage(link, 'Musterwerk GmbH', fetchPage);
  assert.equal(page.url, link);
  assert.deepEqual(requested, ['https://musterwerk.jobs.personio.de/robots.txt', link]);
});

test('robots.txt that keeps AI bots out, or cannot be read, keeps the page unread', async () => {
  const link = 'https://karriere.musterwerk.de/jobs/1';
  const robots = 'https://karriere.musterwerk.de/robots.txt';
  for (const [answer, problem] of [
    [{ body: 'User-agent: ClaudeBot\nDisallow: /' }, 'robots'],
    [{ body: 'User-agent: *\nDisallow: /jobs/' }, 'robots'],
    [{ status: 503 }, 'robots_unreadable'],
  ]) {
    const { fetchPage, requested } = web({ [robots]: answer, [link]: { body: posting('AI Engineer') } });
    assert.deepEqual(await readEmployerPage(link, 'Musterwerk GmbH', fetchPage), { problem });
    assert.deepEqual(requested, [robots]);
  }
});

test('a redirect to a job board is never followed; a closed page says so', async () => {
  const link = 'https://karriere.musterwerk.de/jobs/1';
  for (const location of ['https://www.linkedin.com/jobs/view/1', 'https://www.stepstone.de/x', '//www.arbeitsagentur.de/x']) {
    const { fetchPage, requested } = web({ [link]: { status: 302, location } });
    assert.deepEqual(await readEmployerPage(link, 'Musterwerk GmbH', fetchPage), { problem: 'left_employer' });
    assert.ok(requested.every((url) => new URL(url).hostname === 'karriere.musterwerk.de'), requested.join());
  }
  const moved = web({ [link]: { status: 301, location: '/de/jobs/1' }, 'https://karriere.musterwerk.de/de/jobs/1': { body: posting('AI Engineer') } });
  assert.equal((await readEmployerPage(link, 'Musterwerk GmbH', moved.fetchPage)).url, 'https://karriere.musterwerk.de/de/jobs/1');
  const gone = await readEmployerPage(link, 'Musterwerk GmbH', web({}).fetchPage);
  assert.equal(gone.closed, true);
});

test('plan: new, known, closed, imported before, twice in the list, incomplete', () => {
  const entry = (title, company, url, fit) => ({ title, company, location: 'Remote', source: '', url, fit });
  const plan = planImport([
    entry('AI Engineer', 'Musterwerk GmbH (Musterstadt, Software)', 'https://www.linkedin.com/jobs/view/1', '8'),
    entry('AI Engineer', 'Musterwerk', 'https://musterwerk.jobs.personio.de/job/1', '8'),
    entry('LLM Engineer (Remote)', 'Beispiel Labs Inc.', 'https://jobs.ashbyhq.com/beispiel/1', '7'),
    entry('Data Engineer', 'Fiktiv AG', 'https://www.linkedin.com/jobs/view/2'),
    entry('RPA Developer', 'Altbekannt SE', 'https://altbekannt.de/jobs/3', '9'),
    entry('', 'Fiktiv AG', 'https://www.linkedin.com/jobs/view/4'),
  ], [
    known(),
    known({ job_id: 2, title: 'Data Engineer', company: 'Fiktiv', dedupe_key: 'fiktiv|data engineer', urls: ['https://example.com/2'], closed: true }),
    known({ job_id: 3, title: 'RPA Developer', company: 'Altbekannt SE', dedupe_key: 'altbekannt|rpa developer', urls: ['https://altbekannt.de/jobs/3'], agent_ids: ['agent:altbekannt|rpa developer'] }),
  ]);
  const by = (title, url) => plan.find((row) => row.entry.title === title && (!url || row.entry.url.includes(url)));
  assert.deepEqual([by('AI Engineer', 'personio').action, by('AI Engineer', 'linkedin').action], ['store', 'duplicate'], 'the employer link wins');
  assert.equal(by('AI Engineer', 'personio').page, 'https://musterwerk.jobs.personio.de/job/1');
  assert.deepEqual([by('LLM Engineer (Remote)').known.job_id, by('LLM Engineer (Remote)').page], [1, null], 'known with text: nothing to read');
  assert.equal(by('Data Engineer').action, 'closed');
  assert.equal(by('RPA Developer').action, 'again');
  assert.equal(by('').action, 'incomplete');
  assert.deepEqual(importRow(by('RPA Developer')), { job_id: 3, source_job_id: 'agent:altbekannt|rpa developer', agent_fit: 9, published_on: null }, 'a second import stores nothing new');
  assert.equal(importRow(by('LLM Engineer (Remote)')).posting.dedupe_key, 'beispiel labs|llm engineer');
});

test('two different jobs behind one list page stay two jobs', () => {
  const url = 'https://musterwerk.de/karriere';
  const jobs = [known({ title: 'AI Engineer', company: 'Musterwerk', dedupe_key: 'musterwerk|ai engineer', urls: [url] })];
  const [row] = planImport([{ title: 'Process Automation Lead', company: 'Musterwerk', url }], jobs);
  assert.equal(row.known, null);
});

test('a stored posting carries the page\'s text, or only the title', () => {
  const [row] = planImport([{ title: 'AI Engineer', company: 'Musterwerk GmbH', location: '100 % remote', url: 'https://musterwerk.jobs.personio.de/job/1', published: '17.12.2026', fit: '8' }], []);
  const read = importRow(row, { html: posting('AI Engineer (m/w/d)'), url: row.page });
  assert.deepEqual([read.posting.source, read.posting.source_job_id, read.posting.dedupe_key, read.posting.remote_model, read.agent_fit], ['agent', 'agent:musterwerk|ai engineer', 'musterwerk|ai engineer', 'remote', 8]);
  assert.ok(read.posting.description.length >= 300);
  assert.deepEqual(read.page, { found: 1, problems: [], closed: false });

  const other = importRow(row, { html: posting('Office Manager'), url: row.page });
  assert.deepEqual([other.posting.description, other.posting.title, other.page.problems], ['', 'AI Engineer', ['other_title']]);
  const unread = importRow(row, { problem: 'closed: HTTP 404', closed: true });
  // The list's day counts from local midnight; the page's own date is a day later here, so the list's wins.
  assert.deepEqual([unread.posting.posted_at, unread.page.closed, unread.published_on], [new Date('2026-12-17T00:00').toISOString(), true, '2026-12-17']);
  assert.equal(read.posting.posted_at, new Date('2026-12-17T00:00').toISOString());
  assert.equal(read.published_on, '2026-12-17');
});

test('the list\'s publication day is kept next to an earlier employer date, and refreshed for known imports', () => {
  const now = new Date('2026-12-21T10:00:00Z');
  const [row] = planImport([{ title: 'AI Engineer', company: 'Musterwerk GmbH', url: 'https://musterwerk.jobs.personio.de/job/1', published: '2026-12-19' }], []);
  // The employer says 18.12.: the earlier date is the posting's date, the list's day stays for the signal.
  const read = importRow(row, { html: posting('AI Engineer'), url: row.page }, now);
  assert.deepEqual([Date.parse(read.posting.posted_at) < Date.parse(new Date('2026-12-19T00:00')), read.published_on, read.source_job_id], [true, '2026-12-19', 'agent:musterwerk|ai engineer']);
  // A day in the future is no signal.
  const [future] = planImport([{ title: 'AI Engineer', company: 'Musterwerk GmbH', url: 'https://musterwerk.example/jobs/1', published: '2026-12-24' }], []);
  assert.equal(importRow(future, null, now).published_on, null);
  // Imported before from a list without the column: the next list fills in the day, nothing is requested.
  const [again] = planImport([{ title: 'AI Engineer', company: 'Musterwerk GmbH', url: 'https://musterwerk.example/jobs/1', published: '19.12.2026', fit: '7' }],
    [known({ title: 'AI Engineer', company: 'Musterwerk GmbH', dedupe_key: 'musterwerk|ai engineer', agent_ids: ['agent:musterwerk|ai engineer'] })]);
  assert.deepEqual(importRow(again, null, now), { job_id: 1, source_job_id: 'agent:musterwerk|ai engineer', agent_fit: 7, published_on: '2026-12-19' });
});

test('list text cannot break out of the import SQL', () => {
  assert.throws(() => importSql([{ posting: { title: "$rows$; DROP TABLE jobs; --" } }]));
  assert.match(importSql([], 'ROLLBACK'), /ROLLBACK;\s*$/);
});

test('recall counts only jobs from the radar\'s own sources', () => {
  assert.deepEqual([['agent'], ['agent', 'lookup'], ['agent', 'linkedin'], ['watchlist']].map((sources) => foundByRadar({ sources })), [false, false, true, true]);
});
