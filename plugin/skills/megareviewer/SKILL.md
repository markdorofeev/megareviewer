---
name: megareviewer
description: Open a GitHub or Bitbucket Cloud pull request in megareviewer, a local review UI that runs in the user's browser. Explicit opt-in only. Use it when the user names megareviewer, or asks for its AI review or tour of a pull request or to open one in the review UI. Do not use it for ordinary requests to review code, a diff, a branch or a pull request. Answer those yourself.
---

# megareviewer

megareviewer starts a server on 127.0.0.1 and opens a browser tab where the user reads a pull request and writes the review themself. On the page, Request AI review writes an AI review, findings on the lines they're about, and a tour of the change in a few steps, with the user's own Claude Code, Codex or opencode. Nothing comes back to you: the user publishes the review from the page.

It reviews pull requests on GitHub and Bitbucket Cloud. It doesn't review local changes that have no pull request.

## When to use this skill

It opens a browser and leaves a server running, so only when the user asked for it:

- The user names megareviewer, asks for its AI review or tour of a pull request or to open one in the review UI, or has a standing instruction to open pull requests in megareviewer.
- Not for "review this PR", "review my changes" or "find problems in this diff". Answer those in your normal way.
- When it's unclear, don't launch it.

## Steps

1. Find the pull request's link.
   - The user gave one: use it.
   - On GitHub, the current branch's pull request: `gh pr view --json url --jq .url`.
   - On Bitbucket there is no command for it. Ask the user for the link.
   - No pull request: say so. Don't push or open one unless the user asks. You can offer to start megareviewer without a link, which lists the pull requests waiting for the user.
2. Pick the command. If `command -v megareviewer` succeeds, use `megareviewer`. Otherwise use `npx megareviewer`, which needs Node 22.13 or later and the network. In a sandbox without network access, ask the user before running it.
3. From the repository's root, run it in the background, since it serves until it's stopped:

   ```bash
   megareviewer <link>
   ```

   megareviewer reads the code outside the pull request that calls what it changes from the checkout it's started in, and never changes it.
4. It prints a summary that ends with `Open http://127.0.0.1:<port>/…` and opens the browser. Tell the user it's open, and that Request AI review on the page writes the review and the tour, out of their own model usage. The button is theirs to press. Don't wait for a result.
5. Leave it running until the user says they're done, then stop it.

## When it doesn't start

`megareviewer can't start` means a credential is missing. Run `megareviewer doctor` and tell the user what it reports. Credentials are environment variables the user sets, or the GitHub CLI's sign-in. Never ask for a token's value and never put one on a command line.

## Remote sessions

The server listens on the machine you run on. When the user's browser is on another machine, add `--no-open --port <n>`, give the user the printed address, and tell them to forward that port.
