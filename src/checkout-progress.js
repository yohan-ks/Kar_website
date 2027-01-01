import { checkoutLaterKey } from "./checkout-cart.js";

export const checkoutProgressKey = "karstation-checkout-progress";
const pendingPlans = new Set(["starter", "growth", "enterprise"]);
const resumableSteps = new Set(["plan", "company", "person", "phone", "users", "review"]);
const stepOrder = ["plan", "company", "person", "phone", "users", "review"];
const progressLifetimeMs = 12 * 60 * 60 * 1000;

function validEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(email || "").trim());
}

export function readCheckoutProgress(email) {
  const normalized = String(email || "").trim().toLowerCase();
  if (!validEmail(normalized)) return null;
  try {
    const raw = localStorage.getItem(checkoutProgressKey);
    if (!raw) return null;
    const record = JSON.parse(raw);
    if (String(record?.email || "").trim().toLowerCase() !== normalized) return null;
    const savedAt = Number(record?.savedAt);
    if (!Number.isFinite(savedAt) || Date.now() - savedAt > progressLifetimeMs) {
      localStorage.removeItem(checkoutProgressKey);
      return null;
    }
    const planId = typeof record?.planId === "string" ? record.planId : "";
    const step = typeof record?.step === "string" ? record.step : "";
    if (planId && !pendingPlans.has(planId)) return null;
    if (step && !resumableSteps.has(step)) return null;
    return {
      email: normalized,
      planId,
      step,
      requestedTeam: Number(record?.requestedTeam) || 0,
      details: record?.details && typeof record.details === "object" ? record.details : {},
      savedAt,
    };
  } catch {
    try { localStorage.removeItem(checkoutProgressKey); } catch { /* optional */ }
    return null;
  }
}

export function saveCheckoutProgress(record) {
  const email = String(record?.email || "").trim().toLowerCase();
  const planId = String(record?.planId || "");
  const step = String(record?.step || "");
  if (!validEmail(email) || (planId && !pendingPlans.has(planId)) || (step && !resumableSteps.has(step))) return null;
  const payload = {
    email,
    planId,
    step,
    requestedTeam: Number(record?.requestedTeam) || 0,
    details: record?.details && typeof record.details === "object" ? record.details : {},
    savedAt: Date.now(),
  };
  localStorage.setItem(checkoutProgressKey, JSON.stringify(payload));
  if (planId && pendingPlans.has(planId)) {
    localStorage.setItem(checkoutLaterKey, JSON.stringify({ email, planId, savedAt: payload.savedAt }));
  }
  return payload;
}

export function clearCheckoutProgress() {
  try { localStorage.removeItem(checkoutProgressKey); } catch { /* optional */ }
}

export function resolveResumeStep(savedStep, inferredStep) {
  if (!savedStep || !resumableSteps.has(savedStep)) return inferredStep;
  if (!inferredStep || !resumableSteps.has(inferredStep)) return savedStep;
  const savedIdx = stepOrder.indexOf(savedStep);
  const inferredIdx = stepOrder.indexOf(inferredStep);
  if (savedIdx < 0 || inferredIdx < 0) return inferredStep;
  return savedIdx >= inferredIdx ? savedStep : inferredStep;
}