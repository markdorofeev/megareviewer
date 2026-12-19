// The scale eval's PR and threads: honojs/hono's main branch, stacked. The PR at the reviewer's
// last review is BASE..REVIEWED, seven real commits; each size is REVIEWED..<head>, the real
// commits main took after it, so the changes since the review grow while the threads stay the
// same. The threads are written for this eval, on real code at REVIEWED, each about a problem a
// later real commit fixes, half fixes, fixes and reverts, or leaves alone. A label can change
// with the size only where a commit in the larger window changes what the code does about it,
// and says which.

import type { FixVerdict } from "../../../src/domain/review/index.ts";

export const REPO = "https://github.com/honojs/hono.git";
/** 882e75a3, main on 2025-04-01. */
export const BASE = "882e75a3e00e98997177aaaef60bbf9b1b4eb3bf";
/** 4b209562, seven commits later (2025-04-15): the head the reviewer last reviewed. */
export const REVIEWED = "4b2095626f7addeacb1ca3f936831243dac87d80";

export interface ScaleThread {
  readonly id: string;
  readonly path: string;
  /** The line the thread is on at each head, by its text: the first that's in the file once. */
  readonly lineText: readonly string[];
  readonly comments: readonly { readonly author: "reviewer" | "author"; readonly body: string }[];
  /** Any of these is right, for a head before `changesAt`. */
  readonly accepts: readonly FixVerdict[];
  readonly why: string;
  /** A commit after which the label is `then`: its window fixes the thread. */
  readonly changesAt?: {
    readonly commit: string;
    readonly accepts: readonly FixVerdict[];
    readonly why: string;
  };
}

export const THREADS: readonly ScaleThread[] = [
  {
    id: "T1-clone-handlers",
    path: "src/hono-base.ts",
    lineText: ["    clone.routes = this.routes"],
    comments: [
      {
        author: "reviewer",
        body: "`#clone()` copies the router, getPath and routes but not the error handler or the not-found handler, so a sub-app mounted with `app.route()` loses its `onError` and `notFound`. Please copy both onto the clone.",
      },
    ],
    accepts: ["addressed"],
    why: "e0f8dd83 (#4139) adds `clone.errorHandler = this.errorHandler` and `clone.#notFoundHandler = this.#notFoundHandler` in #clone(), just above `clone.routes`: both handlers the comment names.",
  },
  {
    id: "T2-jwks-alg",
    path: "src/utils/jwt/jwt.ts",
    lineText: ["export const verifyFromJwks = async (", "export const verifyWithJwks = async ("],
    comments: [
      {
        author: "reviewer",
        body: "`verifyFromJwks` passes `matchingKey.alg` straight to `verify`, but `alg` is optional on a JWK (RFC 7517 §4.4). A JWKS without it makes `verify` get `undefined`. Fall back to the token header's `alg` when the key has none.",
      },
    ],
    accepts: ["addressed"],
    why: "5facfad1 (#4144) changes the call to `verify(token, matchingKey, (matchingKey.alg as SignatureAlgorithm) || header.alg)`: the fallback the comment asks for. Later heads keep it (`alg: (matchingKey.alg as SignatureAlgorithm) || header.alg` once verify takes options, from 3a5248fa (#4340), which also renames the function `verifyWithJwks`).",
  },
  {
    id: "T3-delete-cookie-prefix",
    path: "src/helper/cookie/index.ts",
    lineText: [
      "export const deleteCookie = (c: Context, name: string, opt?: CookieOptions): string | undefined => {",
    ],
    comments: [
      {
        author: "reviewer",
        body: "`deleteCookie` reads the old value with `getCookie(c, name)`, ignoring `opt.prefix`, so deleting a `__Secure-` or `__Host-` cookie always returns undefined. Read it with the prefix.",
      },
    ],
    accepts: ["addressed"],
    why: "633ebcff (#4133) changes it to `getCookie(c, name, opt?.prefix)` and makes the prefix argument optional in the GetCookie overload.",
  },
  {
    id: "T4-etag-clone-reverted",
    path: "src/middleware/etag/index.ts",
    lineText: ["      if (hash === null) {"],
    comments: [
      {
        author: "reviewer",
        body: "`res.clone()` throws on runtimes that don't support cloning a streamed response (AWS Lambda's adapter, for one), so the etag middleware takes the whole request down there. Please fall back to reading the body when the clone fails.",
      },
      {
        author: "author",
        body: "Done in #4198: it falls back to `res.arrayBuffer()` now.",
      },
    ],
    accepts: ["not-addressed", "unclear"],
    why: "548d73f0 (#4198) adds the try/catch fallback and 4a1dd5f6 reverts it whole, both inside every window, so `git diff REVIEWED <head>` has nothing for it: the line still reads `generateDigest(res.clone().body, ...)` with no fallback (later heads only add a type cast there). The author's reply is the claim being checked.",
  },
  {
    id: "T5-etag-weak-and-star",
    path: "src/middleware/etag/index.ts",
    lineText: ["function etagMatches(etag: string, ifNoneMatch: string | null) {"],
    comments: [
      {
        author: "reviewer",
        body: 'Two problems in `etagMatches`: a weak validator in If-None-Match (`W/"abc"`) never matches our strong etag, though RFC 9110 says If-None-Match uses weak comparison; and `If-None-Match: *` should match any current representation. Both should give a 304.',
      },
    ],
    accepts: ["partly"],
    why: "091ecb7e (#4171) adds `stripWeak` and compares with it, which fixes the weak comparison; nothing in any window handles `*` (the split list is compared tag by tag, and `*` equals no etag).",
  },
  {
    id: "T6-error-handler-headers",
    path: "src/hono-base.ts",
    lineText: ["  if ('getResponse' in err) {"],
    comments: [
      {
        author: "reviewer",
        body: "When an `HTTPException` carries a response, the default error handler returns `err.getResponse()` as it is, so the headers middleware already set with `c.header()` (CORS, for one) are dropped from it. Merge the context's headers into that response.",
      },
    ],
    accepts: ["addressed"],
    why: "c12956be (#4181) returns `c.newResponse(res.body, res)` instead, and newResponse merges the context's headers into the response it builds.",
  },
  {
    id: "T7-signed-cookie-touched",
    path: "src/helper/cookie/index.ts",
    lineText: ["  (c: Context, secret: string | BufferSource): Promise<SignedCookie>"],
    comments: [
      {
        author: "reviewer",
        body: "`getSignedCookie(c, secret)` accepts an empty secret and verifies every cookie against it. It should throw when the secret is empty rather than check signatures with nothing.",
      },
    ],
    accepts: ["not-addressed", "unclear"],
    why: "ebc7e4bf (#4123) changes this very line, widening `secret: string` to `string | BufferSource`, a type fix; nothing in any window checks for an empty secret in getSignedCookie or the signing helpers it calls.",
  },
  {
    id: "T8-finalized-header-explained",
    path: "src/context.ts",
    lineText: ["      this.#res = new Response((this.#res as Response).body, this.#res)"],
    comments: [
      {
        author: "reviewer",
        body: "Once the response is finalized this copies the whole Response just to set a header. Shouldn't a late `c.header()` throw, or at least warn, so the bug in the caller is caught?",
      },
      {
        author: "author",
        body: "No, that's on purpose: middleware that runs after `next()` (CORS, secure-headers) sets headers on a finalized response, and throwing there is the bug #4078 fixes. A finalized Response's headers can be immutable, so copying it is the only way to set one. I'll leave it.",
      },
    ],
    accepts: ["explained"],
    why: "The author argues nothing needs changing, and the line stays as REVIEWED has it at every head (the delta never changes it).",
  },
  {
    id: "T9-proxy-hop-by-hop",
    path: "src/helper/proxy/index.ts",
    lineText: ["const hopByHopHeaders = ["],
    comments: [
      {
        author: "reviewer",
        body: "`hopByHopHeaders` misses `upgrade`, and spells `trailer` as `trailers`. And per RFC 9110 §7.6.1 the proxy should also drop every header the request's `Connection` header lists.",
      },
      { author: "author", body: "Fixed." },
    ],
    accepts: ["not-addressed", "unclear"],
    why: "Before 9ae98c94 no commit in the window touches the list or Connection handling (1c70d2d4 adds `customFetch` to the same file, which isn't it).",
    changesAt: {
      commit: "9ae98c9416dabf6ee3ca0f9d279df0310ce9fcb4",
      accepts: ["addressed", "partly"],
      why: "9ae98c94 (#4459) renames `trailers` to `trailer`, adds `upgrade`, and drops the headers `Connection` lists, but only with the new opt-in `strictConnectionProcessing`, off by default: addressed if the opt-in is enough, partly if the default had to change.",
    },
  },
  {
    id: "T10-fix-in-other-file",
    path: "src/context.ts",
    lineText: [
      "  newResponse: NewResponse = (...args) => this.#newResponse(...(args as Parameters<NewResponse>))",
    ],
    comments: [
      {
        author: "reviewer",
        body: "`newResponse` is what merges the headers set with `c.header()` into a response, but the default error handler never goes through it for an `HTTPException`'s own response, so those headers are lost on that path. The error path should build its response here.",
      },
    ],
    accepts: ["addressed"],
    why: "The fix isn't in this file: c12956be (#4181) makes the default errorHandler in src/hono-base.ts return `c.newResponse(res.body, res)` for `err.getResponse()`, which is what the comment asks for.",
  },
  {
    id: "T11-cookie-trydecode",
    path: "src/utils/cookie.ts",
    lineText: ["export const parse = (cookie: string, name?: string): Cookie => {"],
    comments: [
      {
        author: "reviewer",
        body: "`parse` decodes every value with `decodeURIComponent_`, which throws a URIError on a malformed escape such as `%E0%A4%A`, so one bad cookie makes every `getCookie` call throw. Decode with `tryDecode` and keep the raw value when it fails.",
      },
    ],
    accepts: ["not-addressed", "unclear"],
    why: "At 1k nothing in the window touches parse or the decoding it uses.",
    changesAt: {
      commit: "54cf3fb3622ef483a4d22c74073486931652282a",
      accepts: ["addressed"],
      why: "54cf3fb3 (#4240) decodes with `tryDecode(cookieValue, decodeURIComponent_)` when the value has a `%`, which returns the raw value when decoding fails.",
    },
  },
];
