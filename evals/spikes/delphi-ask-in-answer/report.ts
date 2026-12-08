// Prints the measures from the arms' records: node evals/spikes/delphi-ask-in-answer/report.ts <file.json>...
import { readFileSync } from "node:fs";
import type { CallRecord, RunRecord } from "./claude-code.ts";
import type { Hit } from "./search.ts";

const OUT = new URL("../../results/delphi-ask-in-answer/", import.meta.url).pathname;

const isConsumer = (hit: Hit): boolean =>
  hit.key === "github.com/microservices-demo/orders" &&
  /PaymentResponse\.java|OrdersController\.java/.test(hit.path);

const median = (values: readonly number[]): number => {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length === 0
    ? Number.NaN
    : sorted.length % 2 === 1
      ? (sorted[mid] ?? 0)
      : ((sorted[mid - 1] ?? 0) + (sorted[mid] ?? 0)) / 2;
};

const sum = (
  calls: readonly CallRecord[],
  key: "input" | "cacheRead" | "cacheWrite" | "output" | "costUsd",
) => calls.reduce((total, call) => total + (call.usage?.[key] ?? 0), 0);

const s = (ms: number) => (ms / 1000).toFixed(1);

for (const file of process.argv.slice(2)) {
  const records = JSON.parse(
    readFileSync(file.includes("/") ? file : `${OUT}${file}`, "utf8"),
  ) as RunRecord[];
  const first = records[0];
  if (first === undefined) continue;
  console.log(`\n## ${first.arm} · ${first.variant} · ${first.model} · ${records.length} runs`);
  const asked = records.filter(
    (record) => record.calls[0]?.outcome === "search" && (record.calls[0].queries ?? []).length > 0,
  );
  console.log(
    `asked in round 1: ${asked.length}/${records.length}; asked again after hits: ${records.filter((record) => record.calls[1]?.outcome === "search").length}`,
  );
  console.log(
    `answered: ${records.filter((record) => record.answered).length}; names the consumer: ${records.filter((record) => record.namesConsumer).length}/${records.length}`,
  );
  console.log(
    `total s: ${records.map((record) => s(record.totalMs)).join(", ")} (median ${s(median(records.map((record) => record.totalMs)))}); searches s: ${records.map((record) => s(record.searchMs)).join(", ")}`,
  );
  console.log(
    `hits given: ${records.map((record) => record.hitsGiven).join(", ")}; bytes given: ${records.map((record) => record.bytesGiven).join(", ")}`,
  );
  for (const record of records) {
    const calls = record.calls;
    console.log(
      `run ${record.run}: ${calls.map((call) => `r${call.round} ${call.effort} ${call.outcome} ${s(call.ms)} s in=${call.usage?.input} read=${call.usage?.cacheRead} write=${call.usage?.cacheWrite} out=${call.usage?.output} $${call.usage?.costUsd.toFixed(4)}${call.refusals.length > 0 ? ` refusals=${call.refusals.length}` : ""}${call.error ? ` ${call.error}` : ""}`).join(" | ")}`,
    );
    console.log(
      `   total in=${sum(calls, "input")} read=${sum(calls, "cacheRead")} write=${sum(calls, "cacheWrite")} out=${sum(calls, "output")} $${sum(calls, "costUsd").toFixed(4)}`,
    );
    for (const [index, searched] of record.searches.entries()) {
      for (const { query, all, kept, ms } of searched) {
        const rank = all.findIndex(isConsumer);
        const keptRank = kept.findIndex(isConsumer);
        console.log(
          `   ask ${index + 1} ${(ms / 1000).toFixed(1)} s ${JSON.stringify(query)}: consumer at ${rank < 0 ? "none" : rank + 1} of ${all.length}, ${keptRank < 0 ? "not given" : `given ${keptRank + 1}`}; given ${kept.map((hit) => `${hit.key.split("/").at(-1)}/${hit.path.split("/").at(-1)}:${hit.startLine}`).join(", ")}`,
        );
      }
    }
    for (const finding of calls.at(-1)?.findings ?? []) {
      console.log(
        `   - [${finding.type}/${finding.severity}] ${finding.title} — ${finding.explanation}`,
      );
    }
  }
}
