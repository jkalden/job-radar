// Checks that decide whether a file is safe to publish.
// Pure functions: no file system, no git. scripts/scan.mjs feeds them.
//
// A finding is { path, line, rule, excerpt }. The excerpt is masked so the
// scan output never repeats a secret in full.

// Public no-reply senders of job alerts, used by the invented test mails.
const ALLOWED_EMAILS = new Set([
  'noreply@anthropic.com',
  'git@github.com',
  'jobalerts-noreply@linkedin.com',
  'noreply@jobagent.stepstone.de',
  'info@email.stepstone.de',
  'jobsuche@arbeitsagentur.de',
]);
const ALLOWED_EMAIL_DOMAINS = [
  /(^|\.)users\.noreply\.github\.com$/,
  /(^|\.)example\.(com|org|net)$/,
  /\.(test|example|invalid|localhost)$/,
];

// User names that appear in container paths and docs, not on a real machine.
const GENERIC_USERS = new Set(['node', 'runner', 'user', 'username', 'you', 'name', 'public', 'default']);

const PLACEHOLDER_PASSWORD = /^(\$\{.*|<.*|password|secret|example|changeme|\*+)$/i;

const CONTENT_RULES = [
  { rule: 'anthropic-api-key', re: /sk-ant-[A-Za-z0-9_-]{10,}/g },
  { rule: 'telegram-bot-token', re: /\b\d{8,10}:[A-Za-z0-9_-]{35}\b/g },
  { rule: 'google-client-secret', re: /GOCSPX-[A-Za-z0-9_-]{10,}/g },
  { rule: 'google-client-id', re: /\b\d{6,}-[a-z0-9]{20,}\.apps\.googleusercontent\.com/g },
  { rule: 'private-key', re: /-----BEGIN [A-Z ]*PRIVATE KEY-----/g },
  { rule: 'jwt', re: /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g },
  {
    rule: 'database-url-with-password',
    re: /\bpostgres(?:ql)?:\/\/[^\s:@/]+:([^\s@/]+)@/g,
    allow: (m) => PLACEHOLDER_PASSWORD.test(m[1]),
  },
  {
    rule: 'email-address',
    re: /[A-Za-z0-9._%+-]+@([A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,})/g,
    allow: (m) => {
      const address = m[0].toLowerCase();
      const domain = m[1].toLowerCase();
      return ALLOWED_EMAILS.has(address) || ALLOWED_EMAIL_DOMAINS.some((re) => re.test(domain));
    },
  },
  {
    rule: 'local-user-path',
    re: /\b[A-Za-z]:[\\/]+Users[\\/]+([^\\/\s"'<>|]+)/g,
    allow: (m) => GENERIC_USERS.has(m[1].toLowerCase()),
  },
  {
    rule: 'local-user-path',
    re: /(?<![\w.-])\/(?:Users|home)\/([A-Za-z0-9._-]+)/g,
    allow: (m) => GENERIC_USERS.has(m[1].toLowerCase()),
  },
];

const FORBIDDEN_PATHS = [
  { rule: 'env-file', re: /(^|\/)\.env(\.(?!example$)[^/]*)?$/ },
  { rule: 'private-folder', re: /^private\// },
  { rule: 'private-denylist', re: /(^|\/)\.private-denylist$/ },
  { rule: 'private-plan', re: /^PLAN\.md$/ },
  { rule: 'personal-criteria', re: /^config\/criteria\.json$/ },
  { rule: 'personal-application', re: /^config\/application\// },
  { rule: 'key-or-certificate', re: /\.(pem|key|p12|pfx)$/i },
  { rule: 'database-dump', re: /(\.(dump|bak)|\.sql\.gz)$/i },
  { rule: 'backup-folder', re: /^(backups|exports)\// },
];

// "token" but not "maxTokens": the latter is a model setting, not a credential.
const SENSITIVE_PARAM = /password|passphrase|secret|(?<!max[-_ ]?)token(?!s)|api[-_ ]?key|authorization|chat[-_ ]?id/i;

function mask(text) {
  const value = String(text);
  return value.length <= 6 ? '***' : `${value.slice(0, 4)}***(${value.length} chars)`;
}

function lineOf(content, index) {
  let line = 1;
  for (let i = 0; i < index; i += 1) if (content.charCodeAt(i) === 10) line += 1;
  return line;
}

export function parseDenylist(text) {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('#'));
}

/** Files that must never be committed, judged by path alone. */
export function checkPath(path) {
  const normalized = path.replaceAll('\\', '/');
  return FORBIDDEN_PATHS.filter(({ re }) => re.test(normalized)).map(({ rule }) => ({
    path,
    line: 0,
    rule,
    excerpt: 'file must not be committed',
  }));
}

/** Secrets and personal data inside a text file. */
export function checkContent(path, content, { denylist = [] } = {}) {
  if (content.includes('\u0000')) return []; // binary
  const findings = [];

  for (const { rule, re, allow } of CONTENT_RULES) {
    for (const match of content.matchAll(re)) {
      if (allow?.(match)) continue;
      findings.push({ path, line: lineOf(content, match.index), rule, excerpt: mask(match[0]) });
    }
  }

  const lower = content.toLowerCase();
  for (const term of denylist) {
    const needle = term.toLowerCase();
    let index = lower.indexOf(needle);
    while (index !== -1) {
      findings.push({ path, line: lineOf(content, index), rule: 'denylist-term', excerpt: mask(term) });
      index = lower.indexOf(needle, index + needle.length);
    }
  }

  return findings;
}

function isLiteral(value) {
  if (typeof value === 'number') return true;
  // n8n expressions start with "=": those reference data, they are not the data.
  return typeof value === 'string' && value.trim() !== '' && !value.trim().startsWith('=');
}

function walkParameters(value, visit, key = '') {
  if (Array.isArray(value)) {
    value.forEach((item) => walkParameters(item, visit, key));
  } else if (value && typeof value === 'object') {
    visit(value);
    for (const [childKey, child] of Object.entries(value)) walkParameters(child, visit, childKey);
  }
}

/** Extra checks for exported n8n workflows (workflows/*.json). */
export function checkWorkflow(path, content) {
  const finding = (rule, excerpt) => ({ path, line: 0, rule, excerpt });
  let workflow;
  try {
    workflow = JSON.parse(content);
  } catch {
    return [finding('workflow-invalid-json', 'cannot be parsed')];
  }

  const findings = [];
  // Pinned data is a copy of real node output, e.g. a real alert mail.
  if (workflow.pinData && Object.keys(workflow.pinData).length > 0) {
    findings.push(finding('workflow-pinned-data', `pinData for ${Object.keys(workflow.pinData).length} node(s)`));
  }
  if (workflow.staticData && Object.keys(workflow.staticData).length > 0) {
    findings.push(finding('workflow-static-data', 'staticData is not empty'));
  }
  // The CLI export lists the owner's project, including name and e-mail.
  if (Array.isArray(workflow.shared) && workflow.shared.length > 0) {
    findings.push(finding('workflow-sharing-data', 'shared lists the local owner'));
  }
  if (workflow.meta?.instanceId) {
    findings.push(finding('workflow-instance-id', 'meta.instanceId identifies the local n8n instance'));
  }

  for (const node of workflow.nodes ?? []) {
    walkParameters(node.parameters, (object) => {
      for (const [key, value] of Object.entries(object)) {
        if (SENSITIVE_PARAM.test(key) && isLiteral(value)) {
          findings.push(finding('workflow-literal-sensitive-value', `node "${node.name}": ${key}`));
        }
      }
      // Header/query lists look like { name: "x-api-key", value: "..." }.
      if (typeof object.name === 'string' && SENSITIVE_PARAM.test(object.name) && isLiteral(object.value)) {
        findings.push(finding('workflow-literal-sensitive-value', `node "${node.name}": ${object.name}`));
      }
    });
  }
  return findings;
}

/** All checks that apply to one file. */
export function checkFile(path, content, options = {}) {
  const normalized = path.replaceAll('\\', '/');
  const findings = [...checkPath(path), ...checkContent(path, content, options)];
  if (/^workflows\/.+\.json$/.test(normalized)) findings.push(...checkWorkflow(path, content));
  return findings;
}
