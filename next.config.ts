import type { NextConfig } from "next";

// `npm run build:app` sets this (scripts/build-app-screen.mjs). It builds the screen as plain files in out/,
// which the Python back end serves itself in the installed app. Everything else is the normal build.
const forApp = process.env.DONOR_TOOL_EXPORT === "1";

const nextConfig: NextConfig = {
  /* config options here */
  // Next.js cannot yet build plain files with Cache Components or Partial Prefetching switched on
  // (node_modules/next/dist/docs/app/guides/static-exports.md), so both are off for that build only.
  cacheComponents: !forApp,
  poweredByHeader: false,
  ...(forApp ? { output: "export" as const, partialPrefetching: false } : { headers: pageHeaders, partialPrefetching: true }),
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

// Not used by the build for the installed app: plain files carry no headers, so the Python back end
// sends the same ones itself (backend/api/app.py, _page_rules).
async function pageHeaders() {
  // Donor names are on screen, so the page may talk only to itself and to the engine on this computer.
  const headers = [
    { key: "X-Content-Type-Options", value: "nosniff" },
    { key: "Referrer-Policy", value: "no-referrer" },
    { key: "X-Frame-Options", value: "DENY" },
    { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
  ];
  // Production builds only: the development server needs looser rules for live reload.
  if (process.env.NODE_ENV === "production") {
    headers.push({
      key: "Content-Security-Policy",
      value: [
        "default-src 'self'",
        "script-src 'self' 'unsafe-inline'",
        "style-src 'self' 'unsafe-inline'",
        "img-src 'self' data: blob:",
        "font-src 'self' data:",
        "connect-src 'self' http://127.0.0.1:8000",
        "object-src 'none'",
        "base-uri 'self'",
        "form-action 'self'",
        "frame-ancestors 'none'",
      ].join("; "),
    });
  }
  return [{ source: "/(.*)", headers }];
}

export default nextConfig;
