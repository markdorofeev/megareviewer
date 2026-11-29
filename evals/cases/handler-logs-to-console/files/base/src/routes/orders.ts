import type { Request, Response } from "express";
import { log } from "../log.ts";
import { cancelOrder, findOrder, listOrders } from "../orders/repository.ts";

export const getOrder = async (req: Request, res: Response) => {
  const order = await findOrder(req.params.id);
  if (order === null) {
    log.info("order not found", { orderId: req.params.id });
    return res.status(404).json({ error: "order_not_found" });
  }
  res.json(order);
};

export const listCustomerOrders = async (req: Request, res: Response) => {
  const orders = await listOrders({ customerId: req.params.customerId });
  log.info("orders listed", { customerId: req.params.customerId, count: orders.length });
  res.json({ orders });
};

export const cancel = async (req: Request, res: Response) => {
  try {
    await cancelOrder(req.params.id);
    log.info("order cancelled", { orderId: req.params.id });
    res.status(204).end();
  } catch (error) {
    log.error("order cancel failed", { orderId: req.params.id, error });
    res.status(500).json({ error: "cancel_failed" });
  }
};
