import { readFileSync } from "node:fs";

export const DEFAULT_API = "http://127.0.0.1:8787";
/** QA vendor (VendorSessionHandoff) posts handoffs here — must match Aspire QaVendorSessionBroker. */
export const QA_VENDOR_SESSION_BROKER = "https://karstation-website.karstation-site.workers.dev";

const GOOGLE_AUTH_PREFIXES = ["/api/auth/google", "/api/auth/google/callback"];

function readDevVarsProxy() {
  try {
    const vars = readFileSync(".dev.vars", "utf8");
    const match = vars.match(/^KARSTATION_API_PROXY=(.+)$/m);
    if (match) return match[1].trim().replace(/^["']|["']$/g, "");
  } catch { /* .dev.vars is optional. */ }
  return "";
}

/** Target for Vite `/api` proxy: local Wrangler or the shared QA website worker. */
export function resolveApiProxyTarget() {
  const fromEnv = String(process.env.KARSTATION_API_PROXY || "").trim();
  if (fromEnv) return fromEnv;
  const fromFile = readDevVarsProxy();
  if (fromFile) return fromFile;
  return DEFAULT_API;
}

function proxyEntry(target) {
  return {
    target,
    changeOrigin: true,
    secure: true,
    timeout: 60_000,
    configure(proxy) {
      proxy.on("proxyReq", (proxyReq, req) => {
        if (req.headers.host) {
          const devSite = `http://${req.headers.host}`;
          proxyReq.setHeader("X-Forwarded-Host", req.headers.host);
          proxyReq.setHeader("X-Forwarded-Proto", "http");
          proxyReq.setHeader("X-Karstation-Dev-Site", devSite);
        }
      });
    },
  };
}

/** Shared /api proxy for Vite → local Wrangler or QA website worker. */
export function apiProxy() {
  const target = resolveApiProxyTarget();
  const usingQaBroker = target !== DEFAULT_API;
  if (usingQaBroker) {
    console.log(`[vite] Proxying /api → ${target} (QA vendor session broker)`);
    const localD1 = process.env.KARSTATION_LOCAL_D1 === "1";
    /** More specific paths must be registered before `/api` or the catch-all wins. */
    const entries = {};
    if (!localD1) {
      console.log(`[vite] Google OAuth → ${DEFAULT_API} (local .dev.vars + GOOGLE_CALLBACK_ORIGIN)`);
      for (const path of GOOGLE_AUTH_PREFIXES) {
        entries[path] = proxyEntry(DEFAULT_API);
      }
    } else {
      console.warn(
        "[vite] KARSTATION_LOCAL_D1=1: all /api (including Google) → QA worker so session-handoff uses shared D1.",
      );
    }
    entries["/api"] = proxyEntry(target);
    return entries;
  }
  return { "/api": proxyEntry(target) };
}