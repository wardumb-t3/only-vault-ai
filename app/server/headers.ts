// The page's security headers, shared by the Vite dev server and the VPS
// server; vercel.json repeats them for Vercel. The page talks to itself
// (T3N goes through the /t3 relay), to Minds for sign-in and the Builder API,
// and to GitHub's public API for the banner's star count.
export const NODE_URL = "https://cn-api.sg.testnet.t3n.terminal3.io";
const MINDS_AUTH = "https://api.oauth.hellominds.ai";
const MINDS_API = "https://api.build.hellominds.ai";
const GITHUB_API = "https://api.github.com";

export const securityHeaders: Record<string, string> = {
  "Content-Security-Policy": [
    "default-src 'self'",
    "script-src 'self' 'wasm-unsafe-eval'",
    `connect-src 'self' ${MINDS_AUTH} ${MINDS_API} ${GITHUB_API}`,
    "img-src 'self' data:",
    "style-src 'self'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'none'",
  ].join("; "),
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=(), payment=()",
  "X-Robots-Tag": "noindex",
};
