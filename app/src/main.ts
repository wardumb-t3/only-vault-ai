import QRCode from "qrcode";
import {
  AGE_CHOICES, AIS, AI_GROUPS, CLAIM_PAGE, DEFAULT_DAILY_LIMIT, HARNESSES, KEEP_FOR_USER, RECOMMENDED, SOON, TITLES, buildPolicy,
  checksFor, connectMessage, conversationAlias, describePolicy, errorHint, fundingPlan, guideUrl, isHarness, isSoon,
  keysReplacedBy, newRequestId, normalisePhone, passportReceived, personaTraveller, scanLink, settingsJson, sourceTag,
  validEmail, validRequestId,
  type AppConfig, type CheckView, type DataSource, type EventName, type Harness, type Persona, type Policy, type VaultKey,
} from "./flow.ts";
import { kitFor } from "./kits.ts";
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

function download(name: string, data: BlobPart, type: string) {
  const url = URL.createObjectURL(new Blob([data], { type }));
  const a = el("a", { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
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
  const manageMode = params.has("manage");
  let session: Session | null = null;

  // Where the visitor came from (?from=), kept for this browser so the counts can say which channel brought them.
  const from = sourceTag(params.get("from") ?? store.get("from"));
  if (params.has("from")) store.set("from", from);
  /** Counts a step for the anonymous funnel. Fire and forget: a page served without the counter (Vercel) just doesn't count. */
  const track = (e: EventName, ai = "-") => {
    try { navigator.sendBeacon("/api/event", JSON.stringify({ e, ai, from })); } catch { /* counting is best effort */ }
  };

  const wanted = params.get("ai");
  let choice: string = isHarness(wanted) || isSoon(wanted) ? wanted! : isHarness(store.get("ai")) ? store.get("ai")! : "minds";
  let harness: Harness = isHarness(choice) ? choice : "other";
  let mindId = store.get("mind") ?? "";
  track(manageMode ? "manage" : "view", wanted ?? "-");

  let requestId = params.get("req") ?? store.get("req") ?? "";
  if (!validRequestId(requestId)) requestId = newRequestId();
  store.set("req", requestId);

  // 1. Which AI: live ones by group, then the ones people ask for that we can't connect yet.
  const groups = $("ai-groups");
  for (const g of AI_GROUPS) {
    const cards = [
      ...HARNESSES.filter((h) => AIS[h].group === g.id).map((h) => ({ id: h, name: AIS[h].name, caption: AIS[h].caption, soon: false })),
      ...SOON.filter((s) => s.group === g.id).map((s) => ({ id: s.id, name: s.name, caption: s.caption, soon: true })),
    ];
    if (!cards.length) continue;
    const box = el("div", { className: "choices cards" });
    for (const c of cards) {
      const label = el("label", { className: c.soon ? "card soon-card" : "card" });
      const input = el("input", { type: "radio", name: "ai", value: c.id, checked: c.id === choice });
      label.append(input, el("strong", { textContent: c.name }), el("span", { textContent: c.soon ? `Coming soon · ${c.caption}` : c.caption }));
      box.append(label);
    }
    groups.append(el("p", { className: "group-title", textContent: g.title }), box);
  }
  const radios = [...document.querySelectorAll<HTMLInputElement>('input[name="ai"]')];
  const syncAi = () => {
    choice = radios.find((r) => r.checked)?.value ?? "minds";
    const soon = SOON.find((s) => s.id === choice);
    $("soon-box").hidden = !soon;
    $("ai-next").hidden = Boolean(soon);
    if (soon) {
      $("soon-name").textContent = soon.name;
      $("soon-why").textContent = soon.why;
      $<HTMLButtonElement>("soon-notify").disabled = false;
    } else {
      harness = choice as Harness;
      store.set("ai", harness);
    }
    $("minds-box").hidden = choice !== "minds";
    showSummary();
  };
  for (const r of radios) {
    r.addEventListener("change", () => {
      syncAi();
      if (isSoon(r.value)) track("soon", r.value);
    });
  }
  $("soon-notify").addEventListener("click", () => {
    track("notify", choice);
    $<HTMLButtonElement>("soon-notify").disabled = true;
    say("Thanks, counted. Pick Another AI to use one that can make HTTP calls today.");
  });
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
    track("pick", harness);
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
      track("signin", manageMode ? "-" : harness);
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
    const who = AIS[harness].who;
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
    $("replace-note").textContent = `This replaces any earlier key this page made for ${AIS[harness].name}. Your other AIs keep theirs.`;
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

  /** What step 5 shows; kept so the downloads match what was just connected. */
  let connected: { harness: Harness; agentDid: string; travel: boolean; src: DataSource } | null = null;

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
      at(`retiring ${AIS[harness].name}'s earlier key`, `Retiring any earlier ${AIS[harness].name} key…`);
      await session!.retireKeys(cfg, keysReplacedBy(await session!.vaultKeys(cfg), harness));
      at("creating your AI's key", "Creating your AI's key…");
      const agent = { ...(await session!.createVaultAgent(harness)), credits: plan.amount };
      // Show the key before anything else can fail: it can't be fetched again.
      $("agent-key").textContent = agent.apiKey;
      store.set(`agent:${harness}`, agent.agentDid);
      show("done");
      at("granting your AI's key", "Granting the key only the functions you chose…");
      await session!.grantAgent(cfg, agent.agentDid, travel);
      at("funding your AI's key", `Moving ${plan.amount} credits from your account to your AI's key…`);
      await session!.fundAgent(agent.agentDid, plan.amount);
      connected = { harness, agentDid: agent.agentDid, travel, src };
      const message = connectMessage(cfg, harness, session!.did, agent.agentDid, travel, src);
      $("settings").textContent = message;
      let sent = false;
      if (signedInMinds && mindId) {
        at("connecting your Mind", "Sending your Mind its settings…");
        await minds!.equip(cfg, mindId).catch(() => [] as string[]);
        sent = await minds!.tell(mindId, message).then(() => true, () => false);
      }
      doneSteps(harness, sent, agent.credits);
      showKit();
      track("connected", harness);
      say("Done. Follow the steps above to give your AI its key.");
    } catch (err) {
      btn.disabled = false;
      const msg = (err as Error).message;
      say(`Setup stopped while ${step}: ${msg}.${errorHint(msg)}`, true);
    }
  });

  /** The per-AI download (workflow, skill folder, GPT instructions), built here from the settings. Never holds the key. */
  function showKit() {
    const box = $("kit-box");
    box.textContent = "";
    box.hidden = true;
    if (!connected || !session) return;
    const kit = kitFor(cfg, settingsJson(cfg, connected.harness, session.did, connected.agentDid, connected.travel, connected.src));
    if (!kit) return;
    const h = connected.harness;
    box.append(el("p", { textContent: kit.intro }));
    for (const f of kit.files) {
      const b = el("button", { className: "small", type: "button", textContent: `Download ${f.name}` });
      b.addEventListener("click", () => { download(f.name, f.data, f.type); track("kit", h); });
      box.append(b, " ");
    }
    box.hidden = false;
  }

  function doneSteps(h: Harness, sent: boolean, credits: number) {
    $("done-summary").textContent = `Your AI's key has ${credits} credits from your Terminal 3 account. Top it up from the manage page when it runs low.`;
    const list = $("done-steps");
    list.textContent = "";
    const step = (...parts: (string | Node)[]) => { const li = el("li"); li.append(...parts); list.append(li); };
    const guide = el("a", { href: guideUrl(cfg, h), target: "_blank", rel: "noopener", textContent: "its guide" });
    const ask = () => step("Ask it: ", el("strong", { textContent: "\"Use Only Vault AI: am I over 18?\"" }));
    if (h === "minds") {
      step(sent
        ? `We've sent your Mind the settings below, in a new conversation called "${conversationAlias(mindId)}". If you talk to your Mind somewhere else (the Builder chat or Telegram), paste them there too: each conversation only knows what was said in it.`
        : "Paste the settings below into the chat where you talk to your Mind (the Builder chat or Telegram).");
      step("If your Mind doesn't have the Only Vault AI skill yet, the settings tell it to build it from ", guide, ".");
      step("Then send it the key, in the same chat: ", el("code", { textContent: "Store my Only Vault AI key with TENET_Update as apiKey.onlyvault: <key>" }), ". Delete that message once it says it's saved.");
      ask();
      step("Lost the settings later? The manage page always shows them again.");
    } else if (h === "muse") {
      step("Paste the settings below into Muse. They ask it to create the Only Vault AI custom connector and read ", guide, ".");
      step("When Muse asks for the key, press Copy key below and paste it into Muse's secure credential field, not the chat. Paste it exactly: about 73 characters, one dot in the middle, no spaces.");
      ask();
    } else if (AIS[h].kit) {
      step("Download the files below and follow ", guide, ". The settings are already filled in.");
      step("Put the key where the guide says, never in a chat or a file you share.");
      ask();
    } else {
      step("Give your AI the settings below and ", guide, ": the API, the rules and the calls.");
      step("Put the key in your AI's secret store, used only as the X-T3N-Api-Key header to the node.");
      ask();
    }
  }

  $("dl-settings").addEventListener("click", () => {
    if (!connected || !session) return;
    const json = settingsJson(cfg, connected.harness, session.did, connected.agentDid, connected.travel, connected.src);
    download("only-vault-settings.json", JSON.stringify(json, null, 2) + "\n", "application/json");
  });
  $("another-ai").addEventListener("click", (e) => {
    e.preventDefault();
    connected = null;
    $<HTMLButtonElement>("connect").disabled = false;
    $("agent-key").textContent = "";
    show("ai");
    say("Pick the next AI. Your vault, your checks and your other AIs stay as they are.");
  });

  // Manage: each connected AI (settings, top-up, disconnect), checks, daily limit, forget.
  let managePolicy: Policy | null = null;
  let manageSettings: object | null = null;
  async function loadManage() {
    show("manage");
    try {
      const { policy, checks } = await session!.getPolicy(cfg);
      managePolicy = policy;
      $("m-state").textContent = policy
        ? `Your vault is set up${policy.persona ? `, using the sample persona "${policy.persona}"` : ""}.`
        : "No vault set up on this account yet. Start setup from the beginning.";
      $<HTMLInputElement>("m-limit").value = String(policy?.daily_limit ?? DEFAULT_DAILY_LIMIT);
      renderChecks(checks);
      renderAis(await session!.vaultKeys(cfg));
    } catch (err) {
      $("m-state").textContent = `Couldn't load your settings: ${(err as Error).message}`;
    }
  }

  const policySource = (p: Policy): DataSource =>
    p.persona ? { kind: "persona", id: p.persona } : { kind: "scan", requestId: p.scanner_request_id ?? "" };

  function renderAis(keys: VaultKey[]) {
    const box = $("m-ais");
    box.textContent = "";
    $("m-settings-box").hidden = true;
    if (!keys.length) box.append(el("p", { className: "hint", textContent: "No AI is connected. Connect one to give it a key." }));
    for (const k of keys) {
      const card = el("div", { className: "ai-row" });
      const name = k.harness ? AIS[k.harness].name : "Older key";
      const meta = [
        k.created ? `connected ${k.created} UTC` : "made before this page named its keys",
        `key …${k.did.slice(-6)}`,
        k.travel ? "flights on" : "checks only",
      ].join(" · ");
      card.append(el("strong", { textContent: name }), el("p", { className: "hint", textContent: meta }));
      const button = (label: string, run: () => unknown, secondary = true) => {
        const b = el("button", { className: secondary ? "small secondary" : "small", type: "button", textContent: label });
        b.addEventListener("click", () => void run());
        card.append(b, " ");
      };
      button("Settings", () => showSettings(k), false);
      button("Add credits", () => topUp(k));
      button("Disconnect", () => disconnect(k, name));
      box.append(card);
    }
  }

  /** One AI's settings, rebuilt from the account, so a user who lost the setup page's copy can paste them again. Never the key. */
  function showSettings(k: VaultKey) {
    if (!managePolicy) return say("No vault set up yet. Start setup from the beginning.", true);
    const h = k.harness ?? "other";
    const src = policySource(managePolicy);
    $("m-settings").textContent = connectMessage(cfg, h, session!.did, k.did, k.travel, src);
    manageSettings = settingsJson(cfg, h, session!.did, k.did, k.travel, src);
    $("m-settings-key").textContent = `Settings for ${k.harness ? AIS[k.harness].name : "the older key"} (key …${k.did.slice(-6)}).`;
    $("m-settings-box").hidden = false;
    $("m-settings-box").scrollIntoView({ block: "nearest", behavior: "smooth" });
  }
  $("m-dl-settings").addEventListener("click", () => {
    if (manageSettings) download("only-vault-settings.json", JSON.stringify(manageSettings, null, 2) + "\n", "application/json");
  });

  /** Tops up one AI's key from the user's own balance. */
  async function topUp(k: VaultKey) {
    try {
      const credits = await session!.availableCredits();
      const amount = Math.min(500, Math.floor(credits - KEEP_FOR_USER));
      if (amount < 1) return say(`Your account has ${Math.floor(credits)} credits. Get free sandbox credits at ${CLAIM_PAGE}.`, true);
      say("Adding credits from your account…");
      await session!.fundAgent(k.did, amount);
      say(`Added ${amount} credits to the key …${k.did.slice(-6)}. Ask your AI to try again.`);
    } catch (err) {
      const msg = (err as Error).message;
      say(`Couldn't add credits: ${msg}.${errorHint(msg)}`, true);
    }
  }

  async function disconnect(k: VaultKey, name: string) {
    if (!confirm(`Stop ${name} (key …${k.did.slice(-6)}) using your vault? Your other AIs keep their keys.`)) return;
    try {
      await session!.retireKeys(cfg, [k.did]);
      say(`${name} can no longer use your vault.`);
      await loadManage();
    } catch (err) {
      say(`Couldn't disconnect: ${(err as Error).message}`, true);
    }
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
      if (!policy) return say("No vault set up yet. Start setup from the beginning.", true);
      await session!.setPolicy(cfg, buildPolicy(policySource(policy), Number($<HTMLInputElement>("m-limit").value) || DEFAULT_DAILY_LIMIT));
      say("Saved.");
    } catch (err) {
      say(`Couldn't save: ${(err as Error).message}`, true);
    }
  });
  $("m-revoke").addEventListener("click", async () => {
    if (!confirm("Stop every AI key made by this page from using your vault?")) return;
    try {
      const n = await session!.retireVaultKeys(cfg);
      say(n ? `Done. ${n} key(s) can no longer use your vault.` : "No AI keys had access.");
      await loadManage();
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
      renderAis([]);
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
