import { spawn } from "node:child_process";
import { QA_VENDOR_SESSION_BROKER } from "./vite-api-proxy.mjs";

if (process.env.KARSTATION_USE_LOCAL_API !== "1") {
  process.env.KARSTATION_API_PROXY = QA_VENDOR_SESSION_BROKER;
}
const child = spawn(process.platform === "win32" ? "npx.cmd" : "npx", ["vite"], {
  stdio: "inherit",
  env: process.env,
  shell: process.platform === "win32",
});
child.on("exit", (code) => process.exit(code ?? 0));