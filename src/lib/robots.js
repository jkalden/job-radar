// robots.txt check before a host joins the watchlist. Pure function.
// A page may be read when the group for all agents ("*") does not disallow
// its path, and no AI crawler group (ClaudeBot, GPTBot, CCBot, ...) disallows
// the whole site: sites that keep AI bots out stay out of the radar.

const AI_AGENTS = /^(claudebot|claude-user|claude-searchbot|anthropic-ai|gptbot|chatgpt-user|ccbot|google-extended|perplexitybot)$/i;

function groups(text) {
  const result = [];
  let current = null;
  let lastWasAgent = false;
  for (const raw of String(text ?? '').split(/\r?\n/)) {
    const line = raw.replace(/#.*/, '').trim();
    const match = /^([a-z-]+)\s*:\s*(.*)$/i.exec(line);
    if (!match) continue;
    const [, key, value] = match;
    if (/^user-agent$/i.test(key)) {
      if (!lastWasAgent) result.push((current = { agents: [], disallow: [], allow: [] }));
      current.agents.push(value.trim().toLowerCase());
      lastWasAgent = true;
    } else if (current) {
      lastWasAgent = false;
      if (/^disallow$/i.test(key) && value.trim()) current.disallow.push(value.trim());
      if (/^allow$/i.test(key) && value.trim()) current.allow.push(value.trim());
    }
  }
  return result;
}

// "*" matches any characters, a trailing "$" anchors the end; everything else is a path prefix.
function matches(rule, path) {
  const anchored = rule.endsWith('$');
  const body = anchored ? rule.slice(0, -1) : rule;
  const pattern = body.split('*').map((part) => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*');
  return new RegExp(`^${pattern}${anchored ? '$' : ''}`).test(path);
}

// The longest matching rule wins; on a tie, Allow wins.
function blocks(group, path) {
  const hit = (rules) => rules.filter((rule) => matches(rule, path)).reduce((a, r) => Math.max(a, r.length), -1);
  return hit(group.disallow) > hit(group.allow);
}

/** @returns { allowed, reason } */
export function robotsAllows(robotsTxt, path) {
  const all = groups(robotsTxt);
  const ai = all.filter((g) => g.agents.some((a) => AI_AGENTS.test(a)));
  if (ai.some((g) => blocks(g, '/'))) return { allowed: false, reason: 'robots.txt keeps AI crawlers out' };
  const star = all.filter((g) => g.agents.includes('*'));
  if (star.some((g) => blocks(g, path))) return { allowed: false, reason: `robots.txt disallows ${path}` };
  return { allowed: true, reason: null };
}

/**
 * The verdict from one robots.txt request of an HTTP node ("Continue" on error).
 * A 4xx means there is none, which allows everything (RFC 9309); no answer, 429
 * or a 5xx says nothing, so nothing is allowed until it can be read.
 * @param answer { data: text } or { error: { message: "404 - ..." } }
 */
export function robotsAnswerAllows(answer, path) {
  if (!answer?.error) return robotsAllows(typeof answer?.data === 'string' ? answer.data : '', path);
  const message = String(answer.error.message ?? answer.error);
  if (/^4(?!29)\d\d\b/.test(message)) return { allowed: true, reason: null };
  return { allowed: false, reason: `robots.txt not readable: ${message.slice(0, 80)}` };
}
