# Engineering principles

How we write megareviewer. These apply to every change, whether a human or an agent makes it.

## 1. Practice what we preach

megareviewer exists to make code easy to review, so its own code has to be easy to review:

- A change is small and does one thing. Its PR states the intent and links the ticket.
- Formatting and lint are automated (Biome) and never discussed in review.
- Once megareviewer works, every PR to it gets reviewed in megareviewer.

## 2. Domain model

The core domain is turning a PR into something a human can review fast.

### Ubiquitous language

Code, UI and docs use these names, and only these names, for these concepts. A new concept is added here first.

| Term | Meaning |
|---|---|
| Pull request | A host-agnostic PR: title, description, branch, commits, diff, head SHA |
| Hunk | One contiguous change, identified by a stable hunk ID. Risk classes and proofs are per hunk |
| Part | The lines of a hunk that change one definition, identified by a part ID. A hunk that isn't split is one part. The flows and hints are per part |
| Risk class | *mechanical*, *logic* or *contract*, from a mechanical proof or a path rule. Internal: it orders the flows and is never shown |
| Mechanical proof | Deterministic evidence that a hunk is mechanical: generated, whitespace, rename, move or formatting |
| Intent | Stated intent (description, tickets), inferred intent (code: what it does), and the mismatches between them |
| Finding | Something that looks wrong, on the lines of a hunk that show it, with a type and a severity |
| Finding type | What a finding is about: *logic*, the code does the wrong thing; *contract*, the change breaks or exposes something outside the PR; *architecture*, it's built in the wrong place or way for the code the PR shows; *convention*, it goes against a rule of the repository's, one a guideline file states or the code the PR shows keeps |
| Point | What the model asks the reviewer to look at: a finding, or an intent mismatch no finding names, with the hunk and lines it rests on |
| Clarification | A question the reviewer asks Claude about a point, and Claude's answer. A point's clarifications, in order, are its conversation: a follow-up carries the point's earlier ones and never another point's. Never published |
| Point state | What the reviewer did with a point: *open* (nothing, which means fine), *raised* or *dismissed* |
| Verdict | What the published review says: approve, request changes or comment. The reviewer picks it |
| Flow | An entry point a user or caller reaches and the changed code it runs, callers first, found from the call graph by the code; or a supporting flow of changes no flow runs, by kind. The code's flows order and label the overview: its order and its entry points |
| Definition call | A call from one changed definition into another, within a part too. What a flow path follows |
| Flow path | Where a change is reached and the changed files it runs from there, in call order: a flow's entry points, or a file's definitions no changed code calls, with code several paths run on each. What the overview's preview forms draw |
| Stop | A changed file on a flow path, under one that calls it there unless the path starts in it; *new* when the PR adds it and *changed* otherwise. Tests, docs, generated and mechanical files are never stops |
| Tour | The page's tour of a PR: a few steps, what matters most first, which the model writes and the Tour layout shows |
| Step | A place on the page's tour: a title of a few words, one sentence of something the change makes true, and the lines that show it, in one place or two. The model writes the steps and the server checks them |
| Data flow | How data moves through a change: where it comes in, the stations it passes through in the order it moves, and where it ends up. The model writes it with the steps and the server checks it. What the Overview draws |
| Station | A place on the data flow: a role, the changed files that play it, when it runs, whether it keeps data for a later station, and what it hands the next one, with the changed files that only define what's handed on |
| Checkout | A local git clone of the PR's repository, read at the PR's head commit and never changed: the one megareviewer was pointed at, one it read before, or one found by searching the home folder |
| Copy | megareviewer's own bare repository of a PR's repository, holding only the commits it downloaded. Read as a checkout |
| Receiver | What a member is written after, `NodeClass` in `NodeClass.create()`: it decides which class's member a call can reach |
| Unchanged caller | Code outside the PR that calls a definition the PR changes, or names it as a type. Read from a checkout |
| Past change | A change the base branch took before the PR, by the commit it took it in, with its PR number and tickets when they're known |
| Line history | Why the lines a hunk removes or rewrites were written: the past change that last wrote each range, and the hunk's recent past changes, with which were fixes. Read from a checkout with the base commit's history |
| Feature flag | A switch for a feature still being measured, on this machine, off unless the reviewer turns it on |
| Code search | A search of the reviewer's other repositories that delphi-code indexes, by what code does, which the findings pass asks megareviewer for in its answer. Read-only: megareviewer never indexes |
| Search hit | Lines of a file in another repository that a code search returned, with its repository, path and lines. Evidence for a finding, never a point |
| Call site | A use, at a line and column of a part, of a definition the PR changes: where the page shows the code a call runs |
| Model provider | What runs the model passes and decides who pays: Claude Code, the Anthropic API, Codex, opencode |
| Model option | A model on a provider, which the reviewer can choose when its provider can run it, with the reason when it can't |
| Model call | One request of a model pass or of a run's guardrail call, with when it ran, how long it took, and what came of it: an answer, an answer with problems, which a retry is told or the server mended, or an error |
| Call log | What happened in one model call, in order and timed from its process's start: each request to the model with what it used, and in it what the model did, thinking, writing, calling a tool and what the tool gave back. Kept on the call, and Run details shows it |
| Effort | How much thought a model call is asked for: *low*, *medium* or *high*. Each pass has its own, and a run can ask another of its findings pass |
| Transcript | A model call's whole conversation as its transport saw it: what megareviewer sent, what the model thought, wrote and called, the tools' answers and what the transport said. A file beside the analysis, which Run details links |
| Analysis | All of the above for one PR at one head SHA and pipeline version |
| Publication | A review sent back to the git host. An analysis can send several, numbered from 1 |
| Draft | A comment the reviewer wrote on lines of a hunk that isn't posted yet, kept in their browser. It comes along to a new analysis of the PR, on the same lines |
| Displaced draft | A draft whose lines aren't in the new analysis's diff, since the PR's new commits changed them. Shown with the code it was on, and never posted |
| Review thread | A conversation the host keeps on lines of a file: its comments, whether it's resolved or outdated. Read live, never part of an analysis |
| Last review | The newest review the reviewer submitted on a PR, from megareviewer or on the host, and the PR's head commit when they did. On Bitbucket, which keeps no commit on a review, the head the PR's activity says it had then |
| Delta | What a PR changed since the last review: each hunk of the analysis *seen*, the same lines the reviewer saw then, *changed* or *new*, and the last review's hunks that are *gone*. A changed hunk is read against the lines the reviewer saw. What Since your review shows |
| Fix check | Whether the commits since the last review addressed a review thread the reviewer started before it: what the code shows, its lines touched and a test that calls them, and Claude's verdict, *addressed*, *partly*, *not addressed*, *explained* or *unclear*, with the lines it rests on. Evidence for the reviewer, never a resolution |
| PR state | Where a PR is on its host: *open*, *draft*, *merged* or *closed* |
| Reviewer | Someone asked to review a PR or who has, with the verdict of their latest review on the host, or none yet |
| Review status | What a PR's reviews add up to on its host: *approved*, *changes requested*, or neither |
| Check | One CI result on a commit: *passed*, *failed*, *running* or *skipped* |
| Severity | How much Claude thinks a finding matters: *minor*, *major* or *blocking*. It ranks the findings and shapes their marks, ● ▲ ■. Comments carry none |
| Suggestion | The lines a comment proposes in place of the ones it's on |
| Connection | A service megareviewer reads from, GitHub, Bitbucket, Claude or Jira, and whether it works |
| Review activity | The reviews and comments the reviewer posted from megareviewer on this machine, by day |
| Preference | A rule of the reviewer's for an AI review, one sentence: *look for* or *don't flag*, for every repository or for one, written, learned or imported, with a switch |
| Preference proposal | A preference megareviewer proposes from review signals or past comments, with the evidence it rests on. Not used until the reviewer accepts it |
| Review signal | Something the reviewer did that says what they value: a point dismissed or raised, or a line comment posted, with its text as it was |
| Guideline file | A file at a repository's root that says how its code is written or reviewed, such as `REVIEW.md`: a root of the harness. A model run reads the ones that are on, `REVIEW.md`, `AGENTS.md` and `CLAUDE.md` unless switched off, at the PR's base commit |
| Harness | The guideline files at a repository's root and the files they link, at a PR's base commit |
| Harness file | One of the harness's files, with how it was found: a root, or by an import, a link or a mention of it or of a folder it's in, and the file that names it |
| Linked file | A harness file that a guideline file reaches, straight or through other files. On unless switched off, and used only when a root that's on reaches it through files that are |
| Harness read | A file of the harness a pass opened or searched with its reader, or that a transport loaded by itself, with the lines it was given, or was refused. Kept on the pass's model call |
| Guidance | What one model run was given beside the code: the enabled preferences and the guideline files, numbered, and kept on the analysis so a point can say which one shaped it, with the check configs and build files its guardrail call read |
| Guardrail | A check that would catch a kind of problem before review, in any code: a named rule of a tool whose config megareviewer read, which the config doesn't turn on, or a kind of check and an engine the model suggests. A mark on a finding. megareviewer names it and never turns it on |
| Check config | A tool's configuration file at a repository's root, read at the PR's base commit to know which rules the repository has |

### Bounded contexts

| Context | Kind | Contains |
|---|---|---|
| Review | Core | Analysis, hunks, risk classes, intent, findings, tour, verdicts |
| Diff analysis | Supporting | Diff parsing, mechanical proofs, call-graph hints |
| Integrations | Generic | Git hosts, Jira, Claude, storage |

The core holds the rules. Integrations translate external data into domain terms and nothing more. GitHub's and Bitbucket's PR shapes never travel past their adapter.

## 3. Architecture: dependencies point inward

```
domain  ←  application  ←  adapters  ←  cli (composition root)
```

- **domain:** types and pure logic. No I/O, clock, randomness or framework. The one library it may import is Zod.
- **application:** use cases (`AnalyzePullRequest`, `RecordVerdict`, `PublishReview`) and the ports they need (`GitHost`, `TicketSource`, `AnalysisModel`, `AnalysisStore`, `CodeParser`, `Clock`, `Logger`).
- **adapters:** implementations of the ports (GitHub, Bitbucket, Jira, Claude, SQLite, tree-sitter, delphi-code), plus the HTTP API.
- **cli:** wires adapters into use cases. It is the only place that knows concrete implementations.
- **web:** talks to the server only through the HTTP API contract.

```
src/
  domain/
  application/
  adapters/{github,bitbucket,jira,model,sqlite,treesitter,git,http,transcripts,delphi}/
  cli/
contracts/   HTTP API schemas shared by server and web
web/
```

These rules are enforced by dependency-cruiser in CI, not by convention.

## 4. Boundaries

- **Each module has one public entry point** (`index.ts`). No deep imports across modules.
- **Parse at the edge.** Everything that comes from outside (host APIs, Jira, model output, HTTP requests, database rows) is parsed with Zod into domain types in the adapter. Inside, data is typed and trusted.
- **Model output is untrusted input,** the same as host data.
- **The HTTP API is a contract.** It's defined in `contracts/`, versioned, and the only coupling between web and server. It's also the seam for replacing the server (see [ARCHITECTURE.md](ARCHITECTURE.md)).

## 5. SOLID, applied

- **Single responsibility:** one reason to change per module. The GitHub adapter changes when GitHub's API changes, and for nothing else.
- **Open/closed:** adding a git host means adding an adapter. The pipeline and UI don't change.
- **Liskov substitution:** every adapter for a port passes the same contract test suite.
- **Interface segregation:** small ports shaped by what a use case needs, not one big `Integration` interface.
- **Dependency inversion:** use cases depend on ports. Only `cli` knows the adapters.

Don't over-apply it. An interface exists only at an I/O boundary or when there's a second implementation. Abstract on the third repetition, not the first.

## 6. Code

- TypeScript `strict` plus `noUncheckedIndexedAccess`. No `any`, no non-null `!`, and no `as` casts outside parsing.
- Names come from the ubiquitous language.
- Logic is pure functions. Side effects live at the edges.
- Data is immutable by default.
- Expected failures (PR not found, PR too large, missing credentials) are typed results. Exceptions are for bugs.
- Comments explain why, not what. No dead or commented-out code.
- **Fail safe toward the reviewer.** When the code is unsure, it shows the reviewer more, never less. A hunk is collapsed only with a mechanical proof. Data is never silently dropped or truncated.

### UI

- **Tokens only.** Colors, type, radius, shadows and durations come from `web/src/styles/globals.css` through Tailwind's utilities (`bg-diff-add-bg`, `text-finding`, `text-ui`). No hex, `rgb()`, palette colors such as `bg-zinc-100`, or inline colors. A color that isn't there is added to the tokens, with its pairs in `pnpm check:contrast`, not to a component.
- **One owner per hue.** Each hue means one thing, as the table in [ui-design-system.md](docs/architecture/ui-design-system.md#what-each-color-means) says: a state that isn't its owner is grey with its glyph and word.
- **Primitives from `web/src/ui`.** shadcn/ui on Base UI, owned here; a change from upstream is marked `// hunk:`. No other component library.
- **Classes with `cn()`,** from `web/src/lib/utils.ts`, and `cva` for a component with more than two variants. Tailwind generates only the classes it finds whole, so a class chosen by a value is spelled out in a map.
- **Never color alone.** A severity, verdict, status or changed line also has a glyph or a word.
- **One keymap, and few keys.** Every shortcut is in `web/src/lib/keymap.ts`, and hints come from it through `KeyHintLine`. A new one is added only when a reviewer asks for it or the action is one they repeat on every PR; a button or a click is the way to do something, and a key per button is a list nobody learns.
- **WCAG 2.2 AA** in light, dark and the color-blind diff: 4.5:1 text, 3:1 for what isn't text, a visible focus, 24 px targets.

## 7. Testing

| Level | Covers | How |
|---|---|---|
| Unit | Domain and application | Fast and pure. Fakes for ports, no mocks of our own code |
| Contract | Each adapter | Recorded real responses as fixtures. One shared suite per port that every implementation must pass |
| Integration | The pipeline end to end | Fake `GitHost` and `AnalysisModel` |
| UI | Diff view, review page | Component tests, plus a few Playwright end-to-end tests: open PR → give verdicts → publish, against a fake host |
| Evals | Quality of the model passes | A golden set of PRs, scored. Run when prompts or schemas change, not on every commit, because they cost money |

- Tests never touch the network or the real clock. Time and IDs are injected.
- Every bug fix starts with a test that fails without the fix.
- Coverage is a signal, not a goal. CI requires 90% branch coverage for `domain` and `application`. Adapters and UI are covered by contract and end-to-end tests instead of a number.
- Mechanical proofs get the strictest tests, including adversarial cases. A false "mechanical" hides code from the reviewer, which is the worst bug this product can have.

## 8. Dependencies

- Few, justified and pinned. A PR that adds a dependency says why the standard library and existing dependencies aren't enough.
- No dependencies with install scripts and no native modules (see the supply-chain trade-off in [ARCHITECTURE.md](ARCHITECTURE.md)).

## 9. Privacy

No telemetry unless the user opts in. "Your code never leaves your machine" has to stay true.

## 10. Write decisions down

A significant decision goes into DESIGN.md or ARCHITECTURE.md, or the file under `docs/design/` or `docs/architecture/` for the part it changes, with the reason and the alternatives rejected, in the same PR as the change it drives.
