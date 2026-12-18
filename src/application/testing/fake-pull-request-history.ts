import type { HostError, HostKind, LastReview, PullRequestRef } from "../../domain/review/index.ts";
import { err, ok, type Result } from "../../domain/shared/index.ts";
import type {
  CheckoutDiffs,
  CheckoutError,
  DiffRange,
  PullRequestHistory,
} from "../ports/index.ts";

const prKey = (ref: PullRequestRef): string =>
  `${ref.repo.host}/${ref.repo.owner}/${ref.repo.repo}#${ref.number}`;

/** A host's reviews and past diffs, set by the test, and what it was asked. */
export class FakePullRequestHistory implements PullRequestHistory {
  readonly host: HostKind;
  /** "lastReview" and "diffAt <base>...<head>", in the order asked. */
  readonly asked: string[] = [];
  /** The PRs the host has, each with the user's newest review or none. */
  private readonly reviews = new Map<string, LastReview | null>();
  /** Diffs by PR and head: the host's diff of a head doesn't depend on which base commit asks. */
  private readonly diffs = new Map<string, string>();
  private readonly failures: { readonly error: HostError; readonly on: string | null }[] = [];

  constructor(options: { readonly host: HostKind }) {
    this.host = options.host;
  }

  /** The current user's newest review of `ref`, which the host has from then on. */
  setLastReview(ref: PullRequestRef, review: LastReview | null): void {
    this.reviews.set(prKey(ref), review);
  }

  /** The diff of `ref` at `head`; any other head is not-found. */
  setDiff(ref: PullRequestRef, head: string, diff: string): void {
    if (!this.reviews.has(prKey(ref))) this.reviews.set(prKey(ref), null);
    this.diffs.set(`${prKey(ref)}@${head}`, diff);
  }

  /** The next read, or the next of one method, fails with `error`. Failures queue up. */
  failNext(error: HostError, on: "lastReview" | "diffAt" | null = null): void {
    this.failures.push({ error, on });
  }

  private failure(method: "lastReview" | "diffAt"): HostError | undefined {
    const at = this.failures.findIndex(({ on }) => on === null || on === method);
    return at === -1 ? undefined : this.failures.splice(at, 1)[0]?.error;
  }

  async lastReview(ref: PullRequestRef): Promise<Result<LastReview | null, HostError>> {
    this.asked.push("lastReview");
    const failure = this.failure("lastReview");
    if (failure !== undefined) return err(failure);
    const review = this.reviews.get(prKey(ref));
    return review === undefined
      ? err({ kind: "not-found", message: "No such pull request", retryAfterSeconds: null })
      : ok(review);
  }

  async diffAt(ref: PullRequestRef, range: DiffRange): Promise<Result<string, HostError>> {
    this.asked.push(`diffAt ${range.base}...${range.head}`);
    const failure = this.failure("diffAt");
    if (failure !== undefined) return err(failure);
    const diff = this.diffs.get(`${prKey(ref)}@${range.head}`);
    return diff === undefined
      ? err({ kind: "not-found", message: `No commit ${range.head}`, retryAfterSeconds: null })
      : ok(diff);
  }
}

/** Diffs of the repositories on a fake machine, by folder and head. */
export class FakeCheckoutDiffs implements CheckoutDiffs {
  /** "<dir> <base>...<head>", in the order asked. */
  readonly asked: string[] = [];
  private readonly diffs = new Map<string, string>();

  setDiff(dir: string, head: string, diff: string): void {
    this.diffs.set(`${dir}@${head}`, diff);
  }

  async diffAt(dir: string, range: DiffRange): Promise<Result<string, CheckoutError>> {
    this.asked.push(`${dir} ${range.base}...${range.head}`);
    const diff = this.diffs.get(`${dir}@${range.head}`);
    return diff === undefined
      ? err({ kind: "missing-commit", message: `No commit ${range.head} in ${dir}` })
      : ok(diff);
  }
}
