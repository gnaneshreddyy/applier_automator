import type { NextConfig } from "next";

const securityHeaders = [
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "same-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
];

const config: NextConfig = {
  poweredByHeader: false,
  transpilePackages: ["@applier/shared"],
  serverExternalPackages: ["@electric-sql/pglite", "pdfkit"],
  // Its badge sits on top of the first tab of the bottom menu.
  devIndicators: false,
  // Read from disk while running: migrations by the embedded database, fonts for the resume.
  outputFileTracingIncludes: { "/**": ["./drizzle/**", "./assets/**"] },
  experimental: { serverActions: { bodySizeLimit: "4.5mb" } },
  headers: async () => [{ source: "/:path*", headers: securityHeaders }],
};
export default config;
