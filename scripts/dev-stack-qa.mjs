import { spawn, execSync } from "node:child_process";
import { QA_VENDOR_SESSION_BROKER } from "./vite-api-proxy.mjs";

const shell = process.platform === "win32";
const npmCmd = shell ? "npm.cmd" : "npm";

/** Local Wrangler handles /api; handoffs are brokered to workers.dev via SESSION_HANDOFF_BROKER_URL. */
process.env.KARSTATION_USE_LOCAL_API = "1";
delete process.env.KARSTATION_API_PROXY;

function wranglerCanUseRemoteD1() {
  if (process.env.CLOUDFLARE_API_TOKEN?.trim()) return true;
  try {
    execSync("npx wrangler whoami", { stdio: "pipe", encoding: "utf8" });
    return true;
  } catch {
    return false;
  }
}

/** Google OAuth uses local .dev.vars; handoffs are stored on the QA worker via SESSION_HANDOFF_BROKER_URL. */
const forceLocalDb = process.env.KARSTATION_LOCAL_D1 === "1";
const remoteOk = !forceLocalDb && wranglerCanUseRemoteD1();
const apiScript = forceLocalDb || !remoteOk ? "dev:api:local-db" : "dev:api";

if (forceLocalDb) {
  process.env.KARSTATION_LOCAL_D1 = "1";
  console.warn("[dev:stack:qa] KARSTATION_LOCAL_D1=1: all /api → QA worker (no local Google OAuth).");
} else {
  console.log(
    `[dev:stack:qa] ${apiScript} + Vite — all /api → local 8787; vendor handoffs brokered to workers.dev.`,
  );
}

const api = spawn(npmCmd, ["run", apiScript], {
  stdio: "inherit",
  env: process.env,
  shell,
});

api.on("error", (error) => {
  console.error("[dev:stack:qa] Could not start local API:", error.message);
  process.exit(1);
});

function shutdown(code) {
  if (!api.killed) api.kill("SIGTERM");
  process.exit(code ?? 0);
}
process.on("SIGINT", () => shutdown(0));
process.on("SIGTERM", () => shutdown(0));

setTimeout(() => {
  const vite = spawn("node", ["scripts/dev-qa-vite.mjs"], {
    stdio: "inherit",
    env: process.env,
    shell,
  });
  vite.on("exit", (code) => shutdown(code ?? 0));
}, 3500);