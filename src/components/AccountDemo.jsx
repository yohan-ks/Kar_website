import React, { useContext, useEffect, useId, useRef, useState } from "react";
import GoogleSignInButton from "./GoogleSignInButton.jsx";
import PasswordField from "./PasswordField.jsx";
import { LocalizedText, useSiteCopy } from "./SiteLanguage.jsx";
import { legalDocumentUrl } from "../legal-translation.js";
import { termsVersion } from "./TermsDocument.jsx";
import countries from "../data/phone-countries.json";
import DemoSubscriptionDetails, { DemoInvoice } from "./DemoSubscriptionDetails.jsx";
import { resolveDemoDiscount, resolveDemoDiscountStatus } from "../data/subscription-demo-discount.js";
import { inspectionCentreBusinessType, inspectionCentreOffer, monthlyPrice, quoteQuantity, reviewBusinessTypes, subscriptionInvoiceAmounts, subscriptionPlans, usd } from "../data/subscription-plans.js";
import { VisitorCountry, countryName, pricingRegion } from "../visitor-country.js";
import { readPendingCheckout, savePendingCheckout } from "../checkout-cart.js";
import {
  clearCheckoutProgress,
  readCheckoutProgress,
  resolveResumeStep,
  saveCheckoutProgress,
} from "../checkout-progress.js";
import { readSignedInEmail, showSignedIn } from "../account-session.js";
import {
  openVendorPortal,
  followVendorSessionUrl,
  readSignupWelcomeCookie,
  signInAndOpenVendorPortal,
} from "../vendor-portal.js";
import { consumeGoogleSignupHandoff, markGoogleSignupHandoff, shouldAbandonUnfinishedSignup } from "../signup-abandon.mjs";
import { clearGoogleCheckoutMarks, isGoogleCheckoutSession, splitCheckoutContact } from "../subscription-post-payment.mjs";
const stages = ["Account", "Plan", "Details", "Payment"];
const screens = {
  account: ["Create your account", 0],
  created: ["Congratulations!", 0],
  later: ["Checkout paused", 0],
  plan: ["Choose a plan", 1],
  company: ["Company details", 2],
  person: ["Contact details", 2],
  phone: ["Mobile number", 2],
  users: ["Number of users", 2],
  requested: ["Request sent", 2],
  review: ["Review your subscription", 3],
  checkout: ["Card details", 3],
  paid: ["Payment confirmed", 3],
  activated: ["Free subscription confirmed", 3],
  "signed-in": ["Account", 0],
  subscribed: ["Existing subscription", 0],
};
const previousDetail = { company: "plan", person: "company", phone: "person", users: "phone" };
const nextDetail = { company: "person", person: "phone", phone: "users", users: "review" };
const sampleDetails = {
  business: "",
  type: "Independent workshop",
  registrationCountry: null,
  firstName: "",
  lastName: "",
  email: "",
  phoneCountry: "LK",
  phone: "",
};
const plans = Object.entries(subscriptionPlans);
const samplePassword = "Sample-passphrase-2026";

const createdAccountKey = "karstation-signup-created";
const checkoutStartedKey = "karstation-checkout-started";
const signupCompletedKey = "karstation-signup-completed";
const paymentHandoffKey = "karstation-payment-handoff";
function subscriptionStep(resumeEmail, resumeAt, initialPlan) {
  if (!resumeEmail) return "account";
  if (resumeAt === "plan") return "plan";
  if (resumeAt === "checkout") return subscriptionPlans[initialPlan] ? "company" : "plan";
  return "created";
}

function profileToDetails(accountEmail, savedProfile, current) {
  if (!savedProfile || typeof savedProfile !== "object") {
    return { ...current, email: accountEmail };
  }
  const country = typeof savedProfile.country === "string" ? savedProfile.country.trim() : "";
  const match = countries.find(entry => entry.name === country || entry.code === country);
  return {
    ...current,
    email: accountEmail,
    firstName: savedProfile.firstName || current.firstName,
    lastName: savedProfile.lastName || current.lastName,
    business: savedProfile.company || current.business,
    type: savedProfile.businessType || current.type,
    phone: savedProfile.phone || current.phone,
    registrationCountry: match || current.registrationCountry,
  };
}

function resumeDetailStep(planKey, details, requestedTeam) {
  if (!planKey || !subscriptionPlans[planKey]) return "plan";
  if (!details.business?.trim()) return "company";
  if (!details.firstName?.trim() || !details.lastName?.trim()) return "person";
  if (!details.phone?.trim()) return "phone";
  const plan = subscriptionPlans[planKey];
  if (plan.quote && !requestedTeam) return "users";
  return "review";
}

function detailsFromStoredProgress(progress, current) {
  if (!progress?.details || typeof progress.details !== "object") return current;
  const stored = progress.details;
  const countryKey = stored.registrationCountry;
  const match = countryKey
    ? countries.find(entry => entry.code === countryKey || entry.iso === countryKey || entry.name === countryKey)
    : null;
  return {
    ...current,
    business: stored.business ?? current.business,
    type: stored.type ?? current.type,
    registrationCountry: match || current.registrationCountry,
    firstName: stored.firstName ?? current.firstName,
    lastName: stored.lastName ?? current.lastName,
    email: stored.email ?? current.email,
    phoneCountry: stored.phoneCountry ?? current.phoneCountry,
    phone: stored.phone ?? current.phone,
  };
}

const persistedCheckoutSteps = new Set(["plan", "company", "person", "phone", "users", "review", "checkout"]);

export default function AccountDemo({
  signIn = false,
  initialPlan = "",
  termsConsent,
  termsAccepted = false,
  onRestart,
  onPause,
  resumeEmail = "",
  resumeAt = "",
  resumeSavedPlanId = "",
  resumeSavedProfile = null,
  resumeCheckoutStep = "",
  resumeTeamSize = 0,
  subscribedPrompt = null,
  onSubscribedDismiss,
}) {
  const [step, setStep] = useState(() => {
    if (subscribedPrompt?.email) return "subscribed";
    if (resumeEmail && resumeAt === "checkout") {
      const progress = readCheckoutProgress(resumeEmail);
      if (progress?.step && persistedCheckoutSteps.has(progress.step)) {
        const progressPlan = progress.planId || initialPlan;
        if (progress.step !== "plan" && !subscriptionPlans[progressPlan]) return "plan";
        return progress.step;
      }
    }
    return subscriptionStep(resumeEmail, resumeAt, initialPlan);
  });
  const [planId, setPlanId] = useState(initialPlan);
  const [declined, setDeclined] = useState(false);
  const [editFromReview, setEditFromReview] = useState(null);
  const [cardReady, setCardReady] = useState(false);
  const [showCredentials, setShowCredentials] = useState(signIn);
  const [signupEmail, setSignupEmail] = useState("");
  const [signupPassword, setSignupPassword] = useState("");
  const [signupConfirmation, setSignupConfirmation] = useState("");
  const [credentialError, setCredentialError] = useState("");
  const [signupPending, setSignupPending] = useState(false);
  const [subscribedOffer, setSubscribedOffer] = useState(() => subscribedPrompt || null);
  const [portalPending, setPortalPending] = useState(false);
  const [portalError, setPortalError] = useState("");
  const [signedUpEmail, setSignedUpEmail] = useState(resumeEmail);
  const [requestPending, setRequestPending] = useState(false);
  const [requestError, setRequestError] = useState("");
  const [requestEmail, setRequestEmail] = useState("");
  const [details, setDetails] = useState(sampleDetails);
  const [requestedTeam, setRequestedTeam] = useState(null);
  const [discountCode, setDiscountCode] = useState("");
  const [discountStatus, setDiscountStatus] = useState("none");
  const title = useRef(null);
  const paymentAction = useRef(null);
  const pauseKey = `karstation-demo-checkout-paused:${termsVersion}:${initialPlan || "signup"}`;
  const groupId = useId();
  const canContinue = signIn || termsAccepted;
  const country = useContext(VisitorCountry);
  const { language } = useSiteCopy();
  const region = pricingRegion(country);
  const plan = subscriptionPlans[planId];
  const isInspectionCentre = details.type === inspectionCentreBusinessType;
  const registrationCountry = details.registrationCountry ?? country;
  const offer = inspectionCentreOffer(registrationCountry, details.type);
  const billingPlan = offer ?? plan;
  const team = requestedTeam ?? String(plan?.includedTeamSize ?? "");
  const teamSize = offer?.includedTeamSize ?? quoteQuantity(team);
  const fairTradeDiscountCents = plan && !offer && discountStatus === "applied"
    ? resolveDemoDiscount(discountCode, plan, region).cents
    : 0;
  const invoice = plan && !offer ? subscriptionInvoiceAmounts(plan, region, teamSize, fairTradeDiscountCents) : null;
  const price = offer
    ? usd(offer.monthlyBaseCents - offer.monthlyDiscountCents)
    : invoice ? usd(invoice.totalCents) : "";
  const diallingCode = countries.find(({ iso }) => iso === details.phoneCountry)?.dial;
  const isDetails = Object.hasOwn(nextDetail, step);
  const invoiceVisible = isDetails || step === "review" || step === "checkout";
  const [currentTitle, stageIndex] = screens[step] || screens.account;
  const isOutcome = ["created", "later", "paid", "activated", "subscribed"].includes(step);

  useEffect(() => {
    if (!subscribedPrompt?.email) return;
    setSubscribedOffer(subscribedPrompt);
    setStep("subscribed");
  }, [subscribedPrompt]);

  useEffect(() => {
    if (step !== "account" || signIn) return;
    const params = new URLSearchParams(window.location.search);
    if (params.get("subscribed") !== "1") return;
    const welcome = readSignupWelcomeCookie();
    if (!welcome.email) return;
    setSubscribedOffer(welcome);
    setStep("subscribed");
  }, [step, signIn]);
  const contact = [details.firstName, details.lastName].map(value => value.trim()).filter(Boolean).join(" ");
  const payNow = async () => {
    const amount = Number(String(price).replace(/[^0-9.]/g, ""));
    const orderEmail = (signedUpEmail || details.email).trim();
    const googleCheckout = isGoogleCheckoutSession(orderEmail);
    const names = splitCheckoutContact({
      contactName: contact,
      firstName: details.firstName,
      lastName: details.lastName,
    });
    const order = {
      planId,
      planName: billingPlan?.name || "",
      users: teamSize,
      amountUsd: Number.isFinite(amount) ? amount : 0,
      currency: "USD",
      country: countryName(isInspectionCentre ? registrationCountry : country),
      company: details.business.trim(),
      businessType: details.type,
      contactName: contact,
      firstName: names.firstName,
      lastName: names.lastName,
      email: orderEmail,
      phone: details.phone.trim() ? `${diallingCode || ""} ${details.phone.trim()}`.trim() : "",
      siteOrigin: window.location.origin,
      ...(googleCheckout ? { googleAccount: true, authProvider: "google" } : {}),
    };
    try {
      sessionStorage.setItem(paymentHandoffKey, order.email || sessionStorage.getItem(createdAccountKey) || "payment");
      sessionStorage.setItem("karstation-checkout-profile", JSON.stringify(order));
    } catch { /* The payment page still returns here if it is left. */ }
    clearPausedCheckout();
    setRequestPending(true);
    setRequestError("");
    try {
      try {
        await fetch("/api/subscription/checkout-profile", {
          method: "POST",
          credentials: "same-origin",
          headers: { Accept: "application/json", "Content-Type": "application/json" },
          body: JSON.stringify(order),
        });
      } catch { /* Payment start still stores the profile when this call is unavailable. */ }
      const response = await fetch("/api/payments/start", {
        method: "POST",
        headers: { Accept: "application/json", "Content-Type": "application/json" },
        body: JSON.stringify(order),
      });
      const data = await response.json().catch(() => ({}));
      let page;
      try { page = new URL(data.paymentPageUrl); } catch { page = null; }
      const paycorpCheckout = page?.protocol === "https:"
        && (page.hostname === "paycorp.lk" || page.hostname.endsWith(".paycorp.lk"));
      const localHost = window.location.hostname === "127.0.0.1" || window.location.hostname === "localhost";
      const localCheckout = localHost && page && (page.hostname === "127.0.0.1" || page.hostname === "localhost")
        && page.pathname === "/api/payments/dev-redirect";
      if (!response.ok || !page || (!paycorpCheckout && !localCheckout)) {
        setRequestError(data.error || "The payment page could not be opened.");
        return;
      }
      window.location.assign(page.href);
    } catch {
      setRequestError("The payment page could not be opened.");
    } finally {
      setRequestPending(false);
    }
  };

  useEffect(() => {
    if (!resumeEmail) return;
    if (resumeAt === "checkout" || resumeAt === "plan") {
      continueUnsubscribedSubscription(resumeEmail, {
        resumeAt,
        savedPlanId: resumeSavedPlanId || initialPlan,
        savedProfile: resumeSavedProfile,
        savedCheckoutStep: resumeCheckoutStep,
        savedTeamSize: resumeTeamSize,
      });
      return;
    }
    if (signIn) return;
    setSignedUpEmail(resumeEmail);
    setDetails(current => ({ ...current, email: resumeEmail }));
    setStep(subscriptionStep(resumeEmail, resumeAt, initialPlan));
  }, [
    resumeAt,
    resumeEmail,
    initialPlan,
    signIn,
    resumeSavedPlanId,
    resumeSavedProfile,
    resumeCheckoutStep,
    resumeTeamSize,
  ]);

  useEffect(() => {
    if (signIn || step !== "created" || !signedUpEmail) return;
    let cancelled = false;
    (async () => {
      try {
        const response = await fetch("/api/subscription/check-email", {
          method: "POST",
          credentials: "same-origin",
          headers: { Accept: "application/json", "Content-Type": "application/json" },
          body: JSON.stringify({ email: signedUpEmail }),
        });
        const data = await response.json().catch(() => ({}));
        if (cancelled || !response.ok) return;
        if (data.subscribed === true) {
          setSubscribedOffer({ email: data.email || signedUpEmail, sessionUrl: "" });
          setStep("subscribed");
          return;
        }
        if (data.exists === true) {
          setStep(planId && subscriptionPlans[planId] ? "company" : "plan");
        }
      } catch { /* The congratulations step still offers checkout. */ }
    })();
    return () => { cancelled = true; };
  }, [step, signedUpEmail, signIn, planId]);

  useEffect(() => {
    try {
      if (!signIn && !resumeEmail && sessionStorage.getItem(pauseKey) === "1" && readPendingCheckout()) setStep("later");
      else if (sessionStorage.getItem(pauseKey) === "1" && !readPendingCheckout()) sessionStorage.removeItem(pauseKey);
    } catch {
      // The demo can still run when browser storage is blocked.
    }
  }, [pauseKey, resumeEmail, signIn]);

  useEffect(() => {
    function abandonOnLeave() { abandonUnfinishedSignup(); }
    window.addEventListener("pagehide", abandonOnLeave);
    return () => {
      window.removeEventListener("pagehide", abandonOnLeave);
    };
  }, []);

  useEffect(() => {
    if (step === "paid" || step === "activated") clearPausedCheckout();
  }, [step]);

  useEffect(() => {
    const email = (signedUpEmail || details.email || "").trim().toLowerCase();
    if (!email || !persistedCheckoutSteps.has(step)) return;
    saveCheckoutProgress({
      email,
      planId: planId || "",
      step,
      requestedTeam: requestedTeam || 0,
      details: {
        business: details.business,
        type: details.type,
        registrationCountry: details.registrationCountry?.code || details.registrationCountry?.iso || "",
        firstName: details.firstName,
        lastName: details.lastName,
        email: details.email,
        phoneCountry: details.phoneCountry,
        phone: details.phone,
      },
    });
    if (!signedUpEmail && !readSignedInEmail()) return;
    const timer = window.setTimeout(() => {
      const billing = subscriptionPlans[planId];
      const countryLabel = countryName(isInspectionCentre ? registrationCountry : country);
      void fetch("/api/subscription/checkout-profile", {
        method: "POST",
        credentials: "same-origin",
        headers: { Accept: "application/json", "Content-Type": "application/json" },
        keepalive: true,
        body: JSON.stringify({
          email,
          planId: planId || "",
          planName: billing?.name || "",
          amountUsd: invoice ? invoice.totalCents / 100 : 0,
          company: details.business.trim(),
          businessType: details.type,
          firstName: details.firstName.trim(),
          lastName: details.lastName.trim(),
          country: countryLabel,
          phone: details.phone.trim()
            ? `${diallingCode || ""} ${details.phone.trim()}`.trim()
            : "",
          checkoutStep: step,
          users: requestedTeam || teamSize || 0,
        }),
      }).catch(() => { /* Local progress still restores the step. */ });
    }, 600);
    return () => window.clearTimeout(timer);
  }, [
    step,
    planId,
    details,
    requestedTeam,
    signedUpEmail,
    country,
    registrationCountry,
    isInspectionCentre,
    diallingCode,
    invoice,
    teamSize,
  ]);

  useEffect(() => {
    function clearSavedCart() {
      clearPausedCheckout();
      setPlanId("");
      setStep("plan");
    }
    window.addEventListener("karstation-cart-cleared", clearSavedCart);
    return () => window.removeEventListener("karstation-cart-cleared", clearSavedCart);
  }, []);

  useEffect(() => {
    if (step !== "account") title.current?.focus();
  }, [step]);

  useEffect(() => {
    if (step === "checkout" && cardReady) paymentAction.current?.focus();
  }, [cardReady, declined]);

  const reviewRequest = reviewBusinessTypes.includes(details.type);

  useEffect(() => {
    if (!plan || offer) {
      setDiscountStatus("none");
      return;
    }
    if (!discountCode.trim()) {
      setDiscountStatus("none");
      return;
    }
    setDiscountStatus(resolveDemoDiscountStatus(discountCode, plan, region));
  }, [discountCode, plan, region, offer]);

  function continueDetails() {
    if (editFromReview && step !== "person") {
      finishReviewEdit();
      return;
    }
    if (step === "company" && reviewRequest) {
      sendBusinessRequest();
      return;
    }
    setStep(nextDetail[step]);
  }

  async function sendBusinessRequest() {
    const email = (signedUpEmail || details.email).trim();
    setRequestPending(true);
    setRequestError("");
    try {
      const response = await fetch("/api/auth/business-request", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email,
          businessName: details.business.trim(),
          businessType: details.type,
          contactName: `${details.firstName} ${details.lastName}`.trim(),
        }),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.error || "The request email could not be sent.");
      setRequestEmail(body.email || email);
      markSignupFinished();
      setStep("requested");
    } catch (error) {
      setRequestError(error.message || "The request email could not be sent.");
    } finally {
      setRequestPending(false);
    }
  }

  async function confirmInspection() {
    const email = (signedUpEmail || details.email).trim();
    setRequestPending(true);
    setRequestError("");
    try {
      const response = await fetch("/api/auth/inspection-access", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email,
          businessName: details.business.trim(),
          contactName: `${details.firstName} ${details.lastName}`.trim(),
        }),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.error || "The inspection roles could not be created.");
      setRequestEmail(body.emailed || email);
      markSignupFinished();
      setStep("activated");
    } catch (error) {
      setRequestError(error.message || "The inspection roles could not be created.");
    } finally {
      setRequestPending(false);
    }
  }

  function startAgain() {
    onRestart?.();
    setPlanId(initialPlan);
    setDeclined(false);
    setEditFromReview(null);
    setCardReady(false);
    setShowCredentials(false);
    setSignupEmail("");
    setSignupPassword("");
    setSignupConfirmation("");
    setCredentialError("");
    setSignupPending(false);
    setSignedUpEmail("");
    setDetails(sampleDetails);
    setRequestedTeam(null);
    clearPausedCheckout();
    setStep("account");
    requestAnimationFrame(() => title.current?.focus());
  }

  function useSampleAccount() {
    if (!canContinue) return;
    if (signIn) return;
    setStep("created");
  }

  async function signInWithStoredCredentials() {
    const email = signupEmail.trim();
    if (!email || !signupPassword) {
      setCredentialError("Enter your email and password.");
      return;
    }
    setCredentialError("");
    setSignupPending(true);
    try {
      const response = await fetch("/api/auth/login", {
        method: "POST",
        credentials: "same-origin",
        headers: { Accept: "application/json", "Content-Type": "application/json" },
        body: JSON.stringify({ username: email, password: signupPassword }),
      });
      const data = await response.json().catch(() => ({}));
      if (response.ok && data.subscribed === true) {
        showSignedIn(data.email || email);
        if (data.sessionUrl) {
          followVendorSessionUrl(data.sessionUrl);
          return;
        }
        try {
          await openVendorPortal();
        } catch {
          await signInAndOpenVendorPortal(email, signupPassword);
        }
        return;
      }
      if (response.ok && data.subscribed === false) {
        clearGoogleCheckoutMarks();
        continueUnsubscribedSubscription(data.email || email, {
          resumeAt: data.resumeAt || "checkout",
          savedPlanId: data.savedPlanId || "",
          savedProfile: data.savedProfile || null,
          savedCheckoutStep: data.checkoutStep || "",
          savedTeamSize: data.teamSize || 0,
        });
        return;
      }
      setCredentialError(data.error || "Those credentials were not accepted.");
    } catch {
      setCredentialError("Sign-in is unavailable.");
    } finally {
      setSignupPending(false);
    }
  }

  function continueCheckout() {
    const email = signedUpEmail || details.email || "";
    try { sessionStorage.removeItem(pauseKey); if (email) sessionStorage.setItem(checkoutStartedKey, email); } catch { /* Storage is optional. */ }
    setStep(plan ? "company" : "plan");
  }

  function rememberPausedCheckout() {
    try { savePendingCheckout(signedUpEmail || details.email || "", planId || initialPlan || ""); } catch { /* The icon is optional when storage is blocked. */ }
    window.dispatchEvent(new Event("karstation-checkout-changed"));
  }

  function clearPausedCheckout() {
    try { localStorage.removeItem("karstation-checkout-later"); } catch { /* Storage is optional. */ }
    clearCheckoutProgress();
    window.dispatchEvent(new Event("karstation-checkout-changed"));
  }

  function markSignupFinished() {
    const email = signedUpEmail || details.email || "";
    try { sessionStorage.setItem(signupCompletedKey, email); } catch { /* Storage is optional. */ }
    fetch("/api/auth/keep-signup", { method: "POST", keepalive: true });
  }

  function abandonUnfinishedSignup() {
    let email = "";
    let completed = "";
    let handoff = "";
    try {
      email = sessionStorage.getItem(createdAccountKey) || "";
      completed = sessionStorage.getItem(signupCompletedKey) || "";
      handoff = sessionStorage.getItem(paymentHandoffKey) || "";
    } catch {
      return;
    }
    if (!shouldAbandonUnfinishedSignup({
      email,
      completed,
      paymentHandoff: handoff,
      reason: "pagehide",
      googleHandoff: consumeGoogleSignupHandoff(),
    })) return;
    window.location.replace("/api/auth/abandon-signup");
  }

  function pauseCheckout() {
    rememberPausedCheckout();
    try { sessionStorage.setItem(pauseKey, "1"); } catch { /* Storage is optional. */ }
    onPause?.();
  }

  function openReviewEdit(destination) {
    setEditFromReview({ planId, details, requestedTeam });
    setStep(destination);
  }

  function cancelReviewEdit() {
    setPlanId(editFromReview.planId);
    setDetails(editFromReview.details);
    setRequestedTeam(editFromReview.requestedTeam);
    finishReviewEdit();
  }

  function toggleCredentials(show) {
    setCredentialError("");
    setShowCredentials(show);
    title.current?.focus();
  }

  function continueUnsubscribedSubscription(accountEmail, {
    resumeAt = "checkout",
    savedPlanId = "",
    savedProfile = null,
    savedCheckoutStep = "",
    savedTeamSize = 0,
  } = {}) {
    const normalized = String(accountEmail || "").trim().toLowerCase();
    setSignupPassword("");
    setSignupConfirmation("");
    setSignedUpEmail(accountEmail);
    showSignedIn(accountEmail);
    setCredentialError("");
    try { sessionStorage.setItem(createdAccountKey, accountEmail); } catch { /* Abandon still works from the signup cookie. */ }

    const localProgress = readCheckoutProgress(normalized);

    let nextPlanId = planId || initialPlan;
    if (savedPlanId && subscriptionPlans[savedPlanId]) {
      nextPlanId = savedPlanId;
    } else if (localProgress?.planId && subscriptionPlans[localProgress.planId]) {
      nextPlanId = localProgress.planId;
    } else {
      try {
        const saved = readPendingCheckout();
        if (saved?.email.trim().toLowerCase() === normalized && subscriptionPlans[saved.planId]) {
          nextPlanId = saved.planId;
        }
      } catch { /* Storage is optional. */ }
    }
    if (nextPlanId && subscriptionPlans[nextPlanId]) setPlanId(nextPlanId);

    let mergedDetails = profileToDetails(accountEmail, savedProfile, details);
    mergedDetails = detailsFromStoredProgress(localProgress, mergedDetails);
    try {
      const raw = sessionStorage.getItem("karstation-checkout-profile");
      if (raw) {
        const order = JSON.parse(raw);
        if (order && typeof order === "object") {
          const orderEmail = String(order.email || "").trim().toLowerCase();
          if (!orderEmail || orderEmail === normalized) {
            mergedDetails = profileToDetails(accountEmail, {
              firstName: order.firstName,
              lastName: order.lastName,
              company: order.company || order.business,
              businessType: order.businessType || order.type,
              phone: order.phone,
              country: order.country || order.registrationCountry?.name,
            }, mergedDetails);
          }
        }
      }
    } catch { /* Session profile is optional. */ }
    setDetails(mergedDetails);

    let nextTeam = requestedTeam;
    if (localProgress?.requestedTeam) nextTeam = localProgress.requestedTeam;
    else if (savedTeamSize > 0) nextTeam = savedTeamSize;
    if (nextTeam) setRequestedTeam(nextTeam);

    if (resumeAt === "plan" || !nextPlanId || !subscriptionPlans[nextPlanId]) {
      setStep(subscriptionStep(accountEmail, resumeAt, nextPlanId));
      return;
    }
    const inferred = resumeDetailStep(nextPlanId, mergedDetails, nextTeam);
    const remembered = savedCheckoutStep || localProgress?.step || "";
    setStep(resolveResumeStep(remembered, inferred));
  }

  async function createWithCredentials() {
    const email = signupEmail.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      setCredentialError("Enter a valid email address.");
      return;
    }
    if (signupPassword.length < 15 || signupPassword.length > 72) {
      setCredentialError("Use 15 to 72 characters.");
      return;
    }
    if (signupPassword !== signupConfirmation) {
      setCredentialError("Passwords do not match. Enter the same password in both fields.");
      return;
    }
    setCredentialError("");
    if (!signIn && await checkEmailBeforeSignup(email)) return;
    setSignupPending(true);
    try {
      const response = await fetch("/api/auth/signup", {
        method: "POST",
        headers: { Accept: "application/json", "Content-Type": "application/json" },
        body: JSON.stringify({ email, password: signupPassword }),
      });
      const data = await response.json().catch(() => ({}));
      if (data.code === "already-subscribed") {
        setSubscribedOffer({ email: data.email || email, sessionUrl: data.sessionUrl || "" });
        setCredentialError("");
        setStep("subscribed");
        return;
      }
      if (data.code === "account-exists") {
        setCredentialError(data.error || "An account already exists for that email. Sign in with that password to continue the subscription.");
        return;
      }
      if (data.existingAccount === true) {
        clearGoogleCheckoutMarks();
        continueUnsubscribedSubscription(data.email || email, {
          resumeAt: data.resumeAt || "checkout",
          savedPlanId: data.savedPlanId || "",
          savedProfile: data.savedProfile || null,
          savedCheckoutStep: data.checkoutStep || "",
          savedTeamSize: data.teamSize || 0,
        });
        return;
      }
      if (!response.ok || data.created !== true) {
        setCredentialError(data.error || "Sign-up is unavailable.");
        return;
      }
      setSignupPassword("");
      setSignupConfirmation("");
      setSignedUpEmail(data.email || email);
      showSignedIn(data.email || email);
      clearGoogleCheckoutMarks();
      try { sessionStorage.setItem(createdAccountKey, data.email || email); } catch { /* Abandon still works from the signup cookie. */ }
      setDetails(current => ({ ...current, email: data.email || email }));
      setStep("created");
    } catch {
      setCredentialError("Sign-up is unavailable.");
    } finally {
      setSignupPending(false);
    }
  }

  function finishReviewEdit() {
    setEditFromReview(null);
    setStep("review");
  }

  function declineSubscribedPortal() {
    setPortalError("");
    setSubscribedOffer(null);
    onSubscribedDismiss?.();
    setShowCredentials(false);
    setSignupEmail("");
    setSignupPassword("");
    setSignupConfirmation("");
    setCredentialError("");
    setStep("account");
    const url = new URL(window.location.href);
    url.searchParams.delete("subscribed");
    window.history.replaceState(null, "", `${url.pathname}${url.search}${url.hash}`);
  }

  async function confirmSubscribedPortal() {
    setPortalError("");
    setPortalPending(true);
    try {
      const offer = subscribedOffer || {};
      if (offer.sessionUrl) {
        followVendorSessionUrl(offer.sessionUrl);
        return;
      }
      if (signupPassword) {
        await signInAndOpenVendorPortal(offer.email || signupEmail.trim(), signupPassword);
        return;
      }
      const response = await fetch("/api/subscription/portal", {
        method: "POST",
        credentials: "same-origin",
        headers: { Accept: "application/json" },
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data.sessionUrl) {
        throw new Error(data.error || "The vendor portal could not be opened.");
      }
      setSubscribedOffer(current => ({ ...current, sessionUrl: data.sessionUrl }));
      openVendorSessionUrl(data.sessionUrl);
    } catch (error) {
      setPortalError(error.message || "The vendor portal could not be opened.");
    } finally {
      setPortalPending(false);
    }
  }

  async function checkEmailBeforeSignup(email) {
    const response = await fetch("/api/subscription/check-email", {
      method: "POST",
      credentials: "same-origin",
      headers: { Accept: "application/json", "Content-Type": "application/json" },
      body: JSON.stringify({ email }),
    });
    const data = await response.json().catch(() => ({}));
    if (response.ok && data.subscribed === true) {
      setSubscribedOffer({ email: data.email || email, sessionUrl: "" });
      setSignedUpEmail(data.email || email);
      setStep("subscribed");
      return true;
    }
    return false;
  }

  return (
    <section className={invoiceVisible ? "account-demo demo-with-invoice" : "account-demo"} aria-label="Subscription">
      <div className="demo-heading-line">
        {!signIn && !isOutcome && step !== "subscribed" && (
          <div className="demo-progress">
            <p aria-current="step">{offer && stageIndex === 3 ? "Review" : stages[stageIndex]} · {stageIndex + 1} of {stages.length}</p>
            <div className="demo-progress-track" aria-hidden="true">
              {stages.map((stage, index) => <span key={stage} data-reached={index <= stageIndex} />)}
            </div>
          </div>
        )}
      </div>
      <div className={isOutcome ? "demo-title demo-title-outcome" : "demo-title"}>
        {isOutcome && <span aria-hidden="true">{step === "later" ? "Ⅱ" : "✓"}</span>}
        <h3 ref={title} tabIndex={-1}><LocalizedText message={step === "account" && signIn ? "Sign in with credentials" : currentTitle} /></h3>
      </div>
      {step === "account" && !signIn && <p className="signup-lead">
        {showCredentials
          ? "Use the email address you want on the account, and a password of at least 15 characters."
          : "Agree to the terms, then continue with Google or create an account with your email."}
      </p>}

      {step === "account" && (
        <div className={signIn ? "account-fields demo-credentials" : "account-fields account-signup-methods"}>
          {!signIn && !showCredentials && termsConsent}
          {showCredentials ? (
            <>
              <label htmlFor={groupId + "-email"}>Email address</label>
              <input id={groupId + "-email"} type="email" inputMode="email" autoComplete="email" maxLength={254}
                value={signupEmail} readOnly={signIn}
                onChange={event => setSignupEmail(event.target.value)} />
              {signIn ? (
                <PasswordField label="Password" value={signupPassword} autoComplete="current-password"
                  onChange={event => setSignupPassword(event.target.value)} />
              ) : (
                <>
                  <PasswordField label="Password" value={signupPassword} onChange={event => setSignupPassword(event.target.value)} />
                  <PasswordField label="Confirm password" value={signupConfirmation} onChange={event => setSignupConfirmation(event.target.value)} />
                </>
              )}
              {credentialError && <p className="signup-error" role="alert">{credentialError}</p>}
              <div className="actions">
                {!signIn && <button type="button" className="button outline" onClick={() => toggleCredentials(false)}>Back</button>}
                <button type="button" className="button"
                  disabled={signIn ? !signupEmail.trim() || !signupPassword || signupPending : !canContinue || signupPending}
                  onClick={signIn ? signInWithStoredCredentials : createWithCredentials}>
                  {signIn ? signupPending ? "Signing in" : "Sign in" : signupPending ? "Creating account" : "Create account"}
                </button>
              </div>
            </>
          ) : (
            <>
              <GoogleSignInButton
                href={canContinue ? `/api/auth/google?intent=signup${["starter", "growth", "enterprise"].includes(planId) ? `&return=${encodeURIComponent(`/?plan=${planId}`)}` : ""}` : undefined}
                onClick={canContinue ? markGoogleSignupHandoff : undefined}
              />
              <div className="account-divider">or</div>
              <button type="button" className="button outline" disabled={!canContinue} onClick={() => toggleCredentials(true)}>
                Sign up with credentials
              </button>
            </>
          )}
        </div>
      )}

      {signedUpEmail && step !== "account" && step !== "subscribed" && (
        <p className="signup-success" role="status">You're signed up as {signedUpEmail}. Continue with the next step.</p>
      )}

      {step === "subscribed" && (
        <>
          <p>
            {subscribedOffer?.email
              ? `The account ${subscribedOffer.email} already has an active KARSTATION subscription.`
              : "This account already has an active KARSTATION subscription."}
          </p>
          <p>Would you like to open the vendor dashboard now?</p>
          {portalError && <p className="signup-error" role="alert">{portalError}</p>}
          <div className="actions">
            <button className="button" type="button" disabled={portalPending} onClick={confirmSubscribedPortal}>
              {portalPending ? "Opening vendor dashboard" : "Yes, open vendor dashboard"}
            </button>
            <button className="button outline" type="button" disabled={portalPending} onClick={declineSubscribedPortal}>
              No, use another email
            </button>
          </div>
        </>
      )}

      {step === "signed-in" && (
        <>
          <p>You are signed in. This account has an active Growth subscription.</p>
          <dl className="demo-summary">
            <div><dt>Subscription</dt><dd>Growth · Active</dd></div>
          </dl>
          <div className="actions">
            <a className="button" href="/">Back to homepage</a>
            <button className="button outline" type="button" onClick={startAgain}>Sign out</button>
          </div>
        </>
      )}

      {step === "created" && (
        <>
          <p>You can review your subscription and monthly total before payment.</p>
          <div className="actions">
            <button className="button" type="button" onClick={continueCheckout}>Continue to checkout</button>
            <button className="button outline" type="button" onClick={pauseCheckout}>Checkout later</button>
          </div>
        </>
      )}

      {step === "later" && (
        <>
          <p>Resume in this tab when you’re ready, or clear the cart and choose a different plan.</p>
          <div className="actions">
            <button className="button" type="button" onClick={continueCheckout}>Resume checkout</button>
            <button className="button outline" type="button" onClick={() => { clearPausedCheckout(); setPlanId(""); setStep("plan"); }}>Clear cart</button>
          </div>
        </>
      )}

      {step === "plan" && (
        <>
          <fieldset className="demo-plan-list">
            <legend>Monthly subscription</legend>
            {plans.map(([id, item]) => (
              <label className="demo-plan-option" key={id}>
                <input type="radio" name={groupId + "-plan"} value={id} checked={planId === id}
                  onChange={() => setPlanId(id)} />
                <span><strong>{item.name}</strong><br />{item.includedTeamSize} {item.includedTeamSize === 1 ? "user" : "users"} included</span>
                <span>{usd(monthlyPrice(item, region) * 100)} / month</span>
              </label>
            ))}
          </fieldset>
          <div className="actions">
            {editFromReview ? (
              <>
                <button className="button outline" type="button" onClick={cancelReviewEdit}>Cancel edit</button>
                <button className="button" type="button" onClick={finishReviewEdit}>Save and return to review</button>
              </>
            ) : (
              <>
                <button className="button outline" type="button" onClick={() => setStep("created")}>Back</button>
                <button className="button" type="button" disabled={!plan} onClick={() => setStep("company")}>Continue to your details</button>
              </>
            )}
          </div>
        </>
      )}

      {invoiceVisible && billingPlan && (
        <div className="demo-order-layout">
          <DemoInvoice plan={billingPlan}
            country={countryName(isInspectionCentre ? registrationCountry : country)} teamSize={teamSize} total={price}
            offer={offer}
            basePlanCents={invoice?.basePlanCents}
            fairTradeDiscountCents={invoice?.fairTradeDiscountCents}
            discountedBasePlanCents={invoice?.discountedBasePlanCents}
            additionalUserCount={invoice?.additionalUserCount}
            additionalUserRateCents={invoice?.additionalUserRateCents}
            additionalUserTotalCents={invoice?.additionalUserTotalCents} />
          <div className="demo-order-content">
            {isDetails && (
              <>
                <DemoSubscriptionDetails key={step} step={step} details={details} setDetails={setDetails}
                  team={team} setTeam={setRequestedTeam} includedUsers={billingPlan.includedTeamSize}
                  registrationCountry={registrationCountry} offer={offer}
                  discountCode={discountCode} setDiscountCode={setDiscountCode}
                  discountMessage={discountStatus === "applied" ? "Fair Trade Auto discount applied." : discountStatus === "invalid" ? "That code is not valid for this plan." : ""}
                  editing={Boolean(editFromReview)} onBack={editFromReview ? cancelReviewEdit : () => setStep(previousDetail[step])}
                  onNext={continueDetails}
                  submitLabel={step === "company" && reviewRequest ? (requestPending ? "Sending request" : "Send request") : ""}
                  requestPending={requestPending} />
                {requestError && step === "company" && <p className="form-error" role="alert">{requestError}</p>}
              </>
            )}

            {step === "review" && (
              <>
                <dl className="demo-review">
                  <div>
                    <dt>Plan and users</dt>
                    <dd>{billingPlan.name} · {teamSize} {teamSize === 1 ? "user" : "users"}
                      {offer && <small>{offer.roles.join(" · ")}</small>}
                    </dd>
                    {!offer && <dd className="demo-review-edits">
                      <button type="button" className="demo-text-action" onClick={() => openReviewEdit("plan")}>Change plan</button>
                      <button type="button" className="demo-text-action" onClick={() => openReviewEdit("users")}>Edit users</button>
                    </dd>}
                  </div>
                  <div>
                    <dt>Company</dt>
                    <dd>{details.business.trim()}<small>{details.type}</small>
                      {isInspectionCentre && <small>{countryName(registrationCountry)}</small>}
                    </dd>
                    <dd className="demo-review-edits">
                      <button type="button" className="demo-text-action" onClick={() => openReviewEdit("company")}>Edit company</button>
                    </dd>
                  </div>
                  <div>
                    <dt>Contact</dt>
                    <dd>{contact}<small>{details.email.trim()}</small>{details.phone.trim() && <small>{diallingCode} {details.phone.trim()}</small>}</dd>
                    <dd className="demo-review-edits">
                      <button type="button" className="demo-text-action" onClick={() => openReviewEdit("person")}>Edit contact</button>
                    </dd>
                  </div>
                </dl>
                <p className="fine"><a className="text-link" href={legalDocumentUrl("/terms/?section=usage#usage-allowances", language)} target="_blank" rel="noopener noreferrer">Usage allowances and charges in the Terms and Conditions (opens in a new tab)</a></p>
                <div className="actions">
                  <button className="button outline" type="button" onClick={() => setStep("users")}>Back</button>
                  {offer ? (
                    <button className="button" type="button" disabled={requestPending} onClick={confirmInspection}>{requestPending ? "Confirming" : "Confirm free subscription"}</button>
                  ) : (
                    <button className="button" type="button" disabled={requestPending} onClick={payNow}>{requestPending ? "Opening payment" : "Pay now"}</button>
                  )}
                </div>
                {requestError && <p className="form-error" role="alert">{requestError}</p>}
              </>
            )}

            {step === "checkout" && (
              <>
                <div className="demo-card-fields" aria-label="Card details" role="group">
                  <div>
                    {declined ? <p className="fine" role="alert">Payment declined. You can retry.</p> :
                      <p className="fine">Enter the card on the secure payment page.</p>}
                  </div>
                  <label>Cardholder name<input value={cardReady ? "Cardholder" : ""} placeholder="Cardholder name" readOnly /></label>
                  <label>Card number<input value={cardReady ? "4242 4242 4242 4242" : ""} placeholder="•••• •••• •••• ••••" readOnly /></label>
                  <div className="demo-card-row">
                    <label>Expiry date<input value={cardReady ? "12/30" : ""} placeholder="MM/YY" readOnly /></label>
                    <label>Security code<input value={cardReady ? "123" : ""} placeholder="•••" readOnly /></label>
                  </div>
                </div>
                <div className="actions demo-payment-actions">
                  <button className="button outline" type="button" onClick={() => { setDeclined(false); setStep("review"); }}>Back</button>
                  {!cardReady ? (
                    <button className="button" type="button" onClick={() => setCardReady(true)}>Continue</button>
                  ) : (
                    <>
                      <button ref={paymentAction} className="button" type="button" onClick={() => { setDeclined(false); setStep("paid"); }}>
                        {declined ? "Retry payment" : "Pay"}
                      </button>
                    </>
                  )}
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {step === "requested" && (
        <>
          <p>Your request is sent to {requestEmail}. We will evaluate it and send a response to that address. No payment has been taken.</p>
          <p>If you need help in the meantime, contact customer support at <a className="text-link" href="mailto:info.karstation@gmail.com">info.karstation@gmail.com</a> or <a className="text-link" href="tel:+94777766867">+94 777 766 867</a>.</p>
          <div className="actions">
            <a className="button" href="/">Back to homepage</a>
          </div>
        </>
      )}

      {(step === "paid" || step === "activated") && (
        <>
          {step === "activated"
            ? <p>No charge was taken. Inspection Admin and Inspection Technician logins were emailed to {requestEmail || signedUpEmail || details.email}. Each login can use roadworthiness only. Sign in with the temporary username and password, then change the password.</p>
            : <p>The {price} USD payment for {plan.name} succeeded.</p>}
          <dl className="demo-summary">
            <div><dt>Business</dt><dd>{details.business.trim()}</dd></div>
            <div><dt>Users</dt><dd>{teamSize}</dd></div>
            {offer && <div><dt>Included roles</dt><dd>{offer.roles.join(" · ")}</dd></div>}
            <div><dt>Monthly amount</dt><dd>{price} USD</dd></div>
          </dl>
          <div className="actions">
            <a className="button" href="/">Back to homepage</a>
          </div>
        </>
      )}
    </section>
  );
}
