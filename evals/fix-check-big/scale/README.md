# The fix check at scale

How the fix check does as the changes since the review grow from 1k to 10k changed lines. The report is [fix-check-scale.md](../../reports/2026-12-19/fix-check-scale.md).

The PR is honojs/hono's main branch, stacked: the PR at the last review is seven real commits, and each size adds the real commits main took after them ([sizes.ts](sizes.ts)). The eleven threads are written on real code at the last review, each labeled with why ([threads.ts](threads.ts)). A round takes the server's path: `fitFixCheckInput` and its budget, the fix check's prompt, the Claude Code transport, `checkAnswer`, and the server's order, the first call alone and then four at once.

```bash
git clone https://github.com/honojs/hono.git <clone>        # read with git only; nothing in it runs
node evals/fix-check-big/scale/probe.ts <clone> [head...]     # free: each head's input size and what the budget leaves out
node evals/fix-check-big/scale/run.ts --repo <clone> --size 1k [--model <id>] [--effort low|medium|high] [--budget <chars>] [--runs 2] --yes
node evals/fix-check-big/scale/report.ts                      # free: the report's tables, from results/
```

Without `--yes`, `run.ts` prints its estimate at API prices and stops. It refuses any run that would take the total past `--limit` (default $25), counting every file already in `results/`. Runs spend the signed-in Claude Code plan's usage.
