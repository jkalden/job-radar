// ECB reference rates (https://www.ecb.europa.eu/stats/eurofxref/eurofxref-daily.xml),
// read once per scoring run to convert foreign salaries. Free to reuse with
// the source named. Pure functions, no n8n globals.

const PER_YEAR = { year: 1, month: 12, hour: 1700 };
const FULL_TIME_HOURS = 40;

/**
 * One salary figure -> EUR per year for full-time work, or null when it
 * cannot be converted (no figure, unknown period, no exchange rate).
 * @param rates units of a currency per 1 EUR, as the ECB publishes them
 */
export function eurPerYear(amount, { currency, period, weeklyHours = 0, rates = {} }) {
  const factor = PER_YEAR[period];
  if (!(Number(amount) > 0) || !factor) return null;
  const code = String(currency || 'EUR').toUpperCase();
  const rate = code === 'EUR' ? 1 : Number(rates?.[code]);
  if (!(rate > 0)) return null;
  let value = (Number(amount) * factor) / rate;
  // A part-time figure counts as what the same job pays full-time; an hourly rate already does.
  if (period !== 'hour' && weeklyHours > 0 && weeklyHours < 35) value = (value * FULL_TIME_HOURS) / weeklyHours;
  // A yearly figure under 1,000 is a typo or thousands, never a salary.
  return value >= 1000 ? Math.round(value) : null;
}

/** The daily XML -> { USD: 1.08, CHF: 0.94, ... } (units per 1 EUR); {} when unreadable. */
export function parseEcbRates(xml) {
  const rates = {};
  for (const match of String(xml ?? '').matchAll(/currency=['"]([A-Z]{3})['"]\s+rate=['"]([0-9.]+)['"]/g)) {
    const rate = Number(match[2]);
    if (rate > 0) rates[match[1]] = rate;
  }
  return rates;
}
