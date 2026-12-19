import type { NextConfig } from "next";

const isPlaywrightE2E = process.env.PLAYWRIGHT_E2E === '1';

const nextConfig: NextConfig = {
  devIndicators: false,
  ...(isPlaywrightE2E ? { distDir: ".playwright/next-e2e" } : {}),
  output: "standalone",
  outputFileTracingExcludes: {
    "/**": [
      ".env*",
      "e2e/**",
      "e2e-mockdeploy/**",
      "tests/**",
      "docs/**",
      "scripts/**",
      "scratch/**",
      "hrms-audit-validation/**",
      "mockdeploy-report/**",
      "*.log",
    ],
  },
  poweredByHeader: false,
  reactStrictMode: true,
  typescript: {
    ignoreBuildErrors: false,
    ...(isPlaywrightE2E ? { tsconfigPath: ".playwright/tsconfig.e2e.json" } : {}),
  },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Frame-Options", value: "DENY" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
          { key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" },
        ],
      },
    ];
  },
};

export default nextConfig;
