export function clearAccountNoticeCookie() {
  const cleared = "karstation-notice=; Path=/; SameSite=Lax; Max-Age=0";
  document.cookie = cleared;
  document.cookie = `${cleared}; Secure`;
}

export function readSignedInEmail() {
  return document.querySelector('meta[name="karstation-account"]')?.content?.trim() || "";
}

export function showSignedIn(email) {
  const value = String(email || "").trim();
  if (!value) return;
  let meta = document.querySelector('meta[name="karstation-account"]');
  if (!meta) {
    meta = document.createElement("meta");
    meta.name = "karstation-account";
    document.head.appendChild(meta);
  }
  meta.content = value;
  window.dispatchEvent(new Event("karstation-account-changed"));
}

export function clearDisplayedAccount() {
  document.querySelector('meta[name="karstation-account"]')?.setAttribute("content", "");
  window.dispatchEvent(new Event("karstation-account-cleared"));
}

export function abandonSignup() {
  clearDisplayedAccount();
  return fetch("/api/auth/abandon-signup", { method: "POST", keepalive: true });
}
