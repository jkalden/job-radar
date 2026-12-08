// Market scope: does a posting belong to the field we observe at all?
// This is the broad filter that decides what gets stored. Whether a job
// fits personally is a different question, answered later by rules and model.
//
// Config (config/scope.json):
//   title_keywords          a hit in the title is enough ("ki", "ai": too
//                           common in running text to count there)
//   text_keywords           a hit in title, tags or description is enough
//   exclude_title_keywords  a hit in the title removes the posting again
//                           (e.g. industrial automation: "sps", "plc")
//   industrial_text_keywords, automation_only_keywords
//                           a posting matched only by automation words whose
//                           text names PLC/SPS, plant or electrical engineering
//                           is industrial automation, not our field
import { createMatcher } from './keywords.js';

/** The jobs inside the scope, each with the keywords that put it there (`scope_keywords`). */
export function keepInScope(jobs, inScope) {
  return jobs.flatMap((job) => {
    const { in_scope: isInScope, matched } = inScope(job);
    return isInScope ? [{ ...job, scope_keywords: matched }] : [];
  });
}

/** Returns a function job -> { in_scope, matched }. */
export function createScopeFilter(scope) {
  const inTitle = createMatcher(scope?.title_keywords);
  const inText = createMatcher(scope?.text_keywords);
  const excluded = createMatcher(scope?.exclude_title_keywords);
  const industrial = createMatcher(scope?.industrial_text_keywords);
  const automationOnly = new Set(scope?.automation_only_keywords ?? []);

  return (job) => {
    const title = job.title ?? '';
    const text = [title, (job.tags ?? []).join(' '), job.description ?? ''].join(' ');
    const matched = [...new Set([...inTitle(title), ...inText(text)])];
    const onlyAutomation = matched.every((keyword) => automationOnly.has(keyword));
    const plant = onlyAutomation && industrial(text).length > 0;
    return { in_scope: matched.length > 0 && excluded(title).length === 0 && !plant, matched };
  };
}
