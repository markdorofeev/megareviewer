// Picks the eval's threads from labels.json, the same ones on every run (a seeded shuffle), and
// writes them to threads.json: node evals/fix-check-big/reviewer-signals/select.ts [--per-project <n>]
// Each project gets every not-addressed and explained thread, up to three unknown ones, then
// addressed ones up to its share, at most four threads a merge request so the set spreads out.

import { readFileSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { z } from "zod";
import { LabeledThread } from "./schema.ts";

const { values } = parseArgs({ options: { "per-project": { type: "string", default: "15" } } });
const share = Number(values["per-project"]);

const all = z
  .array(LabeledThread)
  .parse(JSON.parse(readFileSync(new URL("./labels.json", import.meta.url), "utf8")));

/** mulberry32: a small seeded generator, so the pick is reproducible. */
const random = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const next = random(103);
const shuffled = all
  .map((one) => ({ one, key: next() }))
  .sort((a, b) => a.key - b.key)
  .map(({ one }) => one);

const picked: LabeledThread[] = [];
for (const project of [...new Set(all.map((one) => one.project))].sort()) {
  const mine = shuffled.filter((one) => one.project === project);
  const perMr = new Map<string, number>();
  const take = (one: LabeledThread) => {
    const n = perMr.get(one.iid) ?? 0;
    if (n >= 4) return false;
    perMr.set(one.iid, n + 1);
    picked.push(one);
    return true;
  };
  for (const one of mine) if (one.label === "not-addressed" || one.label === "explained") take(one);
  let unknown = 0;
  for (const one of mine) if (one.label === "unknown" && unknown < 3 && take(one)) unknown += 1;
  for (const one of mine) {
    if (picked.filter((p) => p.project === project).length >= share) break;
    if (one.label === "addressed") take(one);
  }
}

writeFileSync(new URL("./threads.json", import.meta.url), `${JSON.stringify(picked, null, 1)}\n`);
const tally: Record<string, number> = {};
for (const one of picked)
  tally[`${one.project} ${one.label}`] = (tally[`${one.project} ${one.label}`] ?? 0) + 1;
console.log(picked.length, tally);
