# Only Vault AI

**Secured by Terminal 3.** *Use your favourite AI with your private data. It can't leak what it can't see.*

Your AI needs to know things about you to act for you: your age, your nationality, whether you need a visa, where you live, whether you earn enough for a loan. But anything you paste into a chat can be stored, logged, or passed on to parties you'll never know about.

Only Vault AI keeps your data sealed in your own Terminal 3 vault, inside a hardware enclave. Your AI only ever gets answers to questions you've approved, like "yes, over 18", or results, like a booking reference. It never sees or touches the data itself, so it can't read it, keep it or leak it.

It works with **Minds**, **Muse**, **Grok Bot** (beta), **ChatGPT** (as your own GPT), **n8n**, or agents on your computer (**OpenClaw**, **Hermes Agent**, **Claude Code**). Connect as many as you like: each gets its own key.

> **Testnet preview.** Test with sample data only. Keen to bring this to production? Email devrel@terminal3.io. Try it at [onlyvault.72-60-43-195.sslip.io](https://onlyvault.72-60-43-195.sslip.io/).

## What your AI can do with it

| You say | Your AI | What it sees |
|---|---|---|
| "Book me a flight to Tokyo. Do I need a visa?" | Looks up Japan's visa-free list and asks the vault whether your nationality is on it, then searches flights | One yes or no, then offers |
| "Find me the credit cards I'm eligible for." | Asks the vault each card's rules: age, where you live, yearly income | A yes or no per rule; income only to the nearest 10,000 |
| "Which mortgage providers would lend to me, and how much?" | The same per lender, then the lender's rule (say 4.5 times income) on the income band | Yes or no per rule, so a range, not a figure |
| "Remind me when my kid's next vaccination is due." | Checks weekly with the national schedule: "is anything due in the next 14 days?" | Yes or no each week, never the date |
| "We're going to Ghana. Are our vaccinations up to date?" | Names the vaccines Ghana requires | Which of those are missing, and nothing else |
| "Am I old enough for this 18+ service?" | Runs your `over-18` check | `holds: true` |
| "This launch is 18+, no US persons. Am I eligible?" | Has no check for that, so it **proposes one**. You approve it on your own device; then it runs it | One yes or no |
| "Bet $50 on this Polymarket market" | **Checks first** against the market's rules, and acts only on a yes | One yes or no |
| "Book me Singapore to Tokyo on the 30th" | Searches, holds the flight; your passport goes from the enclave straight to the airline | Offers, a booking reference, a pay link |
| "What's my date of birth?" | Says it can't read your details, and offers a check instead | Nothing |

**Ask for the checks you need.** Tell your AI what a service requires, and it proposes a matching check. You approve it, and from then on your AI can run it. Whatever you ask for, the vault's rules hold:
- every answer is one yes or no;
- nothing runs until you approve it;
- the vault refuses any combination of checks that would add up to revealing your actual data.

## How it works

1. **Set up once** (about 3 minutes) on the setup page, in four steps:
   1. choose your AI;
   2. choose what you'd keep in your vault: ID and passport, bills and bank statements, or health and family. On testnet it's filled with sample data;
   3. sign in to your Terminal 3 account (on testnet, the free sandbox account from the [claim page](https://www.terminal3.io/claim-page), which comes with test credits);
   4. give your AI its pass. The questions it may ask are set up for you.
2. **Your AI gets its own key, funded from your Terminal 3 account.** One account can fund keys for all your AIs (Minds, Muse, others), and you top each one up or revoke it on the manage page. A key can only run checks you approved, propose new ones for you to approve, and hold flights you still have to pay for.
3. **Your AI calls the vault** over HTTPS (`POST /api/invoke` on the Terminal 3 node). The [`only-vault-ai` contract](contract/) runs inside the enclave and returns only yes/no answers or results.

| Who | Sees | Never sees |
|---|---|---|
| Your AI, and the company behind it | Yes/no answers, check names, booking references | Your passport number, date of birth, nationality, expiry |
| Terminal 3 staff and node operators | Which check ran, when, credits used | What's in your vault: it's sealed in the enclave |
| The airline, only when you approve a flight hold | The passport details the booking needs | |
| You | Everything, on your own device | |

**The limits that protect you are enforced in the contract, not by your AI's good behaviour:**
- Checks are fixed once approved.
- Across all your checks, at most 3 different ages, 3 country lists, 3 passport-validity dates or periods, and 3 income thresholds.
- Values your AI gives when it asks are limited too: 3 dates, 5 country lists (each at least 10 countries) and 5 income amounts per check per month.
- Income is only ever compared to the nearest 10,000.
- At most 10 approved checks, and a daily cap on questions.
- Answers always say where they came from: `document_scan` or `sample_persona`. They come from a scanned passport, not a KYC provider.

## Connect your AI

| AI | How | Guide |
|---|---|---|
| **Minds** | A skill using `HTTP_Execute`; the key in the Mind's secure store | [integrations/minds](integrations/minds/) |
| **Muse** | A custom connector; the key in Muse's secure credential field | [integrations/muse](integrations/muse/) |
| **Grok Bot** (beta) | A skill; the key in Grok Bot's secure secret card, called from the Bot's command line | [integrations/grok-bot](integrations/grok-bot/) |
| **ChatGPT** | Your own private GPT with one action; the key as the action's API key. The page gives you its instructions and action schema | [integrations/chatgpt](integrations/chatgpt/guide.md) |
| **n8n** | A ready-made AI Agent workflow; the key in an n8n Header Auth credential. The page gives you the workflow with your settings filled in | [integrations/n8n](integrations/n8n/guide.md) |
| **OpenClaw, Hermes Agent, Claude Code** | A skill folder (`SKILL.md` and a call script); the key in an environment variable. The page gives you the folder as a zip | [integrations/local-agent](integrations/local-agent/guide.md) |

The setup page also lists AIs that can't hold a private key yet (Zapier, the Claude app, Gemini, Perplexity, Grok). Picking one is counted, so we know what to build next.

**Links with a source:** add `?ai=n8n` to the setup page's address to preselect an AI, and `?from=<tag>` (letters, digits, `-`, `_`) to see which post or listing brought people. The page counts how many visitors reach each step per AI and per tag, per day, and nothing else: no names, emails, IP addresses or cookies.

## Repository

| Folder | What |
|---|---|
| [contract/](contract/) | The `only-vault-ai` Terminal 3 tenant contract (Rust → WASM): named checks, proposals, approvals and the limits. `cargo test` covers the limits and that no output ever carries a passport value |
| [app/](app/) | The setup page, the per-AI downloads (built in the browser, never holding the key), and a small server for running it on a VPS ([deploy guide](app/deploy/README.md)) or Vercel. The server holds no secrets |
| [setup/](setup/) | One-time operator script: registers the contract (a build is committed, with its sha256) and seals the sample personas |
| [integrations/](integrations/) | Guides for Minds, Muse, Grok Bot, ChatGPT, n8n, agents on your computer, and any AI |
| [docs/](docs/) | The connectors design (sending data to a service from the enclave) and a skill for writing new Terminal 3 contracts |

Flight booking reuses the [safe-flight-booking-muse](https://github.com/wardumb-t3/safe-flight-booking-muse) contract and pay server.

New to Terminal 3 contracts? Start with [agent-vault-starter](https://github.com/Terminal-3/agent-vault-starter), the tutorial contract that teaches the same yes/no idea. Only Vault AI is what you get when you put it in front of real AIs.

## Test

```bash
cd contract && cargo test --target x86_64-unknown-linux-gnu && cargo build --release
```

```bash
cd app && npm install && npm test && npm run build
```

```bash
cd setup && npm install && npm run check
```

## Honest limits

- **Every yes/no answer reveals a little.** That's why you approve each check, and why the contract limits what checks can add up to.
- **Flights send your passport to the airline** you approve, from the enclave, never through your AI.
- **On Minds today, the Mind holds the key** (in TENET) to make its calls. The key can only do what's described above and is revocable. On Muse, the key sits in Muse's credential field instead.
- **Other services don't see your checks.** When your AI checks before acting, that's a guardrail for you, not proof for the service.
- **Wherever an AI keeps the key, its company can read it.** ChatGPT's action settings, n8n credentials, an agent's environment: the key can only do what's described above, and you can revoke it on the manage page.
- **Testnet only.** Data can be reset, and credits are free sandbox credits. After its first answer, your AI offers to put your account on the priority list for the launch on real data; that list is kept in the contract, and only the operator can read it.

## Roadmap

- **Reminders from the vault itself:** today the AI runs the weekly "anything due soon?" check. If Terminal 3 adds scheduled contract runs, the vault could send the reminder with no AI involved.

- **Connectors:** your AI asks the vault to send your details straight to a service you approve, for example registering for an event. The service's reply is filtered, and any of your own values echoed back are blanked out. See [docs/connectors-spec.md](docs/connectors-spec.md).
- **Keys with guardrails:** your exchange or Stripe key in the vault, with rules your AI can't break (trades only, never withdraw; refunds capped).
- **Hand-off page:** for websites with no API, you finish the form in your own browser, filled from the vault.
- **Browser extension:** for AIs that use your own browser, placeholders swapped for real values at the moment of sending.
- **Needs Terminal 3 platform support:** signed proofs a service can verify itself; storing photos and documents.

## Licence

MIT. See [LICENSE](LICENSE).
