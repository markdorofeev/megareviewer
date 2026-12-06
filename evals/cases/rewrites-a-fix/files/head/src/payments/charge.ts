import { log } from "../log.ts";
import { metrics } from "../metrics.ts";
import type { Charge, ChargeStore, Gateway, Order } from "./types.ts";

/** Charges an order's total on the gateway and records the charge. */
export async function chargeOrder(
  gateway: Gateway,
  charges: ChargeStore,
  order: Order,
): Promise<Charge> {
  const previous = await charges.forOrder(order.id);
  if (previous !== null) {
    metrics.increment("checkout.charge_reused");
    return previous;
  }

  const charge = await gateway.charge({
    amountCents: order.totalCents,
    currency: order.currency,
    reference: order.id,
  });
  await charges.save(order.id, charge);
  log.info("charged order", { orderId: order.id, chargeId: charge.id });
  return charge;
}
