import type { Order } from "./repository.ts";

const HEADER = "id,placed_at,status,total_cents";

const cell = (value: string | number): string => {
  const text = String(value);
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
};

export const toCsv = (orders: readonly Order[]): string =>
  [
    HEADER,
    ...orders.map((order) =>
      [order.id, order.placedAt.toISOString(), order.status, order.totalCents].map(cell).join(","),
    ),
  ].join("\r\n");
