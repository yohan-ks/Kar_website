export const checkoutLaterKey = "karstation-checkout-later";
const pendingPlans = new Set(["starter", "growth", "enterprise"]);
const checkoutLifetimeMs = 12 * 60 * 60 * 1000;

export function readPendingCheckout() {
  try {
    const raw = localStorage.getItem(checkoutLaterKey);
    if (!raw) return null;
    const record = JSON.parse(raw);
    const planId = typeof record?.planId === "string" ? record.planId : "";
    const email = typeof record?.email === "string" ? record.email.trim() : "";
    const savedAt = Number(record?.savedAt);
    const fresh = Number.isFinite(savedAt) && Date.now() - savedAt < checkoutLifetimeMs;
    if (!pendingPlans.has(planId) || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !fresh) {
      localStorage.removeItem(checkoutLaterKey);
      return null;
    }
    return { planId, email, savedAt };
  } catch {
    try { localStorage.removeItem(checkoutLaterKey); } catch { /* Storage is optional. */ }
    return null;
  }
}

export function savePendingCheckout(email, planId) {
  const record = { email: String(email || "").trim(), planId: String(planId || ""), savedAt: Date.now() };
  if (!readShape(record)) return null;
  localStorage.setItem(checkoutLaterKey, JSON.stringify(record));
  return record;
}

function readShape(record) {
  return pendingPlans.has(record.planId) && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(record.email);
}
