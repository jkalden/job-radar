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
import { createMatcher } from './keywords.js';

/** Returns a function job -> { in_scope, matched }. */
export function createScopeFilter(scope) {
  const inTitle = createMatcher(scope?.title_keywords);
  const inText = createMatcher(scope?.text_keywords);
  const excluded = createMatcher(scope?.exclude_title_keywords);

  return (job) => {
    const title = job.title ?? '';
    const text = [title, (job.tags ?? []).join(' '), job.description ?? ''].join(' ');
    const matched = [...new Set([...inTitle(title), ...inText(text)])];
    return { in_scope: matched.length > 0 && excluded(title).length === 0, matched };
  };
}
