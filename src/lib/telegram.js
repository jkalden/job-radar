// Builds Telegram messages (parse_mode "HTML"). Everything that comes from a
// posting, a model or an error is untrusted text: it is escaped and shortened
// here, and links are only taken from the stored URL.

const MAX_MESSAGE_LENGTH = 4000; // Telegram allows 4096
const MAX_LINK_LENGTH = 1500;

const REMOTE_LABELS = { remote: 'remote', hybrid: 'hybrid', onsite: 'vor Ort' };
const EMPLOYMENT_LABELS = {
  permanent: 'Festanstellung',
  fixed_term: 'befristet',
  freelance: 'freiberuflich',
  internship: 'Praktikum',
  working_student: 'Werkstudent',
};

export function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** Shortens to at most `max` characters, on one line. */
export function truncate(value, max) {
  const text = String(value ?? '').replace(/\s+/g, ' ').trim();
  return text.length <= max ? text : `${text.slice(0, max - 1).trimEnd()}…`;
}

/**
 * Cuts query string and fragment off every URL in a text. Error messages can
 * quote request URLs, and links from alert mails carry tracking or login tokens.
 */
export function redactUrls(value) {
  return String(value ?? '').replace(/(https?:\/\/[^\s?#"'<>]+)[?#][^\s"'<>]*/gi, '$1?…');
}

function jobBlock(job, number) {
  const title = escapeHtml(truncate(job.title, 150) || '(ohne Titel)');
  const url = typeof job.url === 'string' && /^https?:\/\//i.test(job.url) && job.url.length <= MAX_LINK_LENGTH ? job.url : null;
  const heading = url ? `<a href="${escapeHtml(url)}">${title}</a>` : title;

  const facts = [
    truncate(job.company, 80),
    truncate(job.location, 80),
    REMOTE_LABELS[job.remote_model],
    EMPLOYMENT_LABELS[job.employment_type],
    // Source terms ask for attribution: every posting names where it came from.
    job.source_name ? `via ${truncate(job.source_name, 40)}` : null,
  ].filter(Boolean);

  const lines = [`<b>${number}. ${heading}</b>`];
  if (facts.length > 0) lines.push(escapeHtml(facts.join(' · ')));
  // From stage 3 on: fit and reason come from the model, so the reason is escaped like any posting text.
  const fit = Number(job.fit);
  if (Number.isInteger(fit) && fit >= 1 && fit <= 10) {
    const reason = truncate(job.reason, 300);
    lines.push(`Passung ${fit}/10${reason ? ` – ${escapeHtml(reason)}` : ''}`);
  }
  return lines.join('\n');
}

/**
 * Morning digest. Returns one or more message texts; a long list is split
 * between postings. With no jobs it still returns a message: silence in the
 * morning should mean "something is broken", not "nothing new".
 * `total` is the number of candidates when only the first ones are listed.
 */
export function formatDigest({ dateLabel, jobs, total = jobs.length }) {
  const title = `Job-Radar · ${escapeHtml(truncate(dateLabel, 40))}`;
  if (jobs.length === 0) return [`<b>${title}</b>\nKeine neuen passenden Stellen.`];

  const count = Number.isInteger(total) && total > jobs.length ? total : jobs.length;
  const noun = count === 1 ? 'neue passende Stelle' : 'neue passende Stellen';
  const summary = count > jobs.length ? `${count} ${noun}, hier die ersten ${jobs.length}` : `${count} ${noun}`;
  const groups = [[]];
  let length = 0;
  jobs.forEach((job, index) => {
    const block = jobBlock(job, index + 1);
    if (groups.at(-1).length > 0 && length + block.length + 2 > MAX_MESSAGE_LENGTH - 200) {
      groups.push([]);
      length = 0;
    }
    groups.at(-1).push(block);
    length += block.length + 2;
  });

  return groups.map((blocks, index) => {
    const part = groups.length > 1 ? ` (${index + 1}/${groups.length})` : '';
    const header = index === 0 ? `<b>${title}${part}</b>\n${summary}` : `<b>${title}${part}</b>`;
    return [header, ...blocks].join('\n\n');
  });
}

/** Error report for the error workflow. Input: the item of n8n's Error Trigger. */
export function formatError(event) {
  const execution = event?.execution ?? {};
  const lines = [
    '<b>⚠️ Job-Radar: Fehler</b>',
    `Workflow: ${escapeHtml(truncate(event?.workflow?.name, 100) || 'unbekannt')}`,
    `Node: ${escapeHtml(truncate(execution.lastNodeExecuted, 100) || 'unbekannt')}`,
    `Meldung: ${escapeHtml(truncate(redactUrls(execution.error?.message), 500) || 'keine')}`,
  ];
  if (execution.id != null) lines.push(`Ausführung: ${escapeHtml(truncate(String(execution.id), 40))}`);
  return lines.join('\n');
}
