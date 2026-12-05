import type { TicketKey, TicketSummary } from "../../domain/history/index.ts";
import type { Ticket, TicketError } from "../../domain/review/index.ts";
import { err, ok, type Result } from "../../domain/shared/index.ts";
import type { Clock, TicketLookup, TicketSource } from "../ports/index.ts";
import { FixedClock } from "./fixed-clock.ts";

/** Why Jira refuses a key, in its own words. */
export const JIRA_REFUSAL = "Issue does not exist or you do not have permission to see it.";

export class FakeTicketSource implements TicketSource {
  readonly configured: boolean;
  readonly site: string | null;
  /** The keys of every getTickets call. */
  readonly calls: (readonly string[])[] = [];
  /** The keys of every getTicketSummaries call. */
  readonly summaryCalls: (readonly string[])[] = [];
  private readonly tickets: ReadonlyMap<string, Ticket>;
  private readonly failures: TicketError[] = [];
  private readonly clock: Clock;

  constructor(options: { tickets?: readonly Ticket[]; configured?: boolean; clock?: Clock } = {}) {
    this.tickets = new Map((options.tickets ?? []).map((ticket) => [ticket.key, ticket]));
    this.configured = options.configured ?? true;
    this.site = this.configured ? "https://example.atlassian.net" : null;
    this.clock = options.clock ?? new FixedClock();
  }

  /** The next getTickets or getTicketSummaries call fails with this error. Calls queue up. */
  failNext(error: TicketError): void {
    this.failures.push(error);
  }

  async getTickets(keys: readonly string[]): Promise<Result<TicketLookup, TicketError>> {
    this.calls.push([...keys]);
    if (!this.configured) {
      return err({ kind: "not-configured", message: "Jira is not configured" });
    }
    const failure = this.failures.shift();
    if (failure !== undefined) return err(failure);
    const found: Ticket[] = [];
    const missing: string[] = [];
    for (const key of new Set(keys)) {
      const ticket = this.tickets.get(key);
      if (ticket === undefined) missing.push(key);
      else found.push(structuredClone(ticket));
    }
    return ok({ found, missing });
  }

  async getTicketSummaries(
    keys: readonly TicketKey[],
  ): Promise<Result<TicketSummary[], TicketError>> {
    this.summaryCalls.push([...keys]);
    if (!this.configured) {
      return err({ kind: "not-configured", message: "Jira is not configured" });
    }
    const failure = this.failures.shift();
    if (failure !== undefined) return err(failure);
    const fetchedAt = this.clock.now();
    return ok(
      [...new Set(keys)].map((key): TicketSummary => {
        const ticket = this.tickets.get(key);
        return ticket === undefined
          ? { found: false, key, refusal: JIRA_REFUSAL, fetchedAt }
          : { found: true, key, summary: ticket.summary, type: ticket.type, fetchedAt };
      }),
    );
  }
}
