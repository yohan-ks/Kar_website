import assert from "node:assert/strict";
import test from "node:test";
import { shouldAbandonUnfinishedSignup } from "../src/signup-abandon.mjs";

test("React remount after Google signup must not abandon the new account", () => {
  assert.equal(
    shouldAbandonUnfinishedSignup({
      email: "new.google@example.com",
      completed: "",
      paymentHandoff: "",
      reason: "unmount",
    }),
    false,
  );
});

test("leaving the page abandons an unfinished new Google signup", () => {
  assert.equal(
    shouldAbandonUnfinishedSignup({
      email: "new.google@example.com",
      completed: "",
      paymentHandoff: "",
      reason: "pagehide",
    }),
    true,
  );
});

test("leaving for Google OAuth must not abandon the in-progress account", () => {
  assert.equal(
    shouldAbandonUnfinishedSignup({
      email: "yohanperera27@gmail.com",
      completed: "",
      paymentHandoff: "",
      reason: "pagehide",
      googleHandoff: true,
    }),
    false,
  );
});

test("completed or paid signups are not abandoned", () => {
  assert.equal(
    shouldAbandonUnfinishedSignup({
      email: "new.google@example.com",
      completed: "new.google@example.com",
      paymentHandoff: "",
      reason: "pagehide",
    }),
    false,
  );
  assert.equal(
    shouldAbandonUnfinishedSignup({
      email: "new.google@example.com",
      completed: "",
      paymentHandoff: "new.google@example.com",
      reason: "pagehide",
    }),
    false,
  );
});
