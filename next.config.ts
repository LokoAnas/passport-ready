import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
  // mupdf ships WASM + top-level await; keep it out of the server bundle.
  serverExternalPackages: ["mupdf"],
  outputFileTracingIncludes: {
    "/api/**": ["./data/manifest.json", "./data/cassettes/**"],
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
