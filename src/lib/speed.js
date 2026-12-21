// Reporting speed (plan addendum 8, package C): how soon after the first
// signal a posting was reported and applied for. The rows come from the SQL
// function posting_speed(week) (db/migrations/20261221100000_posting_speed.sql),
// the one source for the weekly report and `npm run measure`; this file only
// counts and formats, so both show the same numbers.

// How the first signal came about, and where the age is not the posting's age.
const BASES = [
  ['mail', 'Alert-Mails', 'ab Maileingang, nicht ab Erscheinen der Anzeige'],
  ['feed', 'Abrufe', 'ab erstem Abruf; die Anzeige kann älter sein, Personio nennt nur das Anlagedatum'],
  ['agent', 'Agentensuche', 'ab Veröffentlichung laut Liste (nur der Tag, ab 00:00), ohne Datum ab Import'],
];

// Weekly counts stay far below 1000, so no digit grouping (market-report.js imports this file).
const formatCount = (n) => String(Math.round(n));
const hours = (value) => (value == null || value === '' ? NaN : Number(value));

function stats(values) {
  const known = values.filter(Number.isFinite).sort((a, b) => a - b);
  const within = (limit) => known.filter((h) => h <= limit).length;
  const mid = Math.floor(known.length / 2);
  const median = known.length === 0 ? null : known.length % 2 ? known[mid] : (known[mid - 1] + known[mid]) / 2;
  return { count: values.length, known: known.length, within_3h: within(3), within_12h: within(12), within_24h: within(24), median_hours: median };
}

/** @param rows rows of posting_speed(week) */
export function summarizeSpeed(rows) {
  const list = Array.isArray(rows) ? rows.filter(Boolean) : [];
  const reported = list.filter((r) => r.reported_in_week === true);
  return {
    reported: { ...stats(reported.map((r) => hours(r.hours_to_report))), instant: reported.filter((r) => r.report_kind === 'instant_report').length },
    // agent_day is the agent search's publication day: counted with its imports.
    by_basis: Object.fromEntries(BASES.map(([basis]) => [basis, stats(reported.filter((r) => r.signal_basis === basis || (basis === 'agent' && r.signal_basis === 'agent_day')).map((r) => hours(r.hours_to_report)))])),
    applied: stats(list.filter((r) => r.applied_in_week === true).map((r) => hours(r.hours_to_apply))),
  };
}

const share = (n, of) => `${formatCount(n)} (${Math.round((100 * n) / of)} %)`;
const medianLabel = (h) => `Median ${h < 10 ? String(Math.round(h * 10) / 10).replace('.', ',') : formatCount(h)} h`;

function shares(s) {
  if (s.known === 0) return 'ohne bekanntes Signal';
  const unknown = s.count > s.known ? `; ${formatCount(s.count - s.known)} ohne Signal` : '';
  return `≤ 3 h ${share(s.within_3h, s.known)} · ≤ 12 h ${share(s.within_12h, s.known)} · ≤ 24 h ${share(s.within_24h, s.known)}, ${medianLabel(s.median_hours)}${unknown}`;
}

/**
 * Plain lines (no markup, no characters HTML needs escaped), the same in the
 * Telegram report and in the measurement's Markdown.
 * @param summary result of summarizeSpeed
 */
export function speedLines(summary) {
  const { reported, by_basis: byBasis, applied } = summary;
  const lines = [];
  if (reported.count === 0) {
    lines.push('• Gemeldet: keine Stelle');
  } else {
    lines.push(`• Gemeldet: ${formatCount(reported.count)} Stellen, ${shares(reported)}; ${formatCount(reported.instant)} per Sofortmeldung`);
    for (const [basis, label, note] of BASES) {
      const s = byBasis[basis];
      if (s.count > 0) lines.push(`  ${label} (${note}): ${formatCount(s.count)}, ${shares(s)}`);
    }
  }
  if (applied.count === 0) {
    lines.push('• Beworben: keine Stelle mit Status „beworben“');
  } else if (applied.known === 0) {
    lines.push(`• Beworben: ${formatCount(applied.count)}, ohne bekanntes Signal`);
  } else {
    lines.push(`• Beworben: ${formatCount(applied.count)}, ≤ 24 h nach dem Signal ${share(applied.within_24h, applied.known)}, ${medianLabel(applied.median_hours)}${applied.count > applied.known ? `; ${formatCount(applied.count - applied.known)} ohne Signal` : ''}`);
  }
  return lines;
}

export const SPEED_TITLE = 'Tempo ab erstem Signal (Ziel: gemeldet ≤ 3 h, beworben ≤ 24 h)';
