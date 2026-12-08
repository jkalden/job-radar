// Glue between the scoring functions and the n8n nodes of the sub-workflow
// "score-job":
//
//   Jobs to score -> Build Haiku request -> Call Haiku -> Check Haiku answer -> Save Haiku attempt
//     -> IF decision = next_step -> Build Sonnet request -> Call Sonnet -> Check Sonnet answer -> Save Sonnet attempt
//
// The item that travels along is { job, attempts, step, request_body } before
// a call and { job, attempts, decision, next_step, record } after it.
import { classify } from './classify.js';
import { buildRequest, decide, isThinPosting, readResponse } from './scoring.js';

/** Item for the HTTP Request node. The first step gets the row of "Jobs to score". */
export function buildStepItem(input, step, config) {
  const job = input.job ?? input;
  const attempts = input.attempts ?? [];
  return { job, attempts, step, request_body: buildRequest(job, step, config) };
}

function attemptRecord(attempt) {
  return {
    step: attempt.step,
    model: attempt.model,
    status: attempt.status,
    stop_reason: attempt.stop_reason,
    problems: attempt.problems,
    input_tokens: attempt.usage?.input_tokens ?? null,
    output_tokens: attempt.usage?.output_tokens ?? null,
    cost_usd: attempt.cost_usd,
    evaluation: attempt.evaluation,
    raw_text: attempt.raw_text,
  };
}

/**
 * @param request   the item that "Build ... request" sent out
 * @param response  what the HTTP Request node returned for it
 * @returns the item after the call; `record` is the payload for record_scoring()
 */
export function checkStepItem(request, response, config) {
  const prices = config.models?.prices_usd_per_mtok;
  const attempt = { step: request.step, ...readResponse(response, { model: request.request_body?.model, prices }) };
  const attempts = [...request.attempts, attempt];
  const decision = decide(attempts, {
    ...config,
    previousApiErrors: Number(request.job.previous_api_errors ?? 0),
    thin: isThinPosting(request.job),
  });

  let final = null;
  if (decision.action === 'final') {
    // config.rates: ECB exchange rates of the day; without them a foreign salary never excludes.
    const result = classify(decision.attempt.evaluation, request.job, config.criteria, config.rates);
    final = {
      outcome: decision.outcome,
      step: decision.attempt.step,
      model: decision.attempt.model,
      evaluation: decision.attempt.evaluation,
      doubts: decision.doubts,
      result: result.result,
      fit: result.fit,
      exclusions: result.exclusions,
      review_points: result.review_points,
      notes: result.notes,
      salary_max_eur_per_year: result.salary_eur.max ?? 0,
    };
  }

  // Raw text stays out of the item that travels on: only the record keeps it, for debugging.
  const slimAttempts = attempts.map(({ raw_text: rawText, ...rest }) => rest);
  return {
    job: request.job,
    attempts: slimAttempts,
    decision: decision.action,
    next_step: decision.step ?? null,
    record: { job_id: request.job.job_id, decision: decision.action, attempt: attemptRecord(attempt), final },
  };
}
