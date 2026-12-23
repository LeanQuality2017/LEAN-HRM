import path from "node:path";
import type { NextConfig } from "next";

const isDemoEnvironment = process.env.APP_ENV === 'local-demo';
const isPlaywrightE2E = process.env.PLAYWRIGHT_E2E === '1' && !isDemoEnvironment;

function resolveDemoDistDir(): string {
  const raw = process.env.DEMO_DIST_DIR?.trim();
  const candidate = raw && raw.length > 0 ? raw : ".demo/next";
  if (path.isAbsolute(candidate) || candidate.includes("..")) {
    throw new Error("DEMO_DIST_DIR must be a relative path inside the project directory");
  }
  return candidate;
}

const demoDistDir = isDemoEnvironment ? resolveDemoDistDir() : undefined;

const nextConfig: NextConfig = {
  devIndicators: false,
  ...(isPlaywrightE2E
    ? { distDir: ".playwright/next-e2e" }
    : demoDistDir
      ? { distDir: demoDistDir }
      : {}),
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
