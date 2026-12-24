# Agent search

[Back to the README](../README.md)

A separate agent search (Claude with web search, outside this repository) finds
postings the radar does not reach. Its scheduled run (Monday, Wednesday and
Friday, done around 10:15) saves its list as
`data/private/agent-search/<YYYY-MM-DD>.csv`, or as
`data/private/agent-search_<YYYY-MM-DD>.csv` when it cannot use the folder. The
radar picks it up itself: the Windows task "Job-Radar agent pickup" runs

```sh
npm run agent:import
```

hourly at minute 50 from 06:50 to 20:50 (a start missed in sleep runs after the
wake-up). A list from 10:15 is stored at 10:50, scored in the 11:00 round and
reported at 12:00. Every list that is new or changed since its last successful
import is taken, oldest day first; `data/private/agent-search-imported.json`
holds the hash of each imported file and is written only after the import
succeeded, so an abort imports the list again, which changes nothing. Each
import writes a row in `runs` (source `agent`); a failed one shows in the
morning digest like a failed source and is tried again in the next hour.
Without a new list the call ends at once, without touching the database. The
log is `data/private/agent-pickup.log`. A single list can still be imported by
hand:

```sh
npm run agent:import -- private/agent-search/2026-12-20.csv
```

The list is a UTF-8 CSV file with a header line, inside `private/` or `data/private/`:

```csv
titel;firma;ort;url;quelle;veroeffentlicht;passung
AI Engineer (m/w/d);Musterwerk GmbH;100 % remote;https://musterwerk.example/jobs/1;Karriereseite;2026-12-19;8
```

| Column | Content |
|---|---|
| `titel`, `firma`, `url` | Required; a row without one of them is left out. Title and company as the posting writes them, the link to the posting itself, the employer's own where there is one |
| `ort`, `quelle` | Place or remote statement; where the agent found it (only for the reader) |
| `veroeffentlicht` | Optional: publication day, `2026-12-19` or `19.12.2026`. A day before the import is the posting's first signal (from 00:00, marked as approximate) for "Signal vor X h", "bewerben bis" and the reporting speed; a later list never moves it later, a day in the future is ignored. Older than 7 days: digest only, no instant report. Stored as `job_sources.published_on`; the posting's date (`posted_at`) is the earlier one of this day and the employer page's own |
| `passung` | Optional: the agent's rating from 0 to 10; a decimal comma is fine |

A cell that holds a semicolon goes in double quotes. The command needs the running
radar. It writes the comparison report (`<list>.report.md`) first, then stores:

- **Employer's link** (own site or a known applicant tracking system): the page
  is read once, over https and where robots.txt allows it, for the posting's
  text. This is an allow list: a host that is neither a known system nor carries
  the company's name is not requested. Redirects are checked the same way.
- **Any other link** (LinkedIn, StepStone, Bundesagentur, any job board): never
  requested. The posting goes on like one from an alert mail: scored by its
  title, then looked up at the employer by workflow `13`.
- **Rating 6 or more:** the result is at least "Anzeige öffnen", with the rating as
  a hint. Exclusions still win. Postings the radar first saw more than 14 days
  ago are not reported, whatever the rating.
- **Employers** whose link points to a known applicant tracking system or to their
  own site join the watchlist (origin `agent`), so the radar reads their next postings
  itself. Feed and robots.txt are checked first; an own page counts only when it
  lists the posting. Never a job board. The import names every employer it left out.
- **Known postings** are joined with the radar's own job, also under another
  wording, so nothing is reported twice. The same list again changes nothing and
  requests nothing. A posting that is closed is not reported.

The postings skip the market scope filter and stay out of the market statistics.
The next round checks and scores them; Treffer and Prüffälle come with the instant report.
