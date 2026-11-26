import { bearer, errorResponse, issueAgent } from "../server/faucet.ts";
import { clientIp, liveDeps } from "../server/deps.ts";

/** POST { harness, userDid, mindId? }, with the Minds bearer when signed in with Minds → { agentDid, apiKey, credits }. */
export async function POST(request: Request): Promise<Response> {
  try {
    const caller = { accessToken: bearer(request.headers.get("authorization")), ip: clientIp(request) };
    const out = await issueAgent(liveDeps(), caller, await request.json().catch(() => null));
    return Response.json(out, { headers: { "cache-control": "no-store" } });
  } catch (err) {
    const { status, body } = errorResponse(err);
    console.error(`agent: ${status} ${body.error}`);
    return Response.json(body, { status, headers: { "cache-control": "no-store" } });
  }
}
