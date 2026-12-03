import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { createSkillTagger, skillsVersion, tagJobs } from '../src/lib/skills.js';

const config = {
  skills: [
    { name: 'n8n', keywords: ['n8n'] },
    { name: 'Python', keywords: ['python'] },
    { name: 'LLMs', keywords: ['llm', 'large language model*'] },
    { name: 'OpenAI/GPT', keywords: ['openai', 'gpt'] },
    { name: 'AI agents', keywords: ['ai agent*', 'ki-agent*'] },
    { name: 'Excel/VBA', keywords: ['excel'] },
  ],
};

test('tags title, tags and description on whole words, in dictionary order', () => {
  const tag = createSkillTagger(config);
  assert.deepEqual(
    tag({ title: 'KI-Agenten Entwickler (m/w/d)', tags: ['Python'], description: 'Workflows mit n8n und Large Language Models.' }),
    ['n8n', 'Python', 'LLMs', 'AI agents'],
  );
  assert.deepEqual(tag({ title: 'Excellent sales person', tags: [], description: 'Pythonic? no.' }), []);
  assert.deepEqual(tag({ title: 'GPT-4 prompt work', description: null }), ['OpenAI/GPT']);
});

test('only the requirements count when the description has them', () => {
  const tag = createSkillTagger(config);
  const description = [
    'Über uns',
    '',
    'Unsere agentische Plattform nutzt AI agents und OpenAI.',
    '',
    'Dein Profil',
    '',
    '- Erfahrung mit Python',
    '- n8n',
  ].join('\n');
  assert.deepEqual(tag({ title: 'Automation Engineer', tags: [], description }), ['n8n', 'Python']);
});

test('a keyword shared by two skills counts for both', () => {
  const tag = createSkillTagger({ skills: [{ name: 'A', keywords: ['rag'] }, { name: 'B', keywords: ['rag', 'x'] }] });
  assert.deepEqual(tag({ title: 'RAG pipelines' }), ['A', 'B']);
});

test('version changes with the dictionary and ignores comments', () => {
  const v = skillsVersion(config);
  assert.match(v, /^[0-9a-f]{8}$/);
  assert.equal(skillsVersion({ _comment: 'x', ...config }), v);
  assert.notEqual(skillsVersion({ skills: [...config.skills, { name: 'SQL', keywords: ['sql'] }] }), v);
});

test('tagJobs returns rows for "Save skills"', () => {
  const rows = tagJobs([{ job_id: '7', title: 'n8n Engineer', tags: [], description: '' }, null], config);
  assert.deepEqual(rows, [{ job_id: 7, skills: ['n8n'], skills_version: skillsVersion(config) }]);
});

test('rejects a broken dictionary', () => {
  assert.throws(() => createSkillTagger({}), /non-empty list/);
  assert.throws(() => createSkillTagger({ skills: [{ name: 'X', keywords: [] }] }), /no keywords/);
});

test('the committed config/skills.json is valid', () => {
  const committed = JSON.parse(readFileSync(new URL('../config/skills.json', import.meta.url), 'utf8'));
  const tag = createSkillTagger(committed);
  assert.ok(tag({ title: 'Automation Engineer', description: 'n8n, Python, REST APIs, Docker' }).includes('n8n'));
});
