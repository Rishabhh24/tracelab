import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// The dashboard calls the API through /api so no URL is hardcoded in the
// bundle. Override the target with TRACELAB_API_URL, or bypass the proxy
// entirely by building with VITE_API_URL.
const apiTarget = process.env.TRACELAB_API_URL ?? "http://127.0.0.1:8000";
const proxy = {
  "/api": {
    target: apiTarget,
    changeOrigin: true,
    rewrite: (path: string) => path.replace(/^\/api/, ""),
  },
};

// `--mode demo` builds the public site: no API, and relative asset paths so it
// works under a GitHub Pages project URL.
export default defineConfig(({ mode }) => ({
  base: mode === "demo" ? "./" : "/",
  plugins: [react()],
  server: { proxy },
  preview: { proxy },
}));
