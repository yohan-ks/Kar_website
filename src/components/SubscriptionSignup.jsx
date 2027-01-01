import React, { useContext, useEffect, useId, useRef, useState } from "react";
import destinations from "../../account-links.json";
import { SubscriptionConnection } from "../visitor-country.js";
import { useSiteCopy } from "./SiteLanguage.jsx";
import GoogleSignInButton from "./GoogleSignInButton.jsx";
import PasswordField from "./PasswordField.jsx";
import AccountDemo from "./AccountDemo.jsx";
import TermsDocument, { termsVersion } from "./TermsDocument.jsx";
import { readSignedInEmail } from "../account-session.js";
import { readSignupWelcomeCookie } from "../vendor-portal.js";
import { readGoogleResumeAccount, shouldApplySignupResume } from "../google-resume-account.mjs";
import { markGoogleSignupHandoff } from "../signup-abandon.mjs";
import {
  clearPersistedSubscribedOffer,
  persistSubscribedOffer,
  readPersistedSubscribedOffer,
} from "../subscription-notices.mjs";

export const hasOnlineSignup = Boolean(destinations.signup || destinations.signupGoogle);

export default function SubscriptionSignup({ ready = false, openOnArrival = false, planHeadingId, planId, featured = false, demo = false, dialogId: dialogIdProp, dialogRef, hideTrigger = false, triggerRef }) {
  const dialog = useRef(null);
  function rememberDialog(node) {
    dialog.current = node;
    if (dialogRef) dialogRef.current = node;
  }
  const trigger = useRef(null);
  const termsDialog = useRef(null);
  const termsTrigger = useRef(null);
  const openedOnArrival = useRef(false);
  const heading = useId();
  const generatedDialogId = useId();
  const dialogId = dialogIdProp || generatedDialogId;
  const [formVersion, setFormVersion] = useState(0);
  const [resumeEmail, setResumeEmail] = useState("");
  const [resumeAt, setResumeAt] = useState("");
  const [resumeSavedPlanId, setResumeSavedPlanId] = useState("");
  const [resumeSavedProfile, setResumeSavedProfile] = useState(null);
  const [resumeCheckoutStep, setResumeCheckoutStep] = useState("");
  const [resumeTeamSize, setResumeTeamSize] = useState(0);
  const [subscribedPrompt, setSubscribedPrompt] = useState(null);
  const [signedInEmail, setSignedInEmail] = useState("");
  const [error, setError] = useState("");
  const [accepted, setAccepted] = useState(false);
  const [termsOpen, setTermsOpen] = useState(false);
  const formId = dialogId + "-email-form";
  const termsId = dialogId + "-terms";
  const checkboxId = termsId + "-accept";
  const { status } = useContext(SubscriptionConnection);
  const { copy } = useSiteCopy();
  const blocked = !demo && hasOnlineSignup && (status === "vpn" || status === "unavailable");
  const emailAvailable = !demo && Boolean(destinations.signup) && !blocked;
  const googleAvailable = !demo && Boolean(destinations.signupGoogle) && !blocked;

  useEffect(() => {
    function readAccount() { setSignedInEmail(readSignedInEmail()); }
    readAccount();
    window.addEventListener("karstation-account-changed", readAccount);
    window.addEventListener("karstation-account-cleared", readAccount);
    return () => {
      window.removeEventListener("karstation-account-changed", readAccount);
      window.removeEventListener("karstation-account-cleared", readAccount);
    };
  }, []);

  function resumeEmailFromPage() {
    const params = new URLSearchParams(window.location.search);
    return readGoogleResumeAccount(params)
      || readSignedInEmail()
      || sessionStorage.getItem("karstation-signup-created")
      || readSignupWelcomeCookie().email
      || "";
  }

  useEffect(() => {
    if (!ready || blocked || !openOnArrival || openedOnArrival.current) return;
    const params = new URLSearchParams(window.location.search);
    if (params.get("resume") === "checkout" || params.get("resume") === "plan") return;
    openedOnArrival.current = true;
    const email = resumeEmailFromPage();
    if (email) {
      setResumeEmail(email);
      setResumeAt(planId ? "checkout" : "plan");
    }
    dialog.current?.showModal();
  }, [ready, blocked, openOnArrival]);

  useEffect(() => {
    if (blocked) return;
    const params = new URLSearchParams(window.location.search);
    const resume = params.get("resume");
    if (resume !== "checkout" && resume !== "plan") return;
    const email = resumeEmailFromPage();
    if (!email) return;
    setResumeEmail(email);
    setResumeAt(resume === "checkout" ? "checkout" : "plan");
    dialog.current?.showModal();
  }, [ready, blocked]);

  useEffect(() => {
    const viewport = window.visualViewport;
    const modal = dialog.current;
    if (!viewport || !modal) return;

    function fitVisibleViewport() {
      if (!modal.open) return;
      const keyboardReducedViewport = viewport.scale === 1 && window.innerHeight - viewport.height > 100;
      modal.toggleAttribute("data-compact-viewport", keyboardReducedViewport);
      if (!keyboardReducedViewport) return;

      modal.style.setProperty("--signup-visible-height", `${viewport.height}px`);
      modal.style.setProperty("--signup-visible-top", `${viewport.offsetTop}px`);
    }

    viewport.addEventListener("resize", fitVisibleViewport);
    viewport.addEventListener("scroll", fitVisibleViewport);
    return () => {
      viewport.removeEventListener("resize", fitVisibleViewport);
      viewport.removeEventListener("scroll", fitVisibleViewport);
      modal.removeAttribute("data-compact-viewport");
    };
  }, []);

  function submit(event) {
    if (!emailAvailable || !accepted || !event.currentTarget.elements.termsAccepted?.checked) {
      event.preventDefault();
      return;
    }
    const { password, confirmation } = event.currentTarget.elements;
    if (password.value === confirmation.value) {
      setError("");
      return;
    }
    event.preventDefault();
    setError("Passwords do not match. Enter the same password in both fields.");
    confirmation.focus();
  }

  function openSubscribedOffer(offer) {
    if (!offer?.email) return false;
    setSubscribedPrompt({
      email: offer.email,
      sessionUrl: offer.sessionUrl || "",
    });
    setResumeEmail("");
    setResumeAt("");
    setResumeSavedPlanId("");
    setResumeSavedProfile(null);
    setResumeCheckoutStep("");
    setResumeTeamSize(0);
    setFormVersion(version => version + 1);
    clearPersistedSubscribedOffer();
    dialog.current?.showModal();
    return true;
  }

  useEffect(() => {
    function resume(event) {
      const wanted = event.detail?.planId || "";
      if (wanted && planId && wanted !== planId) return;
      if (!wanted && planId) return;
      const email = event.detail?.email || "";
      if (!shouldApplySignupResume({ incomingEmail: email })) return;
      setResumeEmail(email);
      setResumeAt(event.detail?.resumeAt || "");
      setResumeSavedPlanId(event.detail?.savedPlanId || event.detail?.planId || "");
      setResumeSavedProfile(event.detail?.savedProfile || null);
      setResumeCheckoutStep(event.detail?.checkoutStep || "");
      setResumeTeamSize(Number(event.detail?.teamSize) || 0);
      setSubscribedPrompt(null);
      setFormVersion(version => version + 1);
      dialog.current?.showModal();
    }
    function showSubscribedPrompt(event) {
      const wanted = event.detail?.planId || "";
      if (wanted && planId && wanted !== planId) return;
      if (!wanted && planId) return;
      const offer = {
        email: event.detail?.email || "",
        sessionUrl: event.detail?.sessionUrl || "",
      };
      persistSubscribedOffer(offer);
      openSubscribedOffer(offer);
    }
    window.addEventListener("karstation-signup-resume", resume);
    window.addEventListener("karstation-subscribed-prompt", showSubscribedPrompt);
    return () => {
      window.removeEventListener("karstation-signup-resume", resume);
      window.removeEventListener("karstation-subscribed-prompt", showSubscribedPrompt);
    };
  }, [hideTrigger, planId]);

  useEffect(() => {
    if (blocked) return;
    const params = new URLSearchParams(window.location.search);
    if (params.get("open") === "1" && params.get("resume") === "checkout") {
      const email = resumeEmailFromPage();
      if (email) {
        setResumeEmail(email);
        setResumeAt("checkout");
        dialog.current?.showModal();
      }
    }
  }, [blocked]);

  useEffect(() => {
    if (!ready || blocked) return;
    if (!planId) {
      const persisted = readPersistedSubscribedOffer();
      if (persisted && openSubscribedOffer(persisted)) return;
    }
    const params = new URLSearchParams(window.location.search);
    if (!planId && params.get("subscribed") === "1") {
      const welcome = readSignupWelcomeCookie();
      if (welcome.email || welcome.sessionUrl) {
        openSubscribedOffer(welcome);
      }
    }
  }, [ready, blocked]);

  function openSubscription() {
    if (signedInEmail) {
      setResumeEmail(signedInEmail);
      setResumeAt(planId ? "checkout" : "plan");
      setResumeSavedPlanId(planId || "");
      setFormVersion(version => version + 1);
    }
    dialog.current?.showModal();
  }

  function close() {
    dialog.current?.removeAttribute("data-compact-viewport");
    setError("");
    setAccepted(false);
    setResumeEmail("");
    setResumeAt("");
    setResumeSavedPlanId("");
    setResumeSavedProfile(null);
    setResumeCheckoutStep("");
    setResumeTeamSize(0);
    setFormVersion(version => version + 1);
    (triggerRef || trigger).current?.focus();
  }

  const termsConsent = (
    <div className="signup-terms-consent">
      <div>
        <input id={checkboxId} form={emailAvailable ? formId : undefined}
          type="checkbox" name="termsAccepted" value="yes" required checked={accepted}
          onChange={event => setAccepted(event.target.checked)} />
        <label htmlFor={checkboxId}>{copy("I agree to the KARSTATION Terms and Conditions.")}</label>
      </div>
      <button className="signup-terms-link" type="button" ref={termsTrigger}
        aria-haspopup="dialog" aria-controls={termsId} onClick={() => {
          termsDialog.current?.showModal();
          setTermsOpen(true);
        }}>
        Read the Terms and Conditions
      </button>
    </div>
  );

  return (
    <>
      {!hideTrigger && <button className={featured || (!planHeadingId && hasOnlineSignup) ? "button" : "button outline"}
        ref={trigger} type="button" disabled={blocked} aria-haspopup="dialog" aria-controls={dialogId}
        aria-describedby={planHeadingId}         onClick={openSubscription}>
        {signedInEmail ? "Continue subscription" : "Sign Up"}
      </button>}
      <dialog className="connection-dialog subscription-signup" id={dialogId} ref={rememberDialog}
        aria-labelledby={heading} onClose={close}>
        <div className="subscription-signup-heading">
          <h2 id={heading}>{signedInEmail ? "Continue your subscription" : "Create your KARSTATION account"}</h2>
          <button type="button" className="subscription-signup-close" aria-label={copy("Close signup")}
            onClick={() => dialog.current?.close()}>
            <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
              <path d="m6 6 12 12M18 6 6 18" />
            </svg>
          </button>
        </div>
        {emailAvailable || googleAvailable ? (
          <div className="account-fields" tabIndex={0} role="region" aria-label={copy("Signup methods")}>
            {termsConsent}
            {googleAvailable && <GoogleSignInButton href={accepted ? destinations.signupGoogle : undefined} onClick={accepted ? markGoogleSignupHandoff : undefined} />}
            {googleAvailable && emailAvailable && <div className="account-divider">or use email</div>}
            {emailAvailable && (
              <form key={formVersion} id={formId} method="post" action={destinations.signup}
                onSubmit={submit} onInput={() => error && setError("")}>
                <fieldset>
                  <input type="hidden" name="termsVersion" value={termsVersion} />
                  <label htmlFor={dialogId + "-email"}>Email address</label>
                  <input id={dialogId + "-email"} type="email" name="email" inputMode="email"
                    autoComplete="email" maxLength={254} required />
                  <PasswordField label="Password" name="password" />
                  <p className="fine">Use at least 15 characters. A passphrase works well.</p>
                  <PasswordField label="Confirm password" name="confirmation" />
                  {error && <p role="alert">{copy(error)}</p>}
                  <button className="button" type="submit" disabled={!accepted}>Create account</button>
                </fieldset>
              </form>
            )}
          </div>
        ) : (
          <div className="account-fields">
            <AccountDemo key={formVersion} initialPlan={planId} resumeEmail={resumeEmail} resumeAt={resumeAt}
              resumeSavedPlanId={resumeSavedPlanId} resumeSavedProfile={resumeSavedProfile}
              resumeCheckoutStep={resumeCheckoutStep} resumeTeamSize={resumeTeamSize}
              subscribedPrompt={subscribedPrompt} onSubscribedDismiss={() => setSubscribedPrompt(null)}
              termsConsent={termsConsent} termsAccepted={accepted} onRestart={() => setAccepted(false)}
              onPause={() => dialog.current?.close()} />
          </div>
        )}
      </dialog>
      <dialog id={termsId} className="connection-dialog signup-terms-dialog"
        aria-labelledby={termsId + "-heading"} ref={termsDialog} onClose={() => {
          setTermsOpen(false);
          termsTrigger.current?.focus();
        }}>
        <div className="signup-terms-heading">
          <h2 id={termsId + "-heading"}>KARSTATION Terms and Conditions</h2>
          <button type="button" className="signup-terms-close button outline"
            onClick={() => termsDialog.current?.close()}>Close</button>
        </div>
        {termsOpen && <div className="signup-terms-body" role="region" aria-label={copy("Terms and Conditions")} tabIndex={0}>
          <TermsDocument scheduleId={termsId + "-usage"} />
        </div>}
      </dialog>
    </>
  );
}
