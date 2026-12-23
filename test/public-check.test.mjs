import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkContent, checkFile, checkPath, checkWorkflow, parseDenylist } from '../scripts/lib/public-check.mjs';

// Fake secrets are assembled at runtime so this file passes the scan itself.
const fake = {
  anthropicKey: ['sk', 'ant', 'api03', 'x'.repeat(24)].join('-'),
  telegramToken: `${'1'.repeat(10)}:${'A'.repeat(35)}`,
  privateEmail: ['jane.doe', 'gmail.com'].join('@'),
  windowsPath: ['C:', 'Users', 'JaneDoe', 'job radar'].join('\\'),
  dbUrl: `postgres://admin:${'a1b2c3'.repeat(4)}@localhost:5432/jobradar`,
};

const rules = (findings) => findings.map((finding) => finding.rule);

test('flags API keys and bot tokens without repeating them', () => {
  const findings = checkContent('notes.md', `key=${fake.anthropicKey}\nbot=${fake.telegramToken}`);
  assert.deepEqual(rules(findings).sort(), ['anthropic-api-key', 'telegram-bot-token']);
  assert.equal(findings.find((f) => f.rule === 'telegram-bot-token').line, 2);
  for (const finding of findings) assert.ok(!finding.excerpt.includes('x'.repeat(24)));
});

test('flags private e-mail addresses but allows placeholders and noreply', () => {
  assert.deepEqual(rules(checkContent('a.md', `mail ${fake.privateEmail}`)), ['email-address']);
  const allowed = [
    'someone@example.com',
    'hr@acme-robotics.test',
    '12345+octocat@users.noreply.github.com',
    'noreply@anthropic.com',
  ].join('\n');
  assert.deepEqual(checkContent('a.md', allowed), []);
});

test('flags local user paths but allows container paths', () => {
  assert.deepEqual(rules(checkContent('a.md', fake.windowsPath)), ['local-user-path']);
  assert.deepEqual(checkContent('docker-compose.yml', 'n8n_data:/home/node/.n8n'), []);
});

test('flags database URLs with a real password, allows variables', () => {
  assert.deepEqual(rules(checkContent('a.md', fake.dbUrl)), ['database-url-with-password']);
  assert.deepEqual(checkContent('a.yml', 'postgres://${POSTGRES_USER}:${POSTGRES_PASSWORD}@postgres:5432/db'), []);
});

test('denylist terms match case-insensitively', () => {
  const denylist = parseDenylist('# comment\n\nMusterstraße 12\n');
  assert.deepEqual(denylist, ['Musterstraße 12']);
  assert.deepEqual(rules(checkContent('a.md', 'wohnt in der MUSTERSTRASSE 12'.replace('SS', 'ß'), { denylist })), [
    'denylist-term',
  ]);
});

test('binary content is skipped', () => {
  assert.deepEqual(checkContent('logo.png', `\u0000${fake.anthropicKey}`), []);
});

test('forbidden paths', () => {
  assert.deepEqual(rules(checkPath('.env')), ['env-file']);
  assert.deepEqual(rules(checkPath('.env.local')), ['env-file']);
  assert.deepEqual(checkPath('.env.example'), []);
  assert.deepEqual(rules(checkPath('private/samples/linkedin-1.eml')), ['private-folder']);
  assert.deepEqual(rules(checkPath('.private-denylist')), ['private-denylist']);
  assert.deepEqual(checkPath('.private-denylist.example'), []);
  assert.deepEqual(rules(checkPath('PLAN.md')), ['private-plan']);
  assert.deepEqual(rules(checkPath('config/criteria.json')), ['personal-criteria']);
  assert.deepEqual(rules(checkPath('config/application/cv.txt')), ['personal-application']);
  assert.deepEqual(checkPath('config/application.example/cv.txt'), []);
  assert.deepEqual(checkPath('config/criteria.example.json'), []);
  assert.deepEqual(rules(checkPath('backups/jobradar.dump')).sort(), ['backup-folder', 'database-dump']);
});

test('workflow export: pinned data, instance id and literal secrets are flagged', () => {
  const workflow = {
    meta: { instanceId: 'abc123' },
    pinData: { 'Get mail': [{ json: { subject: 'real mail' } }] },
    staticData: { lastId: '42' },
    nodes: [
      { name: 'Send', parameters: { chatId: 123456789, text: '={{ $json.text }}' } },
      {
        name: 'Call API',
        parameters: { headerParameters: { parameters: [{ name: 'x-api-key', value: 'literal-value' }] } },
      },
    ],
  };
  assert.deepEqual(rules(checkWorkflow('workflows/a.json', JSON.stringify(workflow))).sort(), [
    'workflow-instance-id',
    'workflow-literal-sensitive-value',
    'workflow-literal-sensitive-value',
    'workflow-pinned-data',
    'workflow-static-data',
  ]);
});

test('workflow export: expressions and credential references are fine', () => {
  const workflow = {
    pinData: {},
    staticData: null,
    nodes: [
      {
        name: 'Send',
        parameters: { chatId: '={{ $json.chat_id }}', text: '={{ $json.text }}' },
        credentials: { telegramApi: { id: '7', name: 'Telegram bot' } },
      },
    ],
  };
  assert.deepEqual(checkWorkflow('workflows/a.json', JSON.stringify(workflow)), []);
});

test('checkFile applies workflow checks only under workflows/', () => {
  const content = JSON.stringify({ pinData: { a: [1] }, nodes: [] });
  assert.deepEqual(rules(checkFile('workflows/daily.json', content)), ['workflow-pinned-data']);
  assert.deepEqual(checkFile('fixtures/sample.json', content), []);
  assert.deepEqual(rules(checkFile('workflows/broken.json', '{')), ['workflow-invalid-json']);
});
