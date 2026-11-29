import { Router } from "express";
import { requireCustomer } from "../auth/require-customer.ts";
import { cancel, exportCustomerOrders, getOrder, listCustomerOrders } from "./orders.ts";

export const router = Router();

// Every route below acts for the signed-in customer, whose ID must match the path's.
router.use(requireCustomer);
router.get("/customers/:customerId/orders", listCustomerOrders);
router.get("/customers/:customerId/orders.csv", exportCustomerOrders);
router.get("/orders/:id", getOrder);
router.post("/orders/:id/cancel", cancel);
