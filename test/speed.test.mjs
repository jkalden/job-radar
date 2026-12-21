import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formatWeeklyReport } from '../src/lib/market-report.js';
import { speedLines, summarizeSpeed } from '../src/lib/speed.js';

// Invented rows as posting_speed(week) returns them (numeric may arrive as text).
const ROWS = [
  { signal_basis: 'mail', report_kind: 'instant_report', hours_to_report: '1.5', hours_to_apply: '20.0', reported_in_week: true, applied_in_week: true },
  { signal_basis: 'mail', report_kind: 'morning_digest', hours_to_report: 19, hours_to_apply: null, reported_in_week: true, applied_in_week: false },
  { signal_basis: 'feed', report_kind: 'instant_report', hours_to_report: 2.9, hours_to_apply: null, reported_in_week: true, applied_in_week: false },
  { signal_basis: 'feed', report_kind: 'morning_digest', hours_to_report: 30, hours_to_apply: null, reported_in_week: true, applied_in_week: false },
  { signal_basis: 'agent', report_kind: 'instant_report', hours_to_report: 0.8, hours_to_apply: null, reported_in_week: true, applied_in_week: false },
  // Reported last week, applied for in this one: counts only for "beworben".
  { signal_basis: 'feed', report_kind: 'morning_digest', hours_to_report: 5, hours_to_apply: 40, reported_in_week: false, applied_in_week: true },
  // Applied for without a known signal (posting older than 14 days).
  { signal_basis: null, report_kind: null, hours_to_report: null, hours_to_apply: null, reported_in_week: false, applied_in_week: true },
];

test('speed: counts within 3, 12 and 24 hours, by basis and for applications', () => {
  const s = summarizeSpeed(ROWS);
  assert.deepEqual(s.reported, { count: 5, known: 5, within_3h: 3, within_12h: 3, within_24h: 4, median_hours: 2.9, instant: 3 });
  assert.deepEqual(s.by_basis.mail, { count: 2, known: 2, within_3h: 1, within_12h: 1, within_24h: 2, median_hours: 10.25 });
  assert.equal(s.by_basis.agent.count, 1);
  // The agent search's publication day counts with its imports.
  assert.equal(summarizeSpeed([...ROWS, { ...ROWS[4], signal_basis: 'agent_day' }]).by_basis.agent.count, 2);
  assert.deepEqual(s.applied, { count: 3, known: 2, within_3h: 0, within_12h: 0, within_24h: 1, median_hours: 30 });
});

test('speed: lines name where the age is not the posting age', () => {
  const lines = speedLines(summarizeSpeed(ROWS));
  assert.equal(lines[0], '• Gemeldet: 5 Stellen, ≤ 3 h 3 (60 %) · ≤ 12 h 3 (60 %) · ≤ 24 h 4 (80 %), Median 2,9 h; 3 per Sofortmeldung');
  assert.match(lines[1], /^ {2}Alert-Mails \(ab Maileingang, nicht ab Erscheinen der Anzeige\): 2, .*Median 10 h$/);
  assert.match(lines[2], /^ {2}Abrufe \(ab erstem Abruf; die Anzeige kann älter sein, Personio nennt nur das Anlagedatum\): 2,/);
  assert.match(lines[3], /^ {2}Agentensuche \(ab Veröffentlichung laut Liste \(nur der Tag, ab 00:00\), ohne Datum ab Import\): 1,/);
  assert.equal(lines[4], '• Beworben: 3, ≤ 24 h nach dem Signal 1 (50 %), Median 30 h; 1 ohne Signal');
  assert.doesNotMatch(lines.join('\n'), /[<>&]/, 'safe in Telegram HTML without escaping');
});

test('speed: an empty week', () => {
  assert.deepEqual(speedLines(summarizeSpeed([])), ['• Gemeldet: keine Stelle', '• Beworben: keine Stelle mit Status „beworben“']);
});

test('weekly report: speed section from the same rows, absent without them', () => {
  const base = { iso_week: 51, period_label: '14.12.–20.12.2026' };
  const text = formatWeeklyReport({ ...base, speed: ROWS });
  assert.match(text, /<b>Tempo ab erstem Signal \(Ziel: gemeldet ≤ 3 h, beworben ≤ 24 h\)<\/b>\n• Gemeldet: 5 Stellen/);
  assert.ok(text.includes(speedLines(summarizeSpeed(ROWS)).join('\n')));
  assert.doesNotMatch(formatWeeklyReport(base), /Tempo/);
});
