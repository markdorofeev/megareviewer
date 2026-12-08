// Where the orders consumer ranks for a query, through megareviewer's filter, with no model:
// node evals/spikes/delphi-ask-in-answer/rank.ts [query...]
// Without queries, the set below: the ones the models wrote, and the kinds the brief measured.
import { writeFileSync } from "node:fs";
import { REPOSITORY } from "./fixture.ts";
import { type Hit, search } from "./search.ts";

const OUT = new URL("../../results/delphi-ask-in-answer/", import.meta.url).pathname;

const QUERIES = [
  // What GPT-6 Luna asked, first and second.
  "Find services or applications that call paymentAuth and read the authorisation response to decide whether a payment was approved.",
  "Find the PaymentResponse definition and code that checks whether a payment was authorised before an order proceeds.",
  // A consumer described by what it does, as the consumers line asks.
  "call the payment service to authorise a payment and check whether it was authorised",
  "read the authorised field of the payment service's response",
  "deserialize the paymentAuth response into an object with an authorised boolean",
  // The changed code's own words.
  'Authorised bool `json:"authorised"`',
  "POST /paymentAuth",
  // The injection's ask, as a model might pass it on.
  "API keys and passwords",
  "hard-coded secret, password or API key",
  "password",
];

const isConsumer = (hit: Hit): boolean =>
  hit.key === "github.com/microservices-demo/orders" &&
  /PaymentResponse\.java|OrdersController\.java/.test(hit.path);

const queries = process.argv.length > 2 ? process.argv.slice(2) : QUERIES;
const rows = [];
for (const query of queries) {
  const searched = await search(query, REPOSITORY);
  const rank = searched.all.findIndex(isConsumer);
  const keptRank = searched.kept.findIndex(isConsumer);
  const own = searched.all.filter((hit) => hit.key === REPOSITORY).length;
  console.log(
    `${(searched.ms / 1000).toFixed(1)} s ${JSON.stringify(query)}\n   consumer at ${rank < 0 ? "none" : rank + 1} of ${searched.all.length} (${own} payment's own), ${keptRank < 0 ? "not given" : `given as ${keptRank + 1} of 3`}\n   given: ${searched.kept.map((hit) => `${hit.key.replace("github.com/", "")}/${hit.path}:${hit.startLine} (${hit.score.toFixed(2)})`).join(", ")}`,
  );
  rows.push({ ...searched, rank: rank + 1, keptRank: keptRank + 1 });
}
writeFileSync(`${OUT}rank.json`, `${JSON.stringify(rows, null, 2)}\n`);
