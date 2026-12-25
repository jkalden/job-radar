# Data sources and attribution

[Back to the README](../README.md)

Only sources whose terms permit automated access are used; job alert mails are
read with a read-only mailbox scope. Every posting in a Telegram message names its
source and links to the listing on that source. No job data is stored in this
repository.

In daily use since 2026-12-07: Arbeitnow, Jobicy, company feeds, the job alert mails and the list
of the agent search; Himalayas since 2026-12-23.

| Source | Access | Terms followed |
|---|---|---|
| [Arbeitnow](https://www.arbeitnow.com) | Job Board API, every two hours from 07 to 21: newest 2 pages, 6 in the morning | Link back to Arbeitnow |
| [Jobicy](https://jobicy.com) | Jobs API every two hours from 07 to 21 at minute 07, its batch status endpoint once a day | Credit Jobicy with a link to the listing; at most hourly, never at minute 00 |
| Employer watchlist | Public job board interfaces (Personio XML, Greenhouse, Ashby, Recruitee, softgarden, Teamtailor RSS, d.vinci, Workable, Lever) or the career page itself, including a company's public JOIN or Breezy page (schema.org JobPosting, else the page text). Interfaces every two hours from 07 to 21, Workable and career pages once a day | robots.txt checked per host before a company joins the watchlist; sites that keep AI crawlers out are skipped, and so is a host whose robots.txt cannot be read; Lever only through its API, pages under `jobs.lever.co` are linked but never fetched (their robots.txt keeps AI crawlers out); a posting counts as closed only after two complete list fetches in a row, about a day apart, without it, never because of its detail page |
| LinkedIn, StepStone, Bundesagentur (alert mails) | Gmail API with the read-only scope `gmail.readonly`, only mails under the label `Job-Radar`; every mail is read once (ids kept in Postgres, the mailbox is never changed) | No page of LinkedIn, StepStone or the Bundesagentur is fetched; tracking links are not stored: LinkedIn postings keep the bare job link, StepStone postings link to the alert mail, Bundesagentur postings keep the job link with its reference number; StepStone's estimated salaries are never treated as the employer's figure |
| List of the agent search | A local CSV file | Job board links in it are never requested; an employer's page is read once, only where robots.txt allows it. Employers whose own job list can be read join the watchlist |
| Employer's own posting (for alert postings without text) | Claude web search names a link; only the employer's site or ATS is used, never a job board, and only where robots.txt allows it | The page must be a posting with the same title; it is fetched once |
| [ECB reference rates](https://www.ecb.europa.eu/stats/policy_and_exchange_rates/euro_reference_exchange_rates/html/index.en.html) | Daily XML, once per scoring run | Source named; used only to convert foreign salaries |
| [Himalayas](https://himalayas.app) | Search API without a key, with a short keyword list (never the whole feed), jobs open in Germany, once a day | Name and link Himalayas; keep its application link unchanged; show jobs only in apps you operate; remove jobs once they expire, so they are deleted after their expiry date and stay out of the market statistics |

## Checked and not connected

The terms, documentation and robots.txt of Himalayas, softgarden, Teamtailor, d.vinci,
Workable and Lever were read on 2026-12-23. These were checked and not connected:

| Source | Why not | Checked |
|---|---|---|
| LinkedIn, StepStone, Bundesagentur (pages) | Terms rule out automated access; only their alert mails are read | 2026-11-30 |
| Adzuna | Terms rule out aggregate analysis without written consent; the API gives excerpts only | 2026-11-30, 2026-12-22 |
| Jooble | No API terms that fit this use | 2026-12-22 |
| Careerjet | Terms do not allow storing the results | 2026-12-22 |
| JOIN (API) | Needs a token of the employer | 2026-12-23 |
| SmartRecruiters (API) | robots.txt closes the API host to all bots | 2026-12-23 |
| Workday | No documented public access to the job lists | 2026-12-22 |
| Zoho Recruit | The feed is meant for the employer only | 2026-12-22 |
| Remotive | Few postings; terms and robots.txt contradict the API's release | 2026-12-03, 2026-12-22 |
| RemoteOK, Working Nomads | Hardly any jobs open in Germany | 2026-12-22 |
| GermanTechJobs | Terms rule out automated access without written permission | 2026-12-22 |
