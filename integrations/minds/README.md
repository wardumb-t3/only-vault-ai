# Only Vault AI on Minds

A Mind uses Only Vault AI as a **skill**. No app is needed: every call is one `HTTP_Execute` request, and the key lives in the Mind's secure store (TENET).

## For a Minds user
1. Open the setup page, choose **Minds**, pick a sample persona, sign in with your email, and keep the recommended checks.
2. Send your Mind the settings the page shows. If you signed in with Minds, the page sends them for you.
3. If your Mind doesn't have the skill yet, the settings ask it to build it from [skill.md](skill.md), served by the setup page at `/guides/minds-skill.md`.
4. Give your Mind the key in the same chat, then delete that message: *"Store my Only Vault AI key with TENET_Update as apiKey.onlyvault: t3n_key_…"*
5. Ask: *"Use Only Vault AI: am I over 18?"*

## For a builder
- [skill.md](skill.md): the skill, word for word. It's the shared guide plus the Minds key rules.
- [evals.md](evals.md): test prompts, including refusals, to run before a demo.
- [builder-skill.md](builder-skill.md): a skill that drafts a Minds app for any Terminal 3 contract.

**About the key:** in the skill route, the Mind stores the key in TENET and puts it into each request, so the Mind holds it. That's why the key is limited: it can only run checks the user approved and hold flights they still pay for, and it's revocable. When Minds lets us publish an app, the key moves to My Connections, where the platform holds it instead.
