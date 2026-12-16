// Is a posting still open? Judged from one fresh request to its page on the
// employer's site or ATS, before the digest reports it (2026-12-15).
// Pure functions, no n8n globals.

const CLOSED_TEXT = /(diese\s+)?(stelle|stellenanzeige|anzeige|position)\s+(ist\s+)?(nicht\s+mehr\s+(verfügbar|aktiv|online|besetzbar)|bereits\s+besetzt|archiviert|abgelaufen)|stellenanzeige\s+wurde\s+archiviert|job\s+(is\s+)?(no\s+longer\s+available|not\s+found|has\s+been\s+(filled|closed|archived))|position\s+(has\s+been|is)\s+(filled|closed)|no\s+longer\s+(accepting\s+applications|available|open)|this\s+job\s+(posting\s+)?(has\s+)?(expired|closed)|posting\s+(is\s+)?(closed|archived)|\barchived\b/i;

// The last path segment, without URL (n8n's task runner has none).
function lastSegment(url) {
  const path = String(url ?? '').replace(/^https?:\/\/[^/]+/i, '').replace(/[?#].*$/, '');
  return path.split('/').filter(Boolean).pop() ?? '';
}

/**
 * @param posting  { url } the posting's own page
 * @param response { status, location, body }: status code, the Location header
 *                 of a redirect (redirects are not followed), the page text
 * @returns { closed: boolean, reason: string } - reason in German; '' when open or unknown.
 *          Errors and server faults never close a posting.
 */
export function closedVerdict(posting, response) {
  const status = Number(response?.status ?? 0);
  if (status === 404 || status === 410) return { closed: true, reason: `HTTP ${status}` };
  if (status >= 300 && status < 400) {
    const target = String(response?.location ?? '');
    const id = lastSegment(posting?.url);
    // A redirect that keeps the posting's own id (http -> https, a language prefix) says nothing.
    // A re-posted job keeps its title part under a new number ("17003687-ai-engineer" -> "17043193-ai-engineer").
    const slug = id.replace(/^\d+-/, '');
    if (!target || (id && target.includes(id)) || (slug.length >= 8 && slug !== id && target.includes(slug))) return { closed: false, reason: '' };
    return { closed: true, reason: 'Weiterleitung auf eine andere Seite' };
  }
  if (status >= 200 && status < 300) {
    // Only the visible part matters: scripts and styles often hold unrelated words.
    const text = String(response?.body ?? '').replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]+>/g, ' ');
    const match = text.match(CLOSED_TEXT);
    if (match) return { closed: true, reason: `Seite sagt: „${match[0].replace(/\s+/g, ' ').trim().slice(0, 60)}“` };
  }
  return { closed: false, reason: '' };
}
