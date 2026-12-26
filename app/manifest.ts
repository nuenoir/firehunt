import type { MetadataRoute } from "next";

// Lets a phone or computer install FireHunt like an app ("Add to Home Screen").
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "FireHunt",
    short_name: "FireHunt",
    description: "Track the jobs you want to apply to.",
    start_url: "/",
    display: "standalone",
    background_color: "#0b0f14",
    theme_color: "#0b0f14",
    icons: [
      { src: "/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png" },
      { src: "/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
