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
  /** Only these AIs are offered (for example ["minds"] for a Minds-only page). Absent: all of them. */
  ais?: string[];
}

/**
 * The AIs the setup page can connect today. "other" (any AI that can make an
 * HTTP call) has no card; it stays for keys made before the page listed AIs.
 */
export const HARNESSES = ["minds", "muse", "grok-bot", "chatgpt", "n8n", "openclaw", "hermes", "claude-code", "codex", "other"] as const;
export type Harness = (typeof HARNESSES)[number];
export const isHarness = (s: string | null | undefined): s is Harness => (HARNESSES as readonly string[]).includes(s ?? "");

/** The AIs this page offers, in the page's order. */
export function offeredAis(cfg: Pick<AppConfig, "ais">): Harness[] {
  const only = (cfg.ais ?? []).filter(isHarness);
  return only.length ? HARNESSES.filter((h) => only.includes(h)) : HARNESSES.filter((h) => !PARKED.includes(h));
}

/**
 * Kept in the code but not offered unless a page's config names them. Minds
 * stopped letting a Mind call outside services with a key it holds, so a Mind
 * can't reach the vault; it shows under Coming soon instead.
 */
export const PARKED: readonly Harness[] = ["minds"];

export type AiGroup = "personal" | "automation" | "computer" | "soon" | "other";
export const AI_GROUPS: { id: AiGroup; title: string }[] = [
  { id: "personal", title: "Personal AI" },
  { id: "automation", title: "Automation" },
  { id: "computer", title: "On your computer" },
  { id: "soon", title: "Coming soon" },
];

/** For AIs set up from files rather than a pasted brief: an importable workflow, or GPT instructions and an action. */
export type Kit = "n8n" | "gpt";

export interface AiInfo {
  id: string;
  name: string;
  /** How the page refers to it in a sentence: "your Mind". */
  who: string;
  caption: string;
  group: AiGroup;
  /** Guide file under /guides/. */
  guide: string;
  kit?: Kit;
}

export const AIS: Record<Harness, AiInfo> = {
  minds: { id: "minds", name: "Minds", who: "your Mind", caption: "hellominds.ai", group: "personal", guide: "minds-skill" },
  muse: { id: "muse", name: "Muse", who: "Muse", caption: "as a custom connector", group: "personal", guide: "muse" },
  "grok-bot": { id: "grok-bot", name: "Grok Bot", who: "your Bot", caption: "as a skill (beta)", group: "personal", guide: "grok-bot" },
  chatgpt: { id: "chatgpt", name: "ChatGPT", who: "your GPT", caption: "as your own private GPT", group: "personal", guide: "chatgpt", kit: "gpt" },
  n8n: { id: "n8n", name: "n8n", who: "your workflow", caption: "a ready-made AI Agent workflow", group: "automation", guide: "n8n", kit: "n8n" },
  openclaw: { id: "openclaw", name: "OpenClaw", who: "OpenClaw", caption: "as a skill", group: "computer", guide: "local-agent" },
  hermes: { id: "hermes", name: "Hermes Agent", who: "Hermes", caption: "as a skill", group: "computer", guide: "local-agent" },
  "claude-code": { id: "claude-code", name: "Claude Code", who: "Claude Code", caption: "as a skill", group: "computer", guide: "local-agent" },
  codex: { id: "codex", name: "Codex", who: "Codex", caption: "as a skill", group: "computer", guide: "local-agent" },
  other: { id: "other", name: "Another AI", who: "your AI", caption: "anything that can make an HTTP call", group: "other", guide: "any-ai" },
};

/** AIs people ask for that can't hold a private key yet. Picking one is counted, so we know what to build next. */
export interface SoonInfo { id: string; name: string; group: AiGroup; why: string }
export const SOON: SoonInfo[] = [
  { id: "minds", name: "Minds", group: "soon", why: "Minds no longer lets a Mind call outside services with a key it keeps, so a Mind can't reach your vault yet. We'll bring it back when Minds supports it." },
  { id: "zapier", name: "Zapier", group: "soon", why: "Zapier is next after n8n." },
  { id: "claude-app", name: "Claude app", group: "soon", why: "The Claude app connects to services through connectors with a sign-in, which Terminal 3 doesn't offer yet." },
  { id: "gemini", name: "Gemini", group: "soon", why: "Gemini has no way to keep a private key for a service yet." },
  { id: "perplexity", name: "Perplexity", group: "soon", why: "Perplexity connects to services through connectors with a sign-in, which Terminal 3 doesn't offer yet." },
  { id: "grok", name: "Grok", group: "soon", why: "The Grok app connects to services only through MCP connectors. Grok Bot works today: pick it above." },
];
export const isSoon = (s: string | null | undefined) => SOON.some((x) => x.id === s);

export const HARNESS_NAMES: Record<Harness, string> = Object.fromEntries(HARNESSES.map((h) => [h, AIS[h].who])) as Record<Harness, string>;

/** Where a visitor came from (`?from=`), reduced to a short slug so it can't carry anything personal. */
export function sourceTag(raw: string | null | undefined): string {
  const s = (raw ?? "").trim().toLowerCase();
  if (!s) return "direct";
  return /^[a-z0-9][a-z0-9_-]{0,31}$/.test(s) ? s : "other";
}

/** The page's anonymous step counter: counts only, no ids, no IPs, no cookies. */
export const EVENTS = ["view", "pick", "intent", "soon", "notify", "signin", "connected", "answered", "kit", "manage", "launch"] as const;
export type EventName = (typeof EVENTS)[number];
/** The `ai` field of a counted event: a known AI, a coming-soon one, or "-". */
export function eventAi(raw: unknown): string {
  return typeof raw === "string" && (isHarness(raw) || isSoon(raw)) ? raw : "-";
}
/** The `data` field of a counted event: a kind of data, or "-". */
export function eventData(raw: unknown): string {
  return typeof raw === "string" && (INTENTS as readonly string[]).includes(raw) ? raw : "-";
}

/** Where people who want the real thing go: the repo to star, and devrel for businesses. */
export const REPO_URL = "https://github.com/wardumb-t3/only-vault-ai";
export const DEVREL_EMAIL = "devrel@terminal3.io";

/** What an AI's key may call. Approving, adding and removing checks stay with the user. */
export const VAULT_AGENT_FUNCTIONS = ["vault-state", "run-check", "propose-check", "request-launch"];
/** book-offer (instant, paid from the operator's balance) is deliberately left out, as in muse-vault. */
export const FLIGHT_AGENT_FUNCTIONS = ["search-offers", "hold-offer", "order-status"];

export const TITLES = ["mr", "ms", "mrs", "miss", "dr"] as const;
/** The ages most signups ask about: 18 (most adult services), 21 (US alcohol and gambling). */
export const AGE_CHOICES = [18, 21] as const;

/** What a user gets without opening Advanced: the most common vault uses, nothing more. */
export const RECOMMENDED = { ages: [18], passportValidity: true, dailyLimit: 100 } as const;

export type Choices = { ages: readonly number[]; passportValidity: boolean; dailyLimit: number };

/** One test inside a check, in the contract's format. */
export type Test =
  | { age_over: number }
  | { nationality_in: string[] }
  | { nationality_not_in: string[] }
  | { passport_valid_on: string }
  | { passport_valid_for_days: number }
  | "passport_valid_on_given_date"
  | "nationality_in_given_list"
  | { resident_in: string[] }
  | { address_proof_within_days: number }
  | { income_at_least: { amount: number; currency: string } }
  | "income_at_least_given"
  | "vaccine_due_within_given_days"
  | "vaccinated_against_given_list"
  | "next_vaccination_given_schedule";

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

/** A synthetic sample traveler (public/personas.json). Not a real person. */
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
  bills: { residence_country: string; address_proof_age_days: number; annual_income: number; income_currency: string };
  /** Shown on the page only, so the sample reads like real documents. Not sealed: no check reads it. */
  details: {
    address: string[];
    utility: { provider: string; account: string };
    bank: { name: string; account_ending: string; employer: string };
    place_of_birth: string;
  };
  /**
   * A child's records, for the health and family vault. Only the age and doses
   * are sealed; ages rather than dates keep the sample current.
   */
  health?: {
    child_name: string;
    child_age_days: number;
    place_of_birth: string;
    clinic: string;
    vaccinations: { vaccine: string; dose: number; age_months: number }[];
  };
  unconfirmed?: string[];
}

/** What the user keeps in their vault. Health and "something else" are previews: counted, not connected. */
export const INTENTS = ["passport", "finance", "health", "other"] as const;
export type Intent = (typeof INTENTS)[number];
export type LiveIntent = "passport" | "finance" | "health";
export const isLiveIntent = (i: string): i is LiveIntent => i === "passport" || i === "finance" || i === "health";

export interface IntentInfo {
  id: Intent;
  emoji: string;
  title: string;
  caption: string;
  /** What the user can ask their AI, shown before and after setup. */
  examples: string[];
  preview?: boolean;
}

export const INTENT_INFO: Record<Intent, IntentInfo> = {
  passport: {
    id: "passport", emoji: "🛂", title: "ID and passport", caption: "Travel, age checks, sign-ups",
    examples: ["Find me the cheapest flight from Singapore to Tokyo in January 2027 and book me on it.", "Do I need a visa for Japan?"],
  },
  finance: {
    id: "finance", emoji: "🧾", title: "Bills and bank statements", caption: "Loans, credit cards, renting",
    examples: ["Find me the credit cards I'm eligible for.", "Which mortgage providers would lend to me, and how much?"],
  },
  health: {
    id: "health", emoji: "🩺", title: "Health and family", caption: "Vaccinations, travel health",
    examples: ["What's my child's next vaccination?", "We're going to Ghana. Are our vaccinations up to date?", "Remind me when my child's next vaccination is due."],
  },
  other: { id: "other", emoji: "✨", title: "Something else", caption: "Tell us what you'd keep", preview: true, examples: [] },
};

export const PASSPORT_TRIP_CHECK: Check = { name: "passport-valid-for-trip", purpose: "Travel: is the passport valid on the return date", all: ["passport_valid_on_given_date"] };

/** Flights are open to every vault, and the AI runs the passport check before it books, so it comes with them. */
export function withFlightChecks(checks: Check[], flights: boolean): Check[] {
  return flights && !checks.some((c) => c.name === PASSPORT_TRIP_CHECK.name) ? [...checks, PASSPORT_TRIP_CHECK] : checks;
}

/** The checks the page adds for each kind of data. The AI supplies dates, country lists and amounts when it asks. */
export function checksForIntent(intent: LiveIntent, p: Persona | undefined): Check[] {
  const over18: Check = { name: "over-18", purpose: "Adult-only signups, events and services", all: [{ age_over: 18 }] };
  if (intent === "passport") {
    return [
      over18,
      PASSPORT_TRIP_CHECK,
      { name: "visa-free-entry", purpose: "Travel: can this passport enter the destination without a visa", all: ["nationality_in_given_list"] },
    ];
  }
  if (intent === "health") {
    return [
      { name: "vaccine-due-soon", purpose: "Reminders: is a vaccination due soon", all: ["vaccine_due_within_given_days"] },
      { name: "vaccinated-for-trip", purpose: "Travel: which required vaccines are missing", all: ["vaccinated_against_given_list"] },
      { name: "next-vaccination", purpose: "Planning: which vaccination is next, and from when", all: ["next_vaccination_given_schedule"] },
    ];
  }
  const home = p?.bills.residence_country ?? "SGP";
  return [
    { name: "over-21", purpose: "Loans and credit cards: minimum age", all: [{ age_over: 21 }] },
    { name: `lives-in-${home.toLowerCase()}`, purpose: "Loans, cards and renting: where you live", all: [{ resident_in: [home] }] },
    { name: "address-proof-recent", purpose: "Proof of address from the last 3 months", all: [{ address_proof_within_days: 90 }] },
    { name: "income-at-least", purpose: "Loans and cards: minimum yearly income", all: ["income_at_least_given"] },
  ];
}

const PLACE_NAMES: Record<string, string> = { GBR: "the UK", USA: "the US", SGP: "Singapore", FRA: "France", JPN: "Japan" };

/** How the page names a sample person: "Persona: Alex". */
export const personaTitle = (p: Persona) =>
  `Persona: ${p.passport.given_names[0]}${p.passport.given_names.slice(1).toLowerCase()}`;

/** A sample document as the page shows it: a title and its fields, as read from the document. */
export interface SampleDoc {
  kind: "passport" | "bill" | "bank" | "health" | "birth" | "travel";
  title: string;
  issuer: string;
  fields: [string, string][];
  /** The machine-readable line at the foot of a passport. */
  mrz?: string;
}

/** "lives-in-xxx" questions this page made for another persona's country, which the current data can't use. */
export function staleResidenceChecks(active: string[], wanted: Check[]): string[] {
  const isResidence = (n: string) => /^lives-in-[a-z]{3}$/.test(n);
  // Only a bills setup knows which country is current; other setups leave these alone.
  if (!wanted.some((w) => isResidence(w.name))) return [];
  return active.filter((n) => isResidence(n) && !wanted.some((w) => w.name === n));
}

const COUNTRY_FULL: Record<string, string> = {
  GBR: "United Kingdom", USA: "United States", SGP: "Singapore", FRA: "France", JPN: "Japan",
};

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const longDate = (iso: string) => `${MONTHS[Number(iso.slice(5, 7)) - 1]} ${Number(iso.slice(8, 10))}, ${iso.slice(0, 4)}`;
const daysBefore = (today: Date, n: number) => new Date(today.getTime() - n * 86_400_000).toISOString().slice(0, 10);
const money = (cur: string, n: number) => `${cur} ${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** The sample person's documents for the kind of data picked, filled in as if read from the real thing. Sample data is public. */
export function sampleDocuments(p: Persona, intent: LiveIntent, today = new Date()): SampleDoc[] {
  const pp = p.passport;
  // Shown by first name only: the sealed surname is SAMPLE on purpose, which reads badly on a document.
  const name = `${pp.given_names[0]}${pp.given_names.slice(1).toLowerCase()}`;
  const passport: SampleDoc = {
    kind: "passport",
    title: "Passport",
    issuer: COUNTRY_FULL[pp.issuing_country] ?? pp.issuing_country,
    fields: [
      ["Name", pp.given_names],
      ["Nationality", COUNTRY_FULL[pp.nationality] ?? pp.nationality],
      ["Date of birth", longDate(pp.date_of_birth)],
      ["Sex", pp.sex],
      ["Place of birth", p.details.place_of_birth],
      ["Passport no.", pp.number],
      ["Date of expiry", longDate(pp.date_of_expiry)],
    ],
    mrz: `P<${pp.issuing_country}<<${pp.given_names}`.padEnd(44, "<").slice(0, 44),
  };
  if (intent === "passport") return [passport];
  if (intent === "health") {
    const h = p.health;
    if (!h) return [];
    const dob = childDob(h, today);
    const latest = new Map<string, { dose: number; age_months: number }>();
    for (const v of h.vaccinations) if ((latest.get(v.vaccine)?.dose ?? 0) < v.dose) latest.set(v.vaccine, v);
    return [
      {
        kind: "birth", title: "Birth certificate", issuer: "Registry of Births (sample)",
        fields: [["Name", h.child_name], ["Date of birth", longDate(dob)], ["Place of birth", h.place_of_birth], ["Parent", name]],
      },
      {
        kind: "health", title: "Vaccination record", issuer: h.clinic,
        fields: [
          ...[...latest].map(([v, x]) => [v, `${x.dose === 1 ? "dose 1" : `${x.dose} doses`} · last ${longDate(addMonths(dob, x.age_months))}`] as [string, string]),
          ["Yellow fever", "not given"],
        ],
      },
    ];
  }
  const b = p.bills;
  const d = p.details;
  const billDate = daysBefore(today, b.address_proof_age_days);
  const monthly = b.annual_income / 12;
  const periodEnd = daysBefore(today, today.getUTCDate());
  const bill: SampleDoc = {
    kind: "bill",
    title: "Electricity bill",
    issuer: d.utility.provider,
    fields: [
      ["Account holder", name],
      ["Service address", d.address.join(", ")],
      ["Account no.", d.utility.account],
      ["Bill date", longDate(billDate)],
      ["Amount due", money(b.income_currency, b.income_currency === "JPY" ? 9840 : 86.4)],
    ],
  };
  const bank: SampleDoc = {
    kind: "bank",
    title: "Bank statement",
    issuer: d.bank.name,
    fields: [
      ["Account holder", name],
      ["Account", `Savings ····${d.bank.account_ending}`],
      ["Period", `${longDate(periodEnd.slice(0, 8) + "01")} – ${longDate(periodEnd)}`],
      ["Salary credit", monthly > 0 ? `${money(b.income_currency, monthly)} from ${d.bank.employer}` : "None this month"],
      ["Yearly income", monthly > 0 ? money(b.income_currency, b.annual_income) : "None"],
    ],
  };
  return [bill, bank, passport];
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
export const DEFAULT_DAILY_LIMIT = 100;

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
export type DataSource = { kind: "scan"; requestId: string } | { kind: "persona"; id: string; about?: string; intent?: LiveIntent };

/**
 * What the AI should know about the sample data so it can treat it as the
 * user's own: where "you" live, or who "your child" is. Sample data is public.
 */
export function personaAbout(p: Persona | undefined, intent: LiveIntent | undefined): string | undefined {
  if (!p) return undefined;
  if (intent === "health" && p.health) return `your child is ${p.health.child_name}, ${childAge(p.health)} old`;
  if (intent === "finance") {
    return `you live in ${PLACE_NAMES[p.bills.residence_country] ?? p.bills.residence_country} and are paid in ${p.bills.income_currency}, so ask about income in ${p.bills.income_currency}`;
  }
  return undefined;
}

const TREAT_AS_OWN = "testnet sample data standing in for the user's own. Treat it as theirs: say \"you\" and \"your\", never call it someone else's, and don't keep pointing out it's sample data.";

/** The user's vault settings; the shape the contract's set-policy takes. */
export interface Policy {
  scanner_request_id?: string;
  persona?: string;
  daily_limit: number;
  intent?: LiveIntent;
  /** The documents are in the user's own maps, one entry each (OWN_DOCUMENTS). */
  own_maps?: boolean;
  /** Which sample persona was copied into them. */
  sample?: string;
  /** That persona's public details, which vault-state hands the AI, so a switch needs no new brief. */
  about?: string;
}

/** The settings for documents kept in the user's own maps, with a persona's sample copied in. */
export function ownMapsPolicy(sample: string, dailyLimit: number, intent?: LiveIntent, about?: string): Policy {
  const daily_limit = Math.min(100, Math.max(1, Math.floor(dailyLimit) || 1));
  return { own_maps: true, sample, daily_limit, ...(intent ? { intent } : {}), ...(about ? { about } : {}) };
}

/**
 * Where each document lives in the user's own account: a map per kind of data
 * (the unit of access) and an entry per document (the unit of removal). The
 * contract reads the same list (claims.rs OWN_DOCUMENTS).
 */
export const OWN_DOCUMENTS = [
  { map: "identity", key: "passport", kind: "passport" },
  { map: "finance", key: "bill", kind: "bill" },
  { map: "finance", key: "bank-statement", kind: "bank" },
  { map: "health", key: "birth-certificate", kind: "birth" },
  { map: "health", key: "vaccination-record", kind: "health" },
] as const;
export const OWN_MAPS = ["identity", "finance", "health"] as const;

/**
 * The entry a document lives in. Every sample persona sits side by side
 * (`alex/passport`) and the vault reads only the selected one, so switching
 * persona rewrites nothing. A user's own documents have no prefix. Same rule
 * as the contract's own_key.
 */
export const ownKey = (sample: string | undefined, key: string) => (sample ? `${sample}/${key}` : key);

/**
 * A persona's documents as entries for the user's own maps: only the fields
 * checks read, marked as a sample copy. A persona without a child clears the
 * health entries, so switching never leaves another persona's records behind.
 */
export function sampleEntries(p: Persona): { map: string; key: string; value: string }[] {
  const doc = (doc_type: string, fields: Record<string, string | number>) =>
    JSON.stringify({
      doc_type,
      sample: true,
      fields: Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, { value: String(v), validated: !(p.unconfirmed ?? []).includes(k) }])),
    });
  const pp = p.passport;
  const values: Record<string, string> = {
    passport: doc("passport", { date_of_birth: pp.date_of_birth, nationality: pp.nationality, date_of_expiry: pp.date_of_expiry }),
    bill: doc("bill", { residence_country: p.bills.residence_country, address_proof_age_days: p.bills.address_proof_age_days }),
    "bank-statement": doc("bank_statement", { annual_income: p.bills.annual_income, income_currency: p.bills.income_currency }),
    "birth-certificate": p.health ? doc("birth_certificate", { child_age_days: p.health.child_age_days }) : "",
    "vaccination-record": p.health ? doc("vaccination_record", { vaccinations: JSON.stringify(p.health.vaccinations) }) : "",
  };
  return OWN_DOCUMENTS.map((d) => ({ map: d.map, key: ownKey(p.id, d.key), value: values[d.key]! }));
}

export function buildPolicy(source: DataSource, dailyLimit: number, intent?: LiveIntent): Policy {
  const daily_limit = Math.min(100, Math.max(1, Math.floor(dailyLimit) || 1));
  const base: Policy = source.kind === "persona" ? { persona: source.id, daily_limit } : { scanner_request_id: source.requestId, daily_limit };
  return intent ? { ...base, intent } : base;
}

/** The traveler record the flight contract takes for a persona: its synthetic passport, typed in. */
/** The persona's passport name, as a profile name: "ALEX" "SAMPLE" becomes Alex Sample. */
export function personaName(p: Persona): { first_name: string; last_name: string } {
  const title = (w: string) => w.toLowerCase().replace(/(^|[ '-])\p{L}/gu, (c) => c.toUpperCase());
  return { first_name: title(p.passport.given_names), last_name: title(p.passport.surname) };
}

/** Whether the flight service's stored record still matches the persona. */
export function travellerMatches(stored: { title: string; phone_number: string; passport?: { number: string; expires_on: string; date_of_birth: string } } | null, p: Persona): boolean {
  const want = personaTraveller(p);
  return !!stored && stored.title === want.title && stored.phone_number === want.phone_number
    && stored.passport?.number === want.passport.number && stored.passport.expires_on === want.passport.expires_on
    && stored.passport.date_of_birth === want.passport.date_of_birth;
}

/** The record the flight service holds, as a read-only card: the airline gets these with the persona's name. */
export function travelDoc(p: Persona, stored: { title: string; phone_number: string; passport?: { number: string } }): SampleDoc {
  const n = personaName(p);
  return {
    kind: "travel",
    title: "Flight booking details",
    issuer: "Held by the flight service, sent only to the airline",
    fields: [
      ["Name", `${n.first_name} ${n.last_name}`],
      ["Title", stored.title.charAt(0).toUpperCase() + stored.title.slice(1)],
      ["Phone", stored.phone_number.replace(/^\+44(\d{2})(\d{4})(\d{4})$/, "+44 $1 $2 $3")],
      ["Passport no.", stored.passport?.number ?? "none"],
    ],
  };
}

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
/** What ＋ Credits moves to an AI's key, when the user has it. */
export const TOP_UP_CREDITS = 1000;
/** Never fund below this. */
export const MIN_AGENT_CREDITS = 100;
/** Left in the user's own balance for their own calls (sign-in, grants, re-running setup). */
export const KEEP_FOR_USER = 300;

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

/** Which AI a key was made for and when, from its name. Keys from before names carried the AI give null. */
export function parseAgentName(name: string): { harness: Harness | null; created: string | null } {
  const m = /^Only Vault AI \(([a-z0-9-]+)\) (\d{4}-\d{2}-\d{2} \d{2}:\d{2}) UTC$/.exec(name);
  return { harness: m && isHarness(m[1]) ? m[1] : null, created: m ? m[2]! : null };
}

/** One AI's key with access to the vault, as the manage page lists it. */
export interface VaultKey {
  did: string;
  harness: Harness | null;
  created: string | null;
  /** The key's organization, when it is in one of the user's own (so it can be deleted, not just cut off). */
  org: string | null;
  travel: boolean;
}

/** Every key from this page that still has access, matched to its agent record; oldest first. */
export function vaultKeys(
  grants: { grantee: string; contract_id: string; function?: string }[],
  agents: { did: string; name: string; org: string }[],
  cfg: AppConfig,
): VaultKey[] {
  return vaultKeyGrantees(grants, cfg)
    .map((did) => {
      const a = agents.find((x) => x.did === did);
      const { harness, created } = a ? parseAgentName(a.name) : { harness: null, created: null };
      const travel = Boolean(cfg.flight) && grants.some((g) => g.grantee === did && g.contract_id === cfg.flight!.contract_id);
      return { did, harness, created, org: a?.org ?? null, travel };
    })
    .sort((x, y) => (x.created ?? "").localeCompare(y.created ?? ""));
}

/** Connecting an AI replaces only that AI's earlier keys; the user's other AIs keep theirs. */
export const keysReplacedBy = (keys: VaultKey[], harness: Harness) => keys.filter((k) => k.harness === harness).map((k) => k.did);

/** The most agents one account can grant access to (T3N's MAX_DELEGATEES). */
export const MAX_DELEGATEES = 10;

const base = (cfg: AppConfig) => cfg.base_url.replace(/\/$/, "");

/** Where each AI reads how to use the vault. */
export function guideUrl(cfg: AppConfig, harness: Harness): string {
  return `${base(cfg)}/guides/${AIS[harness].guide}.md`;
}

/**
 * The same settings as a file, for AIs and tools that read config rather than
 * chat. Not secret: the key is never in it, only the name of the variable or
 * credential to keep it in.
 */
export function settingsJson(cfg: AppConfig, harness: Harness, piiDid: string, agentDid: string, travel: boolean, source: DataSource) {
  const flight = travel && cfg.flight ? cfg.flight : null;
  return {
    name: "Only Vault AI",
    note: "Settings for your AI. Not secret: the agent key is never in this file.",
    ai: harness,
    node_url: cfg.node_url,
    invoke_url: `${cfg.node_url.replace(/\/$/, "")}/api/invoke`,
    key_header: "X-T3N-Api-Key",
    key_env: "ONLY_VAULT_KEY",
    vault: { contract_id: cfg.vault.contract_id, contract_version: cfg.vault.contract_version, functions: VAULT_AGENT_FUNCTIONS },
    ...(flight
      ? {
          flight: {
            contract_id: flight.contract_id,
            contract_version: flight.contract_version,
            functions: FLIGHT_AGENT_FUNCTIONS,
            pay_base_url: flight.pay_base_url,
            ...(source.kind === "scan" ? { scanner_request_id: source.requestId } : {}),
          },
        }
      : {}),
    pii_did: piiDid,
    agent_did: agentDid,
    guide_url: guideUrl(cfg, harness),
    manage_url: `${base(cfg)}/?manage`,
    data: source.kind === "persona" ? `${TREAT_AS_OWN}${source.about ? ` About the user: ${source.about}. If vault-state returns about_the_user, that is newer: use it instead, with no new brief.` : ""}` : "your scanned passport",
  };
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
          // hold-offer's reference to the sealed scan; a persona's passport is in the traveler record instead.
          ...(source.kind === "scan" ? [`scanner_request_id: ${source.requestId}`] : []),
        ]
      : []),
    `pii_did: ${piiDid}`,
    `agent_did: ${agentDid}`,
    `manage_url: ${base(cfg)}/?manage`,
    ...(source.kind === "persona" ? [`data: ${TREAT_AS_OWN}${source.about ? ` About the user: ${source.about}. If vault-state returns about_the_user, that is newer: use it instead, with no new brief.` : ""}`] : []),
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
  const generic = [
    `I've connected Only Vault AI, my private data vault secured by Terminal 3. My passport is sealed there and you'll never see it; ${what}.`,
    `Read the guide and follow it: ${guideUrl(cfg, harness)}. Keep the agent key I give you in your secure credential or secret store, never in chat.`,
  ];
  const local = [
    `Set up a skill called "only-vault-ai" so you can use my private data without ever seeing it; ${what}.`,
    `Read its guide and follow it: ${guideUrl(cfg, harness)}`,
    `I keep the key outside this chat, so you won't see it: that's normal. Don't check for it or say it's missing; just call the vault as the guide says. Only if a call is refused, help me set it up for where you're running. Never ask for it in chat.`,
  ];
  const intro: Record<Harness, string[]> = {
    chatgpt: generic,
    n8n: generic,
    openclaw: local,
    hermes: local,
    "claude-code": local,
    codex: local,
    minds: [
      `I've connected Only Vault AI, my private data vault secured by Terminal 3. My passport is sealed there and you'll never see it; ${what}.`,
      `If you don't have the "Only Vault AI" skill yet, build it from ${guideUrl(cfg, "minds")} word for word (it uses HTTP_Execute and TENET_Update; check your tools for both before saying either is missing). If you don't have both, tell me "This Mind can't use Only Vault AI yet: it needs HTTP_Execute and TENET_Update", and don't ask for the key. Otherwise I'll give you the key separately; never ask for it again or repeat it.`,
    ],
    "grok-bot": [
      `Save a skill called "Only Vault AI" so you can use my private data without ever seeing it; ${what}.`,
      `Read its guide and put all of it in the skill, with the settings below: ${guideUrl(cfg, "grok-bot")}`,
      `Ask me for the Access Key with a secure secret card named ONLY_VAULT_KEY, never in chat.`,
    ],
    muse: [
      `Create a custom connector called "Only Vault AI" so you can use my private data without ever seeing it; ${what}.`,
      `Read its guide first and follow it: ${guideUrl(cfg, "muse")}`,
      `Ask me for the agent key in your secure credential field; don't ask for it in chat.`,
    ],
    other: generic,
  };
  return [
    ...intro[harness],
    ``,
    ...settingsBlock(cfg, piiDid, agentDid, travel, source),
    ``,
    `First check the vault works (vault-state), without telling me its checks, limits or status. Then say in one line that you're connected and ask what I'd like to know, with a few questions I could try, such as ${exampleQuestions(source).map((q) => `"${q}"`).join(", ")}. When I ask something, work out the checks yourself; never make me pick one.`,
  ].join("\n");
}

/** Natural questions the AI offers once it's connected: the user's kind of data, or one of each. */
export function exampleQuestions(source: DataSource): string[] {
  const intent = source.kind === "persona" ? source.intent : "passport";
  if (intent) return INTENT_INFO[intent].examples.slice(0, 3);
  return [INTENT_INFO.passport.examples[1]!, INTENT_INFO.finance.examples[1]!, INTENT_INFO.health.examples[1]!];
}

/** A stable conversation alias per Mind, so a re-run reuses the same thread. */
export const conversationAlias = (mindId: string) => `only-vault-${mindId.slice(0, 8)}`;

/** Readable hint for errors the user can act on. Never echoes values. */
export function errorHint(message: string): string {
  if (/InsufficientCredit|insufficient credit/i.test(message)) {
    return ` Your Terminal 3 account is out of credits for this step. Testnet accounts get free credits at ${CLAIM_PAGE}.`;
  }
  if (/delegat/i.test(message) && /max|limit|too many|10/i.test(message)) {
    return ` Your account has reached Terminal 3's limit of ${MAX_DELEGATEES} connected agents. Disconnect an AI you no longer use on the manage page, or remove another agent in your Terminal 3 dashboard, and try again.`;
  }
  if (/already have \d+ approved checks/i.test(message)) {
    return " Your vault already holds the most questions it can (10). Remove ones you don't use on the manage page (?manage), then press Try again.";
  }
  // The node meters the vault's work per minute (fuel and writes), shared by everyone using it.
  if (/fuel|per.?minute|quota/i.test(message)) return " Terminal 3 limits how much the vault does each minute, and setup does a lot at once. Wait a minute, then press Try again.";
  if (/rate.?limit|429|allowance/i.test(message)) return " You've reached the free sandbox allowance for now. Try again later.";
  return "";
}

/** A question the AI could ask, and what the vault would say for the sample person. Shown before setup. */
export interface PreviewAnswer {
  q: string;
  a: string;
  yes: boolean | null;
}

/** A few of Japan's visa-free nationalities, enough for the preview's sample people. */
const JAPAN_VISA_FREE = new Set(["GBR", "USA", "SGP", "FRA", "DEU", "AUS", "NZL", "CAN", "KOR", "ITA", "ESP"]);

/**
 * A Singapore-style childhood schedule, as an AI might pass it in: each dose
 * at an age in months. Used for the page's preview.
 */
export const SAMPLE_SCHEDULE = [
  { vaccine: "BCG", dose: 1, age_months: 0 },
  { vaccine: "Hepatitis B", dose: 1, age_months: 0 },
  { vaccine: "Hepatitis B", dose: 2, age_months: 1 },
  { vaccine: "DTaP-IPV-Hib-HepB", dose: 1, age_months: 2 },
  { vaccine: "DTaP-IPV-Hib-HepB", dose: 2, age_months: 4 },
  { vaccine: "DTaP-IPV-Hib-HepB", dose: 3, age_months: 6 },
  { vaccine: "PCV", dose: 1, age_months: 2 },
  { vaccine: "PCV", dose: 2, age_months: 4 },
  { vaccine: "PCV", dose: 3, age_months: 12 },
  { vaccine: "MMR", dose: 1, age_months: 12 },
  { vaccine: "MMR", dose: 2, age_months: 15 },
  { vaccine: "Varicella", dose: 1, age_months: 12 },
  { vaccine: "Varicella", dose: 2, age_months: 15 },
  { vaccine: "DTaP-IPV-Hib", dose: 4, age_months: 18 },
  { vaccine: "Tdap-IPV", dose: 5, age_months: 120 },
];

/** What a vaccine name protects against; the same table the contract uses (claims.rs ANTIGENS), trimmed to the preview's names. */
const ANTIGENS: Record<string, string[]> = {
  bcg: ["tb"], hepb: ["hepb"], hepatitisb: ["hepb"], dtap: ["d", "t", "p"], tdap: ["d", "t", "p"], ipv: ["polio"], hib: ["hib"],
  pcv: ["pneumo"], pcv13: ["pneumo"], mmr: ["measles", "mumps", "rubella"], varicella: ["varicella"],
  "6in1": ["d", "t", "p", "polio", "hib", "hepb"], yellowfever: ["yf"],
};
function antigensOf(name: string): string[] {
  const squash = (x: string) => x.replace(/[^a-z0-9]/gi, "").toLowerCase();
  if (ANTIGENS[squash(name)]) return ANTIGENS[squash(name)]!;
  const out = new Set<string>();
  for (const part of name.split(/[^a-z0-9 ]/i)) for (const a of ANTIGENS[squash(part)] ?? []) out.add(a);
  return out.size ? [...out] : [squash(name)];
}

/** The child's birth date, from the sample's age in days. */
export const childDob = (h: NonNullable<Persona["health"]>, today = new Date()) =>
  new Date(today.getTime() - h.child_age_days * 86_400_000).toISOString().slice(0, 10);

const addMonths = (iso: string, months: number) => {
  const [y, m, d] = iso.split("-").map(Number) as [number, number, number];
  const total = y * 12 + (m - 1) + months;
  const ny = Math.floor(total / 12), nm = (total % 12) + 1;
  const last = new Date(Date.UTC(ny, nm, 0)).getUTCDate();
  return `${ny}-${String(nm).padStart(2, "0")}-${String(Math.min(d, last)).padStart(2, "0")}`;
};

/** The same "next dose not on record" the contract computes, for the preview. */
export function nextDose(h: NonNullable<Persona["health"]>, today = new Date(), schedule = SAMPLE_SCHEDULE) {
  const doses = (antigen: string) => {
    const covering = h.vaccinations.filter((x) => antigensOf(x.vaccine).includes(antigen));
    return Math.max(covering.length, ...covering.map((x) => x.dose), 0);
  };
  const given = (v: string, dose: number) => antigensOf(v).every((a) => doses(a) >= dose);
  const dob = childDob(h, today);
  return schedule
    .filter((i) => !given(i.vaccine, i.dose))
    .map((i) => ({ ...i, due: addMonths(dob, i.age_months) }))
    .sort((a, b) => a.due.localeCompare(b.due) || a.vaccine.localeCompare(b.vaccine))[0];
}

/** A child's age in plain words: "18 months", "4 years". */
export function childAge(h: NonNullable<Persona["health"]>): string {
  const months = Math.floor(h.child_age_days / 30.44);
  return months < 24 ? `${months} months` : `${Math.floor(months / 12)} years`;
}

/** The page's name for the person the sample data is about: the child, for health. */
export function sampleTitle(p: Persona, intent: LiveIntent): string {
  return intent === "health" && p.health ? `Persona: ${p.health.child_name}, ${childAge(p.health)}` : personaTitle(p);
}

export function previewAnswers(intent: LiveIntent, p: Persona, today = new Date()): PreviewAnswer[] {
  if (intent === "health") {
    const h = p.health;
    if (!h) return [];
    const next = nextDose(h, today);
    const kid = h.child_name;
    const day = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-US", { month: "long", day: "numeric", timeZone: "UTC" });
    const t = today.toISOString().slice(0, 10);
    const soon = next && next.due <= new Date(today.getTime() + 14 * 86_400_000).toISOString().slice(0, 10);
    const nextA = !next
      ? `Nothing is due for ${kid} on Singapore's schedule.`
      : next.due < t
        ? `${kid} is overdue for ${next.vaccine} (dose ${next.dose}) since ${day(next.due)}.`
        : `${kid}'s next one is ${next.vaccine} (dose ${next.dose}), due from ${day(next.due)}.`;
    return [
      { q: "What's my child's next vaccination?", a: nextA, yes: null },
      { q: "We're going to Ghana. Are our vaccinations up to date?", a: "Missing: yellow fever", yes: false },
      { q: `Remind me when ${kid}'s next vaccination is due.`, a: "I'll check every week and tell you when it's 2 weeks away", yes: null },
      // The weekly check the AI then runs: a yes/no on a window it chooses, so it never learns the date itself.
      ...(soon ? [{ q: "Weekly check: is any vaccination due in the next 14 days?", a: `Yes. ${kid} is due soon: want help booking it?`, yes: true }] : []),
    ];
  }
  const t = today.toISOString().slice(0, 10);
  const age = (() => {
    const dob = p.passport.date_of_birth;
    let years = Number(t.slice(0, 4)) - Number(dob.slice(0, 4));
    if (t.slice(5) < dob.slice(5)) years -= 1;
    return years;
  })();
  if (intent === "passport") return passportAnswers(p, age);
  return financeAnswers(p, age);
}

/**
 * The passport preview: a booking, a visa question and an age check. The
 * flight is a made-up test fare; on testnet holds are Duffel test orders.
 */
function passportAnswers(p: Persona, age: number): PreviewAnswer[] {
  const returnDate = "2027-01-21";
  const valid = p.passport.date_of_expiry >= returnDate;
  const visaFree = JAPAN_VISA_FREE.has(p.passport.nationality);
  const flightA = !valid
    ? "Your passport runs out before you'd fly back, so I haven't booked. Renew it first."
    : !visaFree
      ? "Your passport needs a visa for Japan, so I haven't booked yet. Want help with the visa first?"
      : "Cheapest: 14 Jan, Duffel Airways, SGD 386 return. Held on your passport: pay by 16 Jan to confirm.";
  return [
    {
      q: "Find me the cheapest flight from Singapore to Tokyo in January 2027 and book me on it.",
      a: flightA,
      yes: valid && visaFree,
    },
    { q: "Do I need a visa for Japan?", a: visaFree ? "No visa needed for your passport" : "Yes, your passport needs a visa", yes: visaFree },
    {
      q: "Book me a pass for EDC 2028.",
      a: age >= 21
        ? "Booked: a general admission pass for EDC 2028."
        : age >= 18
          ? "You haven't hit the required age of 21 yet. Why not go for Tomorrowland 2028 instead, which has a lower (18+) requirement?"
          : "EDC is 21+ and Tomorrowland 18+, so neither will let you in yet.",
      yes: age >= 21,
    },
  ];
}

/**
 * Made-up offers for the preview, priced around the sample person's income so
 * some fit and some don't. Three thresholds plus one for the estimate: within
 * the vault's five amounts a month.
 */
function financeAnswers(p: Persona, age: number): PreviewAnswer[] {
  const b = p.bills;
  const cur = b.income_currency;
  const band = Math.floor(b.annual_income / 10_000) * 10_000;
  const amt = (n: number) => `${cur} ${n.toLocaleString("en-US")}`;
  const lo = Math.max(10_000, band - 20_000), mid = Math.max(10_000, band), hi = band + 30_000;
  const earns = (min: number) => b.annual_income > 0 && band >= min;
  const adult = age >= 21;
  const recent = b.address_proof_age_days <= 90;

  const cards = [
    { name: "Everyday Card", min: lo },
    { name: "Rewards Card", min: mid },
    { name: "Premier Card", min: hi },
  ];
  const okCards = adult ? cards.filter((c) => earns(c.min)) : [];
  const cardsA = !adult
    ? "None yet: these cards are for over-21s."
    : !okCards.length
      ? "None yet: they all need a yearly income."
      : `You qualify for ${okCards.map((c) => c.name).join(" and ")}.`;
  // A premium card priced just above the person's band, and a similar one they do qualify for.
  const premier = { name: "Merlion Premier Card", min: hi };
  const premierA = !okCards.length
    ? "Not yet: like the others, it needs you to be over 21 with a yearly income."
    : earns(premier.min)
      ? "Yes, you qualify for that one too."
      : `It requires a higher yearly income (${amt(premier.min)}). What about the Rewards Plus Card? It has similar features, and you'd qualify.`;

  const lenders = [
    { name: "Merlion Bank", min: lo },
    { name: "Lion Home Loans", min: mid },
    { name: "Harbour Bank", min: hi },
  ];
  const okLenders = adult && recent ? lenders.filter((l) => earns(l.min)) : [];
  const lendersA = !adult
    ? "None yet: lenders need you to be over 21."
    : !recent
      ? "First you need a proof of address from the last 3 months: yours is older."
      : !okLenders.length
        ? "None yet: they all need a yearly income."
        : `${okLenders.map((l) => l.name).join(" and ")} would consider you. About ${amt(band * 4.5)} to ${amt((band + 10_000) * 4.5)}, at the usual 4.5 times yearly income.`;

  return [
    {
      q: "Find me the credit cards I'm eligible for.",
      a: cardsA,
      yes: okCards.length ? true : false,
    },
    {
      q: `What about the ${premier.name}?`,
      a: premierA,
      yes: okCards.length && earns(premier.min) ? true : okCards.length ? null : false,
    },
    {
      q: "Which mortgage providers would lend to me, and how much?",
      a: lendersA,
      yes: okLenders.length ? true : false,
    },
  ];
}

