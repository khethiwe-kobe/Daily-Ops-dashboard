/** @type {import('next').NextConfig} */
const nextConfig = {
  // The board has always lived at /support-ops, /founder and /feedback with no
  // file extension. Keep those URLs so nothing bookmarked breaks.
  async rewrites() {
    return [
      { source: '/support-ops', destination: '/support-ops.html' },
      // No-login demo of the support board (sample data only) to show the founder.
      { source: '/demo', destination: '/support-ops-demo.html' },
      { source: '/support-ops-demo', destination: '/support-ops-demo.html' },
      { source: '/founder', destination: '/founder.html' },
      { source: '/feedback', destination: '/feedback.html' },
      // Thornies matric dance 2026: the voting link and the live results board.
      { source: '/vote', destination: '/vote.html' },
      { source: '/matric-dance', destination: '/matric-dance.html' },
      // Innaderm Ops dashboard (static app under public/innaderm).
      { source: '/innaderm', destination: '/innaderm/index.html' },
      // Operations Command Center: the Operations Manager's own page (static app under public/om).
      { source: '/om', destination: '/om/index.html' },
      // Calvin's page: only the support cases escalated to him (15 Dec 2026).
      { source: '/calvin', destination: '/calvin/index.html' },
      // Shareable case link (no login; the token is the key): the Support board's ticket view in case mode.
      { source: '/case/:token', destination: '/innaderm/index.html' },
      // Backup lock and restore (admin only; 17 Dec 2026).
      { source: '/backup-lock', destination: '/backup-lock/index.html' },
      { source: '/restore', destination: '/restore/index.html' },
    ]
  },
  async headers() {
    // The Innaderm dashboard is opened inside ClickUp as an Embed view, so its
    // pages must allow ClickUp (and only ClickUp) to frame them. Next sets no
    // X-Frame-Options, so this CSP is the whole framing policy.
    const frame = "frame-ancestors 'self' https://app.clickup.com https://*.clickup.com"
    return [
      { source: '/innaderm', headers: [{ key: 'Content-Security-Policy', value: frame }] },
      { source: '/innaderm/:path*', headers: [{ key: 'Content-Security-Policy', value: frame }] },
      // The Command Center changes often: never let a browser keep an old copy.
      { source: '/om', headers: [{ key: 'Content-Security-Policy', value: frame }, { key: 'Cache-Control', value: 'no-store, max-age=0' }] },
      { source: '/om/:path*', headers: [{ key: 'Content-Security-Policy', value: frame }, { key: 'Cache-Control', value: 'no-store, max-age=0' }] },
      { source: '/calvin', headers: [{ key: 'Content-Security-Policy', value: frame }, { key: 'Cache-Control', value: 'no-store, max-age=0' }] },
      { source: '/calvin/:path*', headers: [{ key: 'Content-Security-Policy', value: frame }, { key: 'Cache-Control', value: 'no-store, max-age=0' }] },
      // The case page holds customer data behind an unguessable link: never cache, index or leak the URL.
      { source: '/case/:path*', headers: [{ key: 'Cache-Control', value: 'no-store, max-age=0' }, { key: 'X-Robots-Tag', value: 'noindex, nofollow' }, { key: 'Referrer-Policy', value: 'no-referrer' }, { key: 'Content-Security-Policy', value: frame }] },
      // Backup lock and restore: admin pages that handle the backup passphrase in the browser.
      ...['/backup-lock', '/backup-lock/:path*', '/restore', '/restore/:path*', '/backup-lock.js'].map((source) => ({ source, headers: [{ key: 'Cache-Control', value: 'no-store, max-age=0' }, { key: 'X-Robots-Tag', value: 'noindex, nofollow' }, { key: 'Referrer-Policy', value: 'no-referrer' }, { key: 'Content-Security-Policy', value: "frame-ancestors 'none'" }] })),
    ]
  },
}
export default nextConfig
