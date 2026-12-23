// Code node "Application documents". Mode: Run Once for All Items.
//
// Input:  the text files of /config/application, one item each ({ fileName, data });
//         a missing folder gives an error item instead.
// Output: one item { cv, letters }, or none while the CV or every letter is
//         missing: then no draft is claimed and no model is called.
import { readDocuments } from '../lib/draft.js';

export function run() {
  const documents = readDocuments($input.all().map((item) => item.json));
  return documents ? [{ json: documents }] : [];
}
