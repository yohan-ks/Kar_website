const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,190}$/;

export function readGoogleResumeAccount(params) {
  const account = String(params.get("account") || "").trim().toLowerCase();
  return EMAIL.test(account) ? account : "";
}

export function shouldApplySignupResume({ incomingEmail } = {}) {
  return Boolean(String(incomingEmail || "").trim());
}
