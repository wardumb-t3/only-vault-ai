# Recipes: user-approved outbound requests (spec, not built)

**Status:** design only. Don't build it before a security review. This is the riskiest piece of the integration.

## Problem
Users want their AI to fill forms with their details, such as a signup, a waitlist or a booking with a provider Terminal 3 has no contract for. Writing a contract per provider doesn't scale. A general "send my data anywhere" function would be an exfiltration tool.

## Proposal
A **recipe** is a stored, user-approved outbound request. A Mind drafts it. The user approves it on the setup page's manage screen, from their own device. The contract then runs it inside the enclave.

```json
{
  "name": "join-acme-waitlist",
  "host": "api.acme.example",
  "method": "POST",
  "path": "/v1/waitlist",
  "body_template": { "first_name": "{{profile.first_name}}", "email": "{{profile.verified_contacts.email.value}}", "source": "only-vault-ai" },
  "return_fields": ["status", "position"],
  "max_runs": 1
}
```

- **New functions on a recipes contract.**
  - `propose-recipe` (agent): stores the recipe as *pending*.
  - `approve-recipe` / `delete-recipe` (self-only): the user approves or removes it.
  - `run-recipe` (agent): runs an approved recipe only.
- **Placeholders only.** String values in `body_template` may contain only `{{profile.*}}` markers and literal text. They can't hold vault values the contract reads itself, so the contract never holds the plaintext.
- **One host per recipe.** The user's delegation grant must list it in `allowed_hosts`. The contract checks the host too, so a grant for one recipe's host doesn't enable another's.
- **The response is filtered** to `return_fields` before it reaches the Mind. Each field is a top-level key, and a returned value is capped at 200 characters.
- **Echoes are blanked.** The contract knows the user's values, so any reply field that contains one of them is blanked before the AI sees it, even if the service echoes the request back.
- **Runs are counted.** `max_runs` defaults to 1, and the counter is per user per recipe.

## Threats the review must cover
1. **Echo hosts.** A host that reflects the request body would return the user's details through `return_fields`. Mitigations:
   - The user sees the host and the fields at approval.
   - The contract refuses any returned value that equals a placeholder's resolved value. That needs a host-side comparison, because the contract never sees the value. This is **an open question for the Trinity team**.
2. **Approval fatigue.** The approval screen must show, in plain words, exactly which details go where. Recipes can't be approved from chat.
3. **Prompt injection into the Mind.** A web page tells the Mind to propose a recipe to an attacker's host. The user's approval on their own device is the control, so the approval screen must show the host prominently.
4. **Changing the host after approval.** A recipe is immutable once approved; editing creates a new pending recipe.

## Open questions
- Does `http-with-placeholders` allow tenant contracts to reach hosts chosen at runtime, within the user's `allowed_hosts`? Or is the host list fixed per contract (the WIT error text mentions a contract-level `http_allow_list`)?
- Which `{{profile.*}}` fields can tenant contracts use today (the `placeholder_allowlist.profile` set)?
