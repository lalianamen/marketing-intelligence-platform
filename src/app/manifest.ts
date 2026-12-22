import type { MetadataRoute } from "next";

// Lets people install the platform as an app (phone home screen, computer dock / Start menu):
// its own icon and window, no address bar. Served at /manifest.webmanifest.
export default function manifest(): MetadataRoute.Manifest {
  return {
    id: "/app",
    name: "Marketing Intelligence",
    short_name: "Marketing",
    description: "All your marketing numbers in one clear dashboard.",
    start_url: "/app",
    scope: "/",
    display: "standalone",
    background_color: "#f4f6fb",
    theme_color: "#14205c",
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icons/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
