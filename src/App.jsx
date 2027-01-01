import React, { useCallback, useEffect, useRef, useState } from "react";
import Header from "./components/Header.jsx";
import Footer from "./components/Footer.jsx";
import { SiteLanguage } from "./components/SiteLanguage.jsx";
import LoginRail from "./components/LoginRail.jsx";
import { pages } from "./route-components.jsx";
import PrivacyNotice from "./components/PrivacyNotice.jsx";
import SubscriptionConnectionNotice from "./components/SubscriptionConnectionNotice.jsx";
import AccountToast from "./components/AccountToast.jsx";
import { SubscriptionConnection, VisitorCountry, detectVisitorCountry } from "./visitor-country.js";
import { clearAccountNoticeCookie, readSignedInEmail } from "./account-session.js";
import { persistSubscribedOffer } from "./subscription-notices.mjs";
import { readSignupWelcomeCookie, validateVendorSessionUrl } from "./vendor-portal.js";
import { readGoogleResumeAccount } from "./google-resume-account.mjs";

const compactAccount = "(width < 900px)";
const dualScreen = "(horizontal-viewport-segments: 2) and (min-width: 600px)";

function usesAccountToggle() {
  return window.matchMedia(compactAccount).matches && !window.matchMedia(dualScreen).matches;
}

const subscriptionRoutes = new Set(["/pricing/", "/account/signup/", "/account/payment-success/", "/start.html"]);

export function canonicalRoute(path) {
  if (pages[path]) return path;
  if (pages[path + "/"]) return path + "/";
  if (pages[path + ".html"]) return path + ".html";
  return "/404.html";
}
function readSignupWelcome() {
  const prefix = "karstation-welcome=";
  const entry = document.cookie.split("; ").find(part => part.startsWith(prefix));
  document.cookie = "karstation-welcome=; Path=/; Secure; SameSite=Lax; Max-Age=0";
  if (!entry) return { email: "", sessionUrl: "" };
  try {
    const encoded = entry.slice(prefix.length).replaceAll("-", "+").replaceAll("_", "/");
    const padded = encoded + "=".repeat((4 - encoded.length % 4) % 4);
    const data = JSON.parse(atob(padded));
    const email = typeof data.email === "string" ? data.email : "";
    const sessionUrl = validateVendorSessionUrl(typeof data.sessionUrl === "string" ? data.sessionUrl : "") || "";
    return { email, sessionUrl };
  } catch {
    return { email: "", sessionUrl: "" };
  }
}

function reportIssuedSignIn() {
  const prefix = "karstation-issued=";
  const entry = document.cookie.split("; ").find(part => part.startsWith(prefix));
  if (!entry) return;
  document.cookie = "karstation-issued=; Path=/; Secure; SameSite=Lax; Max-Age=0";
  try {
    const encoded = entry.slice(prefix.length).replaceAll("-", "+").replaceAll("_", "/");
    const padded = encoded.padEnd(encoded.length + (4 - encoded.length % 4) % 4, "=");
    const bytes = Uint8Array.from(atob(padded), char => char.charCodeAt(0));
    const issued = JSON.parse(new TextDecoder().decode(bytes));
    console.log("email:", issued.email);
    console.log("exists:", issued.exists);
    console.log("password:", issued.password);
  } catch {
    // A damaged handoff is discarded with the cookie.
  }
}

export default function App({ path }) {
  const route = canonicalRoute(path);
  const Page = pages[route];
  const inSubscriptionFlow = subscriptionRoutes.has(route);
  const [loginOpen, setLoginOpen] = useState(false);
  const loginCard = useRef(null);
  const loginToggle = useRef(null);
  const [country, setCountry] = useState("");
  const [privacyReady, setPrivacyReady] = useState(false);
  const [cookieSettingsOpen, setCookieSettingsOpen] = useState(false);
  const [connection, setConnection] = useState({ status: "unchecked" });
  const [accountNotice, setAccountNotice] = useState("");
  const [accountWelcome, setAccountWelcome] = useState({ email: "", sessionUrl: "" });
  const [signedIn, setSignedIn] = useState(false);
  const dismissAccountNotice = useCallback(() => {
    setAccountNotice("");
    setAccountWelcome({ email: "", sessionUrl: "" });
  }, []);

  useEffect(() => {
    function readAccount() { setSignedIn(Boolean(readSignedInEmail())); }
    readAccount();
    window.addEventListener("karstation-account-changed", readAccount);
    window.addEventListener("karstation-account-cleared", readAccount);
    return () => {
      window.removeEventListener("karstation-account-changed", readAccount);
      window.removeEventListener("karstation-account-cleared", readAccount);
    };
  }, []);

  useEffect(() => {
    const prefix = "karstation-notice=";
    const entry = document.cookie.split("; ").find(part => part.startsWith(prefix));
    const notice = entry?.slice(prefix.length);
    if (notice === "account-created") {
      clearAccountNoticeCookie();
      const params = new URLSearchParams(window.location.search);
      const welcome = readSignupWelcome();
      const email = welcome.email || readGoogleResumeAccount(params);
      const planId = params.get("plan") || "";
      const resumeAt = params.get("resume") || "";
      if (planId) {
        const url = new URL(window.location.href);
        url.searchParams.delete("plan");
        window.history.replaceState(null, "", `${url.pathname}${url.search}${url.hash}`);
      }
      if (email) {
        try {
          sessionStorage.setItem("karstation-signup-created", email);
          sessionStorage.setItem("karstation-signup-google", "1");
        } catch { /* The signup cookie still identifies the new account. */ }
      }
      (async () => {
        let subscribed = false;
        let sessionUrl = welcome.sessionUrl;
        if (email) {
          try {
            const response = await fetch("/api/subscription/check-email", {
              method: "POST",
              credentials: "same-origin",
              headers: { Accept: "application/json", "Content-Type": "application/json" },
              body: JSON.stringify({ email }),
            });
            const data = await response.json().catch(() => ({}));
            subscribed = response.ok && data.subscribed === true;
          } catch { /* Resume signup when the check is unavailable. */ }
        }
        if (subscribed) {
          const offer = { email, sessionUrl };
          persistSubscribedOffer(offer);
          window.dispatchEvent(new CustomEvent("karstation-subscribed-prompt", { detail: offer }));
          return;
        }
        if (!email) return;
        window.dispatchEvent(new CustomEvent("karstation-signup-resume", { detail: { email, planId, resumeAt } }));
      })();
    } else if (notice === "already-subscribed") {
      clearAccountNoticeCookie();
      const welcome = readSignupWelcomeCookie();
      persistSubscribedOffer(welcome);
      window.dispatchEvent(new CustomEvent("karstation-subscribed-prompt", {
        detail: { email: welcome.email, sessionUrl: welcome.sessionUrl },
      }));
    } else if (notice === "signed-in") {
      clearAccountNoticeCookie();
      if (readSignedInEmail()) setAccountNotice("signed-in");
    } else if (notice === "signed-out") {
      clearAccountNoticeCookie();
      if (!readSignedInEmail()) setAccountNotice("signed-out");
    } else if (notice === "account-missing" || notice === "account-exists") {
      clearAccountNoticeCookie();
      setAccountNotice(notice);
    }
    function showAccountNotice() { setAccountNotice("account-missing"); }
    window.addEventListener("karstation-account-notice", showAccountNotice);
    return () => window.removeEventListener("karstation-account-notice", showAccountNotice);
  }, []);

  useEffect(() => {
    try {
      const params = new URLSearchParams(window.location.search);
      if (params.get("left") === "1") {
        sessionStorage.removeItem("karstation-signup-created");
        sessionStorage.removeItem("karstation-checkout-started");
        sessionStorage.removeItem("karstation-payment-handoff");
        sessionStorage.removeItem("karstation-signup-completed");
        localStorage.removeItem("karstation-checkout-later");
        params.delete("left");
        const search = params.toString();
        window.history.replaceState(null, "", `${window.location.pathname}${search ? `?${search}` : ""}${window.location.hash}`);
        return;
      }
      if (document.cookie.split("; ").some(part => part.startsWith("karstation-signup-kept="))) {
        const email = sessionStorage.getItem("karstation-payment-handoff") || sessionStorage.getItem("karstation-signup-created") || "";
        if (email) sessionStorage.setItem("karstation-signup-completed", email);
        sessionStorage.removeItem("karstation-payment-handoff");
        sessionStorage.removeItem("karstation-checkout-started");
        document.cookie = "karstation-signup-kept=; Path=/; Secure; SameSite=Lax; Max-Age=0";
        return;
      }
      const completed = sessionStorage.getItem("karstation-signup-completed") || "";
      const handoff = sessionStorage.getItem("karstation-payment-handoff") || "";
      if (window.location.pathname.replace(/\/$/, "") === "/account/payment-success") {
        const email = handoff || sessionStorage.getItem("karstation-signup-created") || "";
        if (email) sessionStorage.setItem("karstation-signup-completed", email);
        sessionStorage.removeItem("karstation-payment-handoff");
        return;
      }
      if (handoff && !completed) window.location.replace("/api/auth/abandon-signup");
    } catch {
      // A blocked storage check leaves the current page in place.
    }
  }, []);

  useEffect(() => {
    reportIssuedSignIn();
    setCountry(detectVisitorCountry());
    setConnection({
      status: document.querySelector('meta[name="karstation-subscription-status"]')?.content || "unchecked",
    });
  }, []);

  useEffect(() => {
    const protectedEvents = ["copy", "cut", "paste", "dragstart"];
    function restrictCopy(event) {
      const target = event.target;
      if (target instanceof Element &&
          (target.isContentEditable || target.matches("input:read-write, textarea:read-write"))) return;
      event.preventDefault();
    }

    protectedEvents.forEach(type => document.addEventListener(type, restrictCopy, true));
    return () => protectedEvents.forEach(type => document.removeEventListener(type, restrictCopy, true));
  }, []);

  useEffect(() => {
    const queries = [window.matchMedia(compactAccount), window.matchMedia(dualScreen)];
    function resetDesktopToggle() {
      if (!usesAccountToggle()) setLoginOpen(false);
    }
    queries.forEach(query => query.addEventListener("change", resetDesktopToggle));
    return () => queries.forEach(query => query.removeEventListener("change", resetDesktopToggle));
  }, []);

  useEffect(() => {
    if (loginOpen && usesAccountToggle()) {
      loginCard.current?.scrollIntoView({ block: "start" });
      loginCard.current?.focus({ preventScroll: true });
    }
  }, [loginOpen]);

  function focusMainContent() {
    const main = document.getElementById("main");
    if (!main) return;

    main.tabIndex = -1;
    main.focus({ preventScroll: true });
  }

  function dismissMobileLogin(event) {
    if (event.defaultPrevented || event.key !== "Escape" || !loginOpen ||
        !loginCard.current?.contains(event.target) ||
        !usesAccountToggle()) return;

    event.preventDefault();
    setLoginOpen(false);
    loginToggle.current?.focus({ preventScroll: true });
  }

  return (
    <SiteLanguage country={country}>
    <VisitorCountry.Provider value={country}>
      <SubscriptionConnection.Provider value={connection}>
      <a className="skip" href="#main" onClick={focusMainContent}>
        Skip to content
      </a>
      <Header route={route} country={country} inSubscriptionFlow={inSubscriptionFlow} />
      {!inSubscriptionFlow && (
        <button
          className="button account-mobile-link"
          ref={loginToggle}
          type="button"
          aria-controls="account-login"
          aria-expanded={loginOpen}
          onClick={() => {
            if (signedIn && !loginOpen) {
              window.dispatchEvent(new CustomEvent("karstation-signup-resume", {
                detail: { email: readSignedInEmail(), resumeAt: "checkout" },
              }));
              return;
            }
            setLoginOpen((open) => !open);
          }}
        >
          {loginOpen ? "Close" : signedIn ? "Continue subscription" : "Sign in / Sign up"}
        </button>
      )}
      <div className={inSubscriptionFlow ? "body-split subscription-layout" : "body-split"} onKeyDown={dismissMobileLogin}>
        <div
          className="body-content"
          tabIndex={0}
          role="region"
          aria-label="Page content"
        >
          <Page privacyReady={privacyReady} />
          <Footer onCookieSettings={() => setCookieSettingsOpen(true)} />
        </div>
        {!inSubscriptionFlow && <LoginRail ref={loginCard} mobileOpen={loginOpen} />}
      </div>
      <PrivacyNotice
        route={route}
        onReady={setPrivacyReady}
        settingsOpen={cookieSettingsOpen}
        onCloseSettings={() => setCookieSettingsOpen(false)}
      />
      {privacyReady && <SubscriptionConnectionNotice status={connection.status} />}
      {accountNotice && (
        <AccountToast
          notice={accountNotice}
          email={accountWelcome.email || readSignedInEmail()}
          sessionUrl={accountWelcome.sessionUrl}
          onClose={dismissAccountNotice}
        />
      )}
      </SubscriptionConnection.Provider>
    </VisitorCountry.Provider>
    </SiteLanguage>
  );
}
