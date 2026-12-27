import { fileURLToPath } from 'node:url'
import type { NextConfig } from 'next'

const nextConfig: NextConfig = {
  // Stops `next dev` from writing an AGENTS.md into the repository.
  agentRules: false,
  experimental: { agentUpgrade: false },
  poweredByHeader: false,
  headers: async () => [
    {
      source: '/:path*',
      headers: [
        // No other site may show our pages in a frame (ADR 0006, CSRF).
        { key: 'Content-Security-Policy', value: "frame-ancestors 'none'" },
        { key: 'X-Content-Type-Options', value: 'nosniff' },
        // Addresses name projects and stories, so other sites do not get them.
        { key: 'Referrer-Policy', value: 'same-origin' },
        // Browsers ignore this over plain http, so local development is not affected.
        { key: 'Strict-Transport-Security', value: 'max-age=31536000' },
      ],
    },
  ],
  // The workspace root, so Next.js does not guess it from lockfiles elsewhere on the machine.
  turbopack: { root: fileURLToPath(new URL('../..', import.meta.url)) },
}

export default nextConfig
