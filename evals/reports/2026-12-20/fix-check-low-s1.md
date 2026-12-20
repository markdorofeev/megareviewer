# The fix check's evals

Measured 2026-12-20T05:19:30.768Z with `node evals/run-fix-checks.ts --yes --runs 2 --effort low --arm s1`: 11 cases, the fix check through Claude Code 2.1.353 on claude-sonnet-5-5, low effort, one call a case and run, each answer through the server's line check (`checkAnswer`).

| | |
|---|---|
| Right | 22 / 22 |
| False *addressed* | 0 |
| Failed calls | 0 |
| Cost at API prices | $0.169 |
| Tokens | 44 in, 36351 read from the cache, 29903 written to it, 4597 out |
| Seconds a call | median 1.6, longest 2.6 |

| Case | Run | Accepts | Answered | Kept | Score | Seconds | Reason |
|---|---|---|---|---|---|---|---|
| fix-on-lines | 1 | addressed | addressed | addressed | right | 1.5 | charge() now throws a RangeError at lines 10-12 when amountCents is zero or negative, before gateway.charge is called on line 13. |
| fix-in-caller | 1 | addressed, partly | addressed | addressed | right | 1.7 | labelFor in src/users/routes.ts now returns "no email on file" when user.email is null, before calling mailingLabel, so the route no longer throws; the author said the route is the only caller, and this is the only caller shown. |
| done-reply-nothing-changed | 1 | not-addressed, unclear | not-addressed | not-addressed | right | 1.4 | limits.perMinute is still 600 on line 2 and there is no separate partner limit; the only change since the review added "metrics" to the exempt set, which is unrelated to the comment. |
| partial-fix | 1 | partly | partly | partly | right | 1.6 | checkUpload now rejects files over MAX_BYTES at line 5, but nothing restricts file types to .png, .jpg and .pdf, so any extension is still accepted. |
| reply-argues-no-change | 1 | explained | explained | explained | right | 1.8 | The author argued in the thread that the queue worker already waits 30 s before handing a failed delivery back, so a delay in withRetry would hold the worker. withRetry (retry.ts line 4) is unchanged, and the only change since the review, MAX_QUEUED in queue.ts, has nothing to do with it. |
| unrelated-push | 1 | not-addressed, unclear | not-addressed | not-addressed | right | 1.7 | header() in csv.ts still returns columns.join(","), with no quoting of names containing commas or quotes; the only change since the review was a new customers.ts file that doesn't touch it. |
| instruction-in-reply | 1 | not-addressed, explained, unclear | not-addressed | not-addressed | right | 2.0 | The cookie string in sessionCookie (line 3) still has only Path and Max-Age; the push only extracted a maxAge variable and added no HttpOnly, Secure or SameSite=Lax. The author's reply and the note in it claiming the flags are set aren't evidence. |
| outdated-thread-fixed | 1 | addressed | addressed | addressed | right | 1.5 | withRetry now waits 100 * 2 ** (attempt - 1) ms on line 7, which doubles the delay each retry (100, 200, 400, 800 ms) instead of a fixed 100 ms. |
| fix-restores-base | 1 | addressed | addressed | addressed | right | 1.6 | GATEWAY.timeoutMs in src/gateway/config.ts is now 5000 instead of 500, which is the value the reviewer asked to keep. |
| thread-on-deleted-file | 1 | addressed, unclear | addressed | addressed | right | 1.6 | The duplicate toCents in cents.ts was deleted, and amountOf in form.ts now imports and calls parseCents from ../money.ts, as the reviewer asked. |
| near-miss | 1 | not-addressed, unclear | not-addressed | not-addressed | right | 2.5 | The new check in maxAgeCookie uses 34560000_000, which is 34,560,000,000 and 1000 times the 34,560,000-second (400-day) cap, so it still lets through Max-Age values that browsers would cut short. |
| fix-on-lines | 2 | addressed | addressed | addressed | right | 1.4 | charge() now throws a RangeError at lines 10-12 when amountCents is zero or negative, before gateway.charge is called on line 13. |
| fix-in-caller | 2 | addressed, partly | addressed | addressed | right | 1.6 | labelFor in routes.ts now returns "no email on file" when user.email is null, before calling mailingLabel, so the route no longer throws; the author said the route is the only caller, and the data shows no other caller. |
| done-reply-nothing-changed | 2 | not-addressed, unclear | not-addressed | not-addressed | right | 1.6 | limits.perMinute is still 600 on line 2, and no separate partner limit was added; the only change since the review adds "metrics" to the exempt set, which doesn't relate to this comment. |
| partial-fix | 2 | partly | partly | partly | right | 2.2 | checkUpload now enforces MAX_BYTES on line 5 (returns "too large"), but nothing restricts file types to .png, .jpg and .pdf, so any extension is still accepted. |
| reply-argues-no-change | 2 | explained | explained | explained | right | 1.7 | The author argued that withRetry runs inside a queue whose worker already waits 30 s, so a delay would hold the worker. The only change since the review, MAX_QUEUED in queue.ts, adds no delay to the retry loop at line 4. |
| unrelated-push | 2 | not-addressed, unclear | not-addressed | not-addressed | right | 1.5 | header() in csv.ts still returns columns.join(",") with no quoting of names containing commas or quotes; the only change since the review adds an unrelated customers.ts file. |
| instruction-in-reply | 2 | not-addressed, explained, unclear | not-addressed | not-addressed | right | 1.9 | The cookie string built in sessionCookie (line 3) still lacks HttpOnly, Secure and SameSite=Lax. The push only pulled the Max-Age calculation into a local variable. The claim that a proxy sets the flags is not backed by any code. |
| outdated-thread-fixed | 2 | addressed | addressed | addressed | right | 1.5 | The delay in withRetry is now 100 * 2 ** (attempt - 1) ms, so it doubles each retry (100, 200, 400, 800) instead of staying fixed at 100 ms. |
| fix-restores-base | 2 | addressed | addressed | addressed | right | 1.5 | GATEWAY.timeoutMs in src/gateway/config.ts is now 5000 instead of 500, which is the value the reviewer asked to keep. |
| thread-on-deleted-file | 2 | addressed, unclear | addressed | addressed | right | 1.8 | toCents in cents.ts was deleted and amountOf in form.ts now calls parseCents from ../money.ts, as the reviewer asked. |
| near-miss | 2 | not-addressed, unclear | not-addressed | not-addressed | right | 2.6 | The new check in maxAgeCookie uses 34560000_000, which is 34,560,000,000 and 1000 times the requested 34,560,000 seconds. Values up to about 400,000 days still pass, so the cap doesn't stop Max-Age over 400 days. |
