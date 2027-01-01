export const GOOGLE_HANDOFF_KEY = "karstation-google-handoff";

export function markGoogleSignupHandoff() {
  try { sessionStorage.setItem(GOOGLE_HANDOFF_KEY, "1"); } catch { /* Storage is optional. */ }
}

export function consumeGoogleSignupHandoff() {
  try {
    if (sessionStorage.getItem(GOOGLE_HANDOFF_KEY) !== "1") return false;
    sessionStorage.removeItem(GOOGLE_HANDOFF_KEY);
    return true;
  } catch {
    return false;
  }
}

export function shouldAbandonUnfinishedSignup({
  email = "",
  completed = "",
  paymentHandoff = "",
  reason = "pagehide",
  googleHandoff = false,
} = {}) {
  if (reason === "unmount") return false;
  if (googleHandoff) return false;
  const account = String(email || "").trim();
  if (!account) return false;
  if (String(completed || "") === account) return false;
  if (String(paymentHandoff || "")) return false;
  return true;
}
