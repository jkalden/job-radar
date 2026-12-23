// Weekly market report as a Telegram message (HTML). Pure functions, no n8n
// globals. Every number comes from db/queries/weekly-report.sql, which reads
// the market_* views; this file only formats.
import { escapeHtml } from './telegram.js';
import { SPEED_TITLE, speedLines, summarizeSpeed } from './speed.js';

/** 1234 -> "1.234" (German grouping, independent of the runtime's locale data). */
export function formatCount(value) {
  const n = Math.round(Number(value) || 0);
  const sign = n < 0 ? '-' : '';
  return sign + String(Math.abs(n)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
}

/** 0.234 -> "23 %"; null -> null. */
export function formatShare(value) {
  if (value == null || !Number.isFinite(Number(value))) return null;
  return `${Math.round(Number(value) * 100)} %`;
}

function changeLabel(current, previous) {
  if (previous == null || !Number(previous)) return '';
  const pct = Math.round(((Number(current) - Number(previous)) / Number(previous)) * 100);
  const sign = pct > 0 ? '+' : pct < 0 ? '−' : '±';
  return ` (Vorwoche ${formatCount(previous)}, ${sign}${Math.abs(pct)} %)`;
}

function lifetimeLine(entry) {
  const name = escapeHtml(entry.source_name);
  const counts = `${formatCount(entry.closed)} von ${formatCount(entry.tracked)} beobachteten Stellen geschlossen`;
  if (entry.median_days == null) {
    return `• ${name}: Median noch nicht erreicht (${counts})`;
  }
  const after14 = formatShare(entry.online_after_14_days);
  const extra = after14 ? `, nach 14 Tagen noch online: ${after14}` : '';
  return `• ${name}: Median ${formatCount(entry.median_days)} Tage${extra} (${counts})`;
}

/**
 * @param data one row of weekly-report.sql:
 *   { iso_week, period_label, this_week, previous_week, trend, sources, skills,
 *     lifetimes, unmeasured_sources, speed, drafts, measurement, scope_rejects }
 * @returns the message text
 */
export function formatWeeklyReport(data) {
  const week = data?.this_week ?? { new_jobs: 0, in_several_sources: 0 };
  const lines = [`<b>Wochenbericht KW ${Number(data.iso_week)}</b> (${escapeHtml(data.period_label)})`, ''];

  // Sources count postings; the total counts jobs, so the same job posted
  // twice (two cities, two boards) counts once there.
  const sources = data.sources ?? [];
  const postings = sources.reduce((sum, s) => sum + (Number(s.new_postings) || 0), 0);
  const fromPostings = postings > Number(week.new_jobs) ? ` aus ${formatCount(postings)} Anzeigen` : '';
  lines.push(`<b>Neue Stellen im Marktausschnitt:</b> ${formatCount(week.new_jobs)}${fromPostings}${changeLabel(week.new_jobs, data.previous_week?.new_jobs)}`);
  for (const source of sources) {
    const remote = formatShare(source.remote_share);
    lines.push(`• ${escapeHtml(source.source_name)}: ${formatCount(source.new_postings)} Anzeigen${remote ? `, davon ${remote} remote` : ''}`);
  }
  if (Number(week.in_several_sources) > 0) {
    lines.push(`${formatCount(week.in_several_sources)} Stellen standen in mehr als einer Quelle.`);
  }

  const skills = data.skills ?? [];
  lines.push('', '<b>Häufigste Skills</b> (Anteil der neuen Stellen)');
  lines.push(skills.length > 0 ? skills.map((s) => `${escapeHtml(s.skill)} ${formatShare(s.share)}`).join(' · ') : 'keine Angaben');

  lines.push('', '<b>Online-Dauer</b> (bisher, ab Veröffentlichung)');
  const lifetimes = data.lifetimes ?? [];
  for (const entry of lifetimes) lines.push(lifetimeLine(entry));
  const unmeasured = data.unmeasured_sources ?? [];
  if (unmeasured.length > 0) {
    lines.push(`• ${unmeasured.map(escapeHtml).join(', ')}: nicht messbar, die Quelle meldet nicht, wann eine Stelle verschwindet`);
  }
  if (lifetimes.length === 0 && unmeasured.length === 0) lines.push('keine Angaben');

  const trend = data.trend ?? [];
  if (trend.length > 1) {
    lines.push('', '<b>Verlauf</b> (neue Stellen je Woche)');
    lines.push(trend.map((t) => `KW ${Number(t.iso_week)}: ${formatCount(t.new_jobs)}`).join(' · '));
  }
  // Reporting speed (addendum 8): the rows of posting_speed, same lines as npm run measure.
  if (Array.isArray(data.speed)) {
    lines.push('', `<b>${SPEED_TITLE}</b>`, ...speedLines(summarizeSpeed(data.speed)));
  }
  if (Number(data.drafts?.calls) > 0) {
    lines.push('', `<b>Bewerbungsentwürfe:</b> ${formatCount(data.drafts.written)}, Kosten ${Number(data.drafts.usd).toFixed(2).replace('.', ',')} $`);
  }
  // The weekly measurement (npm run measure, 2026-12-15).
  const m = data.measurement;
  if (m) {
    const percent = (v) => (v == null ? '–' : `${Math.round(Number(v) * 100)} %`);
    const precisionLine = (label, x, goal) => {
      if (!x || x.precision == null) return `• ${label}: noch nichts markiert`;
      return `• ${label}: ${formatCount(x.relevant)} von ${formatCount(x.marked)} relevant (${percent(x.precision)}${x.provisional ? ', vorläufig' : ''})${goal}; markiert: ${formatCount(x.agent)} Agentenliste, ${formatCount(x.jens)} du, ${formatCount(x.open)} offen`;
    };
    lines.push('', `<b>Messung</b> (Stand ${escapeHtml(String(m.updated ?? m.date ?? ''))})`);
    if (m.gold) lines.push(`• Goldset: ${formatCount(m.gold.hits)} von ${formatCount(m.gold.total)} (Gate ${formatCount(m.gold.target)}${Number(m.gold.shown) > 0 ? `, dazu ${formatCount(m.gold.shown)} als „Anzeige öffnen“` : ''})${Number(m.gold.hits) >= Number(m.gold.target) ? ' ✅' : ''}`);
    if (m.agent) lines.push(`• Agentenliste (Passung ≥ 6): ${formatCount(m.agent.hits)} von ${formatCount(m.agent.total)} als Treffer oder Prüffall${m.agent.only_open ? ', nur offene Stellen' : ', alle Stellen (Liste der offenen fehlt)'}`);
    if (m.precision) {
      lines.push(precisionLine('Top 20', m.precision.top, ', Ziel ≥ 50 %'));
      lines.push(precisionLine('Prüffälle', m.precision.review, ''));
      if (m.precision.top?.provisional || m.precision.review?.provisional) lines.push('  Vorläufig: mehr als 20 % noch nicht markiert. In der Stellenliste „relevant: ja/nein“ setzen.');
    }
    const history = Array.isArray(m.history) ? m.history : [];
    if (history.length > 1) {
      lines.push(`Verlauf: ${history.map((h) => `${escapeHtml(String(h.day))} Gold ${h.gold ? `${formatCount(h.gold.hits)}/${formatCount(h.gold.total)}` : '–'}, Agent ${h.agent ? `${formatCount(h.agent.hits)}/${formatCount(h.agent.total)}` : '–'}, Top 20 ${percent(h.top)}`).join(' · ')}`);
    }
  }
  // What the market scope dropped: to spot a keyword that is missing (2026-12-15).
  const rejects = data.scope_rejects;
  if (rejects && Number(rejects.count) > 0) {
    const reasons = (Array.isArray(rejects.reasons) ? rejects.reasons : []).map((r) => `${escapeHtml(r.reason)} ${formatCount(r.n)}`).join(' · ');
    lines.push('', `<b>Vom Marktausschnitt verworfen:</b> ${formatCount(rejects.count)}${reasons ? ` (${reasons})` : ''}`);
    const sample = Array.isArray(rejects.sample) ? rejects.sample : [];
    if (sample.length > 0) lines.push(`Stichprobe: ${sample.map((t) => escapeHtml(String(t).slice(0, 80))).join(' · ')}`);
  }
  return lines.join('\n');
}
