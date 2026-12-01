import type { NextConfig } from "next";
import { PHASE_PRODUCTION_BUILD } from "next/constants";
import { assertBuildEnv } from "./build-config";
import { securityHeaders } from "./security-headers";

const nextConfig: NextConfig = {
  // Used by `next dev`. A production build is a static export, where Next
  // ignores headers(); scripts/write-static-headers.mjs writes the same values.
  async headers() {
    return [{ source: '/(.*)', headers: securityHeaders(process.env) }];
  },
};

export default function config(phase: string): NextConfig {
  // Only a real build is gated: `next dev`, `next start` and lint are not.
  if (phase === PHASE_PRODUCTION_BUILD) {
    assertBuildEnv(process.env);
    // The website is served as static files: no server code runs for a page.
    return { output: 'export' };
  }
  return nextConfig;
}
