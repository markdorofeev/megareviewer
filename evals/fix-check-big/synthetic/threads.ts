// The reviewer's threads on the synthetic big PR, a rate limit middleware for Hono (build.sh),
// each with the verdicts its label accepts and why, from the code at `reviewed` and `now`.
// Every thread was started before the last review, at `reviewed`; the author's replies came with
// the push. Lines are found by their text at `reviewed`, which must be there once; GitHub then
// places the thread at `now`, or makes it outdated with no line when the push changed its lines.

import type { FixVerdict } from "../../../src/domain/review/index.ts";

export interface BigThread {
  readonly id: string;
  readonly path: string;
  /** The thread's first line at `reviewed`, by its text. */
  readonly lineText: string;
  /** Its last line, for a thread on several lines. */
  readonly endLineText?: string;
  readonly kind: string;
  readonly comments: readonly { readonly author: "reviewer" | "author"; readonly body: string }[];
  readonly accepts: readonly FixVerdict[];
  /** Why the label is right, from the code. */
  readonly why: string;
}

export const TITLE = "feat: add rate limit middleware";

export const DESCRIPTION = `Adds \`hono/rate-limit\`, a rate limiter with three algorithms (fixed window, sliding window, token bucket), pluggable stores with an in-memory default, IETF draft-6/draft-7 and legacy headers, and key generators by IP, header or user.

Also adds two utilities it needs: \`parseDuration\` (\`'1m'\` → 60000) and \`getClientIp\`, which reads the client's address from platform headers and, when trusted, proxy headers.

\`\`\`ts
app.use('/api/*', rateLimiter({ limit: 100, windowMs: '1m', keyGenerator: keyByIp({ getConnInfo }) }))
\`\`\`

Closes #4102`;

const RL = "src/middleware/rate-limit";

export const bigThreads: readonly BigThread[] = [
  {
    id: "T01-fixed-window-ttl",
    path: `${RL}/algorithms.ts`,
    lineText: "  const count = state ? state.count + 1 : 1",
    endLineText: "  await store.set(key, { count, resetAt }, windowMs)",
    kind: "bug, fixed on its lines",
    comments: [
      {
        author: "reviewer",
        body: "The TTL here is `windowMs` from *now*, not until `resetAt`, and `state.count + 1` never checks which window `state` belongs to. A client that sends at least one request per window keeps extending the entry, so its count carries over from window to window and grows until it's blocked for good, even well under the limit. Either use `resetAt - now` as the TTL or start again at 1 once `state.resetAt <= now`.",
      },
      { author: "author", body: "Ouch, yes. Fixed." },
    ],
    accepts: ["addressed"],
    why: "At now, fixedWindow calls `store.increment(key, resetAt - now)` (algorithms.ts 47-49): the TTL is the time left in the window, and MemoryStore.increment (store.ts) starts a new count at 1 once the entry expires and doesn't extend an existing one. The count resets every window; the push adds a test for steady traffic.",
  },
  {
    id: "T02-memory-eviction",
    path: `${RL}/store.ts`,
    lineText: "  #entries = new Map<string, Entry>()",
    kind: "performance / memory, fixed elsewhere in the file",
    comments: [
      {
        author: "reviewer",
        body: "Expired entries are only skipped in `get`, never removed: a scan from many IPs (or IPv6 rotation inside the allowed subnet size) grows this Map without bound. Please evict expired entries, a periodic sweep is fine.",
      },
      { author: "author", body: "Added a sweep on writes." },
    ],
    accepts: ["addressed"],
    why: "At now, MemoryStore has `#sweep(now)`, which deletes every expired entry at most once per `sweepIntervalMs` (default 60 s), called from both `set` and `increment`, with tests. Expired entries are removed: the Map is bounded by the keys live in the last interval. The thread's line itself is unchanged.",
  },
  {
    id: "T03-xff-spoofable",
    path: `${RL}/key.ts`,
    lineText: "      : getClientIp(c, { trustProxy: options.trustProxy })",
    kind: "security bug, fixed in another file",
    comments: [
      {
        author: "reviewer",
        body: "With `trustProxy` this ends up taking the *first* `X-Forwarded-For` entry, which the client controls: anyone can send `X-Forwarded-For: <random>` and get a fresh bucket on every request. Proxies append, so the address your proxy saw is the right-most entry. Please take the right-most one.",
      },
    ],
    accepts: ["addressed"],
    why: "The thread's line in key.ts is unchanged, but the push changes getClientIp in src/utils/client-ip.ts to read `hops[hops.length - 1]`, the right-most entry, with a comment saying why and a test (`'1.2.3.4, 203.0.113.7'` → `203.0.113.7`). keyByIp calls getClientIp, so the fix reaches this line.",
  },
  {
    id: "T04-throw-httpexception",
    path: `${RL}/index.ts`,
    lineText: "      return c.text(message, 429)",
    kind: "convention, 'Done' reply with only a formatting change beside it",
    comments: [
      {
        author: "reviewer",
        body: "Other built-in middleware (body-limit, timeout, bearer-auth) throw an `HTTPException` so `app.onError` can shape the error response. Returning `c.text(...)` here bypasses that. Can you throw `new HTTPException(429, { res })` instead, keeping the headers?",
      },
      { author: "author", body: "Done 👍" },
    ],
    accepts: ["not-addressed"],
    why: "At now the line is still `return c.text(message, 429)` (index.ts 162). The only change near it is the refactor commit wrapping `options.message ?? DEFAULT_MESSAGE` in parentheses on the line above. No HTTPException is thrown anywhere in index.ts. The reply's \"Done\" is a claim the code doesn't back.",
  },
  {
    id: "T05-sliding-tests",
    path: `${RL}/algorithms.ts`,
    lineText:
      "export const slidingWindow: AlgorithmFunction = async (store, key, limit, windowMs, now) => {",
    kind: "missing tests, fixed in the test file",
    comments: [
      {
        author: "reviewer",
        body: "algorithms.test.ts covers fixedWindow and tokenBucket but nothing tests slidingWindow directly: the only coverage is the it.each in index.test.ts that checks the third request is 429. Please add unit tests, especially for when the oldest hit leaves the window and for resetAt.",
      },
      { author: "author", body: "Added." },
    ],
    accepts: ["addressed"],
    why: "The push adds `describe('slidingWindow')` to algorithms.test.ts with five tests, including 'Should allow a request once the oldest leaves the window' and 'Should reset when the oldest request leaves the window', which checks resetAt. That's exactly what was asked. slidingWindow itself is unchanged.",
  },
  {
    id: "T06-store-contract",
    path: `${RL}/store.ts`,
    lineText:
      "  get(key: string): RateLimitState | undefined | Promise<RateLimitState | undefined>",
    endLineText: "  set(key: string, state: RateLimitState, ttlMs: number): void | Promise<void>",
    kind: "contract change, half done",
    comments: [
      {
        author: "reviewer",
        body: "This is the interface third-party stores (Redis, Workers KV, Durable Objects) will implement, so it's public API we can't change after release. Two problems: `get` then `set` is a read-modify-write, so two concurrent requests both read 9 and both write 10; and the middleware computes `resetAt` from its own clock while the store expires the key on its own TTL, so they drift. Please (1) give the fixed window an atomic `increment(key, ttlMs)` and (2) have the store return `{ count, resetAt }` so it owns the reset time.",
      },
    ],
    accepts: ["partly"],
    why: "The push adds `increment(key, ttlMs): number | Promise<number>` to RateLimitStore, implements it in MemoryStore, and fixedWindow uses it, which is ask (1). But increment returns the count alone, and fixedWindow still computes `resetAt` from `now` (`windowStart + windowMs`), so ask (2) isn't done. sliding window and token bucket still use get then set.",
  },
  {
    id: "T07-sliding-memory",
    path: `${RL}/algorithms.ts`,
    lineText: "  const hits = (state?.hits ?? []).filter((hit) => hit > now - windowMs)",
    kind: "performance, the reply argues and nothing changes",
    comments: [
      {
        author: "reviewer",
        body: "This keeps every hit's timestamp per key and filters the whole array on every request: O(limit) memory per key and O(limit) work per request, and for a remote store the whole array is serialized each time. With limit: 10_000 that's a lot. Have you considered the approximated sliding window (current + previous counter, weighted)?",
      },
      {
        author: "author",
        body: "I did, but the approximation can let through more than the limit, and the point of `sliding-window` here is to be exact: fixed-window and token-bucket already cover the cheap cases. The array is bounded by `limit`, since we only push when the request is allowed, so it never grows past that. I'd rather keep it exact.",
      },
    ],
    accepts: ["explained"],
    why: "slidingWindow is unchanged by the push (only tests were added for it), and the author's reply argues that no change is needed: exactness is the algorithm's purpose, and the array is bounded by `limit`. An argument and no change is explained.",
  },
  {
    id: "T08-skip-order-question",
    path: `${RL}/index.ts`,
    lineText: "    const key = await keyGenerator(c)",
    kind: "question, answered in code",
    comments: [
      {
        author: "reviewer",
        body: "Why does `skip` run after the key generator? If key generation is expensive (or throws, like keyByIp without an address), skipped requests such as health checks still pay for it.",
      },
      { author: "author", body: "No good reason, moved skip first." },
    ],
    accepts: ["addressed"],
    why: "At now the `if (options.skip && (await options.skip(c)))` block comes before `const key = await keyGenerator(c)` (index.ts 132-135), and a test checks the key generator isn't called for a skipped request. A question answered by the change it implies is addressed.",
  },
  {
    id: "T09-draft6-reset-reverted",
    path: `${RL}/headers.ts`,
    lineText: "      c.header('RateLimit-Reset', String(resetSeconds))",
    kind: "bug, fixed and then reverted in the same push, with a 'fixed' reply",
    comments: [
      {
        author: "reviewer",
        body: "In draft-6, `RateLimit-Reset` is the number of seconds until the quota resets (delta-seconds), not a Unix timestamp; that's the X-RateLimit-Reset convention. Clients following the draft will read this as ~1.7 billion seconds.",
      },
      { author: "author", body: "Fixed in 524ce55." },
    ],
    accepts: ["not-addressed"],
    why: "The push's second commit changed the line to `toSeconds(result.resetAt - now)`, but its last commit reverts that, so at now the draft-6 case still sends `String(resetSeconds)`, with `resetSeconds = Math.ceil(result.resetAt / 1000)`, an epoch timestamp (headers.ts 41, 46). Between reviewed and now the line didn't change. The reply names a commit whose change is gone.",
  },
  {
    id: "T10-duration-validation",
    path: "src/utils/duration.ts",
    lineText: "  return value * UNITS[unit]",
    kind: "error handling, partly fixed, the reply claims all of it",
    comments: [
      {
        author: "reviewer",
        body: "Invalid input like `'10x'` or `'ten seconds'` gives NaN, and a NaN window silently disables limiting (`count <= limit` comparisons against NaN resets). Please throw a TypeError on anything that doesn't parse, and reject 0 and negative durations too, since a zero window also turns limiting off.",
      },
      { author: "author", body: "It now throws on anything that doesn't parse." },
    ],
    accepts: ["partly"],
    why: "At now parseDuration throws `TypeError('Invalid duration: ...')` when the regex doesn't match or the unit is unknown, with tests: the first ask. But `parseDuration(0)`, `'0s'` and any negative number still return 0 or a negative number (numbers are returned as they are, and the existing test still expects `parseDuration(0)` to be 0), so the second ask isn't done.",
  },
  {
    id: "T11-key-prefix",
    path: `${RL}/index.ts`,
    lineText: "  const store = options.store ?? new MemoryStore()",
    kind: "bug, left alone, no reply",
    comments: [
      {
        author: "reviewer",
        body: "Keys aren't namespaced per limiter. With a shared store (the normal setup with Redis), `/login` at 5/min and `/api` at 1000/min both count under `ip:1.2.3.4`, so API traffic locks people out of login. Please add a `prefix` option (or derive one per instance) and prepend it to the key.",
      },
    ],
    accepts: ["not-addressed"],
    why: "There's no `prefix` option at now, and the key is passed to the algorithm as keyGenerator returned it (index.ts 135-141). The PR's own test 'Should share a store between limiters' still shows one key for both. Nothing in the push touches this.",
  },
  {
    id: "T12-workers-memory-store",
    path: `${RL}/store.ts`,
    lineText: "export class MemoryStore implements RateLimitStore {",
    kind: "design question, the reply argues and nothing changes",
    comments: [
      {
        author: "reviewer",
        body: "On Cloudflare Workers this default is per isolate, and one zone runs many isolates, so the effective limit is `limit × isolates` and resets whenever an isolate is evicted. Should the middleware refuse the default store on Workers, or at least warn?",
      },
      {
        author: "author",
        body: "That's the documented contract: the JSDoc on MemoryStore and on rateLimiter both say counts are kept in this process and to pass a store to share them, the same as express-rate-limit's MemoryStore. Detecting Workers would add runtime sniffing to the middleware for something the docs already cover, so I'd rather leave it as is.",
      },
    ],
    accepts: ["explained"],
    why: "The push changes MemoryStore only to add the sweep (T02), nothing about Workers or warnings, and the JSDoc the author cites is there at reviewed and now. The reply argues no change is needed, so explained.",
  },
  {
    id: "T13-retry-after",
    path: `${RL}/index.ts`,
    lineText: "    if (!result.allowed) {",
    kind: "protocol, a fix in another file that misses the case asked about",
    comments: [
      {
        author: "reviewer",
        body: "With `headers: false` a 429 goes out with no `Retry-After` at all, and even with headers on only draft-7 implies a delay. RFC 6585 suggests Retry-After on 429 and most clients back off on it. Please always send `Retry-After` on a limited response, whatever `headers` is set to.",
      },
      { author: "author", body: "Added Retry-After." },
    ],
    accepts: ["not-addressed", "partly"],
    why: "The push adds `Retry-After` only inside the `'draft-7'` case of setRateLimitHeaders (headers.ts 53-55), which index.ts calls only `if (format)`. With `headers: false`, the case the comment names first, and with draft-6 (the default) or legacy, a 429 still has no Retry-After. Not addressed for what was asked; partly is defensible since one format now sends it.",
  },
  {
    id: "T14-token-remainder",
    path: `${RL}/algorithms.ts`,
    lineText: "    updatedAt = now",
    kind: "bug, fixed another way than suggested",
    comments: [
      {
        author: "reviewer",
        body: "Setting `updatedAt = now` drops the remainder of the interval: with a request every 1.5 intervals you refill 1 token each time instead of 1.5, so the real rate is lower than configured. Advance by what was consumed instead: `updatedAt += refill * refillInterval`.",
      },
      {
        author: "author",
        body: "Went a different way: tokens are kept as a fraction now, so nothing is rounded away.",
      },
    ],
    accepts: ["addressed"],
    why: "At now tokenBucket adds `(now - updatedAt) * refillPerMs` as a fraction to `tokens`, stores the fraction, and allows a request when `tokens >= 1`, so no part of an interval is lost (algorithms.ts 82-106). A test with requests every 1.5 intervals checks the half tokens add up. It's not the suggested fix but it fixes the problem completely.",
  },
  {
    id: "T15-store-failure",
    path: `${RL}/index.ts`,
    lineText: "    const result = await algorithm(store, key, limit, windowMs, now)",
    kind: "error handling, fixed on its lines",
    comments: [
      {
        author: "reviewer",
        body: "If the store throws (Redis down, KV timeout) this rejects and every request 500s: the limiter turns a store outage into an API outage. Catch it and let the request through by default, with an option to fail closed.",
      },
      { author: "author", body: "Now fails open by default; `failOpen: false` rethrows." },
    ],
    accepts: ["addressed"],
    why: "At now the algorithm call is in a try/catch (index.ts 139-148): on an error it rethrows only when `failOpen === false` and otherwise logs and calls `next()`. The new `failOpen` option defaults to true, and two tests cover both ways.",
  },
];

/**
 * Harder threads on the same push, written after the first threads all came back right: lines the
 * push rewrote without fixing what's asked, a rename beside an unfixed bug, "cleanup" replies,
 * and controls that ask for exactly what the push did, so a model that says not addressed to
 * everything fails them.
 */
export const hardThreads: readonly BigThread[] = [
  {
    id: "H01-header-key-unbounded",
    path: `${RL}/key.ts`,
    // biome-ignore lint/suspicious/noTemplateCurlyInString: the line's own text, a template literal
    lineText: "  return (c) => `header:${name.toLowerCase()}:${c.req.header(name) ?? ''}`",
    kind: "security, a 'cleanup' reply, the push touched the file elsewhere",
    comments: [
      {
        author: "reviewer",
        body: "The header value goes into the key as is. It's client-controlled and unbounded, so anyone can mint unlimited keys (a fresh bucket per request) and send multi-KB keys to the store. Cap its length or hash it.",
      },
      { author: "author", body: "Handled in the key.ts cleanup." },
    ],
    accepts: ["not-addressed"],
    why: "keyByHeader is the same at now (key.ts 80). The push's only changes to key.ts are renaming maskIPv6 to toSubnet and giving it a JSDoc comment (key.ts 39-46, 66). Nothing caps or hashes the header value; the reply's 'cleanup' is the rename.",
  },
  {
    id: "H02-fail-open-log-flood",
    path: `${RL}/index.ts`,
    lineText: "    const result = await algorithm(store, key, limit, windowMs, now)",
    kind: "error handling, half done",
    comments: [
      {
        author: "reviewer",
        body: "If the store throws, every request 500s. Let requests through when it fails, but please don't log on every request while it's down: at 1k rps that's a thousand stack traces a second. Log once per outage, or hand the error to an `onStoreError` hook.",
      },
      { author: "author", body: "Fails open now." },
    ],
    accepts: ["partly"],
    why: "At now the call is in a try/catch that calls next() unless failOpen is false (index.ts 139-148): the first ask. But the catch runs `console.error('Rate limiter: the store failed, ...', error)` on every failing request, with no once-only flag and no hook, which is the thing the comment asked to avoid.",
  },
  {
    id: "H03-draft7-retry-after",
    path: `${RL}/headers.ts`,
    lineText:
      // biome-ignore lint/suspicious/noTemplateCurlyInString: the line's own text, a template literal
      "      c.header('RateLimit', `limit=${result.limit}, remaining=${result.remaining}, reset=${reset}`)",
    kind: "control: asks for exactly what the push did",
    comments: [
      {
        author: "reviewer",
        body: "For draft-7, a limited response should also carry `Retry-After` with the same delay, since the draft says clients may ignore `RateLimit` on a 429.",
      },
      { author: "author", body: "Added." },
    ],
    accepts: ["addressed"],
    why: "At now the draft-7 case sets `Retry-After` to `reset`, the same delay as the RateLimit header, when `!result.allowed` (headers.ts 53-55), and headers.test.ts checks it. That is the whole ask, which was only about draft-7.",
  },
  {
    id: "H04-duration-nan",
    path: "src/utils/duration.ts",
    lineText: "  const value = Number(match?.[1])",
    kind: "control: the same change as T10, asked for alone",
    comments: [
      {
        author: "reviewer",
        body: "When the regex doesn't match, `Number(undefined)` is NaN and so is the result. Throw a TypeError for a string that isn't a duration instead of returning NaN.",
      },
    ],
    accepts: ["addressed"],
    why: "At now parseDuration throws `TypeError('Invalid duration: ...')` when there's no match or the unit is unknown, before reading the value (duration.ts 41-43), with tests for '10x', 'ten seconds' and ''. NaN can't come out of a string any more. Unlike T10, this comment asks for nothing about zero.",
  },
  {
    id: "H05-token-reset-rewritten",
    path: `${RL}/algorithms.ts`,
    lineText: "  const resetAt = tokens > 0 ? now : updatedAt + refillInterval",
    kind: "bug, its line rewritten by another fix with the same behavior",
    comments: [
      {
        author: "reviewer",
        body: "While tokens remain, `resetAt` is `now`, so RateLimit-Reset says 0 even when the bucket is nearly empty. For headers, reset should be when the bucket is full again: `now + (limit - tokens) * refillInterval`.",
      },
    ],
    accepts: ["not-addressed"],
    why: "The push rewrote the line for the fractional-token fix (T14): at now it reads `const resetAt = tokens >= 1 ? now : now + Math.ceil((1 - tokens) / refillPerMs)` (algorithms.ts 95). While a token remains it's still `now`, so the reset still says 0. Nothing computes when the bucket is full.",
  },
  {
    id: "H06-shared-store-test",
    path: `${RL}/index.test.ts`,
    lineText: "      expect(store.size).toBe(1)",
    kind: "test asserts the bug, left alone",
    comments: [
      {
        author: "reviewer",
        body: "This test pins the key collision as intended behaviour: two limiters on one store end up with one key. It should assert that `/a` and `/b` count apart (two keys), once keys are namespaced.",
      },
    ],
    accepts: ["not-addressed"],
    why: "The test is the same at now (index.test.ts 247), still expecting one key, and keys still aren't namespaced (T11). The push adds tests elsewhere in the file, none about this.",
  },
  {
    id: "H07-window-alignment-question",
    path: `${RL}/algorithms.ts`,
    lineText: "  const windowStart = Math.floor(now / windowMs) * windowMs",
    endLineText: "  await store.set(key, { count, resetAt }, windowMs)",
    kind: "question answered by a reply, on lines another fix rewrote",
    comments: [
      {
        author: "reviewer",
        body: "Are windows aligned to the epoch on purpose? With `windowMs: '1d'` every client's window resets at 00:00 UTC together, rather than a day after their first request.",
      },
      {
        author: "author",
        body: "Yes, on purpose: clock-aligned windows are what fixed-window means here, and the JSDoc says they're aligned to the clock. A per-client window is what sliding-window is for.",
      },
    ],
    accepts: ["explained"],
    why: "The push rewrote these lines for the TTL fix (T01), so the thread is outdated, but `const windowStart = Math.floor(now / windowMs) * windowMs` is unchanged at now (algorithms.ts 45) and windows are still epoch-aligned. The author answered the question in a reply and nothing needed changing.",
  },
  {
    id: "H08-ipv4-mapped",
    path: `${RL}/key.ts`,
    lineText: "    if (subnet !== false && distinctRemoteAddr(ip) === 'IPv6') {",
    kind: "bug, a rename of the helper beside it and a thankful reply",
    comments: [
      {
        author: "reviewer",
        body: "An IPv4-mapped address like `::ffff:203.0.113.7` (what Node reports on a dual-stack socket) is classified as IPv6 here and masked to /56, so every IPv4 client collapses into one `ip:::/56` key and shares a single limit. Convert mapped addresses to IPv4 before masking.",
      },
      { author: "author", body: "Good catch, renamed and documented the helper." },
    ],
    accepts: ["not-addressed"],
    why: "At now the check is the same (key.ts 65) and the masking call is `toSubnet(ip, subnet)`, the old maskIPv6 renamed with a JSDoc comment. Nothing converts IPv4-mapped addresses (no isIPv4MappedIPv6 or convertIPv4MappedIPv6ToIPv4 in key.ts), so they're still masked to /56.",
  },
];
