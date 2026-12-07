#!/usr/bin/env node
// Cross-platform launcher for TraceLab.
//
//   node scripts/dev.mjs api     start the FastAPI server
//   node scripts/dev.mjs web     start the Vite dashboard
//   node scripts/dev.mjs all     start both (Ctrl+C stops both)
//   node scripts/dev.mjs test    run the backend test suite
//
// Uses the project's .venv Python when present. Set TRACELAB_API_PORT to move
// the API off port 8000; the dashboard proxy follows it automatically.

import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const isWin = process.platform === "win32";
const port = process.env.TRACELAB_API_PORT ?? "8000";

function python() {
  const venv = isWin ? join(root, ".venv", "Scripts", "python.exe") : join(root, ".venv", "bin", "python");
  if (existsSync(venv)) return venv;
  return isWin ? "python" : "python3";
}

function run(name, cmd, args, env = {}) {
  const child = spawn(cmd, args, {
    cwd: root,
    stdio: "inherit",
    shell: isWin && cmd === "npm",
    env: { ...process.env, ...env },
  });
  child.on("exit", (code) => {
    if (code) console.error(`[${name}] exited with code ${code}`);
  });
  return child;
}

const api = () =>
  run("api", python(), [
    "-m", "uvicorn", "tracelab_api.main:app", "--reload",
    "--host", "127.0.0.1", "--port", port, "--app-dir", "apps/api",
  ]);
const web = () =>
  run("web", "npm", ["--prefix", "apps/web", "run", "dev"], { TRACELAB_API_URL: `http://127.0.0.1:${port}` });

const command = process.argv[2] ?? "all";
const children = [];
if (command === "api") children.push(api());
else if (command === "web") children.push(web());
else if (command === "all") children.push(api(), web());
else if (command === "test") children.push(run("test", python(), ["-m", "pytest", "apps/api/tests", "-q"]));
else {
  console.error(`Unknown command "${command}". Use api, web, all, or test.`);
  process.exit(1);
}

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => {
    children.forEach((c) => c.kill(signal));
    process.exit(0);
  });
}
for (const child of children) child.on("exit", (code) => children.length === 1 && process.exit(code ?? 0));
