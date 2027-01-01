/**
 * Refreshes Wrangler OAuth (if possible) and deploys --env qa.
 * Run from repo root: node scripts/refresh-wrangler-and-deploy-qa.mjs
 */
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const wranglerTomlCandidates = [
  join(homedir(), "AppData", "Roaming", "xdg.config", ".wrangler", "config", "default.toml"),
  join(homedir(), ".config", ".wrangler", "config", "default.toml"),
];
const wranglerToml =
  wranglerTomlCandidates.find((p) => existsSync(p)) || wranglerTomlCandidates[0];
let refreshToken = "";
try {
  const raw = readFileSync(wranglerToml, "utf8");
  const m = raw.match(/refresh_token\s*=\s*"([^"]+)"/);
  refreshToken = m?.[1] || "";
} catch {
  /* no local wrangler session */
}

if (refreshToken) {
  const body = new URLSearchParams({
    grant_type: "refresh_token",
    refresh_token: refreshToken,
    client_id: "54d11594-84e4-41aa-b438-e81b8fa78ee7",
  });
  const res = await fetch("https://dash.cloudflare.com/oauth2/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body,
  });
  if (res.ok) {
    const data = await responseJson(res);
    if (data.access_token) {
      process.env.CLOUDFLARE_API_TOKEN = data.access_token;
      console.log("[deploy] Refreshed Cloudflare OAuth token for this deploy.");
    }
  } else {
    console.warn("[deploy] OAuth refresh failed:", res.status, await res.text());
  }
}

if (!process.env.CLOUDFLARE_API_TOKEN) {
  console.error(
    "Set CLOUDFLARE_API_TOKEN or run: npx wrangler login\nThen: npx wrangler deploy --env qa",
  );
  process.exit(1);
}

const repoRoot = join(fileURLToPath(new URL(".", import.meta.url)), "..");
execFileSync("npx", ["wrangler", "deploy", "--env", "qa"], {
  cwd: repoRoot,
  stdio: "inherit",
  env: { ...process.env },
});

async function responseJson(res) {
  return res.json();
}