// Pure helpers for the setup page (no SDK, no DOM), unit-tested in test/.

/** The hosted contracts an AI's key may call. Published at /only-vault.json; nothing in here is secret. */
export interface ContractRef {
  contract_id: string;
  contract_numeric_id: number;
  contract_version: string;
  operator_tenant_did: string;
}

export interface AppConfig {
  node_url: string;
  /** Where this page is served; links in the AI's settings point here. */
  base_url: string;
  vault: ContractRef;
  /** The safe-flight-booking-muse flight contract and its pay server. Optional: without it, flights are off. */
  flight?: ContractRef & { pay_base_url: string; duffel_host: string };
  /** Minds sign-in. Without an OAuth client id the Minds option still works, by copy and paste. */
  minds: {
    oauth_client_id: string;
    /** Bazaar ids of the app and skill; empty until published. */
    app_id?: string;
    skill_id?: string;
  };
}

/** The AIs the setup page knows how to connect. "other" is any AI that can make an HTTP call. */
export const HARNESSES = ["minds", "muse", "other"] as const;
export type Harness = (typeof HARNESSES)[number];
export const HARNESS_NAMES: Record<Harness, string> = { minds: "your Mind", muse: "Muse", other: "your AI" };

/** What an AI's key may call. Approving, adding and removing checks stay with the user. */
export const VAULT_AGENT_FUNCTIONS = ["vault-state", "run-check", "propose-check"];
/** book-offer (instant, paid from the operator's balance) is deliberately left out, as in muse-vault. */
export const FLIGHT_AGENT_FUNCTIONS = ["search-offers", "hold-offer", "order-status"];

export const TITLES = ["mr", "ms", "mrs", "miss", "dr"] as const;
/** The ages most signups ask about: 18 (most adult services), 21 (US alcohol and gambling). */
export const AGE_CHOICES = [18, 21] as const;

/** What a user gets without opening Advanced: the most common vault uses, nothing more. */
export const RECOMMENDED = { ages: [18], passportValidity: true, dailyLimit: 20 } as const;

export type Choices = { ages: readonly number[]; passportValidity: boolean; dailyLimit: number };

/** One test inside a check, in the contract's format. */
export type Test =
  | { age_over: number }
  | { nationality_in: string[] }
  | { nationality_not_in: string[] }
  | { passport_valid_on: string }
  | { passport_valid_for_days: number }
  | "passport_valid_on_given_date";

/** A named check, as add-check and propose-check take it. */
export interface Check {
  name: string;
  purpose: string;
  all?: Test[];
  any?: Test[];
}

/** A check as the contract lists it back: never any passport value. */
export interface CheckView {
  name: string;
  purpose: string;
  status: "pending" | "active";
  takes_date: boolean;
  learns: string[];
}

/** A synthetic sample traveller (public/personas.json). Not a real person. */
export interface Persona {
  id: string;
  label: string;
  tests: string;
  title: string;
  phone: string;
  passport: {
    given_names: string;
    surname: string;
    number: string;
    nationality: string;
    issuing_country: string;
    date_of_birth: string;
    sex: string;
    date_of_expiry: string;
  };
  unconfirmed?: string[];
}

/** The checks the setup page adds for the user's choices. Names match the contract's recommended set. */
export function checksFor(c: Choices): Check[] {
  const out: Check[] = [...new Set(c.ages)].sort((a, b) => a - b).map((age) => ({
    name: `over-${age}`,
    purpose: age === 21 ? "US alcohol, gambling and other 21+ services" : "Adult-only signups, events and services",
    all: [{ age_over: age }],
  }));
  if (c.passportValidity) {
    out.push({ name: "passport-valid-for-trip", purpose: "Travel: is the passport valid on the return date", all: ["passport_valid_on_given_date"] });
  }
  return out;
}

/** Plain-words list of what the choices let the AI ask. */
export function describePolicy(c: Choices, who = "Your AI"): string {
  const parts = [
    ...c.ages.map((a) => `are you over ${a}?`),
    ...(c.passportValidity ? ["is your passport valid on a given date?"] : []),
  ];
  return parts.length
    ? `${who} may ask: ${parts.join(" · ")} (up to ${c.dailyLimit} questions a day). It can suggest other checks; you approve each one.`
    : `${who} may not ask anything until you approve a check it suggests.`;
}
export const DEFAULT_DAILY_LIMIT = 20;

/** The Private Doc Scanner. Terminal 3's hosted copy by default; set VITE_SCANNER_URL at build time to use your own. */
export const SCANNER_URL: string =
  (typeof import.meta !== "undefined" && (import.meta as { env?: Record<string, string> }).env?.VITE_SCANNER_URL) ||
  "https://experiments-eta-ten.vercel.app/";

/** 128 random bits, as the scanner expects: the first account to seal to an id owns it. */
export function newRequestId(random: (n: number) => Uint8Array = (n) => crypto.getRandomValues(new Uint8Array(n))): string {
  return "vault_" + [...random(16)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export const validRequestId = (id: string) => /^vault_[0-9a-f]{32}$/.test(id);

export function scanLink(requestId: string, base = SCANNER_URL): string {
  return `${base.replace(/\/?$/, "/")}?req=${requestId}&types=passport`;
}

export function normalisePhone(raw: string): string | null {
  const p = raw.replace(/[\s().-]/g, "");
  return /^\+[1-9]\d{6,14}$/.test(p) ? p : null;
}

export const validEmail = (e: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e.trim());

/** Whether the scanner's `status` view says a passport arrived for this request. */
export function passportReceived(status: unknown): boolean {
  const s = status as { received?: boolean; doc_type?: string; documents?: { doc_type?: string }[] } | null;
  if (!s || s.received === false) return false;
  if (s.doc_type) return s.doc_type === "passport";
  return Array.isArray(s.documents) ? s.documents.some((d) => d.doc_type === "passport") : Boolean(s.received);
}

/** Where the vault's data comes from: the user's own passport scan, or a sample persona. */
export type DataSource = { kind: "scan"; requestId: string } | { kind: "persona"; id: string };

/** The user's vault settings; the shape the contract's set-policy takes. */
export interface Policy {
  scanner_request_id?: string;
  persona?: string;
  daily_limit: number;
}

export function buildPolicy(source: DataSource, dailyLimit: number): Policy {
  const daily_limit = Math.min(100, Math.max(1, Math.floor(dailyLimit) || 1));
  return source.kind === "persona" ? { persona: source.id, daily_limit } : { scanner_request_id: source.requestId, daily_limit };
}

/** The traveller record the flight contract takes for a persona: its synthetic passport, typed in. */
export function personaTraveller(p: Persona) {
  return {
    title: p.title,
    phone_number: p.phone,
    passport: {
      number: p.passport.number,
      issuing_country: p.passport.issuing_country,
      expires_on: p.passport.date_of_expiry,
      date_of_birth: p.passport.date_of_birth,
      sex: p.passport.sex,
    },
  };
}

/**
 * The read grants on the user's scanner vault: the vault contract always, the
 * flight contract when flights are on. One list, because each update replaces it.
 * Only for a scan: a persona needs no read grant.
 */
export function vaultReadGrants(cfg: AppConfig, travel: boolean) {
  const refs = travel && cfg.flight ? [cfg.vault, cfg.flight] : [cfg.vault];
  return refs.map((r) => ({ tenant_contract: { tenant: r.operator_tenant_did, contract: r.contract_numeric_id } }));
}

/** The delegation grants for the AI's key, one entry per contract. */
export function agentGrantPlan(cfg: AppConfig, travel: boolean) {
  const plan = [{ contract_id: cfg.vault.contract_id, functions: VAULT_AGENT_FUNCTIONS, allowed_hosts: [] as string[] }];
  if (travel && cfg.flight) {
    plan.push({ contract_id: cfg.flight.contract_id, functions: FLIGHT_AGENT_FUNCTIONS, allowed_hosts: [cfg.flight.duffel_host] });
  }
  return plan;
}

/**
 * Grantees that are AI keys from this page: every one of their grants is on
 * our contracts. Grants to anything else are never touched.
 */
export function vaultKeyGrantees(grants: { grantee: string; contract_id: string; function?: string }[], cfg: AppConfig): string[] {
  const ours = new Set([cfg.vault.contract_id, ...(cfg.flight ? [cfg.flight.contract_id] : [])]);
  const byGrantee = new Map<string, { ids: Set<string>; fns: Set<string> }>();
  for (const g of grants) {
    const e = byGrantee.get(g.grantee) ?? { ids: new Set<string>(), fns: new Set<string>() };
    e.ids.add(g.contract_id);
    if (g.function) e.fns.add(g.function);
    byGrantee.set(g.grantee, e);
  }
  return [...byGrantee]
    // The flight operator's pay agent also holds only flight grants; never touch it.
    .filter(([, e]) => !e.fns.has("pay-hold") && [...e.ids].every((id) => ours.has(id)))
    .map(([did]) => did);
}

/** Where new users get a Terminal 3 account; on testnet it comes with free sandbox credits. */
export const CLAIM_PAGE = "https://www.terminal3.io/claim-page";

/** Credits to give an AI's key from the user's own balance by default; flights use about 100 per search and hold. */
export const TARGET_AGENT_CREDITS = 1000;
/** Never fund below this. */
export const MIN_AGENT_CREDITS = 100;
/** Left in the user's own balance for their own calls (sign-in, grants, re-running setup). */
export const KEEP_FOR_USER = 100;

/** How much to give the AI's key from what the user has, in whole credits. */
export function fundingPlan(availableCredits: number): { amount: number; enough: boolean } {
  const amount = Math.min(TARGET_AGENT_CREDITS, Math.floor(availableCredits - KEEP_FOR_USER));
  return amount >= MIN_AGENT_CREDITS ? { amount, enough: true } : { amount: 0, enough: false };
}

/** Keys this page creates get a dated name, so a user can tell their AIs' keys apart. */
export const AGENT_NAME_PREFIX = "Only Vault AI";
export function agentName(harness: Harness, now = new Date()): string {
  return `${AGENT_NAME_PREFIX} (${harness}) ${now.toISOString().slice(0, 16).replace("T", " ")} UTC`;
}
export const isVaultAgentName = (name: string) => name.startsWith(AGENT_NAME_PREFIX);

/** The most agents one account can grant access to (T3N's MAX_DELEGATEES). */
export const MAX_DELEGATEES = 10;

const base = (cfg: AppConfig) => cfg.base_url.replace(/\/$/, "");

/** Where each AI reads how to use the vault. */
export function guideUrl(cfg: AppConfig, harness: Harness): string {
  return `${base(cfg)}/guides/${harness === "muse" ? "muse" : harness === "minds" ? "minds-skill" : "any-ai"}.md`;
}

/** The non-secret settings block every AI keeps. The key is never in it. */
export function settingsBlock(cfg: AppConfig, piiDid: string, agentDid: string, travel: boolean, source: DataSource): string[] {
  return [
    `Only Vault AI settings (not secret):`,
    `node_url: ${cfg.node_url}`,
    `vault_contract_id: ${cfg.vault.contract_id}`,
    `vault_contract_version: ${cfg.vault.contract_version}`,
    ...(travel && cfg.flight
      ? [
          `flight_contract_id: ${cfg.flight.contract_id}`,
          `flight_contract_version: ${cfg.flight.contract_version}`,
          `pay_base_url: ${cfg.flight.pay_base_url}`,
          // hold-offer's reference to the sealed scan; a persona's passport is in the traveller record instead.
          ...(source.kind === "scan" ? [`scanner_request_id: ${source.requestId}`] : []),
        ]
      : []),
    `pii_did: ${piiDid}`,
    `agent_did: ${agentDid}`,
    `manage_url: ${base(cfg)}/?manage`,
    ...(source.kind === "persona" ? [`data: sample persona "${source.id}" (testnet, not a real person)`] : []),
  ];
}

/**
 * The message that connects an AI: sent by the page to a Mind as the user, or
 * pasted by the user into Muse or another AI. It never carries the key.
 */
export function connectMessage(
  cfg: AppConfig, harness: Harness, piiDid: string, agentDid: string, travel: boolean, source: DataSource,
): string {
  const what = `you can run yes/no checks on it${travel ? " and hold flights for me" : ""}`;
  const intro: Record<Harness, string[]> = {
    minds: [
      `I've connected Only Vault AI, my private data vault secured by Terminal 3. My passport is sealed there and you'll never see it; ${what}.`,
      `If you don't have the "Only Vault AI" skill yet, build it from ${guideUrl(cfg, "minds")} word for word (it uses HTTP_Execute and TENET). I'll give you the key separately; never ask for it again or repeat it.`,
    ],
    muse: [
      `Create a custom connector called "Only Vault AI" so you can use my private data without ever seeing it; ${what}.`,
      `Read its guide first and follow it: ${guideUrl(cfg, "muse")}`,
      `Ask me for the agent key in your secure credential field; don't ask for it in chat.`,
    ],
    other: [
      `I've connected Only Vault AI, my private data vault secured by Terminal 3. My passport is sealed there and you'll never see it; ${what}.`,
      `Read the guide and follow it: ${guideUrl(cfg, "other")}. Keep the agent key I give you in your secure credential or secret store, never in chat.`,
    ],
  };
  return [
    ...intro[harness],
    ``,
    ...settingsBlock(cfg, piiDid, agentDid, travel, source),
    ``,
    `Start by checking the vault works (vault-state), then tell me which checks you can run. If I need a check I don't have, suggest one and I'll approve it on my manage page.`,
  ].join("\n");
}

/** A stable conversation alias per Mind, so a re-run reuses the same thread. */
export const conversationAlias = (mindId: string) => `only-vault-${mindId.slice(0, 8)}`;

/** Readable hint for errors the user can act on. Never echoes values. */
export function errorHint(message: string): string {
  if (/InsufficientCredit|insufficient credit/i.test(message)) {
    return ` Your Terminal 3 account is out of credits for this step. Testnet accounts get free credits at ${CLAIM_PAGE}.`;
  }
  if (/delegat/i.test(message) && /max|limit|too many|10/i.test(message)) {
    return ` Your account has reached Terminal 3's limit of ${MAX_DELEGATEES} connected agents. Earlier Only Vault AI keys were retired; remove another in your Terminal 3 dashboard and try again.`;
  }
  if (/rate.?limit|429|allowance/i.test(message)) return " You've reached the free sandbox allowance for now. Try again later.";
  return "";
}
