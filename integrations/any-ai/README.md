# Only Vault AI with any AI

If your AI can make an HTTPS request, it can use Only Vault AI. That covers function calling, connectors, MCP tools, `HTTP_Execute` or plain code.

1. Open the setup page, choose **Another AI**, pick a sample persona, sign in, and keep the recommended checks.
2. Give your AI the settings and [guide.md](guide.md), served at `/guides/any-ai.md`: the API, the rules and every call.
3. Put the key in your AI's secret store. It's used only as the `X-T3N-Api-Key` header to the Terminal 3 node.
