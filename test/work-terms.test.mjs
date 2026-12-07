import assert from 'node:assert/strict';
import { test } from 'node:test';
import { weeklyOfficeDays, workSchedule } from '../src/lib/work-terms.js';

test('work schedule: part-time only when nothing offers full-time', () => {
  const s = (title, description = '') => workSchedule({ title, description });
  assert.equal(s('KI-Dozent:in in Teilzeit (20h) (m/w/d)'), 'part_time');
  assert.equal(s('Senior Prompt Engineer - Germany (Remote, Part-Time)'), 'part_time');
  assert.equal(s('AI-Editor / Creator in Voll- oder Teilzeit'), 'full_or_part');
  assert.equal(s('AI Enablement & Automation Engineer (80–100 %, f/m/d)'), 'full_time');
  assert.equal(s('Wirtschaftsinformatiker/in (Vollzeit) (m/w/d)'), 'full_time');
  assert.equal(s('AI Engineer', 'Die Stelle ist ausschließlich in Teilzeit zu besetzen.'), 'part_time');
  assert.equal(s('AI Engineer', 'Die Stelle ist in Vollzeit, auf Wunsch auch in Teilzeit möglich.'), 'full_or_part');
  assert.equal(s('AI Engineer', 'Teilzeit ist nach Absprache möglich.'), 'unknown');
  assert.equal(s('AI Engineer'), 'unknown');
});

test('weekly office days: explicit fixed days count, occasional or optional ones do not', () => {
  const hit = [
    'Hybrid: two days a week in the office.',
    'We work best together, so we ask for 3 days a week in the office.',
    'Employees are expected to be on-site 3 days per week (Monday, Tuesday, and Thursday).',
    'Berlin-based, minimum 3 days a week in-office, up to 2 days optional home office.',
    'Büroregelung: 3-4 Tage die Woche im Büro, 1-2 Tage remote.',
    'Wir erwarten einen festen Bürotag pro Woche in Hannover.',
    'Zwei Tage pro Woche vor Ort in Hamburg.',
    "That's why we've adopted a hybrid approach, with teams in the office around four days a week.",
  ];
  for (const text of hit) assert.ok(weeklyOfficeDays(text), text);
  const miss = [
    '100 % remote, einmal im Monat Teamtag in Köln.',
    'Remote-first with occasional on-site meetings.',
    'Optionally you can join us 1 day a week in the office.',
    'Homeoffice möglich.',
    'Fully remote within Germany. We meet twice a year in person.',
    '',
  ];
  for (const text of miss) assert.equal(weeklyOfficeDays(text), null, text);
});
