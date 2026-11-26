// Sign in with Minds (OAuth 2.1 + PKCE, in the browser) and the few Builder API
// calls this page makes as the user: list their Minds, equip the Only Vault AI
// app and skill once published, and send the Mind its non-secret settings.
import { MindsOAuth, MindsScope } from "@animocabrands/minds-connect";
import { conversationAlias, type AppConfig } from "./flow.ts";

export const SCOPES = [
  MindsScope.MindsList,
  MindsScope.MindsAppsEquip,
  MindsScope.MindsSkillsEquip,
  MindsScope.ConversationsCreate,
  MindsScope.MessagingSend,
];

export interface MindChoice {
  mindId: string;
  name: string;
}

export class Minds {
  private readonly oauth: MindsOAuth;

  constructor(cfg: AppConfig) {
    this.oauth = new MindsOAuth({
      clientId: cfg.minds.oauth_client_id,
      redirectUri: new URL("/", location.href).href,
      scopes: SCOPES,
    });
  }

  /** Completes a sign-in redirect if this page load is one. Returns the state passed to `signIn`. */
  async completeRedirect(): Promise<Record<string, unknown> | null> {
    const q = new URLSearchParams(location.search);
    if (!q.has("code") && !q.has("error")) return null;
    const { state } = await this.oauth.handleRedirect(location.search);
    history.replaceState(null, "", location.pathname);
    return typeof state === "object" && state ? state : {};
  }

  signedIn(): boolean {
    return this.oauth.hasScopes(SCOPES);
  }

  /** Leaves the page for the Minds consent screen; `state` comes back on return. */
  signIn(state: Record<string, unknown>): Promise<void> {
    return this.oauth.signIn({ state });
  }

  signOut(): Promise<void> {
    return this.oauth.signOut();
  }

  /** The bearer the faucet checks to see which Minds account is asking. */
  async accessToken(): Promise<string> {
    const t = await this.oauth.getAccessToken();
    if (!t) throw new Error("Your Minds sign-in expired. Sign in with Minds again.");
    return t;
  }

  async listMinds(): Promise<MindChoice[]> {
    // With an OAuth token the client lists /v1/users/<token sub>/minds itself. Passing
    // humanId would send it to the Builder-key route instead, which Minds refuses.
    const minds = await this.oauth.client.listMinds();
    return minds.map((m) => ({ mindId: m.mindId, name: m.name ?? m.mindId }));
  }

  /** Equips whichever of the app and skill are published. Returns what was equipped. */
  async equip(cfg: AppConfig, mindId: string): Promise<string[]> {
    const done: string[] = [];
    if (cfg.minds.app_id) {
      await this.oauth.client.equipApps(mindId, { ids: [cfg.minds.app_id] });
      done.push("app");
    }
    if (cfg.minds.skill_id) {
      await this.oauth.client.equipSkills(mindId, { ids: [cfg.minds.skill_id] });
      done.push("skill");
    }
    return done;
  }

  /** Sends the Mind a message as the user, in a stable thread for this integration. */
  async tell(mindId: string, text: string): Promise<void> {
    const alias = conversationAlias(mindId);
    await this.oauth.client.ensureConversation(alias, mindId);
    await this.oauth.client.sendMessage({ alias, messageText: text });
  }
}
