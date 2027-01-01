import assert from "node:assert/strict";
import test from "node:test";
import { readGoogleResumeAccount, shouldApplySignupResume } from "../src/google-resume-account.mjs";

test("Google checkout resume reads the account from the return URL without cookies", () => {
  assert.equal(
    readGoogleResumeAccount(new URLSearchParams("open=1&resume=checkout&account=yohanperera27%40gmail.com")),
    "yohanperera27@gmail.com",
  );
});

test("Google checkout resume ignores a missing or invalid account query", () => {
  assert.equal(readGoogleResumeAccount(new URLSearchParams("open=1&resume=checkout")), "");
  assert.equal(readGoogleResumeAccount(new URLSearchParams("account=not-an-email")), "");
});

test("empty Google resume events do not reset checkout back to terms", () => {
  assert.equal(shouldApplySignupResume({ incomingEmail: "" }), false);
  assert.equal(shouldApplySignupResume({ incomingEmail: "yohanperera27@gmail.com" }), true);
});
