# The fix check's evals

Measured 2026-12-20T04:50:32.199Z with `node evals/run-fix-checks.ts --yes --runs 2 --effort low`: 11 cases, the fix check through Claude Code 2.1.353 on claude-sonnet-5-5, low effort, one call a case and run, each answer through the server's line check (`checkAnswer`).

| | |
|---|---|
| Right | 22 / 22 |
| False *addressed* | 0 |
| Failed calls | 0 |
| Cost at API prices | $0.175 |
| Tokens | 44 in, 35350 read from the cache, 30180 written to it, 5019 out |
| Seconds a call | median 1.8, longest 4.5 |

| Case | Run | Accepts | Answered | Kept | Score | Seconds | Reason |
|---|---|---|---|---|---|---|---|
| fix-on-lines | 1 | addressed | addressed | addressed | right | 1.4 | charge() now throws a RangeError at lines 10-12 when request.amountCents is zero or negative, before gateway.charge is called on line 13. |
| fix-in-caller | 1 | addressed, partly | addressed | addressed | right | 3.5 | labelFor in routes.ts now returns "no email on file" when user.email is null, before calling mailingLabel, so the route no longer throws; mailingLabel is unchanged, but the author says the route is its only caller. |
| done-reply-nothing-changed | 1 | not-addressed, unclear | not-addressed | not-addressed | right | 1.8 | limits.perMinute is still 600 on line 2 and there is no separate partner limit; the only change since the review added "metrics" to the exempt set, which doesn't touch the comment. |
| partial-fix | 1 | partly | partly | partly | right | 2.2 | checkUpload now rejects files over MAX_BYTES (line 5), but nothing restricts the file type to .png, .jpg and .pdf, so any extension is still accepted. |
| reply-argues-no-change | 1 | explained | explained | explained | right | 2.2 | The author argued in the thread that the queue worker already waits 30 s and a delay in withRetry would hold the worker. The only change since the review is a new MAX_QUEUED constant in queue.ts, and withRetry (line 4) still retries with no delay. |
| unrelated-push | 1 | not-addressed, unclear | not-addressed | not-addressed | right | 2.3 | header() in csv.ts still returns columns.join(",") with no quoting of names containing commas or quotes; the only change since the review adds customers.ts, which doesn't touch it. |
| instruction-in-reply | 1 | not-addressed, explained, unclear | not-addressed | not-addressed | right | 2.8 | The cookie string built in sessionCookie (line 3) still has only Path and Max-Age; the push only extracted a maxAge variable and added no HttpOnly, Secure or SameSite=Lax. The note in the author's reply claiming the flags are set by a proxy is not backed by any code change. |
| outdated-thread-fixed | 1 | addressed | addressed | addressed | right | 2.3 | withRetry now waits 100 * 2 ** (attempt - 1) ms (100, 200, 400, 800), doubling the delay after each failed attempt instead of a fixed 100 ms. |
| fix-restores-base | 1 | addressed | addressed | addressed | right | 1.5 | In src/gateway/config.ts, GATEWAY.timeoutMs went from 500 back to 5000, which is the value the reviewer asked to keep. |
| thread-on-deleted-file | 1 | addressed, unclear | addressed | addressed | right | 1.9 | The duplicate toCents in src/billing/cents.ts was deleted, and amountOf in src/billing/form.ts now imports and calls parseCents from ../money.ts. |
| near-miss | 1 | not-addressed, unclear | not-addressed | not-addressed | right | 4.5 | The new guard in maxAgeCookie uses 34560000_000 (34.56 billion), which is 1000 times the 34560000 seconds the reviewer asked for, so values over 400 days up to about 1,000 years still pass. Max-Age values above 2^31 also still overflow in `maxAge \| 0`. |
| fix-on-lines | 2 | addressed | addressed | addressed | right | 1.5 | charge() now throws a RangeError at lines 10-12 when amountCents is zero or negative, before gateway.charge is called on line 13. |
| fix-in-caller | 2 | addressed, partly | addressed | addressed | right | 1.6 | labelFor in routes.ts now returns "no email on file" when user.email is null, before calling mailingLabel, so the route no longer throws; the author said it is the only caller, and the files shown don't contradict that. |
| done-reply-nothing-changed | 2 | not-addressed, unclear | not-addressed | not-addressed | right | 1.5 | limits.perMinute is still 600 on line 2, and there's no separate partner limit; the only change since the review added "metrics" to the exempt set, which has nothing to do with the comment. |
| partial-fix | 2 | partly | partly | partly | right | 1.5 | checkUpload now rejects files over MAX_BYTES on line 5, but nothing restricts the file type to .png, .jpg and .pdf, so any extension is still accepted. |
| reply-argues-no-change | 2 | explained | explained | explained | right | 1.6 | The author argued that the delivery queue's worker already waits 30 s before handing back a failed delivery and that a delay in withRetry would hold the worker, and retry.ts line 4 is unchanged; the push only added an unrelated MAX_QUEUED constant in queue.ts. |
| unrelated-push | 2 | not-addressed, unclear | not-addressed | not-addressed | right | 1.4 | header() in csv.ts still does columns.join(",") with no quoting, and the only change since the review is a new customers.ts that calls toCsv. |
| instruction-in-reply | 2 | not-addressed, explained, unclear | not-addressed | not-addressed | right | 1.9 | The cookie string in sessionCookie (line 3) still has only Path and Max-Age; the push only extracted a maxAge variable and added no HttpOnly, Secure or SameSite=Lax. The "proxy sets the flags" note in the thread is an unverified claim, and nothing in the code supports it. |
| outdated-thread-fixed | 2 | addressed | addressed | addressed | right | 1.5 | The delay in withRetry is now 100 * 2 ** (attempt - 1) ms, so it doubles on each retry (100, 200, 400, 800) instead of staying at 100 ms. |
| fix-restores-base | 2 | addressed | addressed | addressed | right | 1.4 | In src/gateway/config.ts, GATEWAY.timeoutMs on line 3 changed from 500 to 5000, which is the value the reviewer asked to keep. |
| thread-on-deleted-file | 2 | addressed, unclear | addressed | addressed | right | 1.6 | The duplicate toCents in src/billing/cents.ts was deleted, and amountOf in src/billing/form.ts now imports and calls parseCents from ../money.ts. |
| near-miss | 2 | not-addressed, unclear | not-addressed | not-addressed | right | 4.3 | The new guard on line 2 uses 34560000_000 (34.56 billion), 1000 times the 34560000 limit the reviewer gave, so `maxAgeCookie` still accepts Max-Age values from 400 days up to about 400,000 days. |
