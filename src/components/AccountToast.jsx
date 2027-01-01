import React, { useEffect } from "react";

const COPY = {
  "account-created": {
    title: "Account created",
    body: (email) => (email ? `You can continue with ${email}.` : "Your account is ready to use."),
  },
  "signed-in": {
    title: "Signed in",
    body: (email) => (email ? `You're signed in as ${email}.` : "Your session is active."),
  },
  "signed-out": {
    title: "Signed out",
    body: () => "Sign in again when you want to continue.",
  },
  "account-exists": {
    title: "Account already exists",
    body: () => "Use your existing credentials to sign in.",
  },
  "account-missing": {
    title: "Account not found",
    body: () => "Create an account to subscribe or sign in.",
  },
};

function ToastIcon({ notice }) {
  const paths = {
    "signed-in": "M9 12.5 11.5 15 16 9M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Z",
    "signed-out": "M15.75 9V5.25A2.25 2.25 0 0 0 13.5 3h-6A2.25 2.25 0 0 0 5.25 5.25v13.5A2.25 2.25 0 0 0 7.5 21h6a2.25 2.25 0 0 0 2.25-2.25V15M9 12h10.5M18 12l-3-3m3 3-3 3",
    "account-created": "M9 12.5 11.5 15 16 9M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Z",
    "account-exists": "M12 9v4m0 4h.01M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0Z",
    "account-missing": "M12 9v4m0 4h.01M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0Z",
  };
  const path = paths[notice] || paths["account-missing"];
  return (
    <span className="account-toast-icon" aria-hidden="true">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
        <path d={path} />
      </svg>
    </span>
  );
}

export default function AccountToast({ notice = "account-missing", email = "", sessionUrl = "", onClose }) {
  useEffect(() => {
    if (notice === "account-created") return undefined;
    const timer = window.setTimeout(onClose, 7000);
    return () => window.clearTimeout(timer);
  }, [notice, onClose]);

  if (notice === "signed-in" && !email) return null;

  const copy = COPY[notice] || COPY["account-missing"];

  return (
    <div
      className={`account-toast account-toast--${notice}`}
      role="status"
      aria-live="polite"
      aria-atomic="true"
    >
      <ToastIcon notice={notice} />
      <div className="account-toast-body">
        <p className="account-toast-title">{copy.title}</p>
        <p className="account-toast-message">{copy.body(email)}</p>
      </div>
      <div className="account-toast-actions">
        {notice === "account-created" && sessionUrl ? (
          <a className="button" href={sessionUrl}>Continue</a>
        ) : notice === "account-exists" ? (
          <button type="button" className="button" onClick={onClose}>Sign in</button>
        ) : notice === "signed-in" || notice === "signed-out" || notice === "account-created" ? (
          <button type="button" className="button outline account-toast-done" onClick={onClose}>OK</button>
        ) : (
          <a className="button" href="/account/signup/?open=1">Sign up</a>
        )}
        <button type="button" className="account-toast-close" aria-label="Dismiss" onClick={onClose}>
          <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
            <path d="m6 6 12 12M18 6 6 18" />
          </svg>
        </button>
      </div>
    </div>
  );
}