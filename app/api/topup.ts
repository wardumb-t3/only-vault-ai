import { bearer, errorResponse, topUp } from "../server/faucet.ts";
import { clientIp, liveDeps } from "../server/deps.ts";

/** POST { harness, userDid, agentDid, mindId? }, with the Minds bearer when signed in with Minds → { credits }. */
export async function POST(request: Request): Promise<Response> {
  try {
    const caller = { accessToken: bearer(request.headers.get("authorization")), ip: clientIp(request) };
    const out = await topUp(liveDeps(), caller, await request.json().catch(() => null));
    return Response.json(out, { headers: { "cache-control": "no-store" } });
  } catch (err) {
    const { status, body } = errorResponse(err);
    console.error(`topup: ${status} ${body.error}`);
    return Response.json(body, { status, headers: { "cache-control": "no-store" } });
  }
}
