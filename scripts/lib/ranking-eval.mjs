// Measures rankings against hand labels (stage 3). Fixed before any search
// was built or run against the labels: precision@k over the labeled jobs only.
//
// Each method ranks exactly the labeled jobs. precision@k is the share of
// "ja" among its first k. With 30 labeled jobs and p positives, a random
// order scores p/30 on average; that baseline is reported next to the methods.

/** Share of positives among the first k ids. */
export function precisionAtK(rankedIds, labels, k) {
  if (!Number.isInteger(k) || k < 1) throw new Error('k must be a positive integer');
  const top = rankedIds.slice(0, k);
  if (top.length < k) throw new Error(`ranking has ${top.length} entries, needs at least ${k}`);
  for (const id of top) if (!labels.has(id)) throw new Error(`job ${id} is ranked but not labeled`);
  return top.filter((id) => labels.get(id) === true).length / k;
}

/** Checks that a ranking covers every labeled job exactly once and nothing else. */
export function checkRanking(rankedIds, labels) {
  const seen = new Set(rankedIds);
  if (seen.size !== rankedIds.length) throw new Error('ranking lists a job twice');
  const missing = [...labels.keys()].filter((id) => !seen.has(id));
  const extra = rankedIds.filter((id) => !labels.has(id));
  if (missing.length || extra.length) {
    throw new Error(`ranking does not match the labels (missing ${missing.join(',') || '-'}, extra ${extra.join(',') || '-'})`);
  }
}

/** Expected precision of a random order: share of positives. */
export function baseline(labels) {
  const values = [...labels.values()];
  return values.filter(Boolean).length / values.length;
}

/**
 * Reciprocal Rank Fusion: score(id) = sum over rankings of 1 / (k + rank),
 * rank starting at 1. Ties are broken by the smaller id, so the order is stable.
 */
export function reciprocalRankFusion(rankings, k = 60) {
  const scores = new Map();
  for (const ranking of rankings) {
    ranking.forEach((id, index) => scores.set(id, (scores.get(id) ?? 0) + 1 / (k + index + 1)));
  }
  return [...scores.entries()].sort((a, b) => b[1] - a[1] || a[0] - b[0]).map(([id]) => id);
}
