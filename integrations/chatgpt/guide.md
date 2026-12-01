# Only Vault AI for ChatGPT

Make your own private GPT that gets yes/no answers about your private data (age, nationality, passport validity) without ChatGPT ever seeing the data. It's sealed in your own Terminal 3 vault, inside a hardware enclave.

You need a ChatGPT plan that can create GPTs.

## 1. Get the GPT kit and key

On the setup page, choose **ChatGPT** and finish the steps. Step 5 gives you:
- **only-vault-gpt-instructions.txt**: the GPT's instructions, with your settings filled in;
- **only-vault-gpt-action.json**: the action that calls your vault;
- **the key**, shown once. Copy it with the **Copy key** button.

## 2. Create the GPT

1. In ChatGPT, open **GPTs → Create**, then the **Configure** tab.
2. **Name:** Only Vault AI. **Instructions:** paste all of `only-vault-gpt-instructions.txt`.
3. **Actions → Create new action.**
   - **Authentication:** API Key, **Auth Type:** Custom, **Custom Header Name:** `X-T3N-Api-Key`. Paste your key exactly as copied (about 73 characters, one dot, no spaces).
   - **Schema:** paste all of `only-vault-gpt-action.json`.
   - **Privacy policy:** the setup page's address followed by `privacy.html`.
4. **Create**, and share it with **Only me**. It's set up for your vault, so don't share it.

## 3. Try it

Ask your GPT: **"Am I over 18?"** It calls your vault and answers yes or no. The first time, ChatGPT asks whether to allow the call to the Terminal 3 node.

## What the key can do

Only run the checks you approved, suggest new ones for you to approve, and, if you turned flights on, hold flights you still have to pay for. Approve suggested checks, top the key up or disconnect it at the manage page (in the instructions).

## Honest limits

- OpenAI stores the key in the GPT's action settings, as it does for any GPT action. The key can only do what's listed above, and you can revoke it at any time.
- ChatGPT sees yes/no answers and check names, never your data.
- Testnet: use a sample persona, not your real passport.
