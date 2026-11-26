// The user's own T3N session, in their browser. Everything here runs as the
// user (their email sign-in); the AI's key comes from the faucet, but every
// grant over the user's data is signed here. Calls go through the same-origin
// relay /t3 (a Vercel rewrite to the node), and the SDK verifies the node's
// TDX attestation before trusting it.
import type * as T3n from "@terminal3/t3n-sdk";
import { agentGrantPlan, vaultKeyGrantees, vaultReadGrants, type AppConfig, type Check, type CheckView, type Policy } from "./flow.ts";

type Sdk = typeof T3n;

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
  saveTraveller(cfg: AppConfig, traveller: { title: string; phone_number: string; passport?: Record<string, string> }) {
    if (!cfg.flight) throw new Error("Flights are not configured on this page.");
    return this.call(cfg.flight, "save-traveller", traveller);
  }

  /** Deletes what the hosted contracts keep for this user. The scan itself stays in the user's own vault. */
  async forget(cfg: AppConfig): Promise<void> {
    await this.call(cfg.vault, "forget");
    if (cfg.flight) await this.call(cfg.flight, "forget-traveller").catch(() => { /* no traveller record */ });
    await this.tenant().maps.update("intake", { extraReadGrants: [] as unknown as string[] }).catch(() => { /* no scanner vault */ });
  }

  async delegationGrants(): Promise<{ grantee: string; contract_id: string; function?: string }[]> {
    return (await this.client.getMemberDelegation()).grants;
  }

  /** Removes the grants of every AI key from this page, except `keep`. Returns how many keys lost access. */
  async retireVaultKeys(cfg: AppConfig, keep?: string): Promise<number> {
    const old = vaultKeyGrantees(await this.delegationGrants(), cfg).filter((d) => d !== keep);
    if (old.length) await this.client.removeMemberDelegationGrants(old.map((grantee) => ({ grantee })));
    return old.length;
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
