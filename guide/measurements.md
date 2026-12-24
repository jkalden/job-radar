# Measurements

[Back to the README](../README.md)

Measured against my own hand-labelled set of real postings (the goldset). The
postings, labels and full reports stay private, so these numbers cannot be
recomputed from this repository; the invented eval cases and the unit tests can.
With about 30 reference postings, one or two postings more or less are chance.

## Results

| What | Result | Measured | Source |
|---|---|---|---|
| Recall: reference postings the radar knows and would show | **16 of 33** (target 20 of 33; lowered from 24 on 2026-12-17) | 2026-12-21 | `npm run recall` |
| … of those from career pages / ATS and the Bundesagentur / alert mails | 5 of 9 / 10 of 14 / 1 of 10 | 2026-12-21 | `npm run recall` |
| … shown only as "Anzeige öffnen", not counted above | 2 | 2026-12-21 | `npm run recall` |
| Reference postings recommended although closed | 1 | 2026-12-21 | `npm run recall` |
| Open postings the agent search rated 6 or more that the radar shows as Treffer or Prüffall | 26 of 52 | 2026-12-21 | `npm run measure` |
| Precision, top 20 of the last 7 days | 2 of 4 marked postings relevant, 16 not marked yet (target 50 %) | 2026-12-21, provisional | `npm run measure` |
| Precision, all Prüffälle | 6 of 17 marked postings relevant, 41 not marked yet | 2026-12-21, provisional | `npm run measure` |
| Reported within 3 / 12 / 24 hours of the first signal, 157 postings | 22 % / 42 % / 55 %, median 22 h | 2026-12-14 to 12-20 | `npm run measure` |
| … 99 from alert mails | 2 % / 19 % / 36 %, median 46 h | 2026-12-14 to 12-20 | `npm run measure` |
| … 30 from feeds | 63 % / 63 % / 77 %, median 0.9 h | 2026-12-14 to 12-20 | `npm run measure` |
| … 28 from the agent search, counted from the import of its list | 50 % / 100 % / 100 %, median 3.2 h | 2026-12-14 to 12-20 | `npm run measure` |
| Model fit against my own rating, 33 postings rated by both | mean deviation 1.1 points, bias +0.2 | 2026-12-07 | one-off comparison with the goldset |
| Reference postings scored as Treffer or Prüffall | 17 of 20 scored; 15 of 18 without the ones used as calibration examples | 2026-12-08 | one-off run through workflows `04` and `09` |
| Model cost, 1,228 postings scored, 40 also by Sonnet, 99 web searches | 3.55 USD | 2026-12-07 to 12-14 (8 days) | cost tables in Postgres |
| Model cost, 1,247 postings scored, 24 also by Sonnet, 208 web searches | 4.71 USD: 2.12 scoring, 2.59 web search and the rest | 2026-12-14 to 12-20 | cost tables in Postgres |
| Invented cases through scope, rules and result classes | 81 of 81 as expected | 2026-12-23, and on every push | `npm run eval` |
| Unit tests | 287 passed | 2026-12-23, and on every push | `npm test` |

The instant report has been live only since 2026-12-19, so it covers two days of
the week measured for reporting speed.

Earlier recall runs, in the same order as above (career pages / ATS and the
Bundesagentur / alert mails). From December 7 to 9 one
reference posting was missing from its employer's list and did not count:

| Date | Recall | By source | Recommended although closed |
|---|---|---|---|
| 2026-12-07 | 14 of 32 | 6 / 8 / 0 | 0 |
| 2026-12-09 | 17 of 32 | 6 / 10 / 1 | 0 |
| 2026-12-15 | 17 of 33 | 6 / 10 / 1 | 0 |
| 2026-12-17 | 16 of 33 | 5 / 10 / 1 | 0 |
| 2026-12-20 | 15 of 33 | 5 / 9 / 1 | 0 |
| 2026-12-21 | 16 of 33 | 5 / 10 / 1 | 1 |

Most missing alert postings are older than the alerts themselves, so no alert
mail will ever carry them; the recall is measured again with postings published
after the alerts started.

## Market tracking

Every Monday a Telegram report sums up the previous week: new jobs and postings
per source, share of remote postings, the most requested skills and how long
postings stay online. Every number comes from a SQL view (`market_*`, see
`db/migrations/20261203100000_market_tracking.sql`); the report only formats them.

- **Weeks** count postings by the source's own publication date, so a feed that
  reaches seven days back fills a week completely whenever it is read first.
  A job posted twice (two cities, two boards) counts once in the total.
- **Skills** come from a fixed keyword dictionary (`config/skills.json`) applied
  to the title, the tags and the requirements section of each posting, not
  from a model: it costs nothing and covers every stored job. A company's
  description of itself ("our agentic platform") does not count.
- **Lifetimes** are measured only where the source says when a posting closes.
  Jobicy has a status endpoint; open postings are checked daily, for up to 60 days.
  The median uses a Kaplan–Meier estimate with late entry, because postings
  that are still open and postings that were already online before the first
  fetch would otherwise bias it. Arbeitnow gives no such signal: its list
  holds about a week of postings on ~20 pages, the radar reads the newest 2 to 6,
  and a posting missing from them has usually just moved further back.
  Job alert mails do not give one either; the report says so instead of
  guessing.
- **Reporting speed** (goal: reported within 3 hours of the first signal,
  applied within 24) comes from one SQL function, `posting_speed(week)`
  (`db/migrations/20261221100000_posting_speed.sql`), which the weekly report
  and `npm run measure` both read; `src/lib/speed.js` counts and formats.
  "Reported" is a posting's earliest notification, instant report or morning
  digest. The first signal is the same as in the instant report (function
  `first_signal`): the arrival of the alert mail, else the first fetch, the
  earliest of all variants seen in the 14 days before. It is not the
  posting's publication: alerts only tell when the mail came, a feed may list
  an older posting, and Personio gives only the creation date. Postings from
  the agent search count from the publication day its list gives (from 00:00;
  `first_signal` now in `db/migrations/20261221120000_agent_published_day.sql`),
  else from the import of the list, and are shown apart.
  "Applied" is the status "beworben" on the job list; a later status
  overwrites its time, so those postings drop out of the number.
