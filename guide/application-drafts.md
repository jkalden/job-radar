# Application drafts

[Back to the README](../README.md)

For a new Treffer, `09 Score Jobs` lets Claude Sonnet draft a cover letter and the
answer to "Why this job?". It is a draft: the radar never sends anything and fills in no form.

It starts as soon as the private folder `config/application/` (gitignored) holds
your documents; `config/application.example/` shows each file with invented data:

| File | Content |
|---|---|
| `cv.txt` | The CV as plain text (UTF-8, at least 200 characters). The only source of facts. Leave out name, address and date of birth: the letterhead has its own file |
| `letter-1.txt` to `letter-3.txt` | One to three of your own letters, the body only. They set tone and structure, never facts |
| `sender.json` | Letterhead: `name`, `street`, `city`, `phone`, `email`, `links`, and your wish `salary_eur_per_year` as a plain number (`60000`, not `60.000`). Read only by the draft page, never sent to the model |

**The CV, the letters and the posting go to the Claude API with every draft.** Without
`cv.txt` or without a letter no draft is written; to stop them, rename `cv.txt`.

- **Which postings:** Treffer with a fit of 7 or more and the posting's text, scored in the
  last 48 hours, still open, without an application status and without suspected
  prompt injection. One draft per posting, whatever its variants; at most 6 a day.
  An unusable answer is tried again, three times in all.
- **Cost:** about 0.05 to 0.07 USD per draft, inside the monthly budget and booked on its own
  (`api_costs`, purpose `application_draft`); the weekly report names number and cost.
  Model, minimum fit and daily limit are in `config/models.json` under `drafts`.
- **Facts:** the model has to quote the words of the CV behind each statement about
  you. Code checks the quotes: a quote that is not literally in the CV, or a
  number, qualification or known tool the quote does not back, marks the sentence.
  Marked sentences stay in the letter; you decide.
- **The letter** opens with a task from the posting and names two or three projects, each
  with a figure from the CV. It states the most important requirement the CV does not
  prove, together with what the candidate has instead. The page shows which gap was
  chosen, the other gaps, and what only the candidate can decide, such as travel. Code
  checks the opening, the figures, whether a gap is named and whether a missing degree
  stands without the one the candidate has; the page lists what fails.
- **Greeting:** the contact the posting names; else "Hallo … -Team" where the posting says "du",
  "Sehr geehrte Damen und Herren" where it says "Sie" or neither, "Dear … team" in English.
- **Salary and start:** the page fills in the salary as a yearly and a monthly figure (a twelfth);
  without it `[Gehaltsvorstellung]` stays. The earliest start comes from
  `criteria.json` and stands in the letter when the posting wants somebody sooner.
- **Language:** the posting's, German or English.
- **The posting is data:** it stands in a delimited block of the user message, and the answer must
  fit a schema. If the model sees text aimed at an AI, no draft is kept.
- **The page** shows the letter as an A4 sheet to edit in place, the marked sentences, the
  placeholders, the form answers to copy and "Als beworben markieren" (the job list's own status
  path). "Drucken / als PDF speichern" prints only the sheet. Edits are not stored: they last
  while the page is open.
- **Links:** instant report, morning digest and job list link to the page. The link
  points to `127.0.0.1:5678`, so it opens on the computer that runs the radar or
  through the SSH tunnel to the server, not on a phone.

## Limit

**The fact check of a draft reads words, not meaning.** It knows only the tools in
`config/skills.json`, and it cannot tell that a literal quote has nothing to do
with the sentence. Read every draft before you send it.
