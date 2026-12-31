import type { OrderStatus, StockRow } from "../../src/shapes";
import { STATUS_NAMES, STOCK_NAMES } from "./format";

// The word says it, and the colour only helps. So nobody has to see the colour.
export const StockBadge = ({ status }: { status: StockRow["status"] }) =>
  <span className={`badge ${status === "out" ? "bad" : status === "low" ? "warn" : "fine"}`}>{STOCK_NAMES[status]}</span>;

export const OrderBadge = ({ status, late }: { status: OrderStatus; late: boolean }) => (
  <span className={`badge ${late || status === "cancelled" ? "bad" : status === "waiting_approval" ? "warn" : status === "received" ? "fine" : ""}`}>
    {late ? "Late" : STATUS_NAMES[status]}
  </span>
);
