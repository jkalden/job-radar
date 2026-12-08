// Code node "New mails". Mode: Run Once for All Items.
//
// Needs:  "List messages" (Gmail users.messages.list, one item per page of up
//         to 100 mails, newest first) and its input "Known mails".
// Output: one item { id } per labelled mail the radar has not read yet,
//         oldest first, for "Get message".
export function run() {
  const listed = $('List messages').all().flatMap((page) => page.json.messages ?? []).map((m) => String(m.id));
  const known = new Set($input.all().map((item) => item.json.message_id).filter(Boolean));
  return listed
    .filter((id) => !known.has(id))
    .reverse()
    .map((id) => ({ json: { id } }));
}
