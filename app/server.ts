// Self-hosted server for the Only Vault AI setup page, for a VPS behind Caddy. It does
// what Vercel does for the same code:
//
//   GET  /, /assets/*, /only-vault.json, /personas.json, /guides/*.md   the built page (dist/), with security headers
//   *    /t3/*                           relayed to the T3N testnet node (the page's only T3N route)
//   POST /api/agent, /api/topup          the sandbox-credit faucet (api/*.ts, unchanged)
//
// Needs Node 22.18+ (runs TypeScript directly). Environment: T3N_OPERATOR_KEY,
// T3N_ORG_DID, FAUCET_HASH_SECRET, DATA_DIR; optional PORT (3300), HOST
// (127.0.0.1) and the FAUCET_* limits. Without KV_REST_API_URL the faucet keeps its counters in DATA_DIR. The operator key is never logged.
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { POST as agent } from "./api/agent.ts";
import { POST as topup } from "./api/topup.ts";
import { NODE_URL, securityHeaders } from "./server/headers.ts";

const DIST = fileURLToPath(new URL("./dist/", import.meta.url));
const PORT = Number(process.env.PORT || 3300);
const HOST = process.env.HOST || "127.0.0.1";
const MAX_BODY = 1024 * 1024;
const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".json": "application/json",
  ".wasm": "application/wasm", ".map": "application/json", ".svg": "image/svg+xml", ".png": "image/png",
  ".md": "text/markdown; charset=utf-8",
};
const API: Record<string, (r: Request) => Promise<Response>> = { "/api/agent": agent, "/api/topup": topup };
// Request headers not forwarded to the node: hop-by-hop, and our own origin.
const DROP = new Set(["host", "content-length", "origin", "referer", "connection", "keep-alive", "upgrade",
  "proxy-connection", "transfer-encoding", "te", "trailer", "x-forwarded-for", "x-forwarded-host", "x-forwarded-proto"]);

const log = (o: Record<string, unknown>) => console.log(JSON.stringify({ at: new Date().toISOString(), ...o }));

async function body(req: IncomingMessage): Promise<ArrayBuffer | undefined> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const c of req as AsyncIterable<Buffer>) {
    size += c.length;
    if (size > MAX_BODY) throw Object.assign(new Error("request body too large"), { status: 413 });
    chunks.push(c);
  }
  if (!chunks.length) return undefined;
  const all = Buffer.concat(chunks);
  return all.buffer.slice(all.byteOffset, all.byteOffset + all.byteLength) as ArrayBuffer;
}

async function send(res: ServerResponse, r: Response, skip: string[] = []) {
  res.statusCode = r.status;
  r.headers.forEach((v, k) => {
    if (!["content-encoding", "content-length", "transfer-encoding", "set-cookie", ...skip].includes(k)) res.setHeader(k, v);
  });
  for (const c of r.headers.getSetCookie()) res.appendHeader("set-cookie", c);
  res.end(Buffer.from(await r.arrayBuffer()));
}

async function relay(req: IncomingMessage, res: ServerResponse, url: URL) {
  const headers = Object.fromEntries(
    Object.entries(req.headers).filter(([k, v]) => !DROP.has(k) && typeof v === "string") as [string, string][],
  );
  const r = await fetch(NODE_URL + url.pathname.slice("/t3".length) + url.search, {
    method: req.method,
    headers,
    body: req.method === "GET" || req.method === "HEAD" ? undefined : await body(req),
  });
  await send(res, r);
}

async function api(req: IncomingMessage, res: ServerResponse, url: URL, handler: (r: Request) => Promise<Response>) {
  if (req.method !== "POST") {
    res.writeHead(405, { allow: "POST" });
    return res.end();
  }
  const headers = new Headers();
  for (const [k, v] of Object.entries(req.headers)) if (typeof v === "string") headers.set(k, v);
  // Behind Caddy this is already set to the client's address; reached directly, use the socket's.
  if (!headers.has("x-forwarded-for") && req.socket.remoteAddress) headers.set("x-forwarded-for", req.socket.remoteAddress);
  const r = await handler(new Request(`http://localhost${url.pathname}`, { method: "POST", headers, body: await body(req) }));
  log({ route: url.pathname, status: r.status });
  await send(res, r);
}

async function file(res: ServerResponse, url: URL) {
  const path = normalize(join(DIST, url.pathname === "/" ? "index.html" : decodeURIComponent(url.pathname)));
  if (!path.startsWith(DIST)) {
    res.statusCode = 403;
    return res.end();
  }
  try {
    const data = await readFile(path);
    for (const [k, v] of Object.entries(securityHeaders)) res.setHeader(k, v);
    res.setHeader("Content-Type", TYPES[extname(path)] ?? "application/octet-stream");
    res.setHeader(
      "Cache-Control",
      url.pathname.startsWith("/assets/") ? "public, max-age=31536000, immutable" : url.pathname === "/only-vault.json" || url.pathname.startsWith("/guides/") ? "public, max-age=60" : "no-cache",
    );
    res.end(data);
  } catch {
    res.statusCode = 404;
    res.end("not found");
  }
}

createServer(async (req, res) => {
  const url = new URL(req.url ?? "/", "http://localhost");
  try {
    if (url.pathname.startsWith("/t3/")) return await relay(req, res, url);
    const handler = API[url.pathname];
    if (handler) return await api(req, res, url, handler);
    if (req.method !== "GET" && req.method !== "HEAD") {
      res.statusCode = 405;
      return res.end();
    }
    await file(res, url);
  } catch (err) {
    const status = (err as { status?: number }).status ?? 502;
    log({ route: url.pathname, status, error: status === 413 ? "body too large" : "upstream or server error" });
    if (!res.headersSent) res.statusCode = status;
    res.end();
  }
}).listen(PORT, HOST, () => log({ listening: `${HOST}:${PORT}` }));
