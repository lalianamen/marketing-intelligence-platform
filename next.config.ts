import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  poweredByHeader: false,
  // Server-only SDKs stay out of client bundles.
  serverExternalPackages: ["@google-cloud/bigquery", "pg"],
  // The AI moved out of the Assistant into its own page for the whole platform.
  async redirects() {
    return [
      { source: "/app/assistant/settings", destination: "/app/ai/settings", permanent: false },
      { source: "/app/assistant/skills/:path*", destination: "/app/ai/skills/:path*", permanent: false },
      { source: "/app/assistant", has: [{ type: "query", key: "change" }], destination: "/app/ai", permanent: false },
    ];
  },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
        ],
      },
      // Nobody may show the platform inside their page, except the public request form (/f/…): a
      // business puts it on its own website.
      { source: "/((?!f/).*)", headers: [{ key: "X-Frame-Options", value: "DENY" }] },
      // Voice input in the Assistant. The menu opens pages without a reload, so the browser keeps the
      // rules of the page that was loaded first: the microphone is allowed on all signed-in pages
      // (this site only; the browser still asks the person first).
      // Next.js: a later rule for the same header key overrides the earlier one.
      {
        source: "/app/:path*",
        headers: [{ key: "Permissions-Policy", value: "camera=(), microphone=(self), geolocation=()" }],
      },
      // Installed app: the browser always checks for a new service worker instead of a cached copy.
      {
        source: "/sw.js",
        headers: [{ key: "Cache-Control", value: "no-cache" }],
      },
    ];
  },
};

export default nextConfig;
