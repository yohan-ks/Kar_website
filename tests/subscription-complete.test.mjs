import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import test from "node:test";

const runner = fileURLToPath(new URL("./subscription-complete-runner.php", import.meta.url));

function call(fn, input) {
  const result = spawnSync("php", [runner], {
    input: JSON.stringify({ fn, ...input }),
    encoding: "utf8",
  });
  assert.equal(result.status, 0, result.stderr || result.stdout);
  return JSON.parse(result.stdout);
}

test("PHP complete-return uses the Google pending-signup cookie when the body has no email", () => {
  assert.equal(
    call("resolveEmail", {
      body: { payment: "success" },
      owner: {},
      cookie: "karstation-pending-signup=yohanperera27%40gmail.com",
    }),
    "yohanperera27@gmail.com",
  );
});

test("PHP complete-return uses the payment-email cookie set during Paycorp start", () => {
  assert.equal(
    call("resolveEmail", {
      body: {},
      owner: {},
      cookie: "karstation-subscription-payment-email=yohanperera27%40gmail.com; Path=/",
    }),
    "yohanperera27@gmail.com",
  );
});

test("PHP complete-return uses the Paycorp profile cookie when names are not in the body", () => {
  const encoded = Buffer.from(JSON.stringify({ firstName: "Yohan", lastName: "Perera" })).toString("base64url");
  assert.deepEqual(
    call("contactFromCookie", {
      body: { email: "yohanperera27@gmail.com" },
      cookie: `karstation-signup-profile=${encoded}`,
    }),
    { firstName: "Yohan", lastName: "Perera" },
  );
});

test("PHP splits contactName when firstName and lastName are missing", () => {
  assert.deepEqual(
    call("contact", { body: { contactName: "Yohan Perera" }, owner: {} }),
    { firstName: "Yohan", lastName: "Perera" },
  );
});

test("PHP derives a contact name from the checkout email when Paycorp drops the profile", () => {
  assert.deepEqual(
    call("contact", {
      body: { email: "fiftywake301@corsexa.com" },
      owner: {},
      email: "fiftywake301@corsexa.com",
    }),
    { firstName: "Fiftywake", lastName: "Fiftywake" },
  );
});

test("a leftover Google flag cookie does not mark a password checkout as Google", () => {
  assert.equal(
    call("isGoogle", {
      body: { email: "owner@workshop.lk", payment: "success" },
      cookie: "karstation-google-account=1",
      email: "owner@workshop.lk",
    }),
    false,
  );
  assert.equal(
    call("isGoogle", {
      body: { email: "owner@workshop.lk", googleAccount: true, authProvider: "google" },
      cookie: "karstation-google-account=1",
      email: "owner@workshop.lk",
    }),
    false,
  );
});

test("an explicit Google body still counts when there is no leftover flag cookie", () => {
  assert.equal(
    call("isGoogle", {
      body: { googleAccount: true, authProvider: "google" },
      cookie: "",
      email: "yohanperera27@gmail.com",
    }),
    true,
  );
});

test("a Google cookie only counts when it matches this checkout email", () => {
  assert.equal(
    call("isGoogle", {
      body: { email: "yohanperera27@gmail.com" },
      cookie: "karstation-google-account=yohanperera27%40gmail.com",
      email: "yohanperera27@gmail.com",
    }),
    true,
  );
  assert.equal(
    call("isGoogle", {
      body: { email: "owner@workshop.lk" },
      cookie: "karstation-google-account=yohanperera27%40gmail.com",
      email: "owner@workshop.lk",
    }),
    false,
  );
});

test("Google provision succeeds without a credentials email", () => {
  assert.deepEqual(
    call("acceptProvision", {
      googleAccount: true,
      created: { credentialsEmailed: false, provisioned: true, vendorId: "vendor-1", userId: "user-1" },
    }),
    {
      ok: true,
      googleSignIn: true,
      credentialsEmailed: false,
      provisioned: true,
      vendorId: "vendor-1",
      userId: "user-1",
    },
  );
});

test("password signup still requires the credentials email", () => {
  const result = call("acceptProvision", {
    googleAccount: false,
    created: { credentialsEmailed: false, provisioned: true, vendorId: "vendor-1" },
  });
  assert.equal(result.ok, false);
});

test("a leftover payment-email cookie does not block a later password checkout", () => {
  assert.equal(
    call("checkoutVerified", {
      body: { email: "fiftywake301@corsexa.com", payment: "success" },
      owner: { email: "fiftywake301@corsexa.com" },
      cookie: "karstation-subscription-payment-email=yohanperera27%40gmail.com",
      email: "fiftywake301@corsexa.com",
    }),
    true,
  );
});

test("PHP profile cookie round-trips checkout names for Paycorp return", () => {
  const cookie = call("profileCookie", {
    profile: {
      email: "fiftywake301@corsexa.com",
      firstName: "Fifty",
      lastName: "Wake",
      contactName: "Fifty Wake",
    },
  });
  assert.match(cookie, /^karstation-signup-profile=/);
  assert.deepEqual(
    call("contactFromCookie", {
      body: { email: "fiftywake301@corsexa.com" },
      cookie,
    }),
    { firstName: "Fifty", lastName: "Wake" },
  );
});

test("duplicate payment-email cookies use the latest checkout email", () => {
  assert.equal(
    call("resolveEmail", {
      body: {},
      owner: {},
      cookie: "karstation-subscription-payment-email=yohanperera27%40gmail.com; karstation-subscription-payment-email=fiftywake301%40corsexa.com",
    }),
    "fiftywake301@corsexa.com",
  );
});

test("password checkout provision always includes a password and never skips the credentials email", () => {
  const payload = call("provisionPayload", {
    details: {
      email: "fiftywake301@corsexa.com",
      firstName: "Fifty",
      lastName: "Wake",
      company: "Fifty Wake",
    },
    generatedPassword: "Sample-passphrase-2026",
  });
  assert.equal(payload.afterPayment, true);
  assert.equal(payload.password, "Sample-passphrase-2026");
  assert.equal(payload.skipCredentialsEmail, undefined);
  assert.equal(payload.googleAccount, undefined);
});

test("password checkout forwards to the worker with force so the local email path runs", () => {
  const payload = call("workerFinalizePayload", {
    body: { payment: "success", company: "Workshop" },
    email: "fiftywake301@corsexa.com",
    contact: { firstName: "Fifty", lastName: "Wake" },
    force: true,
  });
  assert.equal(payload.payment, "success");
  assert.equal(payload.email, "fiftywake301@corsexa.com");
  assert.equal(payload.firstName, "Fifty");
  assert.equal(payload.lastName, "Wake");
  assert.equal(payload.force, true);
  assert.equal(payload.skipCredentialsEmail, undefined);
  assert.equal(payload.googleAccount, undefined);
});

test("a worker already-provisioned response is not treated as a credentials email", () => {
  assert.equal(
    call("workerCreatedEmail", {
      data: {
        credentialsEmailed: true,
        alreadyProvisioned: true,
        googleSignIn: false,
        vendorId: "VA000124",
      },
    }),
    false,
  );
  assert.equal(
    call("workerCreatedEmail", {
      data: {
        credentialsEmailed: true,
        alreadyProvisioned: false,
        googleSignIn: false,
        vendorId: "VA000124",
      },
    }),
    true,
  );
});

test("Google checkout provision skips the credentials email and omits a password", () => {
  const payload = call("provisionPayload", {
    details: {
      email: "yohanperera27@gmail.com",
      firstName: "Yohan",
      lastName: "Perera",
      googleAccount: true,
      password: "Sample-passphrase-2026",
    },
    generatedPassword: "Sample-passphrase-2026",
  });
  assert.equal(payload.skipCredentialsEmail, true);
  assert.equal(payload.googleAccount, true);
  assert.equal(payload.password, undefined);
});
