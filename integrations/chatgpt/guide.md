# Only Vault AI for ChatGPT

Make your own private GPT that gets yes/no answers about your private data (age, nationality, passport validity) without ChatGPT ever seeing the data. It's sealed in your own Terminal 3 vault, inside a hardware enclave.

You need a ChatGPT plan that can create GPTs.

## 1. Make the GPT

On the setup page, choose **ChatGPT** and finish the steps. The last step walks you through it:

1. Open ChatGPT's GPT builder (**GPTs → Create**), then the **Configure** tab.
2. Name it **Only Vault AI**. Press **Copy instructions** on the setup page and paste them into **Instructions**.
3. At the bottom, choose **Create new action**. Press **Copy schema** and paste it into **Schema**.
4. Under **Authentication**, choose **API Key**, then **Custom**. Type `X-T3N-Api-Key` as the header name, and paste your Access Key (shown once on the setup page).
5. Choose **Create**, and share it with **Only me**. It's set up for your vault, so don't share it.

## 3. Try it

Ask your GPT: **"Am I over 18?"** It calls your vault and answers yes or no. The first time, ChatGPT asks whether to allow the call to the Terminal 3 node.

## What the key can do

Only run the checks you approved, suggest new ones for you to approve, and, if you turned flights on, hold flights you still have to pay for. Approve suggested checks, top the key up or disconnect it at the manage page (in the instructions).

## Honest limits

- OpenAI stores the key in the GPT's action settings, as it does for any GPT action. The key can only do what's listed above, and you can revoke it at any time.
- ChatGPT sees yes/no answers and check names, never your data.
- Testnet: use a sample persona, not your real passport.
