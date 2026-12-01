# Only Vault AI for n8n

Give an n8n AI Agent yes/no answers about your private data (age, nationality, passport validity) without the workflow, the model or n8n ever seeing the data. It's sealed in your own Terminal 3 vault, inside a hardware enclave.

## 1. Get your workflow and key

On the setup page, choose **n8n** and finish the steps. Step 5 gives you:
- **only-vault-ai-n8n.json**: the workflow, with your settings filled in;
- **the key**, shown once. Copy it with the **Copy key** button.

## 2. Import the workflow

In n8n, open a new workflow, then **⋯ → Import from File** and pick `only-vault-ai-n8n.json`. You get a chat trigger, an AI Agent with memory and a chat model, and one tool per vault function.

## 3. Add the key as a credential

1. **Credentials → Create credential → Header Auth.**
2. **Name:** `X-T3N-Api-Key`. **Value:** your key, exactly as copied (about 73 characters, one dot, no spaces).
3. Save it as "Only Vault AI key".
4. Open each tool node (Vault state, Run check, …) and pick that credential.

The key is only ever sent as that header to the Terminal 3 node. It isn't in the workflow file, so you can share the workflow.

## 4. Add a chat model

Pick your OpenAI credential on **OpenAI Chat Model**, or swap in any chat model n8n supports.

## 5. Try it

Open the chat and ask: **"Am I over 18?"** The agent calls Vault state, runs your `over-18` check and answers yes or no.

To use it inside another workflow, keep the AI Agent and its tools and replace the chat trigger with your own.

## What the key can do

Only run the checks you approved, suggest new ones for you to approve, and, if you turned flights on, hold flights you still have to pay for. Approve suggested checks, top the key up or disconnect it at the manage page (`manage_url` in your settings).

## Honest limits

- The chat model sees yes/no answers and check names, never your data.
- A check is your own guardrail. The service you act on doesn't see it.
- Testnet: use a sample persona, not your real passport.
