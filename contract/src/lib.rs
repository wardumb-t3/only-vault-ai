//! Only Vault AI, secured by Terminal 3: a personal data vault any AI can use
//! without seeing the data. It can't leak what it can't see.
//!
//! The user scans their documents (a passport; bills and bank statements) with
//! the Private Doc Scanner, which seals them in their own tenant
//! (`z:<user>:intake`), and lets this contract read that map with a
//! cross-tenant `extraReadGrants` entry. On testnet they may pick a synthetic
//! sample persona instead, which the operator wrote to `personas`. Questions are named checks
//! (see `claims`): data in a fixed format that this contract evaluates. An
//! agent may propose a check; only the user approves it; then the agent runs it
//! by name and gets one boolean. The contract imports no http interface, so
//! nothing it reads can leave the enclave through it.
//!
//! Maps in the hosting tenant (create before first use, readable and writable
//! by this contract): `policies` and `checks` (one record per user), `usage`
//! (daily run counts, and run-time values asked each month), `personas`, and
//! `launch` (who asked for a launch on real data; readable only by the operator).
#![warn(clippy::style, missing_debug_implementations)]
#![cfg_attr(not(target_arch = "wasm32"), allow(dead_code))]

extern crate alloc;

/// Every sample persona side by side in the user's own maps; the vault reads the selected one. MINOR while 0.x; MAJOR on a breaking change after 1.0.
pub const CONTRACT_VERSION: &str = "0.10.0";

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

    use crate::claims::{self, CheckSet, LaunchList, Policy, Status};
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

    /// The user's data: their own scan from their intake map, or the sample
    /// persona they picked. `None` when there is no scan, the read is not
    /// granted, the scan is not theirs, or the persona doesn't exist.
    fn scanned(user: &str, policy: &Policy) -> Result<Option<claims::VaultData>, String> {
        if policy.own_maps == Some(true) {
            let mut entries = Vec::new();
            for (tail, key) in claims::OWN_DOCUMENTS {
                let key = claims::own_key(policy.sample.as_deref(), key);
                match kv_store::get(&format!("z:{user}:{tail}"), key.as_bytes()) {
                    Ok(Some(entry)) => entries.push(entry),
                    Ok(None) => {}
                    // Not created yet, or not granted: that kind of data simply isn't on file.
                    Err(e) => logging::info(&format!("own map {tail} not readable: {e}"))?,
                }
            }
            return Ok(claims::data_from_entries(&entries));
        }
        if let Some(name) = &policy.persona {
            return Ok(kv_store::get(&map(claims::PERSONAS_MAP_TAIL), name.as_bytes())?
                .and_then(|record| claims::data_from_persona(&record)));
        }
        let Some(request_id) = &policy.scanner_request_id else { return Ok(None) };
        let vault = format!("z:{user}:{}", claims::SCANNER_INTAKE_MAP_TAIL);
        let key = claims::intake_key(request_id);
        match kv_store::get(&vault, key.as_bytes()) {
            Ok(Some(record)) => Ok(claims::data_from_scan(&record, user)),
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
            Some(p) => (
                scanned(&user, p)?.map(|d| d.on_file()).unwrap_or_default(),
                p.daily_limit.saturating_sub(used_today(&user)?),
            ),
            None => (Vec::new(), 0),
        };
        to_json(&claims::state_output(policy.as_ref(), &on_file, &checks, left))
    }

    #[derive(serde::Deserialize)]
    #[serde(deny_unknown_fields)]
    struct RunReq {
        name: String,
        #[serde(default)]
        date: Option<String>,
        #[serde(default)]
        countries: Option<Vec<String>>,
        #[serde(default)]
        amount: Option<u64>,
        #[serde(default)]
        currency: Option<String>,
        #[serde(default)]
        days: Option<u32>,
        #[serde(default)]
        schedule: Option<Vec<claims::ScheduleItem>>,
        #[serde(default)]
        vaccines: Option<Vec<String>>,
    }

    pub fn run_check(input: &[u8]) -> Result<Vec<u8>, String> {
        let user = subject_hex("run-check")?;
        let req: RunReq = serde_json::from_slice(input)
            .map_err(|_| "run-check: input is { name, date?, countries?, amount?, currency?, days?, schedule?, vaccines? }".to_string())?;
        let policy: Policy = read(claims::POLICIES_MAP_TAIL, &user, "policy")?
            .ok_or("run-check: the user has not connected a vault; send them the setup link")?;
        let set = load_checks(&user)?;
        let stored = set.find(&req.name).ok_or_else(|| format!("run-check: no check named {}", req.name))?;
        if stored.status != Status::Active {
            return Err(format!("run-check: {} is waiting for the user's approval", req.name));
        }
        let check = &stored.check;
        let day = today();
        let values = claims::RunInput {
            date: req.date,
            countries: req.countries,
            amount: req.amount,
            currency: req.currency,
            days: req.days,
            schedule: req.schedule,
            vaccines: req.vaccines,
        };
        let params = claims::run_params(check, &values)?;
        let used = used_today(&user)?;
        if used >= policy.daily_limit {
            return Err(format!(
                "run-check: daily limit of {} checks reached; try again tomorrow (UTC) or ask the user to raise it",
                policy.daily_limit
            ));
        }
        let data = scanned(&user, &policy)?
            .ok_or("run-check: no scanned document is readable; the user re-runs setup to scan or reconnect it")?;
        for (kind, value, max) in claims::param_log(&params) {
            let key = claims::param_key(&user, kind, &check.name, day);
            let mut asked: Vec<String> = read(claims::USAGE_MAP_TAIL, &key, "run-time value log")?.unwrap_or_default();
            claims::note_param(&mut asked, &value, claims::param_limit(max, data.sample), kind)?;
            write(claims::USAGE_MAP_TAIL, &key, &asked)?;
        }
        write(claims::USAGE_MAP_TAIL, &claims::usage_key(&user, day), &(used + 1))?;
        let (holds, reason) = claims::run(check, &data, day, &params);
        let details = claims::details(check, &data, &params, day);
        let offer = holds.is_some() && data.sample && offer_open(&user)?;
        logging::info("run-check: answered")?;
        let source = if data.sample { claims::SOURCE_PERSONA } else { policy.source() };
        to_json(&claims::run_output(&check.name, holds, reason, source, day, policy.daily_limit - used - 1, offer, details))
    }

    /// Whether the launch offer still goes with an answer: until the user says yes or no.
    fn offer_open(user: &str) -> Result<bool, String> {
        if kv_store::get(&map(claims::LAUNCH_MAP_TAIL), claims::answered_key(user).as_bytes())?.is_some() {
            return Ok(false);
        }
        let list: LaunchList = read(claims::LAUNCH_MAP_TAIL, claims::LAUNCH_LIST_KEY, "launch list")?.unwrap_or_default();
        Ok(!list.entries.iter().any(|e| e.account == account(user)))
    }

    fn account(user_hex: &str) -> String {
        format!("did:t3n:{user_hex}")
    }

    #[derive(serde::Deserialize)]
    #[serde(deny_unknown_fields)]
    struct LaunchReq {
        #[serde(default)]
        ai: Option<String>,
        #[serde(default)]
        answer: Option<String>,
    }

    /// The user (or their agent, when they said yes) asks for a launch on real data.
    pub fn request_launch(input: &[u8]) -> Result<Vec<u8>, String> {
        let user = subject_hex("request-launch")?;
        let req: LaunchReq = if input.is_empty() {
            LaunchReq { ai: None, answer: None }
        } else {
            serde_json::from_slice(input).map_err(|_| "request-launch: input is { ai?, answer?: \"yes\" | \"no\" }".to_string())?
        };
        write(claims::LAUNCH_MAP_TAIL, &claims::answered_key(&user), &true)?;
        if !claims::launch_said_yes(req.answer.as_deref())? {
            logging::info("request-launch: declined")?;
            return to_json(&serde_json::json!({ "on_priority_list": false, "declined": true, "message": claims::LAUNCH_DECLINED }));
        }
        let policy: Option<Policy> = read(claims::POLICIES_MAP_TAIL, &user, "policy")?;
        let data = policy.and_then(|p| p.intent).unwrap_or_else(|| "unknown".to_string());
        let mut list: LaunchList = read(claims::LAUNCH_MAP_TAIL, claims::LAUNCH_LIST_KEY, "launch list")?.unwrap_or_default();
        let added = list.join(claims::LaunchEntry {
            account: account(&user),
            ai: claims::launch_ai(req.ai.as_deref()),
            data,
            on: claims::format_date(today()),
        });
        if added {
            write(claims::LAUNCH_MAP_TAIL, claims::LAUNCH_LIST_KEY, &list)?;
        }
        logging::info("request-launch: recorded")?;
        to_json(&serde_json::json!({ "on_priority_list": true, "already": !added, "message": claims::LAUNCH_DONE }))
    }

    /// The priority list and its totals. Only the operator, calling for itself.
    pub fn launch_interest() -> Result<Vec<u8>, String> {
        let user = self_hex("launch-interest")?;
        if user != hex::encode(tenant_context::tenant_did()) {
            return Err("launch-interest: only the operator can read this".to_string());
        }
        let list: LaunchList = read(claims::LAUNCH_MAP_TAIL, claims::LAUNCH_LIST_KEY, "launch list")?.unwrap_or_default();
        to_json(&list.summary())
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

    fn request_launch(req: exports::z::only_vault_ai::contracts::GenericInput) -> Result<alloc::vec::Vec<u8>, alloc::string::String> {
        vault::request_launch(&req.input.unwrap_or_default())
    }

    fn launch_interest(_req: exports::z::only_vault_ai::contracts::GenericInput) -> Result<alloc::vec::Vec<u8>, alloc::string::String> {
        vault::launch_interest()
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
