import assert from "node:assert/strict";
import test from "node:test";
import {
  isGoogleCheckoutProfile,
  isGoogleCheckoutSession,
  resolveCheckoutEmail,
  splitCheckoutContact,
  subscriptionCompleteSucceeded,
} from "../src/subscription-post-payment.mjs";

test("checkout email is recovered from the stored profile when the POST body is empty", () => {
  assert.equal(
    resolveCheckoutEmail({
      explicitEmail: "",
      profile: { email: "yohanperera27@gmail.com", contactName: "Yohan Perera" },
    }),
    "yohanperera27@gmail.com",
  );
});

test("checkout email falls back to the Google signup session when Paycorp drops the profile", () => {
  assert.equal(
    resolveCheckoutEmail({
      explicitEmail: "",
      profile: {},
      signupCreated: "yohanperera27@gmail.com",
      googleAccount: "1",
    }),
    "yohanperera27@gmail.com",
  );
});

test("contactName is split when first and last name were not stored separately", () => {
  assert.deepEqual(
    splitCheckoutContact({ contactName: "Yohan Perera" }),
    { firstName: "Yohan", lastName: "Perera" },
  );
});

test("Google checkout is recognised from the stored auth provider", () => {
  assert.equal(isGoogleCheckoutProfile({ authProvider: "google" }), true);
  assert.equal(isGoogleCheckoutProfile({ email: "a@b.co" }), false);
});

test("a leftover Google handoff does not mark a password checkout as Google", () => {
  assert.equal(
    isGoogleCheckoutProfile({ email: "owner@workshop.lk", contactName: "Yohan Perera" }, { googleFlag: "1" }),
    false,
  );
  assert.equal(
    isGoogleCheckoutSession("owner@workshop.lk", {
      googleFlag: "1",
      signupCreated: "yohanperera27@gmail.com",
    }),
    false,
  );
  assert.equal(
    isGoogleCheckoutSession("yohanperera27@gmail.com", {
      googleFlag: "1",
      signupCreated: "yohanperera27@gmail.com",
    }),
    true,
  );
});

test("password payment success still requires the credentials email", () => {
  assert.equal(
    subscriptionCompleteSucceeded({
      paymentAccepted: true,
      googleSignIn: false,
      credentialsEmailed: true,
      provisioned: true,
    }),
    true,
  );
  assert.equal(
    subscriptionCompleteSucceeded({
      paymentAccepted: true,
      googleSignIn: false,
      credentialsEmailed: false,
      provisioned: true,
    }),
    false,
  );
});

test("Google payment success does not require a credentials email", () => {
  assert.equal(
    subscriptionCompleteSucceeded({
      paymentAccepted: true,
      googleSignIn: true,
      credentialsEmailed: false,
      provisioned: true,
      email: "yohanperera27@gmail.com",
    }),
    true,
  );
  assert.equal(
    subscriptionCompleteSucceeded({
      paymentAccepted: true,
      credentialsEmailed: false,
      provisioned: false,
    }),
    false,
  );
});
