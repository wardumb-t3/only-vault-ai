import {
  AIS, AI_GROUPS, offeredAis, CLAIM_PAGE, DEFAULT_DAILY_LIMIT, DEVREL_EMAIL, HARNESSES, INTENTS, INTENT_INFO, KEEP_FOR_USER, TOP_UP_CREDITS,
  REPO_URL, RECOMMENDED, SOON, buildPolicy, checksForIntent, connectMessage, conversationAlias, errorHint, fundingPlan, guideUrl,
  OWN_DOCUMENTS, isHarness, ownKey, isLiveIntent, ownMapsPolicy, personaAbout, sampleEntries, staleResidenceChecks, isSoon, keysReplacedBy, sampleDocuments, sampleTitle, personaTraveller, personaName, travelDoc, travellerMatches, withFlightChecks, PASSPORT_TRIP_CHECK, previewAnswers, settingsJson, sourceTag,
  validEmail,
  type AppConfig, type CheckView, type DataSource, type EventName, type Harness, type Intent, type LiveIntent, type Persona,
  type Policy, type PreviewAnswer, type SampleDoc, type VaultKey,
} from "./flow.ts";
import { kitFor, type Shot } from "./kits.ts";
import type { Minds } from "./minds.ts";
import type { Session } from "./t3n.ts";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const statusEl = $<HTMLParagraphElement>("status");
const statusHome = { parent: statusEl.parentElement!, next: statusEl.nextSibling };
// The manage panel the user last acted in: its result shows there, not at the foot of the page.
let actedIn: HTMLElement | null = null;
document.addEventListener("click", (e) => { actedIn = (e.target as Element).closest<HTMLElement>("#s-manage .panel"); }, true);
const say = (text: string, bad = false) => {
  statusEl.textContent = text;
  statusEl.className = bad ? "bad" : "";
  const where = actedIn?.isConnected && !actedIn.closest("[hidden]") ? actedIn : null;
  if (where) {
    if (statusEl.parentElement !== where) where.append(statusEl);
  } else if (statusEl.parentElement !== statusHome.parent) {
    statusHome.parent.insertBefore(statusEl, statusHome.next);
  }
};
const el = <K extends keyof HTMLElementTagNameMap>(tag: K, props: Record<string, unknown> = {}): HTMLElementTagNameMap[K] =>
  Object.assign(document.createElement(tag), props);

// Per-browser memory, so a reload or the Minds sign-in redirect resumes the flow. Nothing secret.
const store = {
  get: (k: string) => { try { return localStorage.getItem(`only-vault:${k}`); } catch { return null; } },
  set: (k: string, v: string) => { try { localStorage.setItem(`only-vault:${k}`, v); } catch { /* private mode */ } },
};

const STEPS = ["ai", "data", "signin", "done", "manage"] as const;
type Step = (typeof STEPS)[number];
function show(step: Step, scroll = true) {
  for (const s of STEPS) $(`s-${s}`).hidden = s !== step;
  for (const id of ["hero", "landing", "faq"]) $(id).hidden = step === "done" || step === "manage";
  // The manage page uses the full width; the setup steps, and the header with them, a narrower column.
  document.body.classList.toggle("wide", step === "manage");
  const progress = $("progress");
  progress.hidden = step === "manage";
  const at = STEPS.indexOf(step);
  for (const li of progress.querySelectorAll<HTMLLIElement>("li")) {
    const i = STEPS.indexOf(li.dataset.step as Step);
    li.className = i < at ? "past" : i === at ? "now" : "";
  }
  if (scroll) $("progress").scrollIntoView({ block: "start", behavior: "smooth" });
}

function download(name: string, data: BlobPart, type: string) {
  const url = URL.createObjectURL(new Blob([data], { type }));
  const a = el("a", { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

/** A friendly icon per AI, on the AI cards and the manage page. */
const AI_ICONS: Record<string, string> = {
  minds: "🧠", muse: "🎨", "grok-bot": "🛰️", chatgpt: "💬", n8n: "🔗", openclaw: "🦞", hermes: "🪽", "claude-code": "⌨️", codex: "⌨️", other: "🤖",
  zapier: "⚡", "claude-app": "✳️", gemini: "✨", perplexity: "🔎", grok: "🌀",
};

/** Apps whose own logo is in /img/ai/; the rest keep their emoji. */
const AI_LOGOS: Record<string, string> = {
  minds: "minds.svg", muse: "muse.png", "grok-bot": "grok-bot.svg", chatgpt: "chatgpt.svg", n8n: "n8n.svg",
  openclaw: "openclaw.png", hermes: "hermes.png", "claude-code": "claude-code.svg", codex: "chatgpt.svg",
  zapier: "zapier.png", "claude-app": "claude-app.svg", gemini: "gemini.svg", perplexity: "perplexity.svg", grok: "grok.svg",
};

/** An app's logo, or its emoji when there is none. */
function aiBadge(id: string, name: string, big = false): HTMLElement {
  const badge = el("span", { className: `badge${big ? " big" : ""} b-${id}`, ariaHidden: "true" });
  const logo = AI_LOGOS[id];
  if (logo) {
    badge.classList.add("logo");
    badge.append(el("img", { src: `/img/ai/${logo}`, alt: "", width: 22, height: 22 }));
  } else {
    badge.textContent = AI_ICONS[id] ?? name[0]!.toUpperCase();
  }
  return badge;
}

/** "just now", "5 minutes ago", "3 hours ago", "2 days ago". */
function ago(ms: number): string {
  const min = Math.round((Date.now() - ms) / 60_000);
  if (min < 1) return "just now";
  if (min < 60) return `${min} minute${min === 1 ? "" : "s"} ago`;
  const h = Math.round(min / 60);
  if (h < 48) return `${h} hour${h === 1 ? "" : "s"} ago`;
  return `${Math.round(h / 24)} days ago`;
}

/** A face per sample persona, so the cards are easy to tell apart; each card also gets its own color (style.css). */
const PERSONA_FACES: Record<string, string> = { alex: "👩‍💼", sam: "🧑‍🎓", kim: "🧒", jo: "👨‍🦳" };
/** What each persona is good for trying, in a few words. */
const PERSONA_HOOKS: Record<string, string> = { alex: "Has it all", sam: "Just turned 19", kim: "Under 18", jo: "Passport expiring" };

const DOC_EMOJI: Record<SampleDoc["kind"], string> = { passport: "🛂", bill: "💡", bank: "🏦", health: "💉", birth: "📜", travel: "✈️" };

/** A sample document, laid out like the real thing. Text only. */
function docCard(d: SampleDoc, onRemove?: () => void): HTMLElement {
  const card = el("div", { className: `doc doc-${d.kind}` });
  const top = el("div", { className: "doc-top" });
  top.append(el("span", { textContent: DOC_EMOJI[d.kind], ariaHidden: "true" }), el("strong", { textContent: d.title }), el("small", { textContent: d.issuer }));
  if (onRemove) {
    const remove = el("button", { className: "small secondary doc-remove", type: "button", textContent: "Remove" });
    remove.addEventListener("click", onRemove);
    top.append(remove);
  }
  const grid = el("dl", { className: "doc-fields" });
  for (const [k, v] of d.fields) {
    const row = el("div");
    row.append(el("dt", { textContent: k }), el("dd", { textContent: v }));
    grid.append(row);
  }
  card.append(top, grid);
  if (d.mrz) card.append(el("code", { className: "mrz", textContent: d.mrz }));
  return card;
}

/** A screenshot in its soft frame. */
function shotBox(x: Shot, tall = false): HTMLElement {
  const box = el("div", { className: tall ? "shot tall" : "shot" });
  box.append(el("img", { src: x.src, alt: x.alt, width: x.width, height: x.height, loading: "lazy" }));
  return box;
}

/** Text with **bold** runs, for screenshot captions. */
function rich(text: string): (string | Node)[] {
  return text.split(/\*\*(.+?)\*\*/).map((part, i) => (i % 2 ? el("strong", { textContent: part }) : part));
}

type KeyShot = Shot & { caption: string };
/** Where each AI takes its Access Key, as it looks there. */
const KEY_SHOTS: Partial<Record<Harness, KeyShot[]>> = {
  muse: [
    { src: "/img/muse-connect.png", alt: "In Muse, the Onlyvault connector with a Connect button", width: 351, height: 144, caption: "Tap **Connect** on the Onlyvault connector." },
    { src: "/img/muse-add-key.png", alt: "Muse's Add custom connector box, with a field for the key and an Add button", width: 662, height: 269, caption: "Paste your Access Key and tap **Add**." },
  ],
  n8n: [
    { src: "/img/n8n-vault-state.png", alt: "The Vault state node on the n8n canvas", width: 116, height: 140, caption: "Open the **Vault state** node." },
    { src: "/img/n8n-header-auth.png", alt: "The node's Header Auth setting, with a Connect to Header Auth button", width: 700, height: 240, caption: "Under Header Auth, choose **Connect to Header Auth**." },
    { src: "/img/n8n-key.png", alt: "The Header Auth credential, with Name X-T3N-Api-Key and a hidden Value", width: 800, height: 264, caption: "Name: **X-T3N-Api-Key**. Value: your Access Key. **Save**, then pick this credential on each Only Vault tool." },
    { src: "/img/n8n-openai-node.png", alt: "The OpenAI Chat Model node on the n8n canvas", width: 158, height: 154, caption: "Open **OpenAI Chat Model** and pick the model **gpt-4.1-mini**." },
    { src: "/img/n8n-openai-key.png", alt: "n8n's OpenAI credential, with an API Key field and a Save button", width: 800, height: 229, caption: "Create an OpenAI credential with your **OpenAI API key** and **Save**." },
  ],
};

/** A question and the vault's answer, as a little chat pair. Text only: nothing here is HTML. */
function answerRow(x: PreviewAnswer): HTMLElement {
  const row = el("div", { className: "qa" });
  const answer = el("span", { className: "a" });
  if (x.yes !== null) answer.append(el("span", { className: x.yes ? "mark yes" : "mark no", textContent: x.yes ? "✓ " : "✗ " }));
  answer.append(x.a);
  row.append(el("span", { className: "q", textContent: x.q }), answer);
  return row;
}

/** Types each AI's name, then deletes it, in turn. Still shows the first name where motion is turned down. */
function typeNames(target: HTMLElement, names: string[]) {
  if (!names.length) return;
  target.textContent = names[0]!;
  if (names.length < 2 || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  // The line rewraps as names change length; holding its tallest height keeps the page below still.
  const line = target.parentElement!;
  const reserve = () => {
    const shown = target.textContent;
    line.style.minHeight = "";
    let tallest = 0;
    for (const name of names) {
      target.textContent = name;
      tallest = Math.max(tallest, line.offsetHeight);
    }
    target.textContent = shown;
    line.style.minHeight = `${tallest}px`;
  };
  reserve();
  addEventListener("resize", reserve);
  let i = 0, n = names[0]!.length, deleting = true;
  const tick = () => {
    const name = names[i]!;
    if (deleting) {
      n -= 1;
      if (n === 0) { deleting = false; i = (i + 1) % names.length; }
    } else {
      n += 1;
    }
    target.textContent = names[i]!.slice(0, n) || "\u200b";
    const full = !deleting && n === names[i]!.length;
    if (full) deleting = true;
    setTimeout(tick, full ? 1800 : deleting && n === name.length - 1 ? 60 : deleting ? 45 : 85);
  };
  setTimeout(tick, 1800);
}

interface UseCaseStep { who: string; icon: string; said: string; secret?: string }
/** The three things the demo really does, each as You → your AI → your vault → the result. */
const USE_CASES: { kind: string; tag: string; title: string; steps: UseCaseStep[] }[] = [
  {
    kind: "travel", tag: "Travel", title: "Book a flight without handing over your passport",
    steps: [
      { who: "You", icon: "🙋", said: "Book me the cheapest flight to Tokyo in January." },
      { who: "Your AI", icon: "🤖", said: "Picks the flight and asks your vault to hold the seat." },
      { who: "Your vault", icon: "🔒", said: "Sends your passport straight to the airline:", secret: "T3N100001" },
      { who: "Done", icon: "✈️", said: "Seat held. Your AI never saw your passport." },
    ],
  },
  {
    kind: "finance", tag: "Money", title: "Find the credit cards you qualify for",
    steps: [
      { who: "You", icon: "🙋", said: "Which credit cards can I get?" },
      { who: "Your AI", icon: "🤖", said: "Asks your vault: is their income over $5,000 a month?" },
      { who: "Your vault", icon: "🔒", said: "Checks your bank statements:", secret: "$6,240 / mo" },
      { who: "Yes", icon: "✅", said: "You qualify for 3 cards. Your AI never saw your income." },
    ],
  },
  {
    kind: "health", tag: "Family health", title: "Keep your child's vaccinations on track",
    steps: [
      { who: "You", icon: "🙋", said: "We're going to Ghana. Are our vaccinations up to date?" },
      { who: "Your AI", icon: "🤖", said: "Asks your vault: has the child had yellow fever?" },
      { who: "Your vault", icon: "🔒", said: "Checks the health records:", secret: "Yellow fever: none" },
      { who: "Not yet", icon: "💉", said: "Book a yellow fever shot before you go. Records stay private." },
    ],
  },
];

/** A carousel of the use cases: each slide's diagram builds left to right, then the next slide comes in. */
function useCases(box: HTMLElement) {
  const slides = USE_CASES.map((u, i) => {
    const slide = el("div", { className: `uc-slide uc-${u.kind}`, role: "group", ariaRoleDescription: "slide", ariaLabel: `${i + 1} of ${USE_CASES.length}: ${u.title}` });
    const title = el("div", { className: "uc-title" });
    title.append(el("span", { className: "uc-tag", textContent: u.tag }), el("h3", { textContent: u.title }));
    const flow = el("div", { className: "uc-flow" });
    u.steps.forEach((st, j) => {
      if (j) flow.append(el("span", { className: "uc-arrow", textContent: "→", ariaHidden: "true" }));
      const node = el("div", { className: j === u.steps.length - 1 ? "uc-node uc-end" : "uc-node" });
      const who = el("span", { className: "uc-who" });
      who.append(el("span", { className: "uc-icon", textContent: st.icon, ariaHidden: "true" }), st.who);
      const said = el("p", { className: "uc-said", textContent: st.said });
      if (st.secret) said.append(" ", el("span", { className: "blur", textContent: st.secret, ariaHidden: "true" }));
      node.append(who, said);
      flow.append(node);
    });
    slide.append(title, flow);
    return slide;
  });
  const nav = el("div", { className: "uc-nav" });
  const dots = USE_CASES.map((u, i) => {
    const dot = el("button", { className: "uc-dot", type: "button", ariaLabel: u.title });
    dot.addEventListener("click", () => { go(i); restart(); });
    return dot;
  });
  nav.append(...dots);
  box.append(...slides, nav);
  let at = 0;
  let timer = 0;
  const go = (i: number) => {
    at = i;
    slides.forEach((s, j) => { s.hidden = j !== i; s.classList.toggle("on", j === i); });
    dots.forEach((d, j) => d.setAttribute("aria-current", String(j === i)));
  };
  const restart = () => {
    clearInterval(timer);
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    timer = window.setInterval(() => go((at + 1) % slides.length), 7000);
  };
  box.addEventListener("mouseenter", () => clearInterval(timer));
  box.addEventListener("mouseleave", restart);
  box.addEventListener("focusin", () => clearInterval(timer));
  go(0);
  restart();
}

/**
 * Fills the banner's star goal from GitHub's public count, and checks again when
 * the visitor comes back from GitHub. Starring itself has to happen on GitHub:
 * doing it from this page would need a GitHub sign-in with write access to the
 * visitor's repos, which is too much to ask for a star.
 */
function starGoal(goal: number) {
  $("star-goal").textContent = String(goal);
  const repo = new URL(REPO_URL).pathname.replace(/^\/|\/$/g, "");
  let shown: number | null = null;

  const fetchStars = async (): Promise<number | null> => {
    try {
      const r = await fetch(`https://api.github.com/repos/${repo}`, { cache: "no-store", headers: { Accept: "application/vnd.github+json" } });
      if (!r.ok) return null;
      const n = Number(((await r.json()) as { stargazers_count?: number }).stargazers_count);
      return Number.isFinite(n) ? n : null;
    } catch { return null; /* offline or rate limited: the banner still works */ }
  };
  const render = (stars: number) => {
    const count = $("star-count");
    count.textContent = `${stars} / ${goal}`;
    count.hidden = false;
    $("star-progress").style.width = `${stars > 0 ? Math.max(3, Math.min(100, (stars / goal) * 100)) : 0}%`;
  };
  const refresh = async () => {
    const stars = await fetchStars();
    if (stars === null) return false;
    const rose = shown !== null && stars > shown;
    shown = stars;
    render(stars);
    return rose;
  };
  refresh();

  // GitHub's count can lag about a minute, so after a trip to GitHub check a few times.
  let away = false;
  let polling = 0;
  const thanks = $("star-thanks");
  const onReturn = async () => {
    const run = ++polling;
    for (const wait of [0, 15_000, 30_000, 30_000, 45_000]) {
      if (wait) await new Promise((ok) => setTimeout(ok, wait));
      if (run !== polling) return;
      if (await refresh()) {
        thanks.hidden = false;
        return;
      }
    }
  };
  const leftForGitHub = () => { away = true; thanks.hidden = true; };
  $("banner-launch").addEventListener("click", leftForGitHub);
  document.addEventListener("click", (e) => {
    if ((e.target as Element).closest?.(`a[href^="${REPO_URL}"]`)) leftForGitHub();
  });
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState !== "visible" || !away) return;
    away = false;
    onReturn();
  });
}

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

  const offered = offeredAis(cfg);
  /** Set when the page offers one AI only, such as the Minds-only demo. */
  const only = offered.length === 1 ? AIS[offered[0]!] : null;
  const isOffered = (h: string | null): h is Harness => isHarness(h) && offered.includes(h);
  typeNames($("why-ai"), offered.filter((h) => h !== "other").map((h) => AIS[h].name));
  useCases($("usecases"));
  starGoal(cfg.launch_stars ?? 100);
  const wanted = params.get("ai");
  let choice: string = isOffered(wanted) || (!only && isSoon(wanted)) ? wanted! : isOffered(store.get("ai")) ? store.get("ai")! : offered[0]!;
  let harness: Harness = isHarness(choice) ? choice : offered[0]!;
  const another = only ? `Connect another ${only.who.replace(/^your /, "")}` : "Connect another AI";
  if (only) {
    $("hero").querySelector(".soft")!.textContent = `Use ${only.who}`;
    $("another-ai").textContent = another;
    const mind = only.who.replace(/^your /, "");
    document.querySelector('#progress [data-step="ai"]')!.lastChild!.textContent = ` Your ${mind}`;
    $("s-ai").querySelector("h2")!.textContent = `Your ${mind}`;
    $("s-ai").querySelector(".hint")!.textContent = `Have more than one ${mind}? Connect one now, then come back for the next: each gets its own key.`;
  }
  let mindId = store.get("mind") ?? "";
  const storedIntent = store.get("intent") ?? "";
  let intent: Intent = (INTENTS as readonly string[]).includes(storedIntent) ? (storedIntent as Intent) : "passport";
  let personaId = store.get("persona") ?? "alex";
  /** The chosen sample person; for health, one who has a child's records. */
  const persona = () => {
    const p = personas.find((x) => x.id === personaId) ?? personas[0];
    return intent === "health" && !p?.health ? personas.find((x) => x.health) ?? p : p;
  };

  /** Counts a step for the anonymous funnel. Fire and forget: a page served without the counter (Vercel) just doesn't count. */
  const track = (e: EventName, ai = "-", data: string = intent) => {
    try { navigator.sendBeacon("/api/event", JSON.stringify({ e, ai, data, from })); } catch { /* counting is best effort */ }
  };
  track(manageMode ? "manage" : "view", wanted ?? "-", "-");

  // 1. Which AI: chat apps up front, builders' tools folded away, then the ones we can't connect yet.
  const groups = $("ai-groups");
  const card = (id: string, name: string, caption: string, soon: boolean) => {
    const label = el("label", { className: soon ? "card soon-card" : "card" });
    const input = el("input", { type: "radio", name: "ai", value: id, checked: id === choice });
    const badge = aiBadge(id, name);
    const text = el("span", { className: "card-text" });
    text.append(el("strong", { textContent: name }));
    if (caption) text.append(el("small", { textContent: caption }));
    label.append(input, badge, text);
    return label;
  };
  for (const g of AI_GROUPS) {
    const cards = [
      ...offered.filter((h) => AIS[h].group === g.id).map((h) => card(h, AIS[h].name, AIS[h].caption, false)),
      ...(cfg.ais ? [] : SOON.filter((s) => s.group === g.id).map((s) => card(s.id, s.name, "", true))),
    ];
    if (!cards.length) continue;
    const box = el("div", { className: g.id === "soon" ? "choices cards soon-row" : "choices cards" });
    box.append(...cards);
    if (g.id === "automation" || g.id === "computer") {
      let builders = groups.querySelector<HTMLDetailsElement>("details.builders");
      if (!builders) {
        builders = el("details", { className: "builders" });
        builders.append(el("summary", { textContent: "For builders: n8n, OpenClaw, Hermes Agent, Claude Code, Codex" }));
        groups.append(builders);
      }
      builders.append(el("p", { className: "group-title", textContent: g.title }), box);
      if (cards.some((c) => c.querySelector("input")!.checked)) builders.open = true;
    } else {
      if (!only) groups.append(el("p", { className: "group-title", textContent: g.id === "personal" ? "Chat apps" : g.title }));
      groups.append(box);
    }
  }
  const radios = [...document.querySelectorAll<HTMLInputElement>('input[name="ai"]')];
  if (!radios.some((r) => r.checked)) radios[0]!.checked = true;
  const syncAi = () => {
    choice = radios.find((r) => r.checked)?.value ?? "minds";
    const soon = isOffered(choice) ? undefined : SOON.find((s) => s.id === choice);
    $("soon-box").hidden = !soon;
    $("ai-next").hidden = Boolean(soon);
    if (soon) {
      $("soon-name").textContent = soon.name;
      $("soon-why").textContent = soon.why;
    } else {
      harness = choice as Harness;
      store.set("ai", harness);
    }
    $("minds-box").hidden = choice !== "minds";
  };
  for (const r of radios) {
    r.addEventListener("change", () => {
      syncAi();
      if (!isOffered(r.value) && isSoon(r.value)) track("soon", r.value, "-");
    });
  }
  // A plain link to the repo, so it opens even where pop-ups are blocked; the click is only counted.
  $("soon-notify").addEventListener("click", () => track("notify", choice, "-"));
  if (!mindsSignIn) {
    $("minds-signin").hidden = true;
    $("minds-hint").textContent = "You'll paste a short message into your Mind at the end.";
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
    track("pick", harness, "-");
    say("");
    show("data");
  });

  // 2. What they'd keep in the vault. Sample data and questions follow from it.
  const intentBox = $("intents");
  for (const id of INTENTS) {
    const info = INTENT_INFO[id];
    const label = el("label", { className: "intent" });
    const input = el("input", { type: "radio", name: "intent", value: id, checked: id === intent });
    const text = el("span", { className: "card-text" });
    text.append(el("strong", { textContent: info.title }), el("small", { textContent: info.caption }));
    if (info.preview && id !== "other") text.append(el("em", { className: "tag", textContent: "Preview" }));
    label.append(input, el("span", { className: "emoji", textContent: info.emoji, ariaHidden: "true" }), text);
    input.addEventListener("change", () => {
      intent = id;
      store.set("intent", id);
      track("intent", harness, id);
      renderPreview();
    });
    intentBox.append(label);
  }

  /**
   * Someone pressed "I want this launched": counted, and a signed-in user with
   * a vault is put on the priority list. The link itself opens the repo to star.
   */
  function wantLaunch(data: string, done?: HTMLElement) {
    track("launch", isHarness(choice) ? choice : "-", data);
    if (session && isLiveIntent(data)) {
      session.requestLaunch(cfg, harness).then(
        () => {
          if (!done) return;
          done.textContent = "🎉 Your account is on the priority list. When Only Vault AI launches live, you'll be among the first in.";
          done.hidden = false;
        },
        () => { /* the count still records the interest */ },
      );
    }
  }
  // Before sign-in no kind of data has been chosen for real, so the count says "-".
  $("banner-launch").addEventListener("click", () => wantLaunch(session ? intent : "-"));

  /** The launch call to action: counted, puts a signed-in user on the priority list, and opens the repo to star. */
  function launchCta(box: HTMLElement, data: string) {
    box.textContent = "";
    box.append(
      el("h3", { textContent: "Want to use this with your real data?" }),
      el("p", { textContent: "This is a testnet preview with sample data. Tell us if you want to use this for real, and we'll launch it!" }),
    );
    const btn = el("a", { className: "button", href: REPO_URL, target: "_blank", rel: "noopener", textContent: "I want this launched" });
    const done = el("p", { className: "hint", hidden: true });
    btn.addEventListener("click", () => wantLaunch(data, done));
    const mail = el("p", { className: "hint" });
    mail.append("Building with this or want it for your business? Email ", el("a", { href: `mailto:${DEVREL_EMAIL}`, textContent: DEVREL_EMAIL }), ".");
    box.append(btn, done, mail);
    box.hidden = false;
  }

  /** One small card per sample persona; picking one redraws the documents and answers. */
  function personaPicker(
    current = persona()!.id,
    onPick: (id: string) => void = (id) => { personaId = id; store.set("persona", id); renderPreview(); },
    title = "Try a different persona",
    group = "persona",
  ): HTMLElement {
    const wrap = el("div", { className: "personas" });
    wrap.append(el("p", { className: "hint", textContent: title }));
    const grid = el("div", { className: "persona-cards", role: "radiogroup", ariaLabel: "Persona" });
    for (const p of personas) {
      const [name, about = ""] = p.label.split(": ");
      const card = el("label", { className: `persona-card p-${p.id}` });
      const input = el("input", { type: "radio", name: group, value: p.id, checked: p.id === current });
      input.addEventListener("change", () => onPick(p.id));
      const text = el("span", { className: "card-text" });
      text.append(el("strong", { textContent: name }), el("small", { textContent: about }));
      card.append(input, el("span", { className: "face", textContent: PERSONA_FACES[p.id] ?? "🧑", ariaHidden: "true" }), text);
      if (PERSONA_HOOKS[p.id]) card.append(el("span", { className: "p-hook", textContent: PERSONA_HOOKS[p.id] }));
      grid.append(card);
    }
    wrap.append(grid);
    return wrap;
  }

  function renderPreview() {
    const box = $("intent-preview");
    box.textContent = "";
    const live = isLiveIntent(intent);
    $("data-next").hidden = !live;
    if (intent === "other") {
      const div = el("div", { className: "launch" });
      const subject = "Only Vault AI: data I'd like to keep in my vault";
      const body = "Hi Terminal 3,\n\nI'd like to keep this in my vault and use it with my AI:\n\nWhat I'd ask my AI to do with it:\n\n";
      const mail = el("a", {
        className: "button",
        href: `mailto:${DEVREL_EMAIL}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`,
        textContent: `Email ${DEVREL_EMAIL}`,
      });
      mail.addEventListener("click", () => track("notify", isHarness(choice) ? choice : "-", "other"));
      div.append(
        el("h3", { textContent: "What else would you keep in your vault?" }),
        el("p", { textContent: "Email us the kind of data you'd like to store and use with your AI, and what you'd ask it to do." }),
        mail,
      );
      box.append(div);
      box.hidden = false;
      return;
    }
    const docs = sampleDocuments(persona()!, intent as LiveIntent);
    const answers = previewAnswers(intent as LiveIntent, persona()!);
    const who = el("div", { className: "sample" });
    const head = el("div", { className: "sample-head" });
    head.append(
      el("span", { className: "face", textContent: intent === "health" ? "👧" : PERSONA_FACES[persona()!.id] ?? "🧑", ariaHidden: "true" }),
      el("strong", { textContent: sampleTitle(persona()!, intent as LiveIntent) }),
    );
    const stack = el("div", { className: "docs" });
    for (const d of docs) stack.append(docCard(d));
    who.append(head, stack);
    if (live && personas.length > 1 && intent !== "health") box.append(personaPicker(undefined, undefined, "Pick a persona"));
    box.append(el("p", { className: "label", textContent: "Your sample data" }));
    box.append(who);
    box.append(el("p", { className: "label", textContent: `What you could ask ${AIS[harness].who}` }));
    for (const a of answers) box.append(answerRow(a));
    if (live) {
      box.append(el("p", { className: "hint", textContent: "It gets you answers without the AI ever seeing the actual data." }));
    }
    box.hidden = false;
  }
  renderPreview();
  $("data-back").addEventListener("click", () => show("ai"));
  $("data-next").addEventListener("click", () => {
    if (!isLiveIntent(intent)) return;
    // Connecting another AI in the same visit: already signed in, so go straight to setup.
    if (session) return void setUp();
    show("signin");
    $<HTMLInputElement>("email").focus();
  });

  // 3. Sign in to Terminal 3 with an email code, then everything else happens by itself.
  const emailEl = $<HTMLInputElement>("email");
  emailEl.value = store.get("email") ?? "";
  let resolveCode: ((code: string) => void) | null = null;
  $("signin-back").addEventListener("click", () => show(manageMode ? "ai" : "data"));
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
    say("Sending your code…");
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
      say("");
      // Back to its first state, in case this visit comes back to sign-in.
      resolveCode = null;
      btn.textContent = "Send me a code";
      btn.disabled = false;
      $("otp-row").hidden = true;
      $<HTMLInputElement>("otp").value = "";
      track("signin", manageMode ? "-" : harness);
      if (manageMode) await loadManage();
      else await setUp();
    } catch (err) {
      resolveCode = null;
      btn.textContent = "Send me a code";
      btn.disabled = false;
      $("otp-row").hidden = true;
      say(staleHint(err) ?? `Sign-in failed: ${(err as Error).message}`, true);
    }
  });

  // 4. Set everything up with the defaults, then show how to give the AI its Access Key.
  let connected: { harness: Harness; agentDid: string; travel: boolean; src: DataSource; at: number } | null = null;
  const ticks = $("setup-list");
  const tick = (text: string) => {
    for (const li of ticks.querySelectorAll("li.doing")) li.className = "done";
    ticks.append(el("li", { className: "doing", textContent: text }));
  };

  async function setUp() {
    if (!isLiveIntent(intent) || !session) return;
    show("done");
    $("setup-box").hidden = false;
    $("connect-box").hidden = true;
    $("credits-box").hidden = true;
    ticks.textContent = "";
    const live: LiveIntent = intent;
    const p = persona()!;
    const src: DataSource = { kind: "persona", id: p.id, about: personaAbout(p, live), intent: live };
    // Every persona's passport is in the vault whatever data they picked, so every AI can book flights.
    const travel = Boolean(cfg.flight);
    let step = "";
    const at = (name: string, text: string) => { step = name; tick(text); };
    try {
      at("checking your credits", "Checking your free credits");
      const credits = await session.availableCredits();
      const plan = fundingPlan(credits);
      if (!plan.enough) {
        $("credits-have").textContent = `${Math.floor(credits)} credits; you need at least ${KEEP_FOR_USER + 100}`;
        $("credits-box").hidden = false;
        return;
      }
      at("filling your vault", "Filling your vault with sample data");
      // Every persona's sample documents go into the user's own maps once; the vault reads the selected one.
      await session.ensureOwnMaps(cfg);
      await loadAllSamples();
      // Connecting another AI keeps the limit the user already chose.
      const limit = (await session.getPolicy(cfg)).policy?.daily_limit ?? RECOMMENDED.dailyLimit;
      await session.setPolicy(cfg, ownMapsPolicy(p.id, limit, live, personaAbout(p, live)));
      const active = (await session.getPolicy(cfg)).checks.filter((c) => c.status === "active").map((c) => c.name);
      const wanted = withFlightChecks(checksForIntent(live, p), travel);
      at("choosing what your AI may ask", "Choosing what your AI may ask");
      // A "lives in" question from a persona tried earlier no longer fits the data; drop it so they don't pile up.
      for (const name of staleResidenceChecks(active, wanted)) await session.removeCheck(cfg, name);
      for (const c of wanted) if (!active.includes(c.name)) await session.addCheck(cfg, c);
      if (travel) {
        await session.saveTraveller(cfg, personaTraveller(p));
        await session.setProfileName(personaName(p));
      }
      at("making your AI's Access Key", `Making ${AIS[harness].name}'s Access Key`);
      await session.retireKeys(cfg, keysReplacedBy(await session.vaultKeys(cfg), harness));
      const agent = await session.createVaultAgent(harness);
      // Show the key before anything else can fail: it can't be fetched again.
      $("agent-key").textContent = agent.apiKey;
      store.set(`agent:${harness}`, agent.agentDid);
      await session.grantAgent(cfg, agent.agentDid, travel);
      at("adding credits", "Adding credits to the Access Key");
      await session.fundAgent(agent.agentDid, plan.amount);
      connected = { harness, agentDid: agent.agentDid, travel, src, at: Date.now() - 60_000 };
      const message = connectMessage(cfg, harness, session.did, agent.agentDid, travel, src);
      $("settings").textContent = message;
      let sent = false;
      if (harness === "minds" && minds?.signedIn() && mindId) {
        at("telling your Mind", "Sending your Mind its settings");
        await minds.equip(cfg, mindId).catch(() => [] as string[]);
        sent = await minds.tell(mindId, message).then(() => true, () => false);
      }
      tick("All set");
      showConnect(sent);
      track("connected", harness);
    } catch (err) {
      const msg = (err as Error).message;
      say(`Setup stopped while ${step}: ${msg}.${errorHint(msg)}`, true);
      $("credits-box").hidden = true;
      const retry = el("button", { type: "button", textContent: "Try again" });
      retry.addEventListener("click", () => { say(""); void setUp(); });
      ticks.append(el("li", { className: "retry" }));
      ticks.lastElementChild!.append(retry);
    }
  }
  $("setup-retry").addEventListener("click", () => void setUp());

  function showConnect(sent: boolean) {
    $("setup-box").hidden = true;
    $("connect-box").hidden = false;
    const name = AIS[harness].name;
    $("connect-title").textContent = `Connect ${name}`;
    $("give-title").textContent = `Set it up in ${name}`;
    $("key-ai").textContent = name;
    doneSteps(harness, sent);
    showKit();
    const tries = $("try-list");
    tries.textContent = "";
    for (const ex of INTENT_INFO[intent].examples) tries.append(el("li", { textContent: `"${ex}"` }));
    $("launch-box").hidden = true;
    void watchFirstAnswer();
  }

  /** Waits for the AI's first answer from the vault, then celebrates and offers the launch. */
  async function watchFirstAnswer() {
    const text = $("watch-text");
    const watch = $("watch");
    watch.className = "watch";
    text.textContent = `Waiting for ${AIS[harness].name}'s first question…`;
    const c = connected;
    if (!c || !session) return;
    for (let i = 0; i < 180 && connected === c; i++) {
      const answered = await session.firstAnswer(c.agentDid, c.at);
      if (answered === null) {
        text.textContent = `When ${AIS[harness].name} has answered, come back here.`;
        watch.className = "watch idle";
        launchCta($("launch-box"), intent);
        return;
      }
      if (answered) {
        watch.className = "watch yay";
        text.textContent = `🎉 ${AIS[harness].name} just answered from your vault, without seeing a thing.`;
        track("answered", harness);
        launchCta($("launch-box"), intent);
        return;
      }
      await new Promise((r) => setTimeout(r, 5000));
    }
    if (connected === c) {
      watch.className = "watch idle";
      text.textContent = `No question from ${AIS[harness].name} yet. Ask it one of the questions above.`;
      launchCta($("launch-box"), intent);
    }
  }

  /** The per-AI download (workflow, skill folder, GPT instructions), built here from the settings. Never holds the key. */
  function showKit() {
    const box = $("kit-box");
    box.textContent = "";
    box.hidden = true;
    if (!connected || !session) return;
    const kit = kitFor(cfg, settingsJson(cfg, connected.harness, session.did, connected.agentDid, connected.travel, connected.src));
    if (!kit) return;
    const h = connected.harness;
    const list = el("ol", { className: "kit-steps" });
    for (const st of kit.steps) {
      const li = el("li");
      li.append(el("span", { textContent: st.text }));
      if (st.link) li.append(el("a", { className: "button small", href: st.link.href, target: "_blank", rel: "noopener", textContent: st.link.label }));
      if (st.file) {
        const f = st.file;
        const b = el("button", { className: "small", type: "button", textContent: "Download" });
        b.addEventListener("click", () => { download(f.name, f.data, f.type); track("kit", h); });
        li.append(b);
      }
      if (st.copy) {
        const c = st.copy;
        const b = el("button", { className: "small", type: "button", textContent: c.label });
        b.addEventListener("click", async () => {
          try {
            await navigator.clipboard.writeText(c.data);
            b.textContent = "Copied ✓";
            setTimeout(() => { b.textContent = c.label; }, 2000);
            track("kit", h);
          } catch {
            say("Copy failed. Try again, or use another browser.", true);
          }
        });
        li.append(b);
      }
      if (st.shot) li.append(shotBox(st.shot, true));
      list.append(li);
    }
    box.append(list);
    box.hidden = false;
  }

  /**
   * Step 2 in two parts: the brief that sets the vault up in the AI, then the
   * Access Key, ready to copy in the form that AI takes it.
   */
  // Claude Code runs on the user's computer or in a cloud session; the key goes somewhere different in each.
  let claudeWhere: "local" | "web" = "local";
  for (const btn of document.querySelectorAll<HTMLButtonElement>("#where-box button")) {
    btn.addEventListener("click", () => {
      claudeWhere = btn.dataset.where === "web" ? "web" : "local";
      for (const x of document.querySelectorAll<HTMLButtonElement>("#where-box button")) x.setAttribute("aria-pressed", String(x === btn));
      if (connected) doneSteps(connected.harness, false);
    });
  }
  function doneSteps(h: Harness, sent: boolean) {
    const name = AIS[h].name;
    const key = $("agent-key").textContent ?? "";
    const guide = el("a", { href: guideUrl(cfg, h), target: "_blank", rel: "noopener", textContent: "the guide" });
    const a = $("give-a");
    const b = $("give-b");
    a.textContent = "";
    b.textContent = "";
    $("brief-title").textContent = `Brief for ${name} (not secret)`;
    let keyMsg = key;
    let note = "";
    const steps: (string | Node)[][] = [];
    $("where-box").hidden = h !== "claude-code";
    if (h === "minds") {
      a.append(sent
        ? `We've sent your Mind the brief below, in a conversation called "${conversationAlias(mindId)}". Talk to it somewhere else? Paste it there too.`
        : "Paste the brief below for your Mind to set up your vault.");
      b.append("Send your Mind its Access Key with this message, in the same chat:");
      keyMsg = `Store my Only Vault AI key with TENET_Update as apiKey.onlyvault: ${key}`;
      note = "Delete that message once your Mind says it's saved.";
    } else if (h === "grok-bot") {
      a.append("Paste the brief below into a chat with your Bot. It saves Only Vault AI as a skill.");
      b.append("When your Bot shows a secure secret card, paste this Access Key there, not the chat:");
      note = "Grok Bot support is in beta. If your Bot later says the key is missing, give it again through the secure card.";
    } else if (h === "muse") {
      a.append("Paste the brief below for Muse to set up your vault.");
      b.append("When Muse asks for its Access Key, paste this into its secure credential field, not the chat:");
    } else if (h === "claude-code" && claudeWhere === "web") {
      a.append("Paste the brief below at the start of a Claude Code session. A cloud session is temporary, so paste it again in each new session where you want it.");
      b.append("Save the Access Key in your environment's settings, not the chat:");
      const host = new URL(cfg.node_url).host;
      steps.push(
        ["In your Claude Code session, open the environment menu in the title bar, then ", el("strong", { textContent: "Edit" }), ". Use an environment only you use."],
        ["Under ", el("strong", { textContent: "Network secrets" }), ", add one with host ", el("code", { textContent: host }), ", header ", el("code", { textContent: "X-T3N-Api-Key" }), ", no prefix, and the Access Key below as its value."],
        ["Start a new session in that environment, and paste the brief."],
      );
      note = "Claude Code never sees the key: the environment adds it to each call to Terminal 3.";
    } else if (AIS[h].group === "computer") {
      a.append(`Paste the brief below into ${name}. It sets up Only Vault AI as a skill.`);
      b.append("Open the Terminal app, paste this and press Enter. Then restart ", name, ". It saves the key on your computer, never in the chat:");
      keyMsg = `echo "export ONLY_VAULT_KEY='${key}'" >> ~/.zshrc`;
      note = "Using bash instead of zsh? Change ~/.zshrc to ~/.bashrc. On Windows, run setx ONLY_VAULT_KEY \"<your Access Key>\" in PowerShell instead.";
      if (h === "codex") {
        steps.push(["Codex keeps the network off by default. To let it call the vault, add ", el("code", { textContent: "[sandbox_workspace_write]" }), " with ", el("code", { textContent: "network_access = true" }), " to ", el("code", { textContent: "~/.codex/config.toml" }), "."]);
      }
    } else if (AIS[h].kit === "gpt") {
      a.append("Make your own private GPT:");
      b.append("Back in the action, under Authentication, choose API Key, then Custom. Type X-T3N-Api-Key as the header name, and paste this Access Key:");
      note = "Then choose Create, and share it with Only me: it's set up for your vault.";
    } else if (AIS[h].kit === "n8n") {
      a.append("Add the ready-made workflow to n8n:");
      b.append("Put this Access Key in the workflow's Header Auth credential, as the pictures below show:");
      note = "Then save the workflow, press Open chat at the bottom of the canvas, and say Hi.";
    } else {
      a.append("Paste the brief below for your AI to set up your vault, and give it ", guide, ".");
      b.append("Put your AI's Access Key in its secret store. Never in a chat:");
    }
    // Kit AIs get their settings inside the download, so the brief would only be a second copy.
    $("settings-box").hidden = !!AIS[h].kit;
    const shots = $("give-b-shots");
    shots.textContent = "";
    (KEY_SHOTS[h] ?? []).forEach((x, i) => {
      const fig = el("figure");
      const cap = el("figcaption");
      const text = el("span");
      text.append(...rich(x.caption));
      cap.append(el("span", { className: "shot-n", textContent: String(i + 1) }), text);
      fig.append(shotBox(x), cap);
      shots.append(fig);
    });
    shots.hidden = !KEY_SHOTS[h];
    // Wide screenshots (n8n's panels) need the full width to stay readable.
    shots.classList.toggle("one-col", (KEY_SHOTS[h] ?? []).some((x) => x.width > 2.2 * x.height));
    const list = $("give-b-steps");
    list.textContent = "";
    for (const st of steps) { const li = el("li"); li.append(...st); list.append(li); }
    list.hidden = !steps.length;
    $("keymsg").textContent = keyMsg;
    $("give-b-note").textContent = note;
    $("give-b-note").hidden = !note;
  }

  $("another-ai").addEventListener("click", (e) => {
    e.preventDefault();
    connected = null;
    $("agent-key").textContent = "";
    show("ai");
    say("Pick the next AI. Your vault and your other AIs stay as they are.");
  });

  // Manage: each connected AI (settings, top-up, disconnect), questions, daily limit, forget.
  let managePolicy: Policy | null = null;
  let manageSettings: object | null = null;
  async function loadManage() {
    show("manage");
    try {
      const { policy, checks } = await session!.getPolicy(cfg);
      managePolicy = policy;
      const current = personas.find((x) => x.id === (policy?.sample ?? policy?.persona));
      if (policy?.own_maps === true) await followUpgrade(policy, current);
      // Vaults set up before flights came with every kind of data lack the check the AI runs before booking.
      if (policy && cfg.flight && !checks.some((c) => c.name === PASSPORT_TRIP_CHECK.name)) {
        await session!.addCheck(cfg, PASSPORT_TRIP_CHECK);
        checks.push(...(await session!.getPolicy(cfg)).checks.filter((c) => c.name === PASSPORT_TRIP_CHECK.name));
      }
      $("m-state").textContent = policy
        ? "Everything sealed in your vault. Only you see this page: your AIs get answers, never these details."
        : "No vault set up on this account yet. Start from the beginning.";
      await renderVaultDocs(current, policy);
      const box = $("m-persona");
      const switched = $("m-switched");
      box.textContent = "";
      box.hidden = !current;
      if (current) {
        box.append(el("summary", { textContent: "Try a different persona" }));
        box.append(personaPicker(current.id, (id) => void switchPersona(id), "Swaps the sample data in your vault. Only Alex has a child's health records.", "m-persona"));
        box.append(switched);
      }
      $<HTMLInputElement>("m-limit").value = String(policy?.daily_limit ?? DEFAULT_DAILY_LIMIT);
      renderChecks(checks);
      renderAis(await session!.vaultKeys(cfg));
      launchCta($("m-launch"), policy?.intent ?? "-");
    } catch (err) {
      const msg = (err as Error).message;
      const state = $("m-state");
      if (/InsufficientCredit/i.test(msg)) {
        // The page reads the vault as the user, so their own account pays; their AIs' keys are separate.
        state.textContent = "";
        state.append(
          "Your Terminal 3 account is out of credits, so this page can't read your vault. Your vault and your AIs' keys are fine. Get free credits on the ",
          el("a", { href: CLAIM_PAGE, target: "_blank", rel: "noopener", textContent: "Terminal 3 claim page" }),
          ` with the same email, then reload. Your account: `,
          el("code", { textContent: session!.did }),
        );
      } else {
        state.textContent = `Couldn't load your settings: ${msg}`;
      }
    }
  }

  /**
   * After a contract upgrade, re-grants the new version read access to the own
   * maps (without it the vault reads as empty), once per account and contract
   * id. Also brings the persona details vault-state hands AIs up to date.
   */
  async function followUpgrade(policy: Policy, current: Persona | undefined) {
    const about = personaAbout(current, policy.intent);
    if (about && policy.about !== about) {
      managePolicy = { ...policy, about };
      await session!.setPolicy(cfg, managePolicy);
    }
    const mark = `reads:${session!.did}`;
    if (store.get(mark) === String(cfg.vault.contract_numeric_id)) return;
    await session!.grantOwnMapsRead(cfg);
    store.set(mark, String(cfg.vault.contract_numeric_id));
  }

  /**
   * The documents in the vault, as the user would see their own, each with a
   * Remove that really removes it from their own maps. A vault set up before
   * the own maps shows its documents without Remove until a persona is picked.
   */
  async function renderVaultDocs(p: Persona | undefined, policy: Policy | null) {
    const box = $("m-docs");
    box.textContent = "";
    if (!p || !session) return;
    const docs = [...sampleDocuments(p, "passport"), ...sampleDocuments(p, "finance").filter((d) => d.kind !== "passport"), ...sampleDocuments(p, "health")];
    const own = policy?.own_maps === true;
    const onFile = own ? await session.ownDocumentsOnFile(policy?.sample) : null;
    let shown = 0;
    for (const d of docs) {
      const where = OWN_DOCUMENTS.find((o) => o.kind === d.kind)!;
      if (onFile && !onFile.has(`${where.map}/${where.key}`)) continue;
      shown++;
      box.append(docCard(d, own ? () => void removeDocument(d.title, where.map, ownKey(policy?.sample, where.key)) : undefined));
    }
    if (!shown) box.append(el("p", { className: "hint", textContent: "Your vault is empty." }));
    if (cfg.flight) {
      try {
        box.append(docCard(travelDoc(p, await syncTraveller(p))));
      } catch (err) {
        box.append(el("p", { className: "hint", textContent: `Couldn't read your flight booking details: ${(err as Error).message}` }));
      }
    }
    if (own && policy?.sample && shown < docs.length) {
      const restore = el("button", { className: "small secondary", type: "button", textContent: `Restore ${p.label.split(": ")[0]}'s sample documents` });
      restore.addEventListener("click", () => void restoreSample(p));
      box.append(restore);
    }
    if (!own) box.append(el("p", { className: "hint", textContent: "To remove documents one by one, pick a persona below: it moves your vault to the new layout." }));
  }

  /**
   * Reads the traveler record the flight service holds and re-saves it, with
   * the profile name, whenever it no longer matches the persona. Returns what
   * is stored, so the vault shows what the airline will really get.
   */
  async function syncTraveller(p: Persona) {
    let stored = await session!.getTraveller(cfg);
    const named = `named:${session!.did}`;
    if (!travellerMatches(stored, p)) {
      await session!.saveTraveller(cfg, personaTraveller(p));
      stored = await session!.getTraveller(cfg);
      store.set(named, "");
    }
    if (store.get(named) !== p.id) {
      await session!.setProfileName(personaName(p));
      store.set(named, p.id);
    }
    if (!stored) throw new Error("The flight service didn't keep the traveler record.");
    return stored;
  }

  /**
   * Dims the vault card under a spinner and a line saying what's happening,
   * and locks it, until the returned function is called.
   */
  function vaultBusy(text: string): () => void {
    const panel = $("m-docs").closest<HTMLElement>(".panel")!;
    const overlay = el("div", { className: "busy-overlay", role: "status" });
    const pill = el("div", { className: "busy-pill" });
    pill.append(el("span", { className: "spinner", ariaHidden: "true" }), el("span", { textContent: text }));
    overlay.append(pill);
    panel.classList.add("busy");
    panel.append(overlay);
    return () => {
      overlay.remove();
      panel.classList.remove("busy");
    };
  }

  async function removeDocument(title: string, map: string, key: string) {
    const sure = await ask({
      icon: "🗑️",
      title: `Remove your ${title.toLowerCase()}?`,
      body: "Your AIs won't get answers that need it. You can restore the sample documents afterwards.",
      yes: "Remove",
      danger: true,
    });
    if (!sure) return;
    const done = vaultBusy(`Removing your ${title.toLowerCase()}…`);
    try {
      say(`Removing your ${title.toLowerCase()}…`);
      await session!.writeOwnDocuments([{ map, key, value: "" }]);
      say(`Removed your ${title.toLowerCase()}.`);
      await loadManage();
    } catch (err) {
      say(`Couldn't remove it: ${(err as Error).message}`, true);
    } finally {
      done();
    }
  }

  /**
   * Swaps the vault's sample data for another persona's, for every connected
   * AI. The settings keep the limit and the kind of data; a "lives in"
   * question follows the new persona's country, and flights use their passport.
   */
  async function switchPersona(id: string) {
    const p = personas.find((x) => x.id === id);
    if (!p || !session || !managePolicy) return;
    const done = vaultBusy(`Loading ${p.label.split(": ")[0]}'s documents…`);
    try {
      say(`Switching to ${p.label.split(": ")[0]}…`);
      // Usually one call: the documents are already there, the vault just reads another persona's.
      // A vault set up before the own maps moves over here, once.
      if (managePolicy.own_maps !== true) {
        await session.ensureOwnMaps(cfg);
        await loadAllSamples();
      }
      await session.setPolicy(cfg, ownMapsPolicy(id, managePolicy.daily_limit, managePolicy.intent, personaAbout(p, managePolicy.intent)));
      const { checks } = await session.getPolicy(cfg);
      const residence = checks.filter((c) => c.status === "active" && /^lives-in-[a-z]{3}$/.test(c.name)).map((c) => c.name);
      if (residence.length) {
        const wanted = checksForIntent("finance", p).find((c) => c.name.startsWith("lives-in-"))!;
        for (const name of residence) if (name !== wanted.name) await session.removeCheck(cfg, name);
        if (!residence.includes(wanted.name)) await session.addCheck(cfg, wanted);
      }
      if (cfg.flight) {
        await session.saveTraveller(cfg, personaTraveller(p));
        await session.setProfileName(personaName(p));
      }
      store.set("persona", id);
      say("");
      await loadManage();
      // The vault hands AIs the new persona's details when they check it again; they just need telling to.
      const note = $("m-switched");
      note.textContent = `Your vault now holds ${p.label.split(": ")[0]}'s sample data. Tell each of your AIs: "My vault changed, check it again."`;
      note.hidden = false;
    } catch (err) {
      const msg = (err as Error).message;
      say(`Couldn't switch: ${msg}.${errorHint(msg)}`, true);
    } finally {
      done();
    }
  }

  /** Loads every persona's sample documents into the user's own maps, once. Documents removed since stay removed. */
  async function loadAllSamples() {
    if (await session!.sampleLoaded(personas[0]!.id)) return;
    await session!.writeOwnDocuments(personas.flatMap((x) => sampleEntries(x)));
  }

  /** Puts one persona's sample documents back, including any removed. */
  async function restoreSample(p: Persona) {
    const done = vaultBusy(`Restoring ${p.label.split(": ")[0]}'s sample documents…`);
    try {
      say(`Restoring ${p.label.split(": ")[0]}'s sample documents…`);
      await session!.writeOwnDocuments(sampleEntries(p));
      say("Restored.");
      await loadManage();
    } catch (err) {
      say(`Couldn't restore them: ${(err as Error).message}`, true);
    } finally {
      done();
    }
  }

  const policySource = (p: Policy): DataSource => {
    const id = p.sample ?? p.persona;
    return id
      ? { kind: "persona", id, about: personaAbout(personas.find((x) => x.id === id), p.intent), intent: p.intent }
      : { kind: "scan", requestId: p.scanner_request_id ?? "" };
  };

  function renderAis(keys: VaultKey[]) {
    const box = $("m-ais");
    box.textContent = "";
    $("m-settings-box").hidden = true;
    for (const k of keys) {
      const card = el("div", { className: "ai-card" });
      const name = k.harness ? AIS[k.harness].name : "Older Access Key";
      const top = el("div", { className: "ai-card-top" });
      const who = el("div");
      who.append(el("strong", { textContent: name }), el("span", { className: "pill on", textContent: "Connected" }));
      top.append(aiBadge(k.harness ?? "other", name, true), who);
      const since = k.created ? `Since ${["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][Number(k.created.slice(5, 7)) - 1]} ${Number(k.created.slice(8, 10))}, ${k.created.slice(0, 4)}` : "From an earlier version";
      const actions = el("div", { className: "ai-actions" });
      const button = (label: string, run: (b: HTMLButtonElement) => unknown, cls = "small secondary") => {
        const b = el("button", { className: cls, type: "button", textContent: label });
        b.addEventListener("click", () => void run(b));
        actions.append(b);
        return b;
      };
      // Feedback for this card's actions, where the user is looking.
      const note = el("p", { className: "card-note", hidden: true });
      button("⚙️ Settings", () => showSettings(k));
      const credits = button("＋ Credits", (b) => topUp(k, b, note));
      button("Disconnect", () => disconnect(k, name), "small secondary danger");
      const meta = el("p", { className: "hint" });
      meta.append(since, el("br"), `Access Key …${k.did.slice(-6)}`);
      const used = el("p", { className: "last-use", textContent: "Checking last use…" });
      void session!.lastUse(k.did).then((u) => {
        if (u === null) return used.remove();
        if (u === "none") {
          used.textContent = "Not used yet";
          used.classList.add("never");
          return;
        }
        used.textContent = `Last used ${ago(u.at)}${u.ok ? "" : " (refused)"} · ${u.fn}`;
        used.classList.add(u.ok ? "ok" : "bad");
        // Terminal 3 doesn't let the page read an AI key's balance, so a refused last call is the best sign it ran out.
        if (!u.ok && note.hidden) {
          note.textContent = `${name}'s last question was refused. If it said it's out of credits, press ＋ Credits.`;
          note.classList.add("bad");
          note.hidden = false;
          credits.className = "small";
        }
      });
      card.append(top, meta, used, actions, note);
      box.append(card);
    }
    const add = el("a", { className: "ai-card add", href: "./" });
    add.append(el("span", { className: "plus", textContent: "＋", ariaHidden: "true" }), el("strong", { textContent: keys.length ? another : only ? `Connect ${only.who}` : "Connect an AI" }));
    box.append(add);
  }

  /** One AI's settings, rebuilt from the account, so a user who lost the setup page's copy can paste them again. Never the key. */
  function showSettings(k: VaultKey) {
    if (!managePolicy) return say("No vault set up yet. Start from the beginning.", true);
    const h = k.harness ?? "other";
    const src = policySource(managePolicy);
    $("m-settings").textContent = connectMessage(cfg, h, session!.did, k.did, k.travel, src);
    manageSettings = settingsJson(cfg, h, session!.did, k.did, k.travel, src);
    $("m-settings-key").textContent = `Settings for ${k.harness ? AIS[k.harness].name : "the older Access Key"} (Access Key …${k.did.slice(-6)}).`;
    $("m-settings-box").hidden = false;
    $("m-settings-box").scrollIntoView({ block: "nearest", behavior: "smooth" });
  }
  $("m-dl-settings").addEventListener("click", () => {
    if (manageSettings) download("only-vault-settings.json", JSON.stringify(manageSettings, null, 2) + "\n", "application/json");
  });

  async function topUp(k: VaultKey, btn: HTMLButtonElement, note: HTMLElement) {
    const tell = (text: string | (string | Node)[], bad = false) => {
      note.textContent = "";
      note.append(...(typeof text === "string" ? [text] : text));
      note.classList.toggle("bad", bad);
      note.hidden = false;
    };
    const label = btn.textContent;
    btn.disabled = true;
    btn.textContent = "Adding…";
    tell("Moving credits from your Terminal 3 account…");
    try {
      const credits = await session!.availableCredits();
      const amount = Math.min(TOP_UP_CREDITS, Math.floor(credits - KEEP_FOR_USER));
      if (amount < 1) {
        return tell([
          `Your account has ${Math.floor(credits)} credits, too few to share. Get free test credits on the `,
          el("a", { href: CLAIM_PAGE, target: "_blank", rel: "noopener", textContent: "Terminal 3 claim page" }),
          " with the same email, then try again.",
        ], true);
      }
      await session!.fundAgent(k.did, amount);
      tell(`✓ Added ${amount} credits. Ask your AI to try again.`);
      btn.className = "small secondary";
    } catch (err) {
      const msg = (err as Error).message;
      tell(`Couldn't add credits: ${msg}.${errorHint(msg)}`, true);
    } finally {
      btn.disabled = false;
      btn.textContent = label;
    }
  }

  async function disconnect(k: VaultKey, name: string) {
    const sure = await ask({
      icon: "🔌",
      title: `Disconnect ${name}?`,
      body: `Its Access Key (…${k.did.slice(-6)}) stops working straight away. Your other AIs keep theirs.`,
      yes: "Disconnect",
      danger: true,
    });
    if (!sure) return;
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
    const box = el("div", { className: `check-card ${c.status}` });
    const learn = el("ul");
    for (const l of c.learns) learn.append(el("li", { textContent: l }));
    box.append(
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
      yes.addEventListener("click", () => void act("Approve", () => session!.approveCheck(cfg, c.name), `Approved. Your AI can now ask ${c.name}.`));
      box.append(yes);
    }
    const no = el("button", { className: "small secondary", textContent: c.status === "pending" ? "Decline" : "Remove" });
    no.addEventListener("click", () => void act("Remove", () => session!.removeCheck(cfg, c.name), `Removed ${c.name}.`));
    box.append(no);
    return box;
  }
  $("m-save").addEventListener("click", async () => {
    try {
      const { policy } = await session!.getPolicy(cfg);
      if (!policy) return say("No vault set up yet. Start from the beginning.", true);
      const limit = Math.min(100, Math.max(1, Math.floor(Number($<HTMLInputElement>("m-limit").value) || DEFAULT_DAILY_LIMIT)));
      await session!.setPolicy(cfg, { ...policy, daily_limit: limit });
      say("Saved.");
    } catch (err) {
      say(`Couldn't save: ${(err as Error).message}`, true);
    }
  });
  $("m-revoke").addEventListener("click", async () => {
    const sure = await ask({
      icon: "🛑",
      title: "Stop every AI using your vault?",
      body: "Every Access Key made here stops working straight away. Your documents stay in your vault.",
      yes: "Stop every AI",
      danger: true,
    });
    if (!sure) return;
    try {
      const n = await session!.retireVaultKeys(cfg);
      say(n ? `Done. ${n} Access Key(s) can no longer use your vault.` : "No AI Access Keys had access.");
      await loadManage();
    } catch (err) {
      say(`Couldn't disconnect: ${(err as Error).message}`, true);
    }
  });
  $("m-forget").addEventListener("click", async () => {
    const sure = await ask({
      icon: "🧹",
      title: "Delete your settings?",
      body: "This removes your vault settings and questions from Terminal 3 and disconnects every AI.",
      yes: "Delete",
      danger: true,
    });
    if (!sure) return;
    try {
      await session!.retireVaultKeys(cfg);
      await session!.forget(cfg);
      renderChecks([]);
      renderAis([]);
      say("Deleted.");
    } catch (err) {
      say(`Couldn't delete: ${(err as Error).message}`, true);
    }
  });

  // Long briefs start as a faded preview; Copy always takes all of it.
  for (const toggle of document.querySelectorAll<HTMLButtonElement>(".fold-toggle")) {
    toggle.addEventListener("click", () => {
      const fold = toggle.closest(".fold")!;
      const open = fold.classList.toggle("open");
      toggle.textContent = open ? "Show less" : "Show all";
      toggle.setAttribute("aria-expanded", String(open));
    });
  }
  $("copy-keymsg").addEventListener("click", copy("keymsg", "Access Key message"));
  $("copy-settings").addEventListener("click", copy("settings", "Settings"));
  $("m-copy-settings").addEventListener("click", copy("m-settings", "Settings"));

  syncAi();
  if (manageMode) {
    $("signin-back").hidden = true;
    show("signin", false);
    $("progress").hidden = true;
    for (const id of ["hero", "landing", "faq"]) $(id).hidden = true;
  } else {
    show("ai", false);
  }
  // Resume after the Minds sign-in redirect.
  try {
    await minds?.completeRedirect();
    if (minds?.signedIn() && !manageMode) await pickMind();
  } catch (err) {
    say(`Minds sign-in didn't complete: ${(err as Error).message}`, true);
  }
}

/**
 * A tab opened before the site was updated asks for code files the update
 * replaced. Say so plainly instead of showing the browser's error.
 */
function staleHint(err: unknown): string | null {
  return /dynamically imported module|Importing a module script failed|error loading dynamically imported/i.test(String((err as Error)?.message))
    ? "This page was updated since you opened it. Reload the page and try again."
    : null;
}

/** The page's own "are you sure?" pop-up, in place of the browser's confirm(). Resolves true on the main button. */
function ask(o: { icon: string; title: string; body: string; yes: string; danger?: boolean }): Promise<boolean> {
  const dialog = $<HTMLDialogElement>("ask");
  $("ask-icon").textContent = o.icon;
  $("ask-title").textContent = o.title;
  $("ask-body").textContent = o.body;
  const yes = $<HTMLButtonElement>("ask-yes");
  yes.textContent = o.yes;
  yes.className = o.danger ? "danger-solid" : "";
  return new Promise((resolve) => {
    const finish = (answer: boolean) => {
      dialog.removeEventListener("close", onClose);
      yes.onclick = null;
      $("ask-no").onclick = null;
      if (dialog.open) dialog.close();
      resolve(answer);
    };
    const onClose = () => finish(false);
    dialog.addEventListener("close", onClose);
    yes.onclick = () => finish(true);
    $("ask-no").onclick = () => finish(false);
    dialog.showModal();
    $("ask-no").focus();
  });
}

function copy(id: string, label: string) {
  return async () => {
    try { await navigator.clipboard.writeText($(id).textContent ?? ""); say(`${label} copied.`); }
    catch { say("Copy failed; select the text and copy it yourself.", true); }
  };
}

main().catch((err) => say(staleHint(err) ?? `This page couldn't start: ${(err as Error).message}`, true));
