// The sandbox-credit faucet: creates and funds one T3N agent key per AI from
// Terminal 3's subsidised org. Pure over injected dependencies, so it is
// unit-tested without a network. It never sees the user's vault; the user
// grants the key access from their own browser.
//
// Two ways in. Signed in with Minds: the Minds account and Mind are verified,
// and the caps apply to them. Any other AI (Muse, or anything else): there is
// no sign-in to verify, so the caps apply to the user's T3N account, the
// caller's IP address, and a global daily budget. A key issued for a DID is
// useless without that user's own grant, so a false DID only wastes credits
// within those caps.
//
// The agent key passes through here once, on its way to the user's page. It is
// never logged or stored.

export class FaucetError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export interface CounterStore {
  /** Adds `by` and returns the new total; the key expires `ttlSecs` after first use. */
  incrBy(key: string, by: number, ttlSecs: number): Promise<number>;
  addMember(set: string, member: string, ttlSecs: number): Promise<void>;
  isMember(set: string, member: string): Promise<boolean>;
}

export interface Limits {
  /** Credits a new key starts with. */
  agentCredits: number;
  /** Credits one top-up adds. */
  topUpCredits: number;
  /** Most credits one account (Minds account, or T3N account) receives per calendar month (UTC). */
  monthlyCreditCap: number;
  /** Most new keys one Mind, or one T3N account, gets per calendar month (UTC). */
  monthlyKeysPerMind: number;
  /** Without a Minds sign-in: most new keys one IP address gets per UTC day. */
  dailyKeysPerIp: number;
  /** Most credits the faucet gives out per UTC day, across everyone. */
  dailyGlobalCredits: number;
}

export const DEFAULT_LIMITS: Limits = {
  agentCredits: 1000,
  topUpCredits: 500,
  monthlyCreditCap: 3000,
  monthlyKeysPerMind: 3,
  dailyKeysPerIp: 5,
  dailyGlobalCredits: 50_000,
};

export interface FaucetDeps {
  /** Checks the Minds bearer and that `mindId` belongs to it. Throws FaucetError(401 | 403). */
  verifyMinds(accessToken: string, mindId: string): Promise<{ userId: string }>;
  createAgent(name: string): Promise<{ agentDid: string; apiKey: string }>;
  fundAgent(agentDid: string, credits: number): Promise<void>;
  /** A keyed one-way hash, so the store never holds user ids, DIDs or IP addresses. */
  hash(value: string): Promise<string>;
  store: CounterStore;
  now(): Date;
  limits: Limits;
}

export interface Caller {
  /** The Minds bearer, when the user signed in with Minds. */
  accessToken: string | null;
  /** The caller's IP address, as the trusted proxy in front of the server reports it. */
  ip: string;
}

const HARNESSES = ["minds", "muse", "other"];
const DID = /^did:t3n:[0-9a-f]{40}$/i;
const MIND_ID = /^[A-Za-z0-9-]{8,64}$/;
const DAY_SECS = 2 * 24 * 3600;
const MONTH_SECS = 32 * 24 * 3600;

/** The bearer token, or null when there is none. A malformed header is refused. */
export function bearer(header: string | null): string | null {
  if (!header) return null;
  const m = header.match(/^Bearer\s+(\S+)$/i);
  if (!m) throw new FaucetError(401, "Malformed Authorization header");
  return m[1]!;
}

function field(body: unknown, key: string, re: RegExp): string {
  const v = (body as Record<string, unknown> | null)?.[key];
  if (typeof v !== "string" || !re.test(v)) throw new FaucetError(400, `${key} is missing or malformed`);
  return v;
}

const month = (d: Date) => d.toISOString().slice(0, 7);
const day = (d: Date) => d.toISOString().slice(0, 10);

/** Dated, so a user can tell keys apart in their Terminal 3 dashboard. */
export function agentName(harness: string, scope: string, now: Date): string {
  return `Only Vault AI ${harness} ${scope.slice(0, 8)} ${now.toISOString().slice(0, 16).replace("T", " ")} UTC`;
}

/** Who is asking: the account the caps apply to, and the scope new keys are counted against. */
async function identify(deps: FaucetDeps, caller: Caller, body: unknown) {
  const harness = field(body, "harness", new RegExp(`^(${HARNESSES.join("|")})$`));
  const userDid = field(body, "userDid", DID);
  if (caller.accessToken) {
    if (harness !== "minds") throw new FaucetError(400, "A Minds sign-in only goes with harness minds");
    const mindId = field(body, "mindId", MIND_ID);
    const { userId } = await deps.verifyMinds(caller.accessToken, mindId);
    return { harness, label: mindId, account: await deps.hash(`minds:${userId}`), scope: await deps.hash(`mind:${mindId}`), ip: null };
  }
  const account = await deps.hash(`did:${userDid.toLowerCase()}`);
  return { harness, label: userDid.slice("did:t3n:".length), account, scope: account, ip: await deps.hash(`ip:${caller.ip}`) };
}

/** Reserves credits against the account's monthly cap and the global daily budget; refuses, without spending, when over. */
async function reserve(deps: FaucetDeps, account: string, credits: number): Promise<() => Promise<void>> {
  const accountKey = `credits:${account}:${month(deps.now())}`;
  const globalKey = `global:${day(deps.now())}`;
  if ((await deps.store.incrBy(accountKey, credits, MONTH_SECS)) > deps.limits.monthlyCreditCap) {
    await deps.store.incrBy(accountKey, -credits, MONTH_SECS);
    throw new FaucetError(429, "This account has used its free sandbox credits for this month");
  }
  if ((await deps.store.incrBy(globalKey, credits, DAY_SECS)) > deps.limits.dailyGlobalCredits) {
    await deps.store.incrBy(globalKey, -credits, DAY_SECS);
    await deps.store.incrBy(accountKey, -credits, MONTH_SECS);
    throw new FaucetError(429, "Today's free sandbox allowance is used up; try again tomorrow");
  }
  return async () => {
    await deps.store.incrBy(accountKey, -credits, MONTH_SECS);
    await deps.store.incrBy(globalKey, -credits, DAY_SECS);
  };
}

export async function issueAgent(deps: FaucetDeps, caller: Caller, body: unknown) {
  const who = await identify(deps, caller, body);
  const keys = await deps.store.incrBy(`keys:${who.scope}:${month(deps.now())}`, 1, MONTH_SECS);
  if (keys > deps.limits.monthlyKeysPerMind) {
    throw new FaucetError(429, "This AI has had its new keys for this month; top up the existing key instead");
  }
  if (who.ip) {
    const perIp = await deps.store.incrBy(`ip:${who.ip}:${day(deps.now())}`, 1, DAY_SECS);
    if (perIp > deps.limits.dailyKeysPerIp) throw new FaucetError(429, "Too many new keys from this network today; try again tomorrow");
  }
  const release = await reserve(deps, who.account, deps.limits.agentCredits);

  let agent: { agentDid: string; apiKey: string };
  try {
    agent = await deps.createAgent(agentName(who.harness, who.label, deps.now()));
  } catch (err) {
    await release();
    throw err;
  }
  // Recorded before funding, so a key that was created can always be topped up.
  await deps.store.addMember(`agents:${who.account}`, agent.agentDid, 365 * 24 * 3600);
  await deps.fundAgent(agent.agentDid, deps.limits.agentCredits);
  return { agentDid: agent.agentDid, apiKey: agent.apiKey, credits: deps.limits.agentCredits };
}

export async function topUp(deps: FaucetDeps, caller: Caller, body: unknown) {
  const who = await identify(deps, caller, body);
  const agentDid = field(body, "agentDid", DID);
  if (!(await deps.store.isMember(`agents:${who.account}`, agentDid))) {
    throw new FaucetError(403, "That key was not issued to this account");
  }
  await reserve(deps, who.account, deps.limits.topUpCredits);
  await deps.fundAgent(agentDid, deps.limits.topUpCredits);
  return { credits: deps.limits.topUpCredits };
}

/** Maps any error to a response body that never carries the key or a stack. */
export function errorResponse(err: unknown): { status: number; body: { error: string } } {
  if (err instanceof FaucetError) return { status: err.status, body: { error: err.message } };
  const msg = String((err as Error)?.message ?? err);
  if (/InsufficientCredit/i.test(msg)) return { status: 503, body: { error: "The sandbox credit pool is empty; Terminal 3 has been told" } };
  return { status: 502, body: { error: "Terminal 3 could not complete the request; try again" } };
}
