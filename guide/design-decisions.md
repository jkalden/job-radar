# Design decisions

[Back to the README](../README.md)

Six decisions that shaped the radar, each with its reason, its price and the code
that carries it.

## 1. Alert mails instead of fetching LinkedIn, StepStone and the Bundesagentur

**Decision.** No page of these three is ever requested. The radar reads only the job
alert mails they send to the user, through the Gmail API with the read-only scope and
only under one label.

**Why.** Their terms rule out automated access. The mails are sent to the user anyway.

**Price.** The LinkedIn and StepStone mails carry a title, a company and a link, but
little text. The radar therefore scores these postings by title first. For the promising
ones, Claude with web search looks for the same posting on the employer's own site. The
model only names a link; code checks that it is no job board, that robots.txt allows it
and that the page shows a posting with the same title. Alert mails are still the weakest
source: 1 of 10 reference postings on 2026-12-21.

**Code.** [alert-mails.js](../src/lib/alert-mails.js),
[posting-lookup.js](../src/lib/posting-lookup.js)

## 2. Rules before the model

**Decision.** Two filters in plain code run before any model call. The market scope
decides whether a posting belongs to the field at all; the fixed rules reject what is
clearly outside the criteria, such as a foreign location, part-time only or a stated
maximum salary below the minimum.

**Why.** Rules cost nothing, give the same answer every time and can be tested offline.
A missing statement never rejects a posting: it goes on to the model and shows up as an
open point.

**Price.** Word lists need care. "Automation" also means industrial control systems, so
the scope has its own exclusion words, and the weekly report lists what the scope
dropped.

**Code.** [scope.js](../src/lib/scope.js), [rules.js](../src/lib/rules.js),
invented test cases in [cases.json](../eval/cases.json)

## 3. A small model first, a larger one only when needed

**Decision.** Claude Haiku reads every posting that passed the rules. Claude Sonnet reads
it again only when Haiku's answer does not fit the schema, contradicts itself, reports low
confidence on a posting with enough text, or suspects a prompt injection. The models report
what the posting says. Whether that makes it a match ("Treffer"), a case to check
("Prüffall") or an exclusion ("Ausschluss") is decided in code.

**Why.** Haiku costs a twentieth of Sonnet per token (prices in
[models.json](../config/models.json)), and few answers need a second opinion: 24 of 1,247
postings in the week of 2026-12-14. Because code draws the conclusions, they are the same
for both models and can be tested without a model.

**Price.** Haiku can rate the same posting one point apart on two runs.

**Code.** [scoring.js](../src/lib/scoring.js), [classify.js](../src/lib/classify.js)

## 4. Drafts are checked against the CV, sentence by sentence

**Decision.** For a strong match, Claude Sonnet drafts a cover letter. For every statement
about the candidate the model has to quote the words of the CV that prove it. Code looks up
each quote and marks the sentence when the quote is not literally there, or when a number,
qualification or known tool is not backed. The radar never sends an application.

**Why.** The candidate signs the letter, so an invented fact has to be visible. Marked
sentences stay in the draft, because the candidate decides what to do with them.

**Price.** The check compares words and does not understand meaning. A literal quote that
has nothing to do with the sentence passes, so every draft has to be read before it is used.

**Code.** [draft.js](../src/lib/draft.js), described in
[application drafts](application-drafts.md)

## 5. robots.txt is read strictly

**Decision.** Before an employer's page joins the watchlist, the radar reads the host's
robots.txt. A site that keeps any known AI crawler out entirely is skipped, even when its
general rules would allow the page. If robots.txt cannot be read because of a timeout, a 429
or a server error, the host counts as closed.

**Why.** The postings go to a language model, so a site that says no to AI crawlers has
answered the question. An unreadable file is no permission. A 404 means there is no
robots.txt, which allows access under RFC 9309.

**Price.** Some employers are missing. The sources that were checked and left out are listed
with the reason and the date in [data sources](sources.md#checked-and-not-connected).

**Code.** [robots.js](../src/lib/robots.js)

## 6. Private data, public repository

**Decision.** Code, prompts, SQL and workflows are public. Real postings, mails, the goldset,
the criteria, the CV and the working plan stay on the machine that runs the radar. Tests, eval
cases and the screenshots use invented data.

**Why.** Postings belong to others, and a job search is personal. The private files have
example versions, so the setup can still be followed.

**How it is enforced.** A pre-commit hook scans what is staged, and CI scans every file and the
whole history. The scan looks for secrets, mail addresses, local user paths, private files and
workflow exports with pinned data or owner details. If the secret scanner cannot run, the scan
fails, because an incomplete scan must not look like a clean one.

**Price.** The measured results cannot be recomputed from this repository. The
[measurements](measurements.md) page therefore names the command and the date for each number.

**Code.** [public-check.mjs](../scripts/lib/public-check.mjs),
[scan.mjs](../scripts/scan.mjs), [ci.yml](../.github/workflows/ci.yml)
