import { fairTradeOfferCents } from "./subscription-plans.js";

const fairTradeCodes = new Set(["FTADC26", "FAIRTRADE"]);

export function resolveDemoDiscount(code, plan, region) {
  const normalized = code.trim().toUpperCase();
  if (!normalized) return { status: "none", cents: 0, label: "" };
  if (fairTradeCodes.has(normalized) && region === "lk") {
    return {
      status: "applied",
      cents: fairTradeOfferCents(plan, region),
      label: "Fair Trade Auto",
    };
  }
  return { status: "invalid", cents: 0, label: "" };
}

export function resolveDemoDiscountStatus(code, plan, region) {
  const normalized = code.trim().toUpperCase();
  if (!normalized) return "none";
  const result = resolveDemoDiscount(code, plan, region);
  if (result.status === "applied") return "applied";
  const stillTyping = [...fairTradeCodes].some(valid => valid.startsWith(normalized) && normalized.length < valid.length);
  return stillTyping ? "none" : "invalid";
}