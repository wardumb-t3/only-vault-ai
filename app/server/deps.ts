// The faucet's real dependencies: Minds (to check who is asking), the T3N
// operator session (to create and fund keys) and a store for the monthly
// caps: Upstash Redis on Vercel, a local file on a VPS. Configured from the
// environment (the Vercel project, or the VPS's env file).
import { createHmac } from "node:crypto";
import { join } from "node:path";
import { DEFAULT_LIMITS, FaucetError, type CounterStore, type FaucetDeps } from "./faucet.ts";
import { fileStore } from "./file-store.ts";

function need(name: string): string {
  const v = process.env[name]?.trim();
  if (!v) throw new Error(`${name} is not set in the environment (Vercel project, or the VPS env file)`);
  return v;
}

let localStore: CounterStore | null = null;
/** Upstash when its variables are set (Vercel); otherwise a file under DATA_DIR (VPS, one process). */
function counterStore(): CounterStore {
  if (process.env.KV_REST_API_URL) return upstash();
  localStore ??= fileStore(join(need("DATA_DIR"), "faucet.json"));
  return localStore;
}

export async function verifyMinds(accessToken: string, mindId: string): Promise<{ userId: string }> {
  const { createMindsClient, parseUserIdFromAccessToken, MindsApiError } = await import("@animocabrands/minds-client-lib");
  const userId = parseUserIdFromAccessToken(accessToken);
  if (!userId) throw new FaucetError(401, "Not a Minds sign-in token");
  const client = createMindsClient({ accessToken });
  let minds;
  try {
    // The Builder API checks the token's signature; the userId is only trusted once it answers.
    // No humanId: with an OAuth token the client lists /v1/users/<token sub>/minds.
    minds = await client.listMinds();
  } catch (err) {
    if (err instanceof MindsApiError && (err.status === 401 || err.status === 403)) throw new FaucetError(401, "Your Minds sign-in was not accepted; sign in again");
    throw err;
  }
  if (!minds.some((m) => m.mindId === mindId)) throw new FaucetError(403, "That Mind is not on your Minds account");
  return { userId };
}

type Operator = { t3n: import("@terminal3/t3n-sdk").T3nClient; orgDid: string; toBaseUnits: (n: number) => bigint | number };
let operator: Promise<Operator> | null = null;

/** One authenticated operator session per warm function instance. */
function operatorSession(): Promise<Operator> {
  operator ??= (async () => {
    const sdk = await import("@terminal3/t3n-sdk");
    sdk.setEnvironment("testnet");
    const key = need("T3N_OPERATOR_KEY");
    const address = sdk.eth_get_address(key);
    const t3n = new sdk.T3nClient({
      trustAnchor: await sdk.resolveTrustAnchor("testnet"),
      wasmComponent: await sdk.loadWasmComponent(),
      handlers: { EthSign: sdk.metamask_sign(address, undefined, key) },
    });
    await t3n.handshake();
    await t3n.authenticate(sdk.createEthAuthInput(address));
    return { t3n, orgDid: need("T3N_ORG_DID"), toBaseUnits: sdk.toBaseUnits as Operator["toBaseUnits"] };
  })().catch((err) => {
    operator = null;
    throw err;
  });
  return operator;
}

/** Upstash Redis over REST (the Vercel Marketplace store). */
export function upstash(url = need("KV_REST_API_URL"), token = need("KV_REST_API_TOKEN")): CounterStore {
  const cmd = async (...args: (string | number)[]) => {
    const r = await fetch(`${url.replace(/\/$/, "")}/${args.map((a) => encodeURIComponent(String(a))).join("/")}`, {
      headers: { authorization: `Bearer ${token}` },
    });
    const out = (await r.json()) as { result?: unknown; error?: string };
    if (!r.ok || out.error) throw new Error(`store: ${out.error ?? r.status}`);
    return out.result;
  };
  return {
    async incrBy(key, by, ttlSecs) {
      const total = Number(await cmd("incrby", key, by));
      if (total === by) await cmd("expire", key, ttlSecs);
      return total;
    },
    async addMember(set, member, ttlSecs) {
      await cmd("sadd", set, member);
      await cmd("expire", set, ttlSecs);
    },
    async isMember(set, member) {
      return Number(await cmd("sismember", set, member)) === 1;
    },
  };
}

/**
 * The caller's IP, as the proxy in front of the server reports it: Caddy on a
 * VPS sets X-Forwarded-For to the client's address; Vercel does the same.
 */
export function clientIp(request: Request): string {
  return request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
}

export function liveDeps(): FaucetDeps {
  const salt = need("FAUCET_HASH_SECRET");
  return {
    verifyMinds,
    async createAgent(name) {
      const op = await operatorSession();
      const agent = await op.t3n.createAgent(op.orgDid, name);
      return { agentDid: agent.agentDid.value, apiKey: agent.apiKey };
    },
    async fundAgent(agentDid, credits) {
      const op = await operatorSession();
      await op.t3n.fundAgent(agentDid, op.toBaseUnits(credits) as never);
    },
    hash: async (v) => createHmac("sha256", salt).update(v).digest("hex"),
    store: counterStore(),
    now: () => new Date(),
    limits: {
      agentCredits: Number(process.env.FAUCET_AGENT_CREDITS) || DEFAULT_LIMITS.agentCredits,
      topUpCredits: Number(process.env.FAUCET_TOPUP_CREDITS) || DEFAULT_LIMITS.topUpCredits,
      monthlyCreditCap: Number(process.env.FAUCET_MONTHLY_CAP) || DEFAULT_LIMITS.monthlyCreditCap,
      monthlyKeysPerMind: Number(process.env.FAUCET_KEYS_PER_MIND) || DEFAULT_LIMITS.monthlyKeysPerMind,
      dailyKeysPerIp: Number(process.env.FAUCET_KEYS_PER_IP) || DEFAULT_LIMITS.dailyKeysPerIp,
      dailyGlobalCredits: Number(process.env.FAUCET_DAILY_BUDGET) || DEFAULT_LIMITS.dailyGlobalCredits,
    },
  };
}
