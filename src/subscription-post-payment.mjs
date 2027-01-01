export const subscriptionProvisionDoneKey = "karstation-subscription-provision-done";
export const subscriptionCheckoutEmailKey = "karstation-checkout-email";
export const subscriptionCheckoutProfileKey = "karstation-checkout-profile";
export const subscriptionGoogleSignInKey = "karstation-signup-google";

const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,190}$/;

function readSession(key) {
  try { return sessionStorage.getItem(key) || ""; } catch { return ""; }
}

function writeSession(key, value) {
  try { sessionStorage.setItem(key, value); } catch { /* Storage is optional. */ }
}

function readCheckoutProfile() {
  try {
    const raw = sessionStorage.getItem(subscriptionCheckoutProfileKey);
    if (!raw) return {};
    const data = JSON.parse(raw);
    return data && typeof data === "object" ? data : {};
  } catch {
    return {};
  }
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

export function resolveCheckoutEmail({
  explicitEmail = "",
  profile = {},
  signupCreated = "",
} = {}) {
  const candidates = [explicitEmail, profile?.email, signupCreated];
  for (const value of candidates) {
    const email = String(value || "").trim().toLowerCase();
    if (EMAIL.test(email)) return email;
  }
  return "";
}

export function splitCheckoutContact(profile = {}) {
  const first = String(profile.firstName || "").trim();
  const last = String(profile.lastName || "").trim();
  if (first && last) return { firstName: first.slice(0, 80), lastName: last.slice(0, 80) };
  const parts = String(profile.contactName || "").trim().split(/\s+/).filter(Boolean);
  const firstName = (first || parts[0] || "").slice(0, 80);
  const lastName = (last || parts.slice(1).join(" ") || firstName).slice(0, 80);
  return { firstName, lastName };
}

export function isGoogleCheckoutProfile(profile = {}, extras = {}) {
  if (profile?.googleAccount === true) return true;
  if (String(profile?.authProvider || extras.authProvider || "").toLowerCase() === "google") return true;
  return false;
}

export function isGoogleCheckoutSession(orderEmail = "", extras = {}) {
  const flag = extras.googleFlag ?? readSession(subscriptionGoogleSignInKey);
  if (flag !== "1" && flag !== true) return false;
  const googleEmail = String(extras.signupCreated ?? (readSession("karstation-signup-created") || "")).trim().toLowerCase();
  const email = String(orderEmail || "").trim().toLowerCase();
  return EMAIL.test(email) && googleEmail === email;
}

export function clearGoogleCheckoutMarks() {
  try {
    sessionStorage.removeItem(subscriptionGoogleSignInKey);
    sessionStorage.removeItem("karstation-google-handoff");
    sessionStorage.removeItem(subscriptionProvisionDoneKey);
    const raw = sessionStorage.getItem(subscriptionCheckoutProfileKey);
    if (!raw) return;
    const data = JSON.parse(raw);
    if (!data || typeof data !== "object") return;
    delete data.googleAccount;
    if (String(data.authProvider || "").toLowerCase() === "google") delete data.authProvider;
    sessionStorage.setItem(subscriptionCheckoutProfileKey, JSON.stringify(data));
  } catch { /* Password signup can still continue. */ }
}

export function subscriptionCompleteSucceeded(data = {}) {
  if (data.googleSignIn === true) {
    return data.provisioned === true || Boolean(data.vendorId) || data.ok === true;
  }
  return data.credentialsEmailed === true;
}

function rememberProvisionSuccess({ email, googleSignIn }) {
  writeSession(subscriptionProvisionDoneKey, googleSignIn ? "google" : "1");
  if (email) writeSession(subscriptionCheckoutEmailKey, email);
  if (googleSignIn) writeSession(subscriptionGoogleSignInKey, "1");
}

function successResult(data, email, googleSignIn) {
  const resolvedEmail = data.email || email;
  rememberProvisionSuccess({ email: resolvedEmail, googleSignIn });
  return {
    ok: true,
    googleSignIn,
    credentialsEmailed: googleSignIn ? false : data.credentialsEmailed === true,
    vendorId: data.vendorId || "",
    provisioned: data.provisioned === true || Boolean(data.vendorId),
    email: resolvedEmail,
    sessionUrl: typeof data.sessionUrl === "string" ? data.sessionUrl : "",
  };
}

export async function finalizeSubscriptionAfterPayment(explicitEmail = "") {
  const profile = readCheckoutProfile();
  const signupCreated = readSession("karstation-signup-created");
  const googleAccount = isGoogleCheckoutProfile(profile);
  const resolvedEmail = resolveCheckoutEmail({ explicitEmail, profile, signupCreated });
  const contact = splitCheckoutContact(profile);
  const body = {
    payment: "success",
    ...profile,
    ...contact,
    ...(resolvedEmail ? { email: resolvedEmail } : {}),
    ...(googleAccount ? { googleAccount: true, authProvider: "google" } : {}),
  };
  let lastError = "Subscription could not be finalized.";

  for (let attempt = 0; attempt < 4; attempt += 1) {
    try {
      const response = await fetch("/api/subscription/complete-return", {
        method: "POST",
        credentials: "same-origin",
        headers: { Accept: "application/json", "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = await response.json().catch(() => ({}));
      const googleSignIn = data.googleSignIn === true;
      if (response.ok && subscriptionCompleteSucceeded({ ...data, googleSignIn })) {
        return successResult(data, resolvedEmail, googleSignIn);
      }
      if (response.ok) {
        lastError = data.provisionError || data.error || (googleSignIn
          ? "Vendor account setup did not finish."
          : "Vendor login credentials were not emailed.");
        if (data.paymentAccepted) {
          return {
            ok: false,
            googleSignIn,
            credentialsEmailed: false,
            provisionWarning: lastError,
            error: lastError,
            email: data.email || resolvedEmail,
            sessionUrl: typeof data.sessionUrl === "string" ? data.sessionUrl : "",
          };
        }
      } else {
        lastError = data.error || data.provisionError || `Request failed (${response.status})`;
      }
    } catch (err) {
      lastError = err?.message || lastError;
    }
    await sleep(600 + attempt * 400);
  }

  try {
    const response = await fetch("/api/subscription/provision", {
      method: "POST",
      credentials: "same-origin",
      headers: { Accept: "application/json", "Content-Type": "application/json" },
      body: JSON.stringify({
        email: resolvedEmail,
        force: true,
        ...(googleAccount ? { googleAccount: true, authProvider: "google" } : {}),
        ...contact,
      }),
    });
    const data = await response.json().catch(() => ({}));
    const googleSignIn = data.googleSignIn === true;
    if (response.ok && subscriptionCompleteSucceeded({ ...data, googleSignIn })) {
      return successResult(data, resolvedEmail, googleSignIn);
    }
    lastError = data.error || data.provisionError || (googleSignIn
      ? "Vendor account setup did not finish."
      : "Vendor login credentials were not emailed.");
  } catch (err) {
    lastError = err?.message || lastError;
  }

  return { ok: false, googleSignIn: googleAccount, error: lastError, email: resolvedEmail };
}

export function wasSubscriptionProvisionCompleted() {
  try {
    const value = sessionStorage.getItem(subscriptionProvisionDoneKey);
    if (value !== "1" && value !== "google" && value !== "email") return false;
    const stored = (sessionStorage.getItem(subscriptionCheckoutEmailKey) || "").trim().toLowerCase();
    const current = resolveCheckoutEmail({
      profile: readCheckoutProfile(),
      signupCreated: readSession("karstation-signup-created"),
    });
    return Boolean(current && stored && current === stored);
  } catch {
    return false;
  }
}

export function wasGoogleSubscriptionProvisionCompleted() {
  try {
    return sessionStorage.getItem(subscriptionProvisionDoneKey) === "google"
      && wasSubscriptionProvisionCompleted();
  } catch {
    return false;
  }
}
