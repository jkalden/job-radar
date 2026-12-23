import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formatCount, formatShare, formatWeeklyReport } from '../src/lib/market-report.js';

const data = {
  iso_week: 49,
  period_label: '30.11.–06.12.2026',
  this_week: { week_start: '2026-11-30', new_jobs: 1234, in_several_sources: 8, remote_share: 0.324 },
  previous_week: { week_start: '2026-11-23', new_jobs: 1000 },
  trend: [
    { week_start: '2026-11-23', iso_week: 48, new_jobs: 1000 },
    { week_start: '2026-11-30', iso_week: 49, new_jobs: 1234 },
  ],
  sources: [
    { source_name: 'Arbeitnow', new_postings: 980, remote_share: 0.078 },
    { source_name: 'Jobicy <x>', new_postings: 262, remote_share: 1 },
  ],
  skills: [{ skill: 'Python', jobs: 300, share: 0.243 }, { skill: 'n8n', jobs: 40, share: 0.032 }],
  lifetimes: [{ source_name: 'Jobicy <x>', tracked: 589, closed: 12, median_days: null, online_after_14_days: null }],
  unmeasured_sources: ['Arbeitnow'],
};

test('number formats', () => {
  assert.equal(formatCount(1234567), '1.234.567');
  assert.equal(formatCount('12'), '12');
  assert.equal(formatCount(null), '0');
  assert.equal(formatShare(0.243), '24 %');
  assert.equal(formatShare(null), null);
});

test('weekly report shows totals, sources, skills, lifetimes and trend', () => {
  const text = formatWeeklyReport(data);
  assert.match(text, /^<b>Wochenbericht KW 49<\/b> \(30\.11\.–06\.12\.2026\)/);
  assert.match(text, /Neue Stellen im Marktausschnitt:<\/b> 1\.234 aus 1\.242 Anzeigen \(Vorwoche 1\.000, \+23 %\)/);
  assert.match(text, /• Arbeitnow: 980 Anzeigen, davon 8 % remote/);
  assert.match(text, /• Jobicy &lt;x&gt;: 262 Anzeigen, davon 100 % remote/);
  assert.match(text, /8 Stellen standen in mehr als einer Quelle/);
  assert.match(text, /Python 24 % · n8n 3 %/);
  assert.match(text, /• Jobicy &lt;x&gt;: Median noch nicht erreicht \(12 von 589 beobachteten Stellen geschlossen\)/);
  assert.match(text, /• Arbeitnow: nicht messbar/);
  assert.match(text, /KW 48: 1\.000 · KW 49: 1\.234/);
  assert.ok(!text.includes('<x>'));
});

test('median and share after 14 days once reached; first week without comparison', () => {
  const text = formatWeeklyReport({
    ...data,
    previous_week: null,
    trend: [data.trend[1]],
    lifetimes: [{ source_name: 'Jobicy', tracked: 900, closed: 500, median_days: 12, online_after_14_days: 0.41 }],
    unmeasured_sources: [],
  });
  assert.match(text, /Marktausschnitt:<\/b> 1\.234 aus 1\.242 Anzeigen\n/);
  assert.match(text, /• Jobicy: Median 12 Tage, nach 14 Tagen noch online: 41 % \(500 von 900/);
  assert.ok(!text.includes('Verlauf'));
  assert.ok(!text.includes('nicht messbar'));
});

test('an empty week still produces a report', () => {
  const text = formatWeeklyReport({ iso_week: 50, period_label: '07.12.–13.12.2026', this_week: null, sources: [], skills: [], lifetimes: [], unmeasured_sources: [], trend: [] });
  assert.match(text, /Marktausschnitt:<\/b> 0/);
  assert.match(text, /keine Angaben/);
});

test('weekly report: what the market scope dropped, with reasons and a sample', () => {
  const text = formatWeeklyReport({
    iso_week: 51, period_label: 'x', this_week: { new_jobs: 1 }, trend: [], sources: [], skills: [], lifetimes: [], unmeasured_sources: [],
    scope_rejects: { count: 1234, reasons: [{ reason: 'kein Stichwort des Marktausschnitts', n: 1200 }, { reason: 'Industrieautomatisierung', n: 34 }], sample: ['Buchhalter (m/w/d)', 'SPS-Programmierer <b>'] },
  });
  assert.ok(text.includes('<b>Vom Marktausschnitt verworfen:</b> 1.234 (kein Stichwort des Marktausschnitts 1.200 · Industrieautomatisierung 34)'));
  assert.ok(text.includes('Stichprobe: Buchhalter (m/w/d) · SPS-Programmierer &lt;b&gt;'));
});

test('weekly report: the last measurement with gate, agent list, precision shares and history', () => {
  const base = { iso_week: 51, period_label: 'x', this_week: { new_jobs: 1 }, trend: [], sources: [], skills: [], lifetimes: [], unmeasured_sources: [] };
  const text = formatWeeklyReport({ ...base,
    measurement: { updated: '15.12.', gold: { hits: 18, total: 33, target: 20, shown: 2 }, agent: { hits: 22, total: 51, only_open: true },
      precision: {
        top: { total: 20, marked: 20, relevant: 15, agent: 12, jens: 8, open: 0, precision: 0.75, provisional: false },
        review: { total: 29, marked: 20, relevant: 5, agent: 20, jens: 0, open: 9, precision: 0.25, provisional: true },
      },
      history: [{ day: '08.12.', gold: { hits: 17, total: 32 }, agent: null, top: null }, { day: '15.12.', gold: { hits: 18, total: 33 }, agent: { hits: 22, total: 51 }, top: 0.75 }] } });
  assert.ok(text.includes('<b>Messung</b> (Stand 15.12.)'));
  assert.ok(text.includes('• Goldset: 18 von 33 (Gate 20, dazu 2 als „Anzeige öffnen“)'));
  assert.ok(text.includes('• Agentenliste (Passung ≥ 6): 22 von 51 als Treffer oder Prüffall, nur offene Stellen'));
  assert.ok(text.includes('• Top 20: 15 von 20 relevant (75 %), Ziel ≥ 50 %; markiert: 12 Agentenliste, 8 du, 0 offen'));
  assert.ok(text.includes('• Prüffälle: 5 von 20 relevant (25 %, vorläufig); markiert: 20 Agentenliste, 0 du, 9 offen'));
  assert.ok(text.includes('Vorläufig: mehr als 20 % noch nicht markiert'));
  assert.ok(text.includes('Verlauf: 08.12. Gold 17/32, Agent –, Top 20 – · 15.12. Gold 18/33, Agent 22/51, Top 20 75 %'));
  const none = formatWeeklyReport({ ...base, measurement: { precision: { top: { precision: null }, review: null } } });
  assert.ok(none.includes('• Top 20: noch nichts markiert'));
});

test('weekly report: number and cost of the cover letter drafts, nothing without one', () => {
  assert.match(formatWeeklyReport({ ...data, drafts: { written: 12, calls: 13, usd: 0.5434 } }), /<b>Bewerbungsentwürfe:<\/b> 12, Kosten 0,54 \$/);
  assert.doesNotMatch(formatWeeklyReport({ ...data, drafts: { written: 0, calls: 0, usd: 0 } }), /Bewerbungsentwürfe/);
});
