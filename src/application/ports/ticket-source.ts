import type { TicketKey, TicketSummary } from "../../domain/history/index.ts";
import type { Ticket, TicketError } from "../../domain/review/index.ts";
import type { Result } from "../../domain/shared/index.ts";

export interface TicketLookup {
  readonly found: Ticket[];
  /** Requested keys the source doesn't know, or the user can't see. */
  readonly missing: string[];
}

/** The keys `getTicketSummaries` asks for in one request. */
export const TICKETS_PER_REQUEST = 100;

export interface TicketSource {
  readonly configured: boolean;
  /** The site its tickets are from, which keeps their summaries apart; null when unconfigured. */
  readonly site: string | null;
  getTickets(keys: readonly string[]): Promise<Result<TicketLookup, TicketError>>;
  /**
   * The summary and type of each key, or Jira's words on why it can't give them, which fails no
   * other key: a request per `TICKETS_PER_REQUEST` keys.
   */
  getTicketSummaries(keys: readonly TicketKey[]): Promise<Result<TicketSummary[], TicketError>>;
}
