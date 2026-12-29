import { createRequire } from "node:module";

const { securityHeaders } = createRequire(import.meta.url)("./config/security-headers.mjs");

/** @type {import('next').NextConfig} */
const nextConfig = {
  typedRoutes: true,
  allowedDevOrigins: ["127.0.0.1"],
  async headers() {
    return [
      {
        source: "/:path*",
        headers: securityHeaders()
      }
    ];
  },
  turbopack: {
    root: import.meta.dirname
  }
};

export default nextConfig;
