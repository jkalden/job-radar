import { test } from 'node:test';
import assert from 'node:assert/strict';
import { alertPostings, gmailLink, mailParts, parseAlertMail } from '../src/lib/alert-mails.js';

// Invented mails in the shape the Gmail API returns (format=full). The texts
// follow the layout of real alerts; companies, titles and links are made up.
function gmail({ id = 'm1', from, subject = 'Alert', text }) {
  const data = Buffer.from(text, 'utf8').toString('base64').replace(/\+/g, '-').replace(/\//g, '_');
  return {
    id,
    internalDate: String(Date.UTC(2026, 11, 8, 6, 0)),
    payload: {
      mimeType: 'multipart/alternative',
      headers: [{ name: 'From', value: from }, { name: 'Subject', value: subject }],
      parts: [{ mimeType: 'text/plain', body: { data } }, { mimeType: 'text/html', body: { data: '' } }],
    },
  };
}

const LINKEDIN = `Ihre Jobbenachrichtigung für AI Automation in Deutschland
Neue Jobs, die Ihren Kriterien entsprechen.

AI Automation Engineer (m/w/d)
Musterwerk GmbH
Deutschland

2 Studienkolleg:innen
Jobangebot ansehen: https://www.linkedin.com/comm/jobs/view/1234567890/?trackingId=abc%3D&refId=xyz

---------------------------------------------------------

Workflow Developer n8n
Beispiel Software AG
Berlin, Berlin, Deutschland
Jobangebot ansehen: https://www.linkedin.com/comm/jobs/view/2345678901/?trk=eml

---------------------------------------------------------

Alle Jobs anzeigen: https://www.linkedin.com/comm/jobs/search-results/?token=secret
`;

const STEPSTONE_SINGLE = `Hallo,
hier ist ein Job, der eine gute Option sein könnte.

Für dich empfohlen
Senior AI Automation Engineer (all gende...

Erfundene Werke GmbH
Leipzig

51-250 Mitarbeiter
Feste Anstellung
Homeoffice möglich, Vollzeit
55.000 - 70.000 €/Jahr (geschätzt für Vollzeit)

vor 3 Tagen | 12 Bewerber*innen

Ich bin interessiert
https://click.stepstone.de/f/a/AAAA~~/BBBB~/secret-token

Deine Aufgaben
Du baust Automatisierungen mit n8n und Python. Mehr unter https://click.stepstone.de/f/a/CCCC~~/DDDD
Download Stellenanzeige PDF

Die vollständige Stellenbeschreibung findest du hier
https://click.stepstone.de/f/a/EEEE~~/FFFF
`;

const STEPSTONE_MATCHES = `Deine neuesten Job-Matches

Neue Job-Matches



KI-Entwickler (m/w/d)
https://click.stepstone.de/f/a/1111~~/2222
Muster Digital GmbH
Köln
Homeoffice möglich, Vollzeit
45.000 - 60.000 €/Jahr (geschätzt für Vollzeit)



Data & AI Engineer im Bereich Automatisier...
https://click.stepstone.de/f/a/3333~~/4444
Beispiel Consulting GmbH
Berlin, Hamburg, München...
Homeoffice möglich, Teilzeit, Vo...



Alle Jobs ansehen
https://click.stepstone.de/f/a/5555~~/6666
`;

test('LinkedIn: title, company, place and the bare job link, no tracking', () => {
  const parsed = parseAlertMail(gmail({ from: 'LinkedIn <jobalerts-noreply@linkedin.com>', text: LINKEDIN }));
  assert.equal(parsed.provider, 'linkedin');
  assert.deepEqual(parsed.problems, []);
  const jobs = alertPostings(parsed);
  assert.equal(jobs.length, 2);
  assert.deepEqual(
    jobs.map((j) => [j.title, j.company, j.location, j.url, j.source_job_id]),
    [
      ['AI Automation Engineer (m/w/d)', 'Musterwerk GmbH', 'Deutschland', 'https://www.linkedin.com/jobs/view/1234567890/', 'linkedin:1234567890'],
      ['Workflow Developer n8n', 'Beispiel Software AG', 'Berlin, Berlin, Deutschland', 'https://www.linkedin.com/jobs/view/2345678901/', 'linkedin:2345678901'],
    ],
  );
  assert.ok(jobs.every((j) => j.source === 'linkedin' && j.dedupe_key && j.posted_at === '2026-12-08T06:00:00.000Z'));
});

test('the same posting in several alerts stays one job', () => {
  const linkedin = (id, text) => alertPostings(parseAlertMail(gmail({ id, from: 'LinkedIn <jobalerts-noreply@linkedin.com>', text })));
  // Two LinkedIn alerts of different searches name the same postings: same source id, so upsert_job keeps one source row.
  const first = linkedin('a', LINKEDIN);
  const second = linkedin('b', LINKEDIN.replace('AI Automation in Deutschland', 'n8n in Deutschland'));
  assert.deepEqual(second.map((j) => j.source_job_id), first.map((j) => j.source_job_id));
  // A posting repeated inside one mail comes once.
  const block = LINKEDIN.split('---------------------------------------------------------')[0].split('\n').slice(3).join('\n');
  const repeated = linkedin('c', LINKEDIN.replace('Alle Jobs anzeigen', `${block}---------------------------------------------------------\n\nAlle Jobs anzeigen`));
  assert.equal(repeated.length, 2);
  // The same posting from StepStone: another source id, but the same dedupe key, so it lands on the same job.
  const stepstone = alertPostings(parseAlertMail(gmail({
    from: 'StepStone <noreply@jobagent.stepstone.de>',
    subject: 'Neue Job-Matches',
    text: STEPSTONE_MATCHES.replace('KI-Entwickler (m/w/d)', 'AI Automation Engineer (m/w/d)').replace('Muster Digital GmbH', 'Musterwerk GmbH'),
  })));
  assert.equal(stepstone[0].dedupe_key, first[0].dedupe_key);
  assert.notEqual(stepstone[0].source_job_id, first[0].source_job_id);
});

test('StepStone single: full text, full title from the subject, estimate is not a salary, no tracking links', () => {
  const parsed = parseAlertMail(gmail({
    id: 'abc',
    from: 'Lisa von Stepstone <noreply@jobagent.stepstone.de>',
    subject: 'Deine Fähigkeiten sind gefragt: Senior AI Automation Engineer (all genders)',
    text: STEPSTONE_SINGLE,
  }));
  const [job] = alertPostings(parsed);
  assert.equal(job.title, 'Senior AI Automation Engineer (all genders)');
  assert.equal(job.company, 'Erfundene Werke GmbH');
  assert.equal(job.location, 'Leipzig');
  assert.equal(job.employment_type, 'permanent');
  assert.deepEqual(job.tags, ['Vollzeit', 'Homeoffice möglich']);
  assert.equal(job.salary_min, null);
  assert.equal(job.salary_max, null);
  assert.match(job.description, /Du baust Automatisierungen mit n8n und Python/);
  assert.match(job.description, /Gehalt laut StepStone geschätzt: 55\.000 - 70\.000/);
  assert.doesNotMatch(job.description, /click\.stepstone|Download Stellenanzeige/);
  assert.equal(job.url, gmailLink('abc'));
  assert.doesNotMatch(JSON.stringify(job), /secret|click\.stepstone/);
});

test('StepStone matches: short entries; a cut-off "Teilzeit, Vo..." never becomes part-time only', () => {
  const jobs = alertPostings(parseAlertMail(gmail({ from: 'Stepstone <noreply@jobagent.stepstone.de>', text: STEPSTONE_MATCHES })));
  assert.deepEqual(jobs.map((j) => [j.title, j.company, j.location, j.tags]), [
    ['KI-Entwickler (m/w/d)', 'Muster Digital GmbH', 'Köln', ['Vollzeit', 'Homeoffice möglich']],
    ['Data & AI Engineer im Bereich Automatisier…', 'Beispiel Consulting GmbH', 'Berlin, Hamburg, München...', ['Homeoffice möglich']],
  ]);
  assert.notEqual(jobs[0].source_job_id, jobs[1].source_job_id);
  assert.doesNotMatch(JSON.stringify(jobs), /click\.stepstone/);
});

const BA_ONE = `Guten Tag,

zu Ihrer gespeicherten Stellensuche "KI Automatisierung" liegt 1 neuer Treffer vor:

KI-Automatisierer (m/w/d)
Musterwerk GmbH
Kassel (120 km)
Vollzeit
Unbefristet

Homeoffice (bis zu 80 %)

https://www.arbeitsagentur.de/jobsuche/jobdetail/10001-1000000001-S

Alle aktuellen Stellenangebote zu Ihrer Stellensuche: https://www.arbeitsagentur.de/jobsuche/suche?was=KI
Benachrichtigungen zu dieser Stellensuche abbestellen: https://rest.arbeitsagentur.de/abbestellen?token=secret
`;

const BA_THREE = `Guten Tag,

zu Ihrer gespeicherten Stellensuche "AI Engineer" liegen 3 neue Treffer vor:

1. AI Engineer (w/m/d)
Beispiel Software AG
Berlin
Vollzeit
Unbefristet

Homeoffice (bis zu 100 %)

https://www.arbeitsagentur.de/jobsuche/jobdetail/10001-1000000002-S

2. Prozessautomatisierer KI
Muster Logistik GmbH
Bremen (90 km)
Vollzeit, Teilzeit
Unbefristet

https://www.arbeitsagentur.de/jobsuche/jobdetail/13644-200003-S

3. Python-Entwickler LLM
Beispiel Forschung e. V.
Leipzig (300 km)
Vollzeit
Befristet

https://www.arbeitsagentur.de/jobsuche/jobdetail/10001-1000000004-S

Alle aktuellen Stellenangebote zu Ihrer Stellensuche: https://www.arbeitsagentur.de/jobsuche/suche?was=AI
`;

test('Bundesagentur: title, employer, place without distance, contract, home office, bare job link', () => {
  const parsed = parseAlertMail(gmail({ from: 'Bundesagentur für Arbeit <jobsuche@arbeitsagentur.de>', text: BA_ONE }));
  assert.deepEqual([parsed.provider, parsed.kind, parsed.problems], ['arbeitsagentur', 'alert', []]);
  const [job] = alertPostings(parsed);
  assert.equal(job.source, 'arbeitsagentur');
  assert.equal(job.source_job_id, 'arbeitsagentur:10001-1000000001-S');
  assert.deepEqual([job.title, job.company, job.location], ['KI-Automatisierer (m/w/d)', 'Musterwerk GmbH', 'Kassel']);
  assert.equal(job.employment_type, 'permanent');
  assert.equal(job.url, 'https://www.arbeitsagentur.de/jobsuche/jobdetail/10001-1000000001-S');
  assert.match(job.description, /Vollzeit, Unbefristet, Homeoffice \(bis zu 80 %\)/);
  assert.deepEqual(job.tags, ['Vollzeit', 'Homeoffice (bis zu 80 %)']);
  assert.doesNotMatch(JSON.stringify(job), /secret|suche\?/);
});

test('Bundesagentur: numbered entries with and without home office, fixed term', () => {
  const jobs = alertPostings(parseAlertMail(gmail({ from: 'jobsuche@arbeitsagentur.de', text: BA_THREE })));
  assert.deepEqual(jobs.map((j) => [j.title, j.location, j.employment_type]), [
    ['AI Engineer (w/m/d)', 'Berlin', 'permanent'],
    ['Prozessautomatisierer KI', 'Bremen', 'permanent'],
    ['Python-Entwickler LLM', 'Leipzig', 'fixed_term'],
  ]);
  assert.deepEqual(jobs[1].tags, []);
  assert.equal(jobs[1].description, 'Angaben der Bundesagentur: Vollzeit, Teilzeit, Unbefristet');
});

test('Bundesagentur: fewer postings than announced is a problem', () => {
  const cut = BA_THREE.replace(/3\. Python-Entwickler[\s\S]*?-S\n/, '');
  const parsed = parseAlertMail(gmail({ from: 'jobsuche@arbeitsagentur.de', text: cut }));
  assert.equal(parsed.jobs.length, 2);
  assert.deepEqual(parsed.problems, ['count_mismatch:2/3']);
});

test('account mails are ignored, unknown senders and empty alerts are problems', () => {
  const ignored = parseAlertMail(gmail({ from: 'Stepstone <info@email.stepstone.de>', text: 'Willkommen bei Stepstone' }));
  assert.deepEqual([ignored.kind, ignored.jobs.length, ignored.problems], ['ignored', 0, []]);
  const unknown = parseAlertMail(gmail({ from: 'Shop <news@example.com>', text: 'Angebot' }));
  assert.deepEqual([unknown.kind, unknown.problems], ['unknown', ['unknown_sender:example.com']]);
  // A changed or mangled format must not crash and must not pass silently.
  const mangled = parseAlertMail(gmail({ from: 'LinkedIn <jobalerts-noreply@linkedin.com>', text: 'Ihre Jobbenachrichtigung\n\n<<<kaputt>>>' }));
  assert.deepEqual([mangled.kind, mangled.problems], ['alert', ['no_postings_found']]);
  const broken = parseAlertMail({ id: 'x', payload: {} });
  assert.deepEqual(broken.problems, ['unknown_sender:none']);
});

test('mailParts decodes base64url text and the sender domain', () => {
  const mail = mailParts(gmail({ from: 'A <noreply@JobAgent.StepStone.de>', text: 'Grüße ✓' }));
  assert.equal(mail.domain, 'jobagent.stepstone.de');
  assert.equal(mail.text, 'Grüße ✓');
});

test('StepStone single posting without the marker line: title, company and place stay in place', () => {
  const noMarker = STEPSTONE_SINGLE.replace('Für dich empfohlen\n', '').replace('Senior AI Automation Engineer (all gende...', 'KI Automation Engineer (m/w/d)').replace('Leipzig', '12345 Musterstadt');
  const [job] = alertPostings(parseAlertMail(gmail({ from: 'StepStone <noreply@jobagent.stepstone.de>', subject: 'Job', text: noMarker })));
  assert.equal(job.title, 'KI Automation Engineer (m/w/d)');
  assert.equal(job.company, 'Erfundene Werke GmbH');
  assert.equal(job.location, '12345 Musterstadt');
});
