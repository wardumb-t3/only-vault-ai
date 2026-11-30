import QRCode from "qrcode";
import {
  AGE_CHOICES, CLAIM_PAGE, DEFAULT_DAILY_LIMIT, HARNESSES, HARNESS_NAMES, KEEP_FOR_USER, RECOMMENDED, TITLES, buildPolicy,
  checksFor, connectMessage, describePolicy, errorHint, fundingPlan, guideUrl, newRequestId, normalisePhone, passportReceived,
  conversationAlias, personaTraveller, scanLink, validEmail, validRequestId,
  type AppConfig, type CheckView, type DataSource, type Harness, type Persona,
} from "./flow.ts";
import type { Minds } from "./minds.ts";
import type { Session } from "./t3n.ts";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const statusEl = $<HTMLParagraphElement>("status");
const say = (text: string, bad = false) => { statusEl.textContent = text; statusEl.className = bad ? "bad" : ""; };
const el = <K extends keyof HTMLElementTagNameMap>(tag: K, props: Record<string, unknown> = {}): HTMLElementTagNameMap[K] =>
  Object.assign(document.createElement(tag), props);

// Per-browser memory, so a reload or the Minds sign-in redirect resumes the flow. Nothing secret.
const store = {
  get: (k: string) => { try { return localStorage.getItem(`only-vault:${k}`); } catch { return null; } },
  set: (k: string, v: string) => { try { localStorage.setItem(`only-vault:${k}`, v); } catch { /* private mode */ } },
};

const STEPS = ["ai", "data", "signin", "policy", "done", "manage"] as const;
function show(step: (typeof STEPS)[number]) {
  for (const s of STEPS) $(`s-${s}`).hidden = s !== step;
  $(`s-${step}`).scrollIntoView({ block: "start", behavior: "smooth" });
}

function ageBoxes(containerId: string, prefix: string, checked: number[]) {
  const box = $(containerId);
  box.textContent = "";
  for (const a of AGE_CHOICES) {
    const input = el("input", { type: "checkbox", id: `${prefix}-${a}`, value: String(a), checked: checked.includes(a) });
    const label = el("label", { className: "check" });
    label.append(input, ` over ${a}`);
    box.append(label);
  }
}
const checkedAges = (prefix: string) =>
  AGE_CHOICES.filter((a) => $<HTMLInputElement>(`${prefix}-${a}`).checked).map(Number);

async function main() {
  const [cfg, personas] = await Promise.all([
    fetch("/only-vault.json").then((r) => r.json() as Promise<AppConfig>),
    fetch("/personas.json").then((r) => r.json() as Promise<Persona[]>),
  ]);
  const params = new URLSearchParams(location.search);
  const mindsSignIn = Boolean(cfg.minds.oauth_client_id);
  let minds: Minds | null = null;
  if (mindsSignIn) minds = new (await import("./minds.ts")).Minds(cfg);
  let manageMode = params.has("manage");
  let session: Session | null = null;
  let harness = (HARNESSES as readonly string[]).includes(store.get("ai") ?? "") ? (store.get("ai") as Harness) : "minds";
  let mindId = store.get("mind") ?? "";

  let requestId = params.get("req") ?? store.get("req") ?? "";
  if (!validRequestId(requestId)) requestId = newRequestId();
  store.set("req", requestId);

  // 1. Which AI.
  const radios = [...document.querySelectorAll<HTMLInputElement>('input[name="ai"]')];
  const syncAi = () => {
    harness = (radios.find((r) => r.checked)?.value ?? "minds") as Harness;
    store.set("ai", harness);
    $("minds-box").hidden = harness !== "minds";
    showSummary();
  };
  for (const r of radios) {
    r.checked = r.value === harness;
    r.addEventListener("change", syncAi);
  }
  if (!mindsSignIn) {
    $("minds-signin").hidden = true;
    $("minds-hint").textContent = "You'll paste the settings into your Mind at the end.";
  }
  async function pickMind() {
    say("Loading your Minds…");
    const list = await minds!.listMinds();
    const sel = $<HTMLSelectElement>("mind");
    sel.length = 0;
    for (const m of list) sel.add(new Option(m.name, m.mindId));
    if (!list.length) return say("Your Minds account has no Minds yet. Create one in Minds, then come back.", true);
    if (list.some((m) => m.mindId === mindId)) sel.value = mindId;
    $("minds-signin").hidden = true;
    $("mind-row").hidden = false;
    say("");
  }
  $("minds-signin").addEventListener("click", () => {
    say("Taking you to Minds…");
    minds?.signIn({ intent: "setup" }).catch((e) => say(`Couldn't start Minds sign-in: ${e.message}`, true));
  });
  $("ai-next").addEventListener("click", () => {
    if (harness === "minds" && mindsSignIn && minds?.signedIn()) {
      mindId = $<HTMLSelectElement>("mind").value;
      store.set("mind", mindId);
    }
    show("data");
  });

  // 2. Data: a sample persona, or the user's own scan.
  let personaId = store.get("persona") ?? personas[0]?.id ?? "";
  const personaBox = $("personas");
  for (const p of personas) {
    const input = el("input", { type: "radio", name: "persona", value: p.id, checked: p.id === personaId });
    input.addEventListener("change", () => { personaId = p.id; store.set("persona", p.id); });
    const label = el("label", { className: "check persona" });
    const text = el("span");
    text.append(el("strong", { textContent: p.label }), el("br"), el("small", { textContent: p.tests }));
    label.append(input, text);
    personaBox.append(label);
  }
  const link = scanLink(requestId);
  $<HTMLAnchorElement>("scan-link").href = link;
  QRCode.toCanvas($<HTMLCanvasElement>("qr"), link, { width: 180, margin: 1 }).catch(() => { $("qr").hidden = true; });
  const source = (): DataSource =>
    $<HTMLInputElement>("use-scan").checked ? { kind: "scan", requestId } : { kind: "persona", id: personaId };
  const persona = () => personas.find((p) => p.id === personaId);
  $("data-next").addEventListener("click", () => {
    if (source().kind === "persona" && !persona()) return say("Pick a sample persona, or use your scan.", true);
    const isPersona = source().kind === "persona";
    $("travel-fields").hidden = isPersona || !$<HTMLInputElement>("p-travel").checked;
    $("travel-persona").hidden = !isPersona;
    show("signin");
    $<HTMLInputElement>("email").focus();
  });

  // 3. Sign in to Terminal 3 with an email code.
  const emailEl = $<HTMLInputElement>("email");
  emailEl.value = store.get("email") ?? "";
  let resolveCode: ((code: string) => void) | null = null;
  $("signin").addEventListener("click", async () => {
    const btn = $<HTMLButtonElement>("signin");
    if (resolveCode) {
      const code = $<HTMLInputElement>("otp").value.trim();
      if (!/^\d{4,8}$/.test(code)) return say("Enter the code from the email.", true);
      btn.disabled = true;
      say("Checking the code…");
      resolveCode(code);
      return;
    }
    const email = emailEl.value.trim();
    if (!validEmail(email)) return say("Enter a valid email.", true);
    store.set("email", email);
    btn.disabled = true;
    say("Checking the Terminal 3 enclave and sending your code…");
    try {
      const { Session } = await import("./t3n.ts");
      session = await Session.signIn(email, () => new Promise<string>((resolve) => {
        resolveCode = resolve;
        $("otp-row").hidden = false;
        btn.textContent = "Sign in";
        btn.disabled = false;
        $<HTMLInputElement>("otp").focus();
        say("We've emailed you a code.");
      }));
      say("Signed in to Terminal 3.");
      if (manageMode) await loadManage();
      else await checkVault();
    } catch (err) {
      resolveCode = null;
      btn.textContent = "Send me a code";
      btn.disabled = false;
      $("otp-row").hidden = true;
      say(`Sign-in failed: ${(err as Error).message}`, true);
    }
  });

  // 4. What the AI may ask; flights; connect.
  const policyChoices = () => ({
    ages: checkedAges("age"),
    passportValidity: $<HTMLInputElement>("p-validity").checked,
    dailyLimit: Number($<HTMLInputElement>("p-limit").value) || DEFAULT_DAILY_LIMIT,
  });
  function showSummary() {
    const who = HARNESS_NAMES[harness];
    $("p-summary").textContent = describePolicy(policyChoices(), who[0]!.toUpperCase() + who.slice(1));
  }
  const applyRecommended = () => {
    ageBoxes("ages", "age", [...RECOMMENDED.ages]);
    $<HTMLInputElement>("p-validity").checked = RECOMMENDED.passportValidity;
    $<HTMLInputElement>("p-limit").value = String(RECOMMENDED.dailyLimit);
    showSummary();
  };
  applyRecommended();
  $("p-advanced").addEventListener("input", showSummary);
  $("p-reset").addEventListener("click", applyRecommended);
  for (const t of TITLES) $<HTMLSelectElement>("title").add(new Option(t[0]!.toUpperCase() + t.slice(1), t));
  if (!cfg.flight) $("travel-box").hidden = true;
  $<HTMLInputElement>("p-travel").addEventListener("change", (e) => {
    $("travel-fields").hidden = source().kind === "persona" || !(e.target as HTMLInputElement).checked;
  });

  async function checkVault() {
    show("policy");
    const state = $("vault-state");
    const src = source();
    const credits = await session!.availableCredits().catch(() => null);
    $("balance").textContent = credits === null ? "" : fundingPlan(credits).enough
      ? `Your Terminal 3 account has ${Math.floor(credits)} credits. Your AI's key gets ${fundingPlan(credits).amount} of them.`
      : `Your Terminal 3 account has ${Math.floor(credits)} credits, not enough to fund your AI's key. Get free sandbox credits at ${CLAIM_PAGE} with this email.`;
    if (src.kind === "persona") {
      state.textContent = `Using the sample persona ${persona()?.label ?? src.id}. Not a real person.`;
      return;
    }
    state.textContent = "Looking for your sealed passport…";
    try {
      const status = await session!.scannerStatus(src.requestId);
      state.textContent = status !== null && passportReceived(status)
        ? "✓ Passport found in your vault (checked by the enclave; this page never sees its values)."
        : "Your vault doesn't have this passport scan yet. Finish 'Seal and send' in the scanner, signed in with this same email.";
    } catch (err) {
      state.textContent = `Couldn't check the vault: ${(err as Error).message}`;
    }
  }

  $("connect").addEventListener("click", async () => {
    const btn = $<HTMLButtonElement>("connect");
    const travel = Boolean(cfg.flight) && $<HTMLInputElement>("p-travel").checked;
    const src = source();
    const choices = policyChoices();
    const policy = buildPolicy(src, choices.dailyLimit);
    const checks = checksFor(choices);
    const p = persona();
    let traveller: { title: string; phone_number: string; passport?: Record<string, string> } | null = null;
    if (travel && src.kind === "persona" && p) traveller = personaTraveller(p);
    if (travel && src.kind === "scan") {
      const title = $<HTMLSelectElement>("title").value;
      const phone = normalisePhone($<HTMLInputElement>("phone").value);
      if (!title) return say("Choose your title for flight bookings.", true);
      if (!phone) return say("Enter your phone in international format, e.g. +6591234567.", true);
      traveller = { title, phone_number: phone };
    }

    btn.disabled = true;
    let step = "";
    const at = (name: string, text: string) => { step = name; say(text); };
    try {
      if (src.kind === "scan") {
        at("checking the passport scan", "Checking the passport scan…");
        const st = await session!.scannerStatus(src.requestId).catch(() => null);
        if (st === null || !passportReceived(st)) {
          btn.disabled = false;
          return say("Your vault doesn't have this passport scan yet. Finish 'Seal and send' in the scanner first, or use a sample persona.", true);
        }
        at("granting read access to your vault", "Letting the vault read your passport, inside the enclave…");
        await session!.grantVaultRead(cfg, travel);
      }
      at("saving what your AI may ask", "Saving what your AI may ask…");
      await session!.setPolicy(cfg, policy);
      // Re-running setup keeps checks the user already approved.
      const have = new Set((await session!.getPolicy(cfg)).checks.filter((c) => c.status === "active").map((c) => c.name));
      for (const c of checks) if (!have.has(c.name)) await session!.addCheck(cfg, c);
      if (traveller) {
        at("saving your traveller details", "Saving the traveller details inside the enclave…");
        await session!.saveTraveller(cfg, traveller);
      }
      const signedInMinds = harness === "minds" && minds?.signedIn();
      // The key is funded from the user's own Terminal 3 account (on testnet, the free sandbox account).
      at("checking your credits", "Checking your Terminal 3 credits…");
      const credits = await session!.availableCredits();
      const plan = fundingPlan(credits);
      if (!plan.enough) {
        btn.disabled = false;
        return say(`Your Terminal 3 account has ${Math.floor(credits)} credits; your AI's key needs at least ${KEEP_FOR_USER + 100}. Get free sandbox credits at ${CLAIM_PAGE} with this same email, then press the button again.`, true);
      }
      at("retiring earlier keys", "Retiring any earlier Only Vault AI keys…");
      await session!.retireVaultKeys(cfg);
      at("creating your AI's key", "Creating your AI's key…");
      const agent = { ...(await session!.createVaultAgent(harness)), credits: plan.amount };
      // Show the key before anything else can fail: it can't be fetched again.
      $("agent-key").textContent = agent.apiKey;
      store.set("agent", agent.agentDid);
      show("done");
      at("granting your AI's key", "Granting the key only the functions you chose…");
      await session!.grantAgent(cfg, agent.agentDid, travel);
      at("funding your AI's key", `Moving ${plan.amount} credits from your account to your AI's key…`);
      await session!.fundAgent(agent.agentDid, plan.amount);
      const message = connectMessage(cfg, harness, session!.did, agent.agentDid, travel, src);
      $("settings").textContent = message;
      let sent = false;
      if (signedInMinds && mindId) {
        at("connecting your Mind", "Sending your Mind its settings…");
        await minds!.equip(cfg, mindId).catch(() => [] as string[]);
        sent = await minds!.tell(mindId, message).then(() => true, () => false);
      }
      doneSteps(harness, sent, agent.credits);
      say("Done. Follow the steps above to give your AI its key.");
    } catch (err) {
      btn.disabled = false;
      const msg = (err as Error).message;
      say(`Setup stopped while ${step}: ${msg}.${errorHint(msg)}`, true);
    }
  });

  function doneSteps(h: Harness, sent: boolean, credits: number) {
    $("done-summary").textContent = `Your AI's key has ${credits} credits from your Terminal 3 account. Top it up from the manage page when it runs low.`;
    const list = $("done-steps");
    list.textContent = "";
    const step = (...parts: (string | Node)[]) => { const li = el("li"); li.append(...parts); list.append(li); };
    const guide = el("a", { href: guideUrl(cfg, h), target: "_blank", rel: "noopener", textContent: "its guide" });
    if (h === "minds") {
      step(sent
        ? `We've sent your Mind the settings below, in a new conversation called "${conversationAlias(mindId)}". If you talk to your Mind somewhere else (the Builder chat or Telegram), paste them there too: each conversation only knows what was said in it.`
        : "Paste the settings below into the chat where you talk to your Mind (the Builder chat or Telegram).");
      step("If your Mind doesn't have the Only Vault AI skill yet, the settings tell it to build it from ", guide, ".");
      step("Then send it the key, in the same chat: ", el("code", { textContent: "Store my Only Vault AI key with TENET_Update as apiKey.onlyvault: <key>" }), ". Delete that message once it says it's saved.");
      step("Ask it: ", el("strong", { textContent: "\"Use Only Vault AI: am I over 18?\"" }));
      step("Lost the settings later? The manage page always shows them again.");
    } else if (h === "muse") {
      step("Paste the settings below into Muse. They ask it to create the Only Vault AI custom connector and read ", guide, ".");
      step("When Muse asks for the key, press Copy key below and paste it into Muse's secure credential field, not the chat. Paste it exactly: about 73 characters, one dot in the middle, no spaces.");
      step("Ask it: ", el("strong", { textContent: "\"Use Only Vault AI: am I over 18?\"" }));
    } else {
      step("Give your AI the settings below and ", guide, ": the API, the rules and the calls.");
      step("Put the key in your AI's secret store, used only as the X-T3N-Api-Key header to the node.");
      step("Ask it: ", el("strong", { textContent: "\"Use Only Vault AI: am I over 18?\"" }));
    }
  }

  // Manage: checks (approve what the AI suggested), daily limit, top-up, revoke, forget.
  async function loadManage() {
    show("manage");
    try {
      const { policy, checks } = await session!.getPolicy(cfg);
      $("m-state").textContent = policy
        ? `Your vault is connected${policy.persona ? `, using the sample persona "${policy.persona}"` : ""}.`
        : "No vault connected on this account yet. Start setup from the beginning.";
      $<HTMLInputElement>("m-limit").value = String(policy?.daily_limit ?? DEFAULT_DAILY_LIMIT);
      renderChecks(checks);
      await showSettings(policy);
    } catch (err) {
      $("m-state").textContent = `Couldn't load your settings: ${(err as Error).message}`;
    }
  }
  /**
   * The AI's settings, rebuilt from the account: the user's DID, their newest
   * (or remembered) Only Vault AI key, persona or scan, and whether that key
   * holds flight grants. So a user who lost the setup page's copy can paste
   * them again. Never the key itself.
   */
  async function showSettings(policy: { persona?: string; scanner_request_id?: string } | null) {
    const box = $("m-settings-box");
    box.hidden = true;
    if (!policy) return;
    const agents = await session!.listVaultAgents().catch(() => []);
    const remembered = store.get("agent");
    const agent = agents.find((a) => a.did === remembered) ?? agents[agents.length - 1];
    if (!agent) return;
    const grants = await session!.delegationGrants().catch(() => []);
    const travel = Boolean(cfg.flight) && grants.some((g) => g.grantee === agent.did && g.contract_id === cfg.flight!.contract_id);
    const src: DataSource = policy.persona ? { kind: "persona", id: policy.persona } : { kind: "scan", requestId: policy.scanner_request_id ?? "" };
    const h = (HARNESSES as readonly string[]).includes(store.get("ai") ?? "") ? (store.get("ai") as Harness) : "other";
    $("m-settings").textContent = connectMessage(cfg, h, session!.did, agent.did, travel, src);
    $("m-settings-key").textContent = `For the key ending …${agent.did.slice(-6)}. If your AI holds an older key, run setup again to get a new one.`;
    box.hidden = false;
  }

  function renderChecks(checks: CheckView[]) {
    const pending = checks.filter((c) => c.status === "pending");
    $("m-pending-box").hidden = pending.length === 0;
    for (const [id, list] of [["m-pending", pending], ["m-active", checks.filter((c) => c.status === "active")]] as const) {
      const box = $(id);
      box.textContent = "";
      if (!list.length) box.append(el("p", { className: "hint", textContent: "None." }));
      for (const c of list) box.append(checkCard(c));
    }
  }
  /** A check as the user sees it. Built with textContent only: names and purposes come from an AI. */
  function checkCard(c: CheckView): HTMLElement {
    const card = el("div", { className: `check-card ${c.status}` });
    const learn = el("ul");
    for (const l of c.learns) learn.append(el("li", { textContent: l }));
    card.append(
      el("strong", { textContent: c.name }),
      el("p", { textContent: c.purpose }),
      el("p", { className: "hint", textContent: "Your AI could learn:" }),
      learn,
    );
    const act = async (label: string, run: () => Promise<unknown>, done: string) => {
      try { say(`${label}…`); await run(); say(done); await loadManage(); }
      catch (err) { say(`Couldn't ${label.toLowerCase()}: ${(err as Error).message}`, true); }
    };
    if (c.status === "pending") {
      const yes = el("button", { className: "small", textContent: "Approve" });
      yes.addEventListener("click", () => void act("Approve", () => session!.approveCheck(cfg, c.name), `Approved. Your AI can now run ${c.name}.`));
      card.append(yes);
    }
    const no = el("button", { className: "small secondary", textContent: c.status === "pending" ? "Decline" : "Remove" });
    no.addEventListener("click", () => void act("Remove", () => session!.removeCheck(cfg, c.name), `Removed ${c.name}.`));
    card.append(no);
    return card;
  }
  $("m-save").addEventListener("click", async () => {
    try {
      const { policy } = await session!.getPolicy(cfg);
      if (!policy) return say("No vault connected yet. Start setup from the beginning.", true);
      const src: DataSource = policy.persona ? { kind: "persona", id: policy.persona } : { kind: "scan", requestId: policy.scanner_request_id ?? "" };
      await session!.setPolicy(cfg, buildPolicy(src, Number($<HTMLInputElement>("m-limit").value) || DEFAULT_DAILY_LIMIT));
      say("Saved.");
    } catch (err) {
      say(`Couldn't save: ${(err as Error).message}`, true);
    }
  });
  /** Tops up the AI's key from the user's own balance: the key this browser remembers, else the newest. */
  async function topUp() {
    if (!session) return say("Sign in first.", true);
    try {
      const agents = await session.listVaultAgents();
      const remembered = store.get("agent");
      const target = agents.find((a) => a.did === remembered) ?? agents[agents.length - 1];
      if (!target) return say("No Only Vault AI key found on this account. Run setup to create one.", true);
      const credits = await session.availableCredits();
      const amount = Math.min(500, Math.floor(credits - KEEP_FOR_USER));
      if (amount < 1) return say(`Your account has ${Math.floor(credits)} credits. Get free sandbox credits at ${CLAIM_PAGE}.`, true);
      say("Adding credits from your account…");
      await session.fundAgent(target.did, amount);
      say(`Added ${amount} credits to your AI's key (…${target.did.slice(-6)}). Ask your AI to try again.`);
    } catch (err) {
      const msg = (err as Error).message;
      say(`Couldn't add credits: ${msg}.${errorHint(msg)}`, true);
    }
  }
  $("m-topup").addEventListener("click", () => void topUp());
  $("m-revoke").addEventListener("click", async () => {
    if (!confirm("Stop every AI key made by this page from using your vault?")) return;
    try {
      const n = await session!.retireVaultKeys(cfg);
      say(n ? `Done. ${n} key(s) can no longer use your vault.` : "No AI keys had access.");
    } catch (err) {
      say(`Couldn't disconnect: ${(err as Error).message}`, true);
    }
  });
  $("m-forget").addEventListener("click", async () => {
    if (!confirm("Delete your vault settings and travel details from Terminal 3, and disconnect every AI key?")) return;
    try {
      await session!.retireVaultKeys(cfg);
      await session!.forget(cfg);
      renderChecks([]);
      say("Deleted. A scanned passport is still in your own vault; delete it in the scanner if you want it gone.");
    } catch (err) {
      say(`Couldn't delete: ${(err as Error).message}`, true);
    }
  });

  $("copy-key").addEventListener("click", copy("agent-key", "Key"));
  $("copy-settings").addEventListener("click", copy("settings", "Settings"));
  $("m-copy-settings").addEventListener("click", copy("m-settings", "Settings"));

  syncAi();
  if (manageMode) show("signin");
  // Resume after the Minds sign-in redirect.
  try {
    await minds?.completeRedirect();
    if (minds?.signedIn() && !manageMode) {
      await pickMind();
    }
  } catch (err) {
    say(`Minds sign-in didn't complete: ${(err as Error).message}`, true);
  }
}

function copy(id: string, label: string) {
  return async () => {
    try { await navigator.clipboard.writeText($(id).textContent ?? ""); say(`${label} copied.`); }
    catch { say("Copy failed; select the text and copy it yourself.", true); }
  };
}

main().catch((err) => say(`This page couldn't start: ${(err as Error).message}`, true));
