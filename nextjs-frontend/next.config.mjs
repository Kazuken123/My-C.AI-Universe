/** @type {import('next').NextConfig} */
const BACKEND_URL = process.env.BACKEND_URL || 'http://127.0.0.1:3000';
const IS_STATIC_EXPORT = process.env.NEXT_EXPORT_STATIC === '1';
const SKIP_NEXT_BUILD_CHECKS = process.env.SKIP_NEXT_BUILD_CHECKS === '1';

const nextConfig = {
  reactStrictMode: true,
  ...(IS_STATIC_EXPORT ? { output: 'export' } : {}),
  ...(SKIP_NEXT_BUILD_CHECKS
    ? {
        typescript: { ignoreBuildErrors: true },
      }
    : {}),
  experimental: {
    externalDir: true,
  },
  ...(IS_STATIC_EXPORT
    ? {}
    : {
        async rewrites() {
          return [
            {
              source: '/api/:path*',
              destination: `${BACKEND_URL}/api/:path*`,
            },
            {
              source: '/assets/avatars/:path*',
              destination: `${BACKEND_URL}/assets/avatars/:path*`,
            },
            {
              source: '/assets/expressions/:path*',
              destination: `${BACKEND_URL}/assets/expressions/:path*`,
            },
            {
              source: '/assets/story/:path*',
              destination: `${BACKEND_URL}/assets/story/:path*`,
            },
            {
              source: '/robots.txt',
              destination: `${BACKEND_URL}/robots.txt`,
            },
            {
              source: '/sitemap.xml',
              destination: `${BACKEND_URL}/sitemap.xml`,
            },
            {
              source: '/llms.txt',
              destination: `${BACKEND_URL}/llms.txt`,
            },
            {
              source: '/llms-full.txt',
              destination: `${BACKEND_URL}/llms-full.txt`,
            },
          ];
        },
        async headers() {
          return [
            {
              source: '/:path*',
              headers: [
                {
                  key: 'Cross-Origin-Opener-Policy',
                  value: 'same-origin-allow-popups',
                },
              ],
            },
          ];
        },
      }),
  images: {
    unoptimized: true,
  },
  eslint: {
    dirs: ['app', 'components', 'context', 'hooks', 'lib', 'scripts', 'tests', 'types'],
    ...(SKIP_NEXT_BUILD_CHECKS ? { ignoreDuringBuilds: true } : {}),
  },
};

export default nextConfig;
