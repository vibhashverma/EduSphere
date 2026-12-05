import type { NextConfig } from 'next';

const API = process.env.API_URL ?? 'http://localhost:4010';

const config: NextConfig = {
  reactStrictMode: true,
  output: 'standalone',
  poweredByHeader: false,
  // Same-origin proxy: the browser only talks to Next, so the httpOnly refresh cookie works without CORS.
  async rewrites() {
    return [
      { source: '/api/:path*', destination: `${API}/v1/:path*` },
      { source: '/stream/:path*', destination: `${API}/v1/stream/:path*` },
    ];
  },
};
export default config;
