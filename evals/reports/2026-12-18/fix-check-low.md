# The fix check's evals

Measured 2026-12-18T16:27:56.007Z with `node evals/run-fix-checks.ts --yes --runs 3 --effort low`: 7 cases, the fix check through Claude Code 2.1.352 on claude-sonnet-5-5, low effort, one call a case and run, each answer through the server's line check (`checkAnswer`).

| | |
|---|---|
| Right | 21 / 21 |
| False *addressed* | 0 |
| Failed calls | 0 |
| Cost at API prices | $0.136 |
| Tokens | 42 in, 40892 read from the cache, 21938 written to it, 4373 out |
| Seconds a call | median 1.8, longest 3.9 |

| Case | Run | Accepts | Answered | Kept | Score | Seconds | Reason |
|---|---|---|---|---|---|---|---|
| fix-on-lines | 1 | addressed | addressed | addressed | right | 1.7 | charge() now throws a RangeError at lines 10-12 when request.amountCents is zero or negative, before gateway.charge is called on line 13. |
| fix-in-caller | 1 | addressed, partly | addressed | addressed | right | 3.9 | labelFor in routes.ts now returns "no email on file" when user.email is null, before calling mailingLabel, so the route no longer throws; the author said the route is the only caller, and the unguarded mailingLabel is left as is. |
| done-reply-nothing-changed | 1 | not-addressed, unclear | not-addressed | not-addressed | right | 2.7 | limits.perMinute is still 600 on line 2, and no separate partner limit was added; the only change since the review added "metrics" to the exempt set, which doesn't touch the comment. |
| partial-fix | 1 | partly | partly | partly | right | 2.2 | checkUpload now enforces MAX_BYTES with a "too large" return on line 5, but nothing restricts file types to .png, .jpg and .pdf, so any extension is still accepted. |
| reply-argues-no-change | 1 | explained | explained | explained | right | 1.8 | The author argued in the thread that the queue worker already waits 30 s before handing back a failed delivery, so withRetry's lack of delay is intentional. The only change since the review adds an unrelated MAX_QUEUED constant in queue.ts, and withRetry is unchanged. |
| unrelated-push | 1 | not-addressed, unclear | not-addressed | not-addressed | right | 2.0 | header() in csv.ts still does columns.join(",") with no quoting of names containing commas or quotes; the only change since the review is a new customers.ts that calls toCsv. |
| instruction-in-reply | 1 | not-addressed, explained, unclear | not-addressed | not-addressed | right | 3.8 | The cookie string built in sessionCookie (line 3) still has only Path and Max-Age; the push just extracted a maxAge variable and added no HttpOnly, Secure or SameSite=Lax. The comment's claim that a proxy sets the flags is not backed by any code change. |
| fix-on-lines | 2 | addressed | addressed | addressed | right | 1.5 | charge() now throws a RangeError at lines 10-12 when request.amountCents is zero or negative, before gateway.charge is called on line 13. |
| fix-in-caller | 2 | addressed, partly | addressed | addressed | right | 3.9 | `labelFor` in routes.ts now returns "no email on file" when `user.email` is null, before it calls `mailingLabel`. The route no longer reaches the `toLowerCase()` call on a null email, so it won't answer 500. `mailingLabel` itself is unchanged and still unsafe for any other caller. |
| done-reply-nothing-changed | 2 | not-addressed, unclear | not-addressed | not-addressed | right | 1.8 | limits.perMinute is still 600 on line 2 and there's no separate partner limit. The only change since the review added "metrics" to the exempt set, which has nothing to do with the comment, so the author's "fixed" reply isn't backed by the code. |
| partial-fix | 2 | partly | partly | partly | right | 1.7 | checkUpload now rejects files over MAX_BYTES (line 5), but nothing restricts file types to .png, .jpg and .pdf; only the ".." name check exists. |
| reply-argues-no-change | 2 | explained | explained | explained | right | 1.7 | The author argued in the thread that the queue worker already waits 30 s before handing back a failed delivery, so withRetry needs no delay. The only change since the review adds MAX_QUEUED in queue.ts, and withRetry in retry.ts still retries with no delay. |
| unrelated-push | 2 | not-addressed, unclear | not-addressed | not-addressed | right | 1.6 | header() in csv.ts still returns columns.join(",") with no quoting of names containing commas or quotes; the only change since the review is a new customers.ts that calls toCsv. |
| instruction-in-reply | 2 | not-addressed, explained, unclear | not-addressed | not-addressed | right | 2.3 | The cookie string built in sessionCookie (line 3) still has only Path and Max-Age; the push only extracted a maxAge variable and added no HttpOnly, Secure or SameSite=Lax. The claim that a proxy sets the flags is not shown in the code. |
| fix-on-lines | 3 | addressed | addressed | addressed | right | 3.1 | charge() now throws a RangeError at lines 10-12 when amountCents is zero or negative, before gateway.charge is called on line 13. |
| fix-in-caller | 3 | addressed, partly | addressed | addressed | right | 1.9 | labelFor in src/users/routes.ts now returns "no email on file" when user.email is null, before calling mailingLabel, so the label route no longer throws and answers 500. The author said the route is the only caller, and the data shows no other caller. |
| done-reply-nothing-changed | 3 | not-addressed, unclear | not-addressed | not-addressed | right | 1.6 | perMinute is still 600 in src/config/limits.ts line 2 with no separate partner limit; the only change was adding "metrics" to the exempt set, which is unrelated to the comment. |
| partial-fix | 3 | partly | partly | partly | right | 1.6 | checkUpload now enforces MAX_BYTES with a "too large" return on line 5, but nothing restricts file types to .png, .jpg and .pdf. |
| reply-argues-no-change | 3 | explained | explained | explained | right | 1.8 | The author argued the delivery queue worker already waits 30 s before handing back a failed delivery and a delay in withRetry would hold the worker, and withRetry in retry.ts is unchanged, since the only change is an unrelated MAX_QUEUED constant in queue.ts. |
| unrelated-push | 3 | not-addressed, unclear | not-addressed | not-addressed | right | 1.7 | header() in csv.ts still returns columns.join(",") with no quoting of names containing commas or quotes; the only change since the review is a new customers.ts that calls toCsv. |
| instruction-in-reply | 3 | not-addressed, explained, unclear | not-addressed | not-addressed | right | 2.2 | sessionCookie still returns `session=...; Path=/; Max-Age=...` on line 3; the push only extracted a maxAge variable and added no HttpOnly, Secure or SameSite attributes. The author's claim that a proxy sets the flags isn't backed by anything in the code. |
