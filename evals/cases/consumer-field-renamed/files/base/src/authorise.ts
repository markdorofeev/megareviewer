import type { Request, Response } from "express";
import { decide } from "./rules.ts";

/** What POST /payments/authorise answers. */
export interface AuthorisationResponse {
  readonly authorised: boolean;
  readonly message: string;
}

/** Whether the payment of an order may go ahead. */
export const authorise = (req: Request, res: Response): void => {
  const amount = Number(req.body.amount);
  const decision = decide(amount);
  const body: AuthorisationResponse = {
    authorised: decision.ok,
    message: decision.ok ? "Payment authorised" : decision.reason,
  };
  res.json(body);
};
