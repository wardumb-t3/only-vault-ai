//! Only Vault AI, secured by Terminal 3: a personal data vault any AI can use
//! without seeing the data. It can't leak what it can't see.
//!
//! The user scans their passport with the Private Doc Scanner, which seals it
//! in their own tenant (`z:<user>:intake`), and lets this contract read that
//! map with a cross-tenant `extraReadGrants` entry. On testnet they may pick a
//! synthetic sample persona instead, which the operator wrote to `personas`. Questions are named checks
//! (see `claims`): data in a fixed format that this contract evaluates. An
//! agent may propose a check; only the user approves it; then the agent runs it
//! by name and gets one boolean. The contract imports no http interface, so
//! nothing it reads can leave the enclave through it.
//!
//! Maps in the hosting tenant (create before first use, readable and writable
//! by this contract): `policies` and `checks` (one record per user), `usage`
//! (daily run counts, and dates asked of date-taking checks) and `personas`.
#![warn(clippy::style, missing_debug_implementations)]
#![cfg_attr(not(target_arch = "wasm32"), allow(dead_code))]

extern crate alloc;

/// Sample personas, and the Only Vault AI name. MINOR while 0.x; MAJOR on a breaking change after 1.0.
pub const CONTRACT_VERSION: &str = "0.3.0";

wit_bindgen::generate!({
    world: "only-vault-ai",
    path: "wit",
    additional_derives: [
        serde::Deserialize,
        serde::Serialize,
    ],
    generate_all,
});

pub mod claims;
mod countries;

struct Component;

#[cfg(target_arch = "wasm32")]
mod vault {
    use alloc::format;
    use alloc::string::{String, ToString};
    use alloc::vec::Vec;

    use crate::claims::{self, CheckSet, Policy, Status};
    use crate::host::interfaces::{kv_store, logging};
    use crate::host::tenant::tenant_context;

    fn to_json(v: &serde_json::Value) -> Result<Vec<u8>, String> {
        serde_json::to_vec(v).map_err(|e| e.to_string())
    }

    fn map(tail: &str) -> String {
        format!("z:{}:{tail}", hex::encode(tenant_context::tenant_did()))
    }

    /// The user the call is for: the member on a delegated call, the caller otherwise.
    fn subject_hex(op: &str) -> Result<String, String> {
        let user = tenant_context::calling_user_did()
            .ok_or_else(|| format!("{op}: no calling user; call through an authenticated T3N session"))?;
        Ok(hex::encode(user))
    }

    /// Like `subject_hex`, but refused on a delegated call: only the user
    /// changes their own settings and checks.
    fn self_hex(op: &str) -> Result<String, String> {
        let user = subject_hex(op)?;
        if tenant_context::is_delegated() {
            return Err(format!("{op}: only the user can do this for themselves; an agent cannot"));
        }
        Ok(user)
    }

    /// Like `subject_hex`, but only on a delegated call: proposals come from agents.
    fn agent_subject_hex(op: &str) -> Result<String, String> {
        let user = subject_hex(op)?;
        if !tenant_context::is_delegated() {
            return Err(format!("{op}: for agents; add your own checks with add-check"));
        }
        Ok(user)
    }

    fn today() -> claims::Date {
        claims::today(tenant_context::cluster_timestamp_secs())
    }

    fn read<T: serde::de::DeserializeOwned>(tail: &str, key: &str, what: &str) -> Result<Option<T>, String> {
        match kv_store::get(&map(tail), key.as_bytes())? {
            Some(bytes) => serde_json::from_slice(&bytes)
                .map(Some)
                .map_err(|_| format!("stored {what} could not be read; the user saves it again")),
            None => Ok(None),
        }
    }

    fn write<T: serde::Serialize>(tail: &str, key: &str, v: &T) -> Result<(), String> {
        let bytes = serde_json::to_vec(v).map_err(|e| e.to_string())?;
        kv_store::put(&map(tail), key.as_bytes(), &bytes)
    }

    fn load_checks(user: &str) -> Result<CheckSet, String> {
        Ok(read(claims::CHECKS_MAP_TAIL, user, "checks")?.unwrap_or_default())
    }

    fn used_today(user: &str) -> Result<u32, String> {
        Ok(read::<u32>(claims::USAGE_MAP_TAIL, &claims::usage_key(user, today()), "usage counter")?.unwrap_or(0))
    }

    /// The user's passport: their own scan from their intake map, or the
    /// sample persona they picked. `None` when there is no scan, the read is
    /// not granted, the scan is not theirs, or the persona doesn't exist.
    fn scanned(user: &str, policy: &Policy) -> Result<Option<claims::ScannedPassport>, String> {
        if let Some(name) = &policy.persona {
            return Ok(kv_store::get(&map(claims::PERSONAS_MAP_TAIL), name.as_bytes())?
                .and_then(|record| claims::passport_from_persona(&record)));
        }
        let Some(request_id) = &policy.scanner_request_id else { return Ok(None) };
        let vault = format!("z:{user}:{}", claims::SCANNER_INTAKE_MAP_TAIL);
        let key = claims::intake_key(request_id);
        match kv_store::get(&vault, key.as_bytes()) {
            Ok(Some(record)) => Ok(claims::passport_from_scan(&record, user)),
            Ok(None) => Ok(None),
            Err(e) => {
                // A missing read grant is the usual cause; the user re-runs setup.
                logging::info(&format!("vault read refused: {e}"))?;
                Ok(None)
            }
        }
    }

    #[derive(serde::Deserialize)]
    #[serde(deny_unknown_fields)]
    struct ByName {
        name: String,
    }

    fn by_name(input: &[u8], op: &str) -> Result<String, String> {
        serde_json::from_slice::<ByName>(input).map(|b| b.name).map_err(|_| format!("{op}: input is {{ name }}"))
    }

    pub fn set_policy(input: &[u8]) -> Result<Vec<u8>, String> {
        let user = self_hex("set-policy")?;
        write(claims::POLICIES_MAP_TAIL, &user, &claims::parse_policy(input)?)?;
        logging::info("set-policy: saved")?;
        to_json(&serde_json::json!({ "saved": true }))
    }

    pub fn get_policy() -> Result<Vec<u8>, String> {
        let user = self_hex("get-policy")?;
        let policy: Option<Policy> = read(claims::POLICIES_MAP_TAIL, &user, "policy")?;
        let checks = load_checks(&user)?;
        to_json(&serde_json::json!({ "found": policy.is_some(), "policy": policy, "checks": checks.view() }))
    }

    pub fn forget() -> Result<Vec<u8>, String> {
        let user = self_hex("forget")?;
        let deleted = kv_store::delete(&map(claims::POLICIES_MAP_TAIL), user.as_bytes())?;
        kv_store::delete(&map(claims::CHECKS_MAP_TAIL), user.as_bytes())?;
        kv_store::delete(&map(claims::USAGE_MAP_TAIL), claims::usage_key(&user, today()).as_bytes())?;
        logging::info("forget: settings and checks deleted")?;
        to_json(&serde_json::json!({ "deleted": deleted }))
    }

    pub fn add_check(input: &[u8]) -> Result<Vec<u8>, String> {
        let user = self_hex("add-check")?;
        let check = claims::parse_check(input, "add-check")?;
        let learns = claims::learns(&check);
        let mut set = load_checks(&user)?;
        set.add(check, today())?;
        write(claims::CHECKS_MAP_TAIL, &user, &set)?;
        to_json(&serde_json::json!({ "added": true, "learns": learns }))
    }

    pub fn approve_check(input: &[u8]) -> Result<Vec<u8>, String> {
        let user = self_hex("approve-check")?;
        let name = by_name(input, "approve-check")?;
        let mut set = load_checks(&user)?;
        set.approve(&name)?;
        write(claims::CHECKS_MAP_TAIL, &user, &set)?;
        logging::info("approve-check: approved")?;
        to_json(&serde_json::json!({ "approved": true }))
    }

    pub fn remove_check(input: &[u8]) -> Result<Vec<u8>, String> {
        let user = self_hex("remove-check")?;
        let name = by_name(input, "remove-check")?;
        let mut set = load_checks(&user)?;
        let removed = set.remove(&name);
        write(claims::CHECKS_MAP_TAIL, &user, &set)?;
        to_json(&serde_json::json!({ "removed": removed }))
    }

    pub fn propose_check(input: &[u8]) -> Result<Vec<u8>, String> {
        let user = agent_subject_hex("propose-check")?;
        let check = claims::parse_check(input, "propose-check")?;
        let (name, learns) = (check.name.clone(), claims::learns(&check));
        let mut set = load_checks(&user)?;
        set.propose(check, today())?;
        write(claims::CHECKS_MAP_TAIL, &user, &set)?;
        logging::info("propose-check: stored as pending")?;
        to_json(&serde_json::json!({
            "name": name,
            "status": "pending",
            "learns": learns,
            "next_step": "Ask the user to approve it on their manage page. It can't run until they do.",
        }))
    }

    pub fn vault_state() -> Result<Vec<u8>, String> {
        let user = subject_hex("vault-state")?;
        let policy: Option<Policy> = read(claims::POLICIES_MAP_TAIL, &user, "policy")?;
        let checks = load_checks(&user)?;
        let (on_file, left) = match &policy {
            Some(p) => (scanned(&user, p)?.is_some(), p.daily_limit.saturating_sub(used_today(&user)?)),
            None => (false, 0),
        };
        to_json(&claims::state_output(policy.as_ref(), on_file, &checks, left))
    }

    #[derive(serde::Deserialize)]
    #[serde(deny_unknown_fields)]
    struct RunReq {
        name: String,
        #[serde(default)]
        date: Option<String>,
    }

    pub fn run_check(input: &[u8]) -> Result<Vec<u8>, String> {
        let user = subject_hex("run-check")?;
        let req: RunReq = serde_json::from_slice(input).map_err(|_| "run-check: input is { name, date? }".to_string())?;
        let policy: Policy = read(claims::POLICIES_MAP_TAIL, &user, "policy")?
            .ok_or("run-check: the user has not connected a vault; send them the setup link")?;
        let set = load_checks(&user)?;
        let stored = set.find(&req.name).ok_or_else(|| format!("run-check: no check named {}", req.name))?;
        if stored.status != Status::Active {
            return Err(format!("run-check: {} is waiting for the user's approval", req.name));
        }
        let check = &stored.check;
        let takes_date = check.tests().contains(&claims::Test::PassportValidOnGivenDate);
        let day = today();
        let given = match (takes_date, req.date.as_deref()) {
            (true, Some(d)) => Some(claims::parse_date(d).ok_or("run-check: date must be YYYY-MM-DD")?),
            (true, None) => return Err("run-check: this check needs a date (YYYY-MM-DD)".to_string()),
            (false, Some(_)) => return Err("run-check: this check takes no date".to_string()),
            (false, None) => None,
        };
        let used = used_today(&user)?;
        if used >= policy.daily_limit {
            return Err(format!(
                "run-check: daily limit of {} checks reached; try again tomorrow (UTC) or ask the user to raise it",
                policy.daily_limit
            ));
        }
        if let (Some(_), Some(d)) = (given, req.date.as_deref()) {
            let key = claims::dates_key(&user, &check.name, day);
            let mut asked: Vec<String> = read(claims::USAGE_MAP_TAIL, &key, "date log")?.unwrap_or_default();
            claims::note_date(&mut asked, d)?;
            write(claims::USAGE_MAP_TAIL, &key, &asked)?;
        }
        let passport = scanned(&user, &policy)?
            .ok_or("run-check: no scanned passport is readable; the user re-runs setup to scan or reconnect it")?;
        write(claims::USAGE_MAP_TAIL, &claims::usage_key(&user, day), &(used + 1))?;
        let (holds, reason) = claims::run(check, &passport, day, given);
        logging::info("run-check: answered")?;
        to_json(&claims::run_output(&check.name, holds, reason, policy.source(), day, policy.daily_limit - used - 1))
    }
}

#[cfg(target_arch = "wasm32")]
impl exports::z::only_vault_ai::contracts::Guest for Component {
    fn set_policy(req: exports::z::only_vault_ai::contracts::GenericInput) -> Result<alloc::vec::Vec<u8>, alloc::string::String> {
        vault::set_policy(&req.input.ok_or("set-policy: missing input")?)
    }

    fn get_policy(_req: exports::z::only_vault_ai::contracts::GenericInput) -> Result<alloc::vec::Vec<u8>, alloc::string::String> {
        vault::get_policy()
    }

    fn forget(_req: exports::z::only_vault_ai::contracts::GenericInput) -> Result<alloc::vec::Vec<u8>, alloc::string::String> {
        vault::forget()
    }

    fn add_check(req: exports::z::only_vault_ai::contracts::GenericInput) -> Result<alloc::vec::Vec<u8>, alloc::string::String> {
        vault::add_check(&req.input.ok_or("add-check: missing input")?)
    }

    fn approve_check(req: exports::z::only_vault_ai::contracts::GenericInput) -> Result<alloc::vec::Vec<u8>, alloc::string::String> {
        vault::approve_check(&req.input.ok_or("approve-check: missing input")?)
    }

    fn remove_check(req: exports::z::only_vault_ai::contracts::GenericInput) -> Result<alloc::vec::Vec<u8>, alloc::string::String> {
        vault::remove_check(&req.input.ok_or("remove-check: missing input")?)
    }

    fn propose_check(req: exports::z::only_vault_ai::contracts::GenericInput) -> Result<alloc::vec::Vec<u8>, alloc::string::String> {
        vault::propose_check(&req.input.ok_or("propose-check: missing input")?)
    }

    fn vault_state(_req: exports::z::only_vault_ai::contracts::GenericInput) -> Result<alloc::vec::Vec<u8>, alloc::string::String> {
        vault::vault_state()
    }

    fn run_check(req: exports::z::only_vault_ai::contracts::GenericInput) -> Result<alloc::vec::Vec<u8>, alloc::string::String> {
        vault::run_check(&req.input.ok_or("run-check: missing input")?)
    }

}

#[cfg(target_arch = "wasm32")]
export!(Component);

#[cfg(test)]
mod tests {
    use super::CONTRACT_VERSION;

    #[test]
    fn contract_version_matches_cargo() {
        assert_eq!(CONTRACT_VERSION, env!("CARGO_PKG_VERSION"));
    }
}
