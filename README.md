# megareviewer

megareviewer is a code review tool for GitHub and Bitbucket Cloud pull requests. It adds an AI review and a tour of the PR, runs on your machine, and uses the Claude Code, Codex or opencode you already have.

## Try it

Needs Node 22.13 or later, and the GitHub CLI signed in or a `GITHUB_TOKEN`.

```bash
npx megareviewer https://github.com/pingdotgg/t3code/pull/174
```

The PR opens in your browser. Press **Request AI review** to get the review and the tour. Without a link, megareviewer lists the PRs waiting for your review.

## AI review

![A finding in megareviewer, under the line it is about: its title, its severity, three sentences on the bug, and buttons to ask Claude, dismiss, edit or add it to the review](docs/images/t3code-174-finding.png)

The model reads the PR and leaves findings on the lines they're about. Each finding is a draft comment: add it to your review, edit it, dismiss it, or ask the model about it. The model also compares what the PR's description says with what the code does.

The review is still yours. You write your own comments, pick the verdict, and megareviewer posts it all to the PR.

On the Preferences page you tell the model what to look for and what not to flag, for one repository or for all of them. It can also follow the repository's own guideline files, such as `REVIEW.md`.

## Tour

![The tour of a pull request in megareviewer: six step titles in a row, then the fourth step, a sentence and a finding above the lines that show it](docs/images/t3code-174-tour.png)

The tour explains the PR in a few steps, the most important first. Each step is one sentence about what the change does, with the lines that show it. You can comment on those lines as anywhere else.

Both screenshots are [pingdotgg/t3code #174](https://github.com/pingdotgg/t3code/pull/174), which adds 525 lines. A review and tour of it took 41 seconds on Claude Sonnet 5.5, and would cost about $0.63 at API prices. T3 Code has since [stopped sending the account ID](https://github.com/pingdotgg/t3code/pull/42299).

## Your subscription

megareviewer has no model of its own and no account. It uses what you already have:

| You have | It's paid by |
|---|---|
| Claude Code, signed in | Your Claude plan |
| `ANTHROPIC_API_KEY`, or a profile from `ant auth login` | Your Anthropic API account |
| Codex, signed in | Your ChatGPT plan, or your OpenAI account if Codex uses an API key |
| opencode 2.3.0 or later, with a provider connected | That provider. A local model is free |

By default it runs Claude Sonnet 5.5 on the first of these that works. The Request AI review button's menu has the other models. megareviewer runs your `claude`, `codex` or `opencode` command and never reads its sign-in.

megareviewer's evals haven't run on the models opencode adds, so they may fail more often, small local ones most of all.

## Privacy

- megareviewer is a server on `127.0.0.1`. Nothing is sent to us, and there is no telemetry.
- Until you press Request AI review, your code goes nowhere but your machine and your git host.
- An AI review sends the PR's code to the provider of the model you picked, under your own account there. Your preferences and the guideline files you switched on go with it. A local model keeps it all on your machine.
- Asking megareviewer to suggest preferences sends that provider your past review comments and what you did with earlier findings.
- Credentials stay in the server process and never reach the browser. Reviews and preferences are stored in `~/.megareviewer` (`MEGAREVIEWER_HOME` moves it).

## Code outside the PR

megareviewer also shows the code outside the PR that calls what the PR changes. It reads it from a clone on your machine: the folder it's started in, then clones it read before, then your home folder. Clones are only read, never changed. When no clone has the PR's head commit, it downloads that one commit into `~/.megareviewer/repos`, which needs git 2.32 or newer.

| Option | |
|---|---|
| `--checkout <dir>` | Read the code from this clone |
| `--no-search` | Don't look through the home folder |
| `--no-download` | Don't download the commit |
| `--port <n>` | Pick the server's port |
| `--no-open` | Don't open the browser |

## From a coding agent

A skill opens a pull request in megareviewer when you ask your agent to: the current branch's, or one whose link you give.

```bash
npx skills add markdorofeev/megareviewer
```

In Claude Code it's also a plugin:

```text
/plugin install megareviewer --marketplace markdorofeev/megareviewer
```

## Install

To have `megareviewer` as a command instead of `npx megareviewer`:

```bash
npm install -g megareviewer
```

Running it again updates it.

There is also a script. It checks your Node first, and installs into `~/.local` when npm's global folder needs root:

```bash
curl -fsSL https://raw.githubusercontent.com/markdorofeev/megareviewer/main/install.sh | sh
```

`MEGAREVIEWER_VERSION=0.2.9` before `sh` pins a version.

Where npm is blocked, the same script installs the package from its GitHub release:

```bash
curl -fsSL https://raw.githubusercontent.com/markdorofeev/megareviewer/main/install.sh | MEGAREVIEWER_SOURCE=github sh
```

It goes into `~/.local/share/megareviewer`, linked as `~/.local/bin/megareviewer`. With the GitHub CLI signed in, the script checks that the file was built by this repository's release workflow, and installs nothing if not.

## Credentials

Set them as environment variables, then restart megareviewer. `npx megareviewer doctor` checks them. Without a git host megareviewer still starts, and its Connections page says how to set each one up.

**GitHub.** The first one found is used:

| Source | Notes |
|---|---|
| `GITHUB_TOKEN` | Fine-grained token with Pull requests: read and write, Contents: read and Metadata: read. A classic token needs `repo` (or `public_repo` for public repositories only) |
| `GH_TOKEN` | Same as `GITHUB_TOKEN` |
| `gh auth token` | Used when you're signed in with the GitHub CLI |

**Bitbucket Cloud**

| Variable | Notes |
|---|---|
| `BITBUCKET_EMAIL` | Your Atlassian account email |
| `BITBUCKET_API_TOKEN` | A scoped Atlassian API token with `read:repository:bitbucket`, `read:pullrequest:bitbucket` and `write:pullrequest:bitbucket` |
| `BITBUCKET_USERNAME` + `BITBUCKET_APP_PASSWORD` | Used when the two above aren't both set: your Bitbucket username and an app password with Account: read, Repositories: read and Pull requests: write. Atlassian removed app passwords in July 2026, so they only work where Bitbucket still accepts them |
| `BITBUCKET_WORKSPACE` | Optional. The workspace whose PRs the picker lists, and where megareviewer asks Bitbucket who you are, so one with a repository you were given access to. It scans the 50 most recently updated repositories; a pasted PR URL always works. Without it, Connections shows an error unless the token also has `read:user:bitbucket` |

**Jira.** Optional: without it, ticket keys are shown but not fetched.

| Variable | Notes |
|---|---|
| `JIRA_BASE_URL` | e.g. `https://your-site.atlassian.net` |
| `JIRA_EMAIL` | Your Atlassian account email |
| `JIRA_API_TOKEN` | An Atlassian API token without scopes (scoped tokens don't work with the site URL) |

## Contributing

With pnpm installed, `pnpm install`, then `pnpm check` (types, lint, dependency rules, tests), `pnpm build` and `pnpm e2e` (end-to-end tests against the build) are what CI runs. `pnpm local` builds the package and starts it, as `npx megareviewer` would; arguments go after it, e.g. `pnpm local --checkout ~/code/repo`.

- [MISSION.md](MISSION.md): why this exists
- [DESIGN.md](DESIGN.md): how review should work
- [ARCHITECTURE.md](ARCHITECTURE.md): how it's built
- [ENGINEERING.md](ENGINEERING.md): how we write code
- [docs/plan](docs/plan/README.md): the implementation plan
- [evals](evals/README.md): measuring the model passes
