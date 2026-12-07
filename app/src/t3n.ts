// The user's own T3N session, in their browser. Everything here runs as the
// user (their email sign-in): it creates the AI's key in the user's own
// organisation, funds it from their own credits, and signs every grant over
// their data. Calls go through the same-origin
// relay /t3 (a Vercel rewrite to the node), and the SDK verifies the node's
// TDX attestation before trusting it.
import type * as T3n from "@terminal3/t3n-sdk";
import {
  OWN_DOCUMENTS, OWN_MAPS, agentGrantPlan, ownKey, agentName, isVaultAgentName, vaultKeyGrantees, vaultKeys, vaultReadGrants,
  type AppConfig, type Check, type CheckView, type Harness, type Policy, type VaultKey,
} from "./flow.ts";

type Sdk = typeof T3n;

export interface StoredTraveller {
  title: string;
  phone_number: string;
  passport?: { number: string; issuing_country: string; expires_on: string; date_of_birth: string; sex: string };
}

export class Session {
  private constructor(
    private readonly sdk: Sdk,
    private readonly client: T3n.T3nClient,
    readonly did: string,
    private readonly baseUrl: string,
  ) {}

  /** Handshake (attestation checked), then email-code sign-in unless a session cookie resumed one. */
  static async signIn(email: string, getOtpCode: () => Promise<string>): Promise<Session> {
    const sdk = await import("@terminal3/t3n-sdk");
    sdk.setEnvironment("testnet");
    const baseUrl = new URL("/t3", location.href).href;
    const trustAnchor = await sdk.fetchTrustedManifest("testnet", { baseUrl });
    if (sdk.isUnsafeTrustServer(trustAnchor)) throw new Error("Refusing an unverified trust anchor.");
    const client = new sdk.T3nClient({ baseUrl, trustAnchor, wasmComponent: await sdk.loadWasmComponent() });
    const hs = await client.handshake();
    let did = hs.did?.value;
    if (!hs.authenticated && !client.isAuthenticated()) {
      did = (await client.authenticate(sdk.createEmailOtpAuthInput({ email, getOtpCode }))).value;
    }
    if (!did || !client.isAuthenticated()) throw new Error("Not signed in to Terminal 3.");
    return new Session(sdk, client, did, baseUrl);
  }

  private tenant() {
    return new this.sdk.TenantClient({ t3n: this.client, baseUrl: this.baseUrl, tenantDid: this.did });
  }

  private call(c: { contract_id: string; contract_version: string }, fn: string, input: unknown = {}) {
    return this.client.executeAndDecode({ contract_id: c.contract_id, contract_version: c.contract_version, function_name: fn, input });
  }

  /** The scanner's view of a request: which documents arrived, never their values. */
  async scannerStatus(requestId: string): Promise<unknown | null> {
    const contract = this.tenant().canonicalName("doc-intake");
    const version = await this.sdk.getContractVersion(this.baseUrl, contract).catch(() => null);
    if (!version) return null;
    return this.client.executeAndDecode({ contract_id: contract, contract_version: version, function_name: "status", input: { request_id: requestId } });
  }

  /** Lets the hosted contracts read the user's scanner vault (and only that map). */
  async grantVaultRead(cfg: AppConfig, travel: boolean): Promise<void> {
    await this.tenant().maps.update("intake", { extraReadGrants: vaultReadGrants(cfg, travel) as unknown as string[] });
  }

  setPolicy(cfg: AppConfig, policy: Policy) {
    return this.call(cfg.vault, "set-policy", policy);
  }

  /** The user's settings and every check, pending or approved. */
  async getPolicy(cfg: AppConfig): Promise<{ policy: Policy | null; checks: CheckView[] }> {
    const out = (await this.call(cfg.vault, "get-policy")) as { found: boolean; policy?: Policy; checks?: CheckView[] };
    return { policy: out.found && out.policy ? out.policy : null, checks: out.checks ?? [] };
  }

  addCheck(cfg: AppConfig, check: Check) {
    return this.call(cfg.vault, "add-check", check);
  }

  approveCheck(cfg: AppConfig, name: string) {
    return this.call(cfg.vault, "approve-check", { name });
  }

  removeCheck(cfg: AppConfig, name: string) {
    return this.call(cfg.vault, "remove-check", { name });
  }

  /**
   * The flight contract's traveller record: title and phone, plus a typed-in
   * passport for a sample persona. A scanned passport is read from the scan instead.
   */
  /** The traveller record the flight service holds for this user, or null if there is none. */
  async getTraveller(cfg: AppConfig): Promise<StoredTraveller | null> {
    if (!cfg.flight) return null;
    const r = (await this.call(cfg.flight, "get-traveller")) as { found: boolean; traveller?: StoredTraveller };
    return r.found ? r.traveller ?? null : null;
  }

  saveTraveller(cfg: AppConfig, traveller: { title: string; phone_number: string; passport?: Record<string, string> }) {
    if (!cfg.flight) throw new Error("Flights are not configured on this page.");
    return this.call(cfg.flight, "save-traveller", traveller);
  }

  /**
   * The flight contract fills the passenger's name from the T3N profile
   * ({{profile.first_name}} / {{profile.last_name}}); without one the airline
   * call fails. The page never asks for a name, so the persona's goes there.
   */
  async setProfileName(name: { first_name: string; last_name: string }): Promise<void> {
    await this.client.submitUserInput({ profile: name });
  }

  /** Deletes what the hosted contracts keep for this user. The scan itself stays in the user's own vault. */
  async forget(cfg: AppConfig): Promise<void> {
    await this.call(cfg.vault, "forget");
    if (cfg.flight) await this.call(cfg.flight, "forget-traveller").catch(() => { /* no traveller record */ });
    await this.tenant().maps.update("intake", { extraReadGrants: [] as unknown as string[] }).catch(() => { /* no scanner vault */ });
    // The documents stay the user's; the vault just can't read them any more.
    for (const tail of OWN_MAPS) {
      await this.tenant().maps.update(tail, { extraReadGrants: [] as unknown as string[] }).catch(() => { /* never created */ });
    }
  }

  /**
   * The user's own maps, one per kind of data, readable by the vault contract
   * only. The owner reads and writes them directly; nobody else can.
   */
  async ensureOwnMaps(cfg: AppConfig): Promise<void> {
    const tenant = this.tenant();
    await tenant.tenant.claim().catch(() => { /* already claimed */ });
    for (const tail of OWN_MAPS) {
      try {
        await tenant.maps.create({ tail, visibility: "private", writers: { only: [] }, readers: { only: [] } });
      } catch (err) {
        if (!/already.?exists/i.test(String((err as Error).message))) throw err;
      }
    }
    await this.grantOwnMapsRead(cfg);
  }

  /** Lets the vault contract read the own maps. Each contract version has its own id, so this follows every upgrade. */
  async grantOwnMapsRead(cfg: AppConfig): Promise<void> {
    for (const tail of OWN_MAPS) {
      await this.tenant().maps.update(tail, { extraReadGrants: vaultReadGrants(cfg, false) as unknown as string[] });
    }
  }

  /** Writes documents into the user's own maps. An empty value removes the document. */
  async writeOwnDocuments(entries: { map: string; key: string; value: string }[]): Promise<void> {
    for (const e of entries) await this.tenant().maps.entrySet(e.map, e.key, e.value);
  }

  /** Which of a persona's documents are in the user's own maps, as map/key pairs (unprefixed keys). */
  async ownDocumentsOnFile(sample?: string): Promise<Set<string>> {
    const on = new Set<string>();
    for (const d of OWN_DOCUMENTS) {
      const v = await this.tenant().maps.entryGet(d.map, ownKey(sample, d.key)).catch(() => null);
      if (v) on.add(`${d.map}/${d.key}`);
    }
    return on;
  }

  /** Whether a persona's documents were ever loaded. A removed document reads as "", never loaded as null. */
  async sampleLoaded(sample: string): Promise<boolean> {
    const v = await this.tenant().maps.entryGet("identity", ownKey(sample, "passport")).catch(() => null);
    return v !== null;
  }

  async delegationGrants(): Promise<{ grantee: string; contract_id: string; function?: string }[]> {
    return (await this.client.getMemberDelegation()).grants;
  }

  /** Every AI key from this page that still has access to the vault, with the AI it was made for. */
  async vaultKeys(cfg: AppConfig): Promise<VaultKey[]> {
    const [grants, agents] = await Promise.all([this.delegationGrants(), this.listVaultAgents().catch(() => [])]);
    return vaultKeys(grants, agents, cfg);
  }

  /**
   * Cuts these keys off from the vault and deletes them where they live in the
   * user's own organisation. Only keys from this page are touched.
   */
  async retireKeys(cfg: AppConfig, dids: string[]): Promise<number> {
    const ours = new Set(vaultKeyGrantees(await this.delegationGrants(), cfg));
    const old = dids.filter((d) => ours.has(d));
    if (old.length) await this.client.removeMemberDelegationGrants(old.map((grantee) => ({ grantee })));
    for (const a of await this.listVaultAgents().catch(() => [])) {
      if (old.includes(a.did)) {
        await this.client.deleteAgent(a.org, a.did).catch(() => { /* already gone, or not ours to delete */ });
      }
    }
    return old.length;
  }

  /** Disconnects every AI key from this page. Returns how many lost access. */
  async retireVaultKeys(cfg: AppConfig): Promise<number> {
    return this.retireKeys(cfg, vaultKeyGrantees(await this.delegationGrants(), cfg));
  }

  /** The user's spendable balance, in whole credits. */
  async availableCredits(): Promise<number> {
    return (await this.client.getBalance()).available / 1_000_000;
  }

  /** Creates the AI's key in the user's own organisation, creating one if they have none. */
  async createVaultAgent(harness: Harness): Promise<{ agentDid: string; apiKey: string }> {
    const orgs = (await this.client.myOrgs()).map((d) => d.value);
    const org = orgs[0] ?? (await this.client.createOrganisation("Only Vault AI")).value;
    const agent = await this.client.createAgent(org, agentName(harness));
    return { agentDid: agent.agentDid.value, apiKey: agent.apiKey };
  }

  /** Moves credits from the user's own balance to one of their AI keys. */
  async fundAgent(agentDid: string, credits: number): Promise<void> {
    await this.client.fundAgent(agentDid, this.sdk.toBaseUnits(credits));
  }

  /** The user's Only Vault AI keys (agents this page created), across their organisations; newest last. */
  async listVaultAgents(): Promise<{ did: string; name: string; org: string }[]> {
    const orgData = this.sdk.createOrgDataClientFromSession(this.client, this.baseUrl);
    const out: { did: string; name: string; org: string }[] = [];
    for (const org of (await this.client.myOrgs()).map((d) => d.value)) {
      let cursor: string | undefined;
      do {
        const page = await orgData.listAgents({ orgDid: org, limit: 50, ...(cursor ? { cursor } : {}) });
        for (const a of page.agents) if (isVaultAgentName(a.name)) out.push({ did: a.did, name: a.name, org });
        cursor = page.next_cursor;
      } while (cursor);
    }
    return out.sort((a, b) => a.name.localeCompare(b.name));
  }

  /**
   * Whether this AI key has had a check answered since `sinceMs`: the moment
   * the user's AI first uses the vault. Null when the activity log can't be
   * read (for example, an account in several organisations).
   */
  async firstAnswer(agentDid: string, sinceMs: number): Promise<boolean | null> {
    try {
      const page = await this.client.getActivityLog({ did: agentDid, function: "run-check", outcome: "success", from_ms: sinceMs, limit: 1 });
      return page.entries.length > 0;
    } catch {
      return null;
    }
  }

  /**
   * The latest call this AI key made, from Terminal 3's activity record: the
   * ground truth for whether an AI really used the vault. `none` when it never
   * has; null when the record can't be read.
   */
  async lastUse(agentDid: string): Promise<{ at: number; fn: string; ok: boolean } | "none" | null> {
    try {
      const page = await this.client.getActivityLog({ did: agentDid, limit: 1 });
      const e = page.entries[0];
      return e ? { at: e.timestamp_ms, fn: e.function, ok: e.outcome === "success" } : "none";
    } catch {
      return null;
    }
  }

  /** Puts the user's own account on the priority list for the launch on real data. */
  requestLaunch(cfg: AppConfig, ai: string) {
    return this.call(cfg.vault, "request-launch", { ai });
  }

  /** Grants the AI's key exactly the agent functions, and for flights only the airline host. */
  async grantAgent(cfg: AppConfig, agentDid: string, travel: boolean): Promise<void> {
    for (const g of agentGrantPlan(cfg, travel)) {
      await this.client.updateMemberDelegation(
        this.sdk.fanOutGrant<T3n.BoundGrant>(
          { grantee: agentDid, contract_id: g.contract_id, scopes: [], allowed_hosts: g.allowed_hosts },
          g.functions,
        ),
      );
    }
  }
}
