// Minimum contract price from the team's standard values. Pure, no I/O.
export interface PricingDefaults {
  hourlyCost: number;   // R$ per man-hour
  taxRate: number;      // 0..1
  variableRate: number; // 0..1
  allocationPct: number; // 0..1, fixed share of revenue for shared expenses
  marginTarget: number; // 0..1
  maxDiscount: number;  // 0..1
}
export interface MinimumPriceResult {
  ok: boolean;
  /** sum of every percentage taken out of revenue */
  takeRate: number;
  laborCost: number;
  /** price that covers cost + taxes + allocation + variable + target margin */
  minimumPrice: number;
  /** list price so that the max discount still lands on the minimum price */
  listPrice: number;
}
import { minimumPrice as corePrice } from "./engine";
const r2 = (v: number) => Math.round(v * 100) / 100;

export function minimumPrice(hours: number, d: PricingDefaults): MinimumPriceResult {
  const laborCost = r2(Math.max(0, hours) * Math.max(0, d.hourlyCost));
  const takeRate = d.taxRate + d.variableRate + d.allocationPct + d.marginTarget;
  // margin measured on net revenue (1.0-09): P·((1−t)(1−m) − v − a) = labor
  // same formula as the simulator: a %-of-revenue allocation behaves like a variable cost
  const p = corePrice(laborCost, d.taxRate, d.variableRate + d.allocationPct, d.marginTarget);
  // viability follows the formula only; takeRate is informative (a sum ≥ 100% can still be viable)
  if (p === null || d.marginTarget >= 1) return { ok: false, takeRate, laborCost, minimumPrice: 0, listPrice: 0 };
  const min = r2(p);
  const list = d.maxDiscount > 0 && d.maxDiscount < 1 ? r2(min / (1 - d.maxDiscount)) : min;
  return { ok: true, takeRate, laborCost, minimumPrice: min, listPrice: list };
}
