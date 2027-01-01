import React, { useEffect, useState } from "react";
import GoogleSignInButton from "../components/GoogleSignInButton.jsx";
import {
  finalizeSubscriptionAfterPayment,
  subscriptionCheckoutEmailKey,
  wasGoogleSubscriptionProvisionCompleted,
  wasSubscriptionProvisionCompleted,
} from "../subscription-post-payment.mjs";

function paymentFromQuery() {
  const params = new URLSearchParams(window.location.search);
  const payment = (params.get("payment") || "").toLowerCase();
  if (payment === "success" || payment === "approved") return "success";
  if (payment === "failed" || payment === "declined" || payment === "cancelled" || payment === "canceled" || payment === "rejected") {
    return "failed";
  }
  const session = params.get("session") || params.get("session-id") || params.get("sessionId");
  if (session) return "completing";
  return "missing";
}

function initialPaymentOutcome() {
  if (typeof window === "undefined") return "checking";
  const kind = paymentFromQuery();
  if (kind === "success") return "success";
  if (kind === "failed") return "failed";
  if (kind === "missing") return "missing";
  return "checking";
}

export default function PaymentSuccessPage() {
  const [outcome, setOutcome] = useState(initialPaymentOutcome);
  const [provisionNote, setProvisionNote] = useState("");
  const [credentialsEmailed, setCredentialsEmailed] = useState(false);
  const [googleSignIn, setGoogleSignIn] = useState(false);
  const [workEmail, setWorkEmail] = useState("");
  const [setupState, setSetupState] = useState("idle");

  function applySuccess(result) {
    if (result?.email) setWorkEmail(result.email);
    const google = result?.googleSignIn === true;
    setGoogleSignIn(google);
    setCredentialsEmailed(!google && result?.credentialsEmailed === true);
    setSetupState("done");
    setOutcome("ready");
  }

  useEffect(() => {
    const initial = paymentFromQuery();
    if (initial === "completing") {
      const params = new URLSearchParams(window.location.search);
      const search = params.toString();
      window.location.replace(`/api/payments/card-setup-return${search ? `?${search}` : ""}`);
      return undefined;
    }
    if (initial !== "success") return undefined;

    if (wasSubscriptionProvisionCompleted()) {
      try {
        const storedEmail = sessionStorage.getItem(subscriptionCheckoutEmailKey) || "";
        if (storedEmail) setWorkEmail(storedEmail);
      } catch { /* The success copy can stay generic. */ }
      const google = wasGoogleSubscriptionProvisionCompleted();
      setGoogleSignIn(google);
      setCredentialsEmailed(!google);
      setSetupState("done");
      setOutcome("ready");
      return undefined;
    }

    let cancelled = false;
    setSetupState("working");
    (async () => {
      const result = await finalizeSubscriptionAfterPayment();
      if (cancelled) return;
      if (result.email) setWorkEmail(result.email);
      if (result.ok && (result.googleSignIn || result.credentialsEmailed)) {
        applySuccess(result);
        return;
      }
      setGoogleSignIn(result.googleSignIn === true);
      setSetupState("error");
      setProvisionNote(result.provisionWarning || result.error || "Vendor account setup did not finish.");
      setOutcome("success");
    })();
    return () => { cancelled = true; };
  }, []);

  async function retrySetup() {
    setProvisionNote("");
    setSetupState("working");
    const result = await finalizeSubscriptionAfterPayment(workEmail);
    if (result.email) setWorkEmail(result.email);
    if (result.ok && (result.googleSignIn || result.credentialsEmailed)) {
      applySuccess(result);
      return;
    }
    setGoogleSignIn(result.googleSignIn === true);
    setSetupState("error");
    setProvisionNote(result.error || "Vendor account setup did not finish.");
  }

  const failed = outcome === "failed";
  const success = outcome === "success" || outcome === "ready";
  const googleReady = googleSignIn && setupState === "done";
  const copies = {
    checking: {
      eyebrow: "Payment",
      title: "Confirming with the gateway",
      message: "Please wait while we verify the payment result.",
    },
    failed: {
      eyebrow: "Payment declined",
      title: "Payment was not completed",
      message: "The gateway did not approve this payment. Your signup details are saved, and you are not subscribed yet.",
    },
    missing: {
      eyebrow: "Payment",
      title: "No payment result",
      message: "This page opens after Paycorp returns from checkout.",
    },
    success: {
      eyebrow: "Payment successful",
      title: "Your payment was approved",
      message: setupState === "working"
        ? googleSignIn
          ? "Creating your vendor account. You can sign in with Google when this finishes."
          : "Creating your vendor account and emailing login details to your work address…"
        : googleSignIn
          ? "Thank you. Sign in with the same Google account to open the vendor portal. A password email is not sent for Google sign-up."
          : credentialsEmailed && workEmail
            ? `Vendor login details were emailed to ${workEmail}. Sign in from the vendor login link in that email when you are ready.`
            : "Thank you. We are setting up your vendor account and will email login details to your work address.",
    },
    ready: {
      eyebrow: "Payment successful",
      title: "Subscription payment complete",
      message: googleSignIn
        ? "Your vendor account is ready. Sign in with the same Google account to open the vendor portal. A password email is not sent for Google sign-up."
        : credentialsEmailed && workEmail
          ? `Your vendor account is ready. Login details were emailed to ${workEmail}. Sign in from the vendor login link in that email to continue.`
          : "Your payment was approved and your subscription is active. Check your email for vendor login details.",
    },
  };
  const copy = copies[outcome] ?? copies.checking;

  return (
    <main id="main">
      <section className="page-intro payment-result" data-outcome={outcome}>
        <div className="wrap">
          <article className="payment-result-card" aria-live="polite">
            <div className="payment-result-header">
              <p className="payment-mark" aria-hidden="true">{success ? "✓" : failed ? "!" : "…"}</p>
              <p className="eyebrow">{copy.eyebrow}</p>
            </div>
            <h1>{copy.title}</h1>
            <p>{copy.message}</p>
            {provisionNote && success && setupState === "error" && (
              <p className="fine form-error" role="alert">{provisionNote}</p>
            )}
            {provisionNote && success && setupState !== "error" && (
              <p className="fine" role="status">{provisionNote}</p>
            )}
            {success && (
              <ul className="payment-next">
                <li>Your card payment was accepted by the gateway.</li>
                <li>
                  {googleSignIn
                    ? "Sign in with Google using the same account to open the vendor portal. No login email is sent."
                    : "Vendor login details are sent to the email you used at checkout."}
                </li>
              </ul>
            )}
            <div className="actions">
              {success && setupState === "error" && (
                <button className="button outline" type="button" disabled={setupState === "working"} onClick={retrySetup}>
                  Retry account setup
                </button>
              )}
              {googleReady && (
                <GoogleSignInButton href="/api/auth/google?intent=login" label="Sign in with Google" />
              )}
              {failed && <a className="button" href="/account/signup/?open=1">Try payment again</a>}
              {!success && outcome !== "checking" && <a className="button outline" href="/">Back to homepage</a>}
              {success && <a className="button outline" href="/">Back to homepage</a>}
            </div>
          </article>
        </div>
      </section>
    </main>
  );
}
