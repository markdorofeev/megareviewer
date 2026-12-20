// Labels every human reviewer's positioned thread of the saved merge requests from what the people
// did next, never from the model, and writes them to labels.json:
// node evals/fix-check-big/reviewer-signals/label.ts
// The rules, in order (the reviewer is the thread's first author, not the MR's author, not a bot):
// - not-addressed: the reviewer wrote again after the author's push ("still", "not fixed", …); the
//   head then is the last commit at that note, the comments the ones before it.
// - addressed: resolved by the reviewer, or resolved while the reviewer approved the MR, no
//   complaint after, and GitLab says a push changed the thread's line ("changed this line in
//   version N"), or the author said it's done and the push touched the file.
// - explained: resolved the same way, the line never changed, and the author answered with an
//   argument rather than "done".
// - unknown: anything else. The head for the first three is the MR's final head, its comments up
//   to the last that isn't the reviewer's, so a "thanks, resolving" doesn't give the answer away.

import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { COMPLAINT, type LabeledThread, type Note, SavedMr } from "./schema.ts";

/** An author's reply that claims a change rather than argues. */
const DONE =
  /\b(done|fixed|updated|changed|addressed|good (catch|call|point)|thanks|applied|removed|added|renamed|moved|refactored|agreed|will do|pushed)\b/i;
const CHANGED_LINE = /changed this line in \[version \d+ of the diff\]/;

const folder = new URL("./gitlab/", import.meta.url);
const slugOf = (project: string) =>
  project
    .split("/")
    .at(-1)
    ?.replace("gitlab-vscode-extension", "vscode")
    .replace("gitlab-lsp", "lsp") ?? project;

const labeled: LabeledThread[] = [];
const counts: Record<string, number> = {};
const count = (key: string) => {
  counts[key] = (counts[key] ?? 0) + 1;
};

for (const file of readdirSync(folder)
  .filter((one) => one.endsWith(".json"))
  .sort()) {
  const mr = SavedMr.parse(JSON.parse(readFileSync(new URL(file, folder), "utf8")));
  const approvers = new Set(mr.approvedBy.nodes.map((one) => one.username));
  const commits = [...mr.commits.nodes].sort((a, b) =>
    a.committedDate.localeCompare(b.committedDate),
  );
  for (const discussion of mr.discussions) {
    const [first] = discussion.notes.nodes;
    if (first === undefined || first.system || first.position === null || first.author === null)
      continue;
    if (first.author.bot || first.author.username === mr.author.username) continue;
    if (first.position.positionType !== "text") {
      count("not on a line of text");
      continue;
    }
    count("human threads");
    const reviewer = first.author.username;
    const position = first.position;
    const side = position.newLine !== null ? "new" : "old";
    const lineThen = position.newLine ?? position.oldLine;
    const path = (side === "new" ? position.newPath : position.oldPath) ?? position.newPath;
    if (lineThen === null || path === null) continue;
    const human = discussion.notes.nodes.filter(
      (note): note is Note & { author: { username: string; bot: boolean } } =>
        !note.system && note.author !== null && !note.author.bot,
    );
    const changedLine = discussion.notes.nodes.some(
      (note) => note.system && CHANGED_LINE.test(note.body),
    );
    // GitLab moves a note's position to each new version while its line is unchanged, so a position
    // on the final head says only that the line never changed: the reviewed head is then the last
    // commit before the note, and its line is mapped back from the final head when it's prepared.
    const traced = position.diffRefs.headSha === mr.diffRefs.headSha;
    const before = commits.filter((one) => one.committedDate <= first.createdAt).at(-1);
    const reviewed = traced ? (before?.sha ?? mr.diffRefs.headSha) : position.diffRefs.headSha;
    const asComment = (note: (typeof human)[number]) => ({
      reviewer: note.author.username === reviewer,
      name: note.author.username,
      body: note.body,
    });
    const base = {
      name: `${slugOf(mr.project)}!${mr.iid}/${discussion.id.split("/").at(-1)?.slice(0, 8)}`,
      project: mr.project,
      iid: mr.iid,
      reviewer,
      path,
      side,
      lineThen,
      lineAtNow: traced,
      baseThen: traced ? mr.diffRefs.baseSha : position.diffRefs.baseSha,
      reviewed,
    } as const;

    // A complaint after the author's reply, with a commit since the review before it.
    const authorReplied = (before: string) =>
      human.some((note) => note.author.username !== reviewer && note.createdAt < before);
    const complaint = human.find(
      (note, at) =>
        at > 0 &&
        note.author.username === reviewer &&
        COMPLAINT.test(note.body) &&
        authorReplied(note.createdAt),
    );
    if (complaint !== undefined) {
      const headThen = commits.filter((one) => one.committedDate <= complaint.createdAt).at(-1);
      if (headThen !== undefined && headThen.sha !== reviewed && !traced) {
        labeled.push({
          ...base,
          baseNow: mr.diffRefs.baseSha,
          now: headThen.sha,
          comments: human.filter((note) => note.createdAt < complaint.createdAt).map(asComment),
          label: "not-addressed",
          signal: `The reviewer wrote after a push: "${complaint.body.slice(0, 160)}"`,
        });
        count("not-addressed");
      } else {
        count("complaint with no commit since the review before it");
      }
      continue;
    }
    if (mr.diffRefs.headSha === reviewed) {
      count("no push after the review");
      continue;
    }
    const lastOther = human.findLastIndex((note) => note.author.username !== reviewer);
    const comments = human.slice(0, lastOther === -1 ? 1 : lastOther + 1).map(asComment);
    const byReviewer = discussion.resolved && discussion.resolvedBy?.username === reviewer;
    const accepted = discussion.resolved && (byReviewer || approvers.has(reviewer));
    const replies = human.filter((note) => note.author.username !== reviewer);
    const now = { ...base, baseNow: mr.diffRefs.baseSha, now: mr.diffRefs.headSha, comments };
    const who = byReviewer
      ? "the reviewer resolved it"
      : `${discussion.resolvedBy?.username ?? "someone"} resolved it and the reviewer approved`;
    if (!accepted) {
      labeled.push({
        ...now,
        label: "unknown",
        signal: discussion.resolved
          ? `resolved by ${discussion.resolvedBy?.username} without the reviewer's approval`
          : "unresolved",
      });
      count("unknown");
    } else if (changedLine) {
      labeled.push({ ...now, label: "addressed", signal: `${who}, and a push changed its line` });
      count("addressed");
    } else if (replies.some((note) => DONE.test(note.body))) {
      labeled.push({
        ...now,
        label: "addressed",
        signal: `${who}; the author said it was done, and the line didn't change`,
      });
      count("addressed");
    } else if (replies.some((note) => note.body.length >= 40)) {
      labeled.push({
        ...now,
        label: "explained",
        signal: `${who} after the author's answer, and its line never changed`,
      });
      count("explained");
    } else {
      labeled.push({
        ...now,
        label: "unknown",
        signal: `${who} with no reply and no change to its line`,
      });
      count("unknown");
    }
  }
}

writeFileSync(new URL("./labels.json", import.meta.url), `${JSON.stringify(labeled, null, 1)}\n`);
console.log(counts);
const byProject = new Map<string, Record<string, number>>();
for (const one of labeled) {
  const row = byProject.get(one.project) ?? {};
  row[one.label] = (row[one.label] ?? 0) + 1;
  byProject.set(one.project, row);
}
console.log(Object.fromEntries(byProject));
