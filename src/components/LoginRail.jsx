import React, { useEffect, useId, useRef, useState } from "react";
import TypewriterHeading from "./TypewriterHeading.jsx";
import CommunityLinks from "./CommunityLinks.jsx";
import BrandWordmark from "./BrandWordmark.jsx";
import GoogleSignInButton from "./GoogleSignInButton.jsx";
import SubscriptionSignup from "./SubscriptionSignup.jsx";
import { useSiteCopy } from "./SiteLanguage.jsx";
import destinations from "../../account-links.json";
import { showSignedIn } from "../account-session.js";
import { persistSubscribedOffer } from "../subscription-notices.mjs";
import { markGoogleSignupHandoff } from "../signup-abandon.mjs";
import { followVendorSessionUrl, openVendorPortal, signInAndOpenVendorPortal } from "../vendor-portal.js";

export default function LoginRail({ ref, mobileOpen }) {
  const dialog = useRef(null);
  const trigger = useRef(null);
  const signupDialog = useRef(null);
  const signupTrigger = useRef(null);
  const heading = useId();
  const dialogId = useId();
  const signupDialogId = useId();
  const [account, setAccount] = useState("");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const usernameId = useId();
  const passwordId = useId();
  const { copy } = useSiteCopy();
  const liveLogin = Boolean(destinations.login);
  const googleStart = destinations.google || "/api/auth/google";

  useEffect(() => {
    setAccount(document.querySelector('meta[name="karstation-account"]')?.content || "");
    function readAccount() { setAccount(document.querySelector('meta[name="karstation-account"]')?.content || ""); }
    function clearAccount() { setAccount(""); }
    window.addEventListener("karstation-account-changed", readAccount);
    window.addEventListener("karstation-account-cleared", clearAccount);
    return () => {
      window.removeEventListener("karstation-account-changed", readAccount);
      window.removeEventListener("karstation-account-cleared", clearAccount);
    };
  }, []);

  function close() {
    setUsername("");
    setPassword("");
    setError("");
    setPending(false);
    trigger.current?.focus();
  }

  async function openVendorDashboard(data) {
    const email = data.email || username;
    showSignedIn(email);
    dialog.current?.close();
    try {
      await openVendorPortal(email, password);
      return;
    } catch {
      if (data.sessionUrl) {
        followVendorSessionUrl(data.sessionUrl);
        return;
      }
      await signInAndOpenVendorPortal(username, password);
    }
  }

  async function signInWithCredentials() {
    setError("");
    setPending(true);
    try {
      const response = await fetch("/api/auth/login", {
        method: "POST",
        credentials: "same-origin",
        headers: { Accept: "application/json", "Content-Type": "application/json" },
        body: JSON.stringify({ username, password }),
      });
      const data = await response.json().catch(() => ({}));
      if (data.code === "account-missing") {
        window.dispatchEvent(new Event("karstation-account-notice"));
        dialog.current?.close();
        return;
      }
      if (response.ok && data.subscribed === false) {
        const email = data.email || username;
        showSignedIn(email);
        try { sessionStorage.setItem("karstation-signup-created", email); } catch { /* Checkout can still open without the stored email. */ }
        dialog.current?.close();
        window.dispatchEvent(new CustomEvent("karstation-signup-resume", {
          detail: {
            email,
            resumeAt: "checkout",
            savedPlanId: data.savedPlanId || "",
            savedProfile: data.savedProfile || null,
            checkoutStep: data.checkoutStep || "",
            teamSize: data.teamSize || 0,
          },
        }));
        return;
      }
      if (response.ok && data.subscribed === true) {
        const email = data.email || username;
        try {
          await openVendorDashboard({ ...data, email });
        } catch (portalError) {
          showSignedIn(email);
          dialog.current?.close();
          const offer = { email, sessionUrl: data.sessionUrl || "" };
          persistSubscribedOffer(offer);
          window.dispatchEvent(new CustomEvent("karstation-subscribed-prompt", { detail: offer }));
          setError(portalError.message || "The vendor portal could not be opened.");
        }
        return;
      }
      if (!response.ok) {
        setError(data.error || "Those credentials were not accepted.");
        return;
      }
      setError("Those credentials were not accepted.");
    } catch {
      setError("Sign-in is unavailable.");
    } finally {
      setPending(false);
    }
  }

  return (
    <aside
      className="account-rail"
      id="account-login"
      ref={ref}
      tabIndex={-1}
      data-mobile-open={mobileOpen}
      aria-label="KARSTATION sign-in options"
    >
      <section className="account-card" aria-labelledby="account-options-title">
        <TypewriterHeading as="h2" id="account-options-title" className="login-brand-heading" aria-label="Log in to KARSTATION">
          <span>Log in to</span>
          <BrandWordmark className="login-wordmark" decorative />
        </TypewriterHeading>
        <div className="account-fields">
          {account ? (
            <>
              <p className="account-signed-in-label">Signed in as <strong>{account}</strong></p>
              <button
                type="button"
                className="button"
                ref={signupTrigger}
                aria-haspopup="dialog"
                aria-controls={signupDialogId}
                onClick={() => {
                  window.dispatchEvent(new CustomEvent("karstation-signup-resume", {
                    detail: { email: account, resumeAt: "checkout" },
                  }));
                }}
              >
                Continue subscription
              </button>
              <a className="button outline" href="/api/auth/signout">Sign out</a>
            </>
          ) : (
            <GoogleSignInButton href={googleStart} onClick={markGoogleSignupHandoff} />
          )}
          {!account && <div className="account-divider">or</div>}
          {!account && (liveLogin ? (
            <a className="button outline other-credentials" href={destinations.login}>
              Sign in with credentials
            </a>
          ) : (
            <button className="button outline other-credentials" type="button" ref={trigger}
              aria-haspopup="dialog" aria-controls={dialogId}
              onClick={() => dialog.current?.showModal()}>
              Sign in with credentials
            </button>
          ))}
        </div>
        {!account && (
          <a className="text-link account-reset" href={destinations.reset || "/account/reset/"}>
            Forgot password?
          </a>
        )}
        {!account && (
          <p className="account-join">
            New to KARSTATION?{" "}
            <button type="button" className="account-join-signup" ref={signupTrigger}
              aria-haspopup="dialog" aria-controls={signupDialogId}
              onClick={() => signupDialog.current?.showModal()}>
              Sign up
            </button>
          </p>
        )}
      </section>
      {!liveLogin && (
        <dialog className="connection-dialog subscription-signup" id={dialogId} ref={dialog}
          aria-labelledby={heading} onClose={close}>
          <div className="subscription-signup-heading">
            <h2 id={heading}>Sign in with credentials</h2>
            <button type="button" className="subscription-signup-close" aria-label={copy("Close sign-in")}
              onClick={() => dialog.current?.close()}>
              <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                <path d="m6 6 12 12M18 6 6 18" />
              </svg>
            </button>
          </div>
          <div className="account-fields">
            <label htmlFor={usernameId}>Username</label>
            <input id={usernameId} type="text" autoComplete="username" value={username}
              onChange={event => setUsername(event.target.value)} />
            <label htmlFor={passwordId}>Password</label>
            <input id={passwordId} type="password" autoComplete="current-password" value={password}
              onChange={event => setPassword(event.target.value)}
              onKeyDown={event => { if (event.key === "Enter") signInWithCredentials(); }} />
            {error && <p role="alert">{error}</p>}
            <button className="button" type="button" disabled={pending || !username || !password}
              onClick={signInWithCredentials}>
              {pending ? "Signing in" : "Sign in"}
            </button>
          </div>
        </dialog>
      )}
      <SubscriptionSignup ready dialogId={signupDialogId} dialogRef={signupDialog} hideTrigger triggerRef={signupTrigger} />
      <CommunityLinks location="rail" />
    </aside>
  );
}
