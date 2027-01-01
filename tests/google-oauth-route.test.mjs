import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import test from "node:test";

const runner = fileURLToPath(new URL("./google-oauth-route-runner.php", import.meta.url));
const portalUrl = `https://qa.vendor.karstation.com/session?handoff=${"a".repeat(43)}&next=/app/dashboard`;

function call(fn, input) {
  const result = spawnSync("php", [runner], {
    input: JSON.stringify({ fn, ...input }),
    encoding: "utf8",
  });
  assert.equal(result.status, 0, result.stderr || result.stdout);
  return JSON.parse(result.stdout);
}

function route(input) {
  return call("route", input);
}

test("Google signup for a new account continues checkout instead of restarting terms", () => {
  assert.deepEqual(
    route({ intent: "signup", exists: false, subscribed: false, sessionUrl: "", destination: "/pricing/" }),
    {
      kind: "checkout",
      notice: "account-created",
      destination: "/account/signup/?open=1&resume=checkout",
      sessionUrl: "",
    },
  );
});

test("Google signup for an unsubscribed account continues checkout", () => {
  assert.deepEqual(
    route({ intent: "signup", exists: true, subscribed: false, sessionUrl: "", destination: "/" }),
    {
      kind: "checkout",
      notice: "account-created",
      destination: "/account/signup/?open=1&resume=checkout",
      sessionUrl: "",
    },
  );
});

test("Google signup for a subscribed account opens the vendor portal when a session URL exists", () => {
  assert.deepEqual(
    route({
      intent: "signup",
      exists: true,
      subscribed: true,
      sessionUrl: portalUrl,
      destination: "/account/signup/",
    }),
    {
      kind: "portal",
      notice: "signed-in",
      destination: portalUrl,
      sessionUrl: portalUrl,
    },
  );
});

test("Google signup for a subscribed account falls back to the subscribed prompt without a session URL", () => {
  assert.deepEqual(
    route({ intent: "signup", exists: true, subscribed: true, sessionUrl: "", destination: "/" }),
    {
      kind: "subscribed",
      notice: "already-subscribed",
      destination: "/account/signup/?open=1&subscribed=1",
      sessionUrl: "",
    },
  );
});

test("Google login for a subscribed account opens the vendor portal", () => {
  assert.deepEqual(
    route({
      intent: "login",
      exists: true,
      subscribed: true,
      sessionUrl: portalUrl,
      destination: "/",
    }),
    {
      kind: "portal",
      notice: "signed-in",
      destination: portalUrl,
      sessionUrl: portalUrl,
    },
  );
});

test("Google login for an unsubscribed account continues checkout", () => {
  assert.deepEqual(
    route({ intent: "login", exists: true, subscribed: false, sessionUrl: "", destination: "/pricing/" }),
    {
      kind: "checkout",
      notice: "account-created",
      destination: "/account/signup/?open=1&resume=checkout",
      sessionUrl: "",
    },
  );
});

test("Google login without an account stays on the original destination", () => {
  assert.deepEqual(
    route({ intent: "login", exists: false, subscribed: false, sessionUrl: "", destination: "/pricing/" }),
    {
      kind: "missing",
      notice: "account-missing",
      destination: "/pricing/",
      sessionUrl: "",
    },
  );
});

test("Google signup continues checkout when identity create is unavailable", () => {
  assert.equal(call("acceptSignup", { created: false, available: false }), "continue");
  assert.equal(call("acceptSignup", { created: true }), "created");
  assert.equal(call("acceptSignup", { conflict: true }), "conflict");
});

test("Google signup splits the Google display name for identity create", () => {
  assert.deepEqual(call("splitContact", { name: "Ada Lovelace" }), { firstName: "Ada", lastName: "Lovelace" });
  assert.deepEqual(call("splitContact", { name: "Cher" }), { firstName: "Cher", lastName: "" });
});

test("Google checkout return URL includes the account so cookies are not required", () => {
  assert.equal(
    route({
      intent: "signup",
      exists: true,
      subscribed: false,
      sessionUrl: "",
      destination: "/",
      email: "yohanperera27@gmail.com",
    }).destination,
    "/account/signup/?open=1&resume=checkout&account=yohanperera27%40gmail.com",
  );
});
