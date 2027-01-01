/** Survives App notice handling before signup dialogs mount. */
export const SUBSCRIBED_OFFER_KEY = "karstation-subscribed-offer";

export function persistSubscribedOffer(offer) {
  if (!offer?.email) return;
  try {
    sessionStorage.setItem(SUBSCRIBED_OFFER_KEY, JSON.stringify({
      email: offer.email,
      sessionUrl: offer.sessionUrl || "",
    }));
  } catch { /* The event or cookie still carries the offer when storage is blocked. */ }
}

export function readPersistedSubscribedOffer() {
  try {
    const raw = sessionStorage.getItem(SUBSCRIBED_OFFER_KEY);
    if (!raw) return null;
    const data = JSON.parse(raw);
    if (typeof data?.email !== "string" || !data.email) return null;
    return {
      email: data.email,
      sessionUrl: typeof data.sessionUrl === "string" ? data.sessionUrl : "",
    };
  } catch {
    return null;
  }
}

export function clearPersistedSubscribedOffer() {
  try { sessionStorage.removeItem(SUBSCRIBED_OFFER_KEY); } catch { /* Offer can still open from the welcome cookie. */ }
}