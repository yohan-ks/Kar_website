/**
 * Attempts to set GOOGLE_CALLBACK_ORIGIN on karstation-website via Cloudflare API.
 * Uses expired wrangler oauth as last resort; usually you need wrangler login or CLOUDFLARE_API_TOKEN.
 */
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const candidates = [
  join(homedir(), "AppData", "Roaming", "xdg.config", ".wrangler", "config", "default.toml"),
  join(homedir(), ".config", ".wrangler", "config", "default.toml"),
];
const tomlPath = candidates.find((p) => existsSync(p));
const token =
  process.env.CLOUDFLARE_API_TOKEN?.trim() ||
  (tomlPath && readFileSync(tomlPath, "utf8").match(/oauth_token\s*=\s*"([^"]+)"/)?.[1]) ||
  "";

if (!token) {
  console.error("No CLOUDFLARE_API_TOKEN or wrangler oauth_token.");
  process.exit(1);
}

const headers = { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };

async function api(path, init) {
  const res = await fetch(`https://api.cloudflare.com/client/v4${path}`, { ...init, headers });
  const text = await res.text();
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    json = { success: false, errors: [{ message: text }] };
  }
  return { status: res.status, json };
}

const accounts = await api("/accounts");
if (!accounts.json.success) {
  console.error("Account list failed:", accounts.status, accounts.json.errors);
  process.exit(1);
}
const accountId = accounts.json.result?.[0]?.id;
if (!accountId) {
  console.error("No Cloudflare account found.");
  process.exit(1);
}

const scriptName = "karstation-website";
const settings = await api(`/accounts/${accountId}/workers/scripts/${scriptName}/settings`);
if (!settings.json.success) {
  console.error("Get worker settings failed:", settings.status, settings.json.errors);
  process.exit(1);
}

const vars = settings.json.result?.vars || {};
if (vars.GOOGLE_CALLBACK_ORIGIN === "https://karstation.com/api/auth/google/callback") {
  console.log("GOOGLE_CALLBACK_ORIGIN already set on worker.");
  process.exit(0);
}

const patch = await api(`/accounts/${accountId}/workers/scripts/${scriptName}/settings`, {
  method: "PATCH",
  body: JSON.stringify({
    vars: {
      ...vars,
      GOOGLE_CALLBACK_ORIGIN: "https://karstation.com/api/auth/google/callback",
    },
  }),
});

if (patch.json.success) {
  console.log("Set GOOGLE_CALLBACK_ORIGIN on", scriptName);
} else {
  console.error("Patch failed:", patch.status, patch.json.errors);
  process.exit(1);
}