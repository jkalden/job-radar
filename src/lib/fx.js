// ECB reference rates (https://www.ecb.europa.eu/stats/eurofxref/eurofxref-daily.xml),
// read once per scoring run to convert foreign salaries. Free to reuse with
// the source named. Pure function, no n8n globals.

/** The daily XML -> { USD: 1.08, CHF: 0.94, ... } (units per 1 EUR); {} when unreadable. */
export function parseEcbRates(xml) {
  const rates = {};
  for (const match of String(xml ?? '').matchAll(/currency=['"]([A-Z]{3})['"]\s+rate=['"]([0-9.]+)['"]/g)) {
    const rate = Number(match[2]);
    if (rate > 0) rates[match[1]] = rate;
  }
  return rates;
}
