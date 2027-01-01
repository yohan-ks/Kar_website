const LOCAL_VENDOR_SESSION_ORIGIN = "https://qa.vendor.karstation.com";
const HANDOFF_PATTERN = /^[A-Za-z0-9_-]{43}$/;

export function sessionOriginAllowed() {
  const meta = document.querySelector('meta[name="karstation-session-origin"]')?.content || "";
  if (meta) return meta;
  const host = window.location.hostname;
  if (host === "127.0.0.1" || host === "localhost") return LOCAL_VENDOR_SESSION_ORIGIN;
  return "";
}

function extractHandoffCode(target) {
  const named = target.searchParams.get("handoff") || "";
  if (HANDOFF_PATTERN.test(named)) return named;
  for (const [key, value] of target.searchParams) {
    if (value === "" && HANDOFF_PATTERN.test(key)) return key;
  }
  const parts = target.pathname.split("/").filter(Boolean);
  if (parts[0] === "session" && parts[1] === "handoff" && HANDOFF_PATTERN.test(parts[2] || "")) {
    return parts[2];
  }
  return "";
}

function nextPathAllowed(next) {
  if (!next) return true;
  return next === "/app/dashboard" || next.startsWith("/app/my-profile");
}

export function validateVendorSessionUrl(sessionUrl) {
  const allowed = sessionOriginAllowed();
  if (!allowed) return null;
  let target;
  try {
    target = new URL(sessionUrl);
  } catch {
    return null;
  }
  const handoff = extractHandoffCode(target);
  const next = target.searchParams.get("next") || "";
  const sessionPath = target.pathname === "/session"
    || target.pathname === "/session/handoff"
    || /^\/session\/handoff\/[A-Za-z0-9_-]{43}$/.test(target.pathname);
  if (!target || target.origin !== allowed || !sessionPath || target.hash || !handoff ||
      target.searchParams.has("accessToken") || target.searchParams.has("refreshToken") ||
      !nextPathAllowed(next)) {
    return null;
  }
  const normalized = new URL(`${target.origin}/session`);
  normalized.searchParams.set("handoff", handoff);
  if (next) normalized.searchParams.set("next", next);
  const profile = target.searchParams.get("profile");
  if (profile) normalized.searchParams.set("profile", profile);
  return normalized.href;
}

function resolveVendorSessionHref(sessionUrl) {
  const validated = validateVendorSessionUrl(sessionUrl);
  if (validated) return validated;
  const allowed = sessionOriginAllowed();
  if (!allowed || typeof sessionUrl !== "string" || !sessionUrl) return null;
  try {
    const target = new URL(sessionUrl);
    if (target.origin !== allowed || target.hash) return null;
    const handoff = extractHandoffCode(target);
    if (!HANDOFF_PATTERN.test(handoff)) return null;
    const normalized = new URL(`${target.origin}/session`);
    normalized.searchParams.set("handoff", handoff);
    const next = target.searchParams.get("next") || "";
    if (next && nextPathAllowed(next)) normalized.searchParams.set("next", next);
    return normalized.href;
  } catch {
    return null;
  }
}

export function openVendorSessionUrl(sessionUrl) {
  const href = resolveVendorSessionHref(sessionUrl);
  if (!href) throw new Error("The vendor portal could not be opened.");
  window.location.assign(href);
}

/** Follow a vendor session URL issued by this site's API (same trust as Google sign-in redirect). */
export function followVendorSessionUrl(sessionUrl) {
  const allowed = sessionOriginAllowed();
  if (!sessionUrl || !allowed) {
    openVendorSessionUrl(sessionUrl);
    return;
  }
  try {
    const target = new URL(sessionUrl);
    if (target.origin === allowed && extractHandoffCode(target)) {
      window.location.assign(sessionUrl);
      return;
    }
  } catch { /* Fall back to strict validation. */ }
  openVendorSessionUrl(sessionUrl);
}

export async function openVendorPortal(checkoutEmail = "", accountPassword = "") {
  const email = String(checkoutEmail || "").trim().toLowerCase();
  const password = String(accountPassword || "");
  const payload = {};
  if (email) payload.email = email;
  if (password.length >= 15) payload.password = password;
  const response = await fetch("/api/subscription/portal", {
    method: "POST",
    credentials: "same-origin",
    headers: { Accept: "application/json", "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data.sessionUrl) {
    throw new Error(data.error || "The vendor portal could not be opened.");
  }
  openVendorSessionUrl(data.sessionUrl);
}

export async function signInAndOpenVendorPortal(username, password) {
  const response = await fetch("/api/auth/login", {
    method: "POST",
    credentials: "same-origin",
    headers: { Accept: "application/json", "Content-Type": "application/json" },
    body: JSON.stringify({ username, password }),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || data.subscribed !== true) {
    throw new Error(data.error || "Sign-in to the vendor portal was not completed.");
  }
  const email = data.email || username;
  await openVendorPortal(email, password);
}

export function readSignupWelcomeCookie() {
  const prefix = "karstation-welcome=";
  const entry = document.cookie.split("; ").find(part => part.startsWith(prefix));
  if (!entry) return { email: "", sessionUrl: "" };
  try {
    const encoded = entry.slice(prefix.length).replaceAll("-", "+").replaceAll("_", "/");
    const padded = encoded + "=".repeat((4 - encoded.length % 4) % 4);
    const data = JSON.parse(atob(padded));
    const email = typeof data.email === "string" ? data.email : "";
    const sessionUrl = validateVendorSessionUrl(data.sessionUrl || "") || "";
    return { email, sessionUrl };
  } catch {
    return { email: "", sessionUrl: "" };
  }
}