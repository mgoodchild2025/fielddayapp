/** @type {import('next').NextConfig} */

const securityHeaders = [
  // Prevent browsers from MIME-sniffing the content type
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  // Only allow the page to be framed by the same origin (prevents clickjacking)
  { key: 'X-Frame-Options', value: 'SAMEORIGIN' },
  // Stop sending the Referer header to external sites
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  // Disable browser features not used by the app
  {
    key: 'Permissions-Policy',
    value: 'camera=(), microphone=(), geolocation=(), payment=(self)',
  },
  // Force HTTPS for 2 years (preload-ready), including subdomains
  {
    key: 'Strict-Transport-Security',
    value: 'max-age=63072000; includeSubDomains; preload',
  },
  // Content Security Policy:
  // - default: same-origin only
  // - scripts: same-origin + Stripe (payment widgets)
  // - styles: same-origin + unsafe-inline (required by Tailwind/inline styles)
  // - images: same-origin + Supabase storage (avatars, logos) + data URIs
  // - connect: same-origin + Supabase API + Stripe API
  // - frames: Stripe (payment elements use iframes)
  {
    key: 'Content-Security-Policy',
    value: [
      "default-src 'self'",
      "script-src 'self' 'unsafe-inline' https://js.stripe.com https://static.cloudflareinsights.com https://upload-widget.cloudinary.com https://www.instagram.com https://www.tiktok.com",
      "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
      "img-src 'self' data: blob: https://*.supabase.co https://res.cloudinary.com https://upload-widget.cloudinary.com https://i.ytimg.com https://*.cdninstagram.com https://*.tiktokcdn.com https://*.tiktokcdn-us.com",
      "font-src 'self' data: https://fonts.gstatic.com",
      // Event videos (gallery lightbox + TV showcase) stream from Cloudinary;
      // without this, default-src blocked every <video> from res.cloudinary.com
      "media-src 'self' blob: https://res.cloudinary.com",
      "connect-src 'self' https://*.supabase.co wss://*.supabase.co https://api.stripe.com https://cloudflareinsights.com https://api.cloudinary.com https://res.cloudinary.com https://www.instagram.com https://www.tiktok.com",
      "frame-src 'self' blob: https://js.stripe.com https://hooks.stripe.com https://*.supabase.co https://www.youtube.com https://www.youtube-nocookie.com https://upload-widget.cloudinary.com https://www.instagram.com https://www.tiktok.com",
      "object-src 'none'",
      "base-uri 'self'",
      "form-action 'self'",
      "upgrade-insecure-requests",
    ].join('; '),
  },
]

// Rally Point (the 3D volleyball game in public/rally-point/) loads three.js 0.160 from jsDelivr as ES modules,
// pinned to that version (its shaders hook three's internals, so the app's own three can't stand in). Its pages
// get the site CSP plus that one script origin; nothing else is loosened.
const rallyPointCsp = securityHeaders
  .find((h) => h.key === 'Content-Security-Policy')
  .value.replace("script-src 'self'", "script-src 'self' https://cdn.jsdelivr.net")

const nextConfig = {
  // Raise the server action body size limit to match the 10 MB document upload cap.
  // Next.js default is 1 MB — files over that are rejected before the action runs,
  // showing "Something went wrong" in production.
  experimental: {
    serverActions: {
      bodySizeLimit: '11mb',
    },
  },
  // tsc is clean (0 errors) and CI gates every PR on type-check — builds now
  // enforce types again. (Was ignoreBuildErrors: true while the Stripe/tiptap
  // baseline errors existed.)
  // Native-module packages that can't be bundled by webpack.
  // Declared as external so Next.js requires them from node_modules at runtime.
  serverExternalPackages: ['twilio', 'sharp', 'kokoro-js', '@huggingface/transformers', 'onnxruntime-node', 'phonemizer'],
  // onnxruntime-node loads its shared library (libonnxruntime.so.1) beside the binding at run time, which file tracing
  // doesn't follow, nor kokoro-js's voice files: include them for the Rally Point voice route (the build runs on Linux x64).
  outputFileTracingIncludes: {
    '/api/rally-point/voice': [
      `./node_modules/.pnpm/onnxruntime-node@*/node_modules/onnxruntime-node/bin/napi-v3/${process.platform}/${process.arch}/**`,
      './node_modules/.pnpm/kokoro-js@*/node_modules/kokoro-js/voices/{am_michael,am_puck,am_fenrir}.bin', // (read from disk beside its dist)
    ],
  },
  // standalone output is needed for Railway; omit locally to avoid Windows symlink permission errors
  ...(process.env.STANDALONE === '1' ? { output: 'standalone' } : {}),
  images: {
    remotePatterns: [
      {
        protocol: 'https',
        hostname: '**.supabase.co',
      },
    ],
  },
  async headers() {
    return [
      {
        // Apply security headers to every route
        source: '/:path*',
        headers: securityHeaders,
      },
      // Later entries win for the same header key: the game's pages swap in their CSP,
      // and its models (6.7 MB, they change only when the game does) cache for a day.
      { source: '/rally-point', headers: [{ key: 'Content-Security-Policy', value: rallyPointCsp }] },
      { source: '/rally-point/:path*', headers: [{ key: 'Content-Security-Policy', value: rallyPointCsp }] },
      { source: '/rally-point/models/:file*', headers: [{ key: 'Cache-Control', value: 'public, max-age=86400, stale-while-revalidate=604800' }] },
      { source: '/rally-point/sounds/:file*', headers: [{ key: 'Cache-Control', value: 'public, max-age=86400, stale-while-revalidate=604800' }] },
      // its service worker (public/rally-point-sw.js) caches three.js and the fonts for offline play, so ITS policy —
      // a worker's fetches follow the worker script's CSP, not the page's — lets it reach those two origins; never cached
      // itself, so a new version is picked up on the next visit
      {
        source: '/rally-point-sw.js',
        headers: [
          { key: 'Content-Security-Policy', value: "default-src 'self'; connect-src 'self' https://cdn.jsdelivr.net https://fonts.googleapis.com https://fonts.gstatic.com" },
          { key: 'Cache-Control', value: 'no-cache' },
        ],
      },
    ]
  },
  async rewrites() {
    // fielddayapp.ca/rally-point serves the game page (public/ files are only served by their full path)
    return [{ source: '/rally-point', destination: '/rally-point/index.html' }]
  },
}

export default nextConfig
