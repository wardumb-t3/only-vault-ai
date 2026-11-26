//! Named yes/no checks over a passport sealed with the Private Doc Scanner.
//!
//! A check is data, not code: a small description in a fixed format
//! (`all` or `any` of at most five tests) that this contract evaluates. An
//! agent can propose one; only the user can approve it; afterwards the agent
//! can run it by name and gets back a boolean. Because the agent cannot vary
//! an approved check's numbers or lists, it cannot search its way to a value,
//! and the per-field budget below caps how many distinct cuts all of a user's
//! checks together can make.
//!
//! Pure, so it runs under `cargo test`. Errors and reasons name fields, never
//! values.

use alloc::collections::{BTreeMap, BTreeSet};
use alloc::format;
use alloc::string::{String, ToString};
use alloc::vec::Vec;

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use crate::countries::ALPHA3_TO_ALPHA2;

pub const POLICIES_MAP_TAIL: &str = "policies";
pub const CHECKS_MAP_TAIL: &str = "checks";
/// Synthetic sample travellers, written once by the operator; any user may pick one instead of scanning.
pub const PERSONAS_MAP_TAIL: &str = "personas";
pub const USAGE_MAP_TAIL: &str = "usage";
/// The Private Doc Scanner's vault map, in the user's own tenant.
pub const SCANNER_INTAKE_MAP_TAIL: &str = "intake";

pub const MAX_TESTS_PER_CHECK: usize = 5;
pub const MAX_ACTIVE_CHECKS: usize = 10;
pub const MAX_PENDING_CHECKS: usize = 5;
pub const MAX_COUNTRIES_PER_LIST: usize = 50;
pub const MAX_DAILY_LIMIT: u32 = 100;
/// Distinct age thresholds across all of a user's active checks.
pub const MAX_AGE_CUTS: usize = 3;
/// Distinct nationality lists across all of a user's active checks.
pub const MAX_NATIONALITY_LISTS: usize = 3;
/// Distinct fixed passport-validity cuts (dates and day counts) across active checks.
pub const MAX_VALIDITY_CUTS: usize = 3;
/// Checks whose date the agent supplies when it runs them.
pub const MAX_DATE_PARAM_CHECKS: usize = 1;
/// Distinct dates an agent may ask a date-parameter check about per calendar month.
pub const MAX_DATES_PER_MONTH: usize = 3;

/// Where answers come from: a scanned document (not a KYC provider), or a
/// synthetic sample persona. Every result says which.
pub const SOURCE_SCAN: &str = "document_scan";
pub const SOURCE_PERSONA: &str = "sample_persona";

/// The user's vault settings. Which questions may be asked is decided by
/// their approved checks, not here. The data comes from exactly one of the
/// user's own passport scan or a synthetic sample persona.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Policy {
    /// The scanner reference of the passport, `vault_<32 hex>`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub scanner_request_id: Option<String>,
    /// A sample persona's name, `[a-z]{2,20}`, instead of a scan.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub persona: Option<String>,
    /// Check runs per UTC day, across all of the user's agents.
    pub daily_limit: u32,
}

impl Policy {
    pub fn source(&self) -> &'static str {
        if self.persona.is_some() { SOURCE_PERSONA } else { SOURCE_SCAN }
    }
}

pub fn valid_persona(name: &str) -> bool {
    (2..=20).contains(&name.len()) && name.bytes().all(|b| b.is_ascii_lowercase())
}

pub fn parse_policy(bytes: &[u8]) -> Result<Policy, String> {
    let p: Policy = serde_json::from_slice(bytes)
        .map_err(|e| format!("set-policy: not a policy (line {}, column {})", e.line(), e.column()))?;
    match (&p.scanner_request_id, &p.persona) {
        (Some(id), None) if !valid_request_id(id) => {
            return Err("set-policy: scanner_request_id: must be vault_ followed by 32 hex characters".to_string())
        }
        (None, Some(name)) if !valid_persona(name) => {
            return Err("set-policy: persona: 2 to 20 lowercase letters".to_string())
        }
        (Some(_), None) | (None, Some(_)) => {}
        _ => return Err("set-policy: give exactly one of scanner_request_id or persona".to_string()),
    }
    if !(1..=MAX_DAILY_LIMIT).contains(&p.daily_limit) {
        return Err(format!("set-policy: daily_limit: must be between 1 and {MAX_DAILY_LIMIT}"));
    }
    Ok(p)
}

pub fn valid_request_id(id: &str) -> bool {
    id.len() == 38 && id.starts_with("vault_") && id[6..].bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
}

pub fn intake_key(request_id: &str) -> String {
    format!("req:{request_id}")
}

/// One test a check can make. Each yields a single yes or no.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Test {
    AgeOver(u32),
    NationalityIn(Vec<String>),
    NationalityNotIn(Vec<String>),
    /// Valid on a fixed date, YYYY-MM-DD.
    PassportValidOn(String),
    /// Valid for at least N more days from the day the check runs.
    PassportValidForDays(u32),
    /// Valid on a date the agent supplies when it runs the check. Rate-limited
    /// to a few distinct dates a month, so the expiry can't be searched for.
    PassportValidOnGivenDate,
}

/// A named check in the fixed format: every test must hold (`all`), or at
/// least one (`any`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Check {
    pub name: String,
    /// What the check is for, in the proposer's words; shown to the user.
    pub purpose: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub all: Option<Vec<Test>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub any: Option<Vec<Test>>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Status {
    Pending,
    Active,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct StoredCheck {
    #[serde(flatten)]
    pub check: Check,
    pub status: Status,
    /// `agent` or `user`.
    pub proposed_by: String,
    pub proposed_on: String,
}

/// All of one user's checks, kept in a single record.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct CheckSet {
    pub checks: Vec<StoredCheck>,
}

impl Check {
    pub fn tests(&self) -> &[Test] {
        self.all.as_deref().or(self.any.as_deref()).unwrap_or(&[])
    }
}

fn valid_name(n: &str) -> bool {
    (3..=40).contains(&n.len()) && n.bytes().all(|b| matches!(b, b'a'..=b'z' | b'0'..=b'9' | b'-'))
}

/// Parses and validates one check, normalising country codes to alpha-2,
/// sorted and de-duplicated, so equal lists compare equal in the budget.
pub fn parse_check(bytes: &[u8], op: &str) -> Result<Check, String> {
    let mut c: Check = serde_json::from_slice(bytes).map_err(|_| {
        format!("{op}: a check is {{ name, purpose, all: [tests] }} or {{ name, purpose, any: [tests] }}; see the tool description for the tests")
    })?;
    if !valid_name(&c.name) {
        return Err(format!("{op}: name: 3 to 40 characters of a-z, 0-9 and -"));
    }
    let purpose = c.purpose.trim();
    if purpose.is_empty() || purpose.chars().count() > 160 {
        return Err(format!("{op}: purpose: say in up to 160 characters what the check is for"));
    }
    c.purpose = purpose.to_string();
    let tests = match (&mut c.all, &mut c.any) {
        (Some(t), None) | (None, Some(t)) => t,
        _ => return Err(format!("{op}: give exactly one of all or any")),
    };
    if tests.is_empty() || tests.len() > MAX_TESTS_PER_CHECK {
        return Err(format!("{op}: a check has 1 to {MAX_TESTS_PER_CHECK} tests"));
    }
    for t in tests.iter_mut() {
        match t {
            Test::AgeOver(n) if !(1..=120).contains(n) => return Err(format!("{op}: age_over: between 1 and 120")),
            Test::NationalityIn(list) | Test::NationalityNotIn(list) => {
                if list.is_empty() || list.len() > MAX_COUNTRIES_PER_LIST {
                    return Err(format!("{op}: a country list has 1 to {MAX_COUNTRIES_PER_LIST} countries"));
                }
                let mut norm = BTreeSet::new();
                for code in list.iter() {
                    norm.insert(alpha2(code).ok_or_else(|| format!("{op}: {code:?} is not an ISO country code"))?.to_string());
                }
                *list = norm.into_iter().collect();
            }
            Test::PassportValidOn(d) if parse_date(d).is_none() => {
                return Err(format!("{op}: passport_valid_on: YYYY-MM-DD"));
            }
            Test::PassportValidForDays(n) if !(1..=3650).contains(n) => {
                return Err(format!("{op}: passport_valid_for_days: between 1 and 3650"));
            }
            _ => {}
        }
    }
    Ok(c)
}

/// The cuts a set of checks makes on each field. The budget is on these.
#[derive(Debug, Default)]
struct Cuts {
    ages: BTreeSet<u32>,
    nationality_lists: BTreeSet<Vec<String>>,
    validity: BTreeSet<String>,
    date_param_checks: usize,
}

fn cuts<'a>(checks: impl Iterator<Item = &'a Check>) -> Cuts {
    let mut c = Cuts::default();
    for check in checks {
        let mut has_param = false;
        for t in check.tests() {
            match t {
                Test::AgeOver(n) => {
                    c.ages.insert(*n);
                }
                Test::NationalityIn(l) | Test::NationalityNotIn(l) => {
                    c.nationality_lists.insert(l.clone());
                }
                Test::PassportValidOn(d) => {
                    c.validity.insert(format!("on:{d}"));
                }
                Test::PassportValidForDays(n) => {
                    c.validity.insert(format!("days:{n}"));
                }
                Test::PassportValidOnGivenDate => has_param = true,
            }
        }
        c.date_param_checks += usize::from(has_param);
    }
    c
}

/// Refuses `candidate` if, together with the user's active checks, it would
/// let an agent make more distinct cuts on any field than the budget allows.
pub fn within_budget(active: &[&Check], candidate: &Check) -> Result<(), String> {
    let c = cuts(active.iter().copied().chain(core::iter::once(candidate)));
    let over = |what: &str, max: usize| {
        Err(format!(
            "this check would let your agent learn too much: at most {max} {what} across all approved checks; \
             reuse an existing one, or remove a check first"
        ))
    };
    if c.ages.len() > MAX_AGE_CUTS {
        return over("different age thresholds", MAX_AGE_CUTS);
    }
    if c.nationality_lists.len() > MAX_NATIONALITY_LISTS {
        return over("different country lists", MAX_NATIONALITY_LISTS);
    }
    if c.validity.len() > MAX_VALIDITY_CUTS {
        return over("different passport-validity dates or periods", MAX_VALIDITY_CUTS);
    }
    if c.date_param_checks > MAX_DATE_PARAM_CHECKS {
        return over("check that takes a date when it runs", MAX_DATE_PARAM_CHECKS);
    }
    Ok(())
}

/// Plain-words lines: what an agent could learn from this check. Written
/// here, not by the agent, so the user's approval screen can't be spun.
pub fn learns(check: &Check) -> Vec<String> {
    let mut out: Vec<String> = check
        .tests()
        .iter()
        .map(|t| match t {
            Test::AgeOver(n) => format!("whether you are over {n}"),
            Test::NationalityIn(l) | Test::NationalityNotIn(l) if l.len() == 1 => format!(
                "whether you are a citizen of {} (a yes reveals your nationality)",
                l[0]
            ),
            Test::NationalityIn(l) | Test::NationalityNotIn(l) => {
                format!("whether you are a citizen of one of: {}", l.join(", "))
            }
            Test::PassportValidOn(d) => format!("whether your passport is valid on {d}"),
            Test::PassportValidForDays(n) => format!("whether your passport is valid for at least {n} more days"),
            Test::PassportValidOnGivenDate => format!(
                "whether your passport is valid on a date your agent picks (at most {MAX_DATES_PER_MONTH} dates a month)"
            ),
        })
        .collect();
    if check.tests().len() > 1 {
        out.push(match check.any {
            Some(_) => "only whether at least one of these holds, not which".to_string(),
            None => "only whether all of these hold together, not which one failed".to_string(),
        });
    }
    out
}

impl CheckSet {
    pub fn find(&self, name: &str) -> Option<&StoredCheck> {
        self.checks.iter().find(|c| c.check.name == name)
    }

    pub fn active(&self) -> Vec<&Check> {
        self.checks.iter().filter(|c| c.status == Status::Active).map(|c| &c.check).collect()
    }

    fn count(&self, s: Status) -> usize {
        self.checks.iter().filter(|c| c.status == s).count()
    }

    /// An agent's proposal: stored as pending until the user approves it.
    pub fn propose(&mut self, check: Check, today: Date) -> Result<(), String> {
        if self.find(&check.name).is_some() {
            return Err(format!("propose-check: a check named {} already exists; pick another name", check.name));
        }
        if self.count(Status::Pending) >= MAX_PENDING_CHECKS {
            return Err(format!(
                "propose-check: {MAX_PENDING_CHECKS} checks are already waiting for the user; ask them to approve or remove some"
            ));
        }
        within_budget(&self.active(), &check).map_err(|e| format!("propose-check: {e}"))?;
        self.checks.push(StoredCheck { check, status: Status::Pending, proposed_by: "agent".into(), proposed_on: format_date(today) });
        Ok(())
    }

    /// The user adds a check directly (from the setup or manage page). Active at once.
    pub fn add(&mut self, check: Check, today: Date) -> Result<(), String> {
        self.checks.retain(|c| c.check.name != check.name || c.status == Status::Active);
        if self.find(&check.name).is_some() {
            return Err(format!("add-check: you already have an approved check named {}; remove it first", check.name));
        }
        self.ensure_room()?;
        within_budget(&self.active(), &check).map_err(|e| format!("add-check: {e}"))?;
        self.checks.push(StoredCheck { check, status: Status::Active, proposed_by: "user".into(), proposed_on: format_date(today) });
        Ok(())
    }

    /// The user approves a pending check. The budget is checked again, since
    /// other checks may have been approved since it was proposed.
    pub fn approve(&mut self, name: &str) -> Result<(), String> {
        let i = self
            .checks
            .iter()
            .position(|c| c.check.name == name && c.status == Status::Pending)
            .ok_or_else(|| format!("approve-check: no pending check named {name}"))?;
        self.ensure_room()?;
        within_budget(&self.active(), &self.checks[i].check).map_err(|e| format!("approve-check: {e}"))?;
        self.checks[i].status = Status::Active;
        Ok(())
    }

    pub fn remove(&mut self, name: &str) -> bool {
        let before = self.checks.len();
        self.checks.retain(|c| c.check.name != name);
        before != self.checks.len()
    }

    fn ensure_room(&self) -> Result<(), String> {
        if self.count(Status::Active) >= MAX_ACTIVE_CHECKS {
            return Err(format!("you already have {MAX_ACTIVE_CHECKS} approved checks; remove one first"));
        }
        Ok(())
    }

    /// The agent's view: names, purposes, status and what each lets it learn. No values.
    pub fn view(&self) -> Value {
        Value::Array(
            self.checks
                .iter()
                .map(|c| {
                    json!({
                        "name": c.check.name,
                        "purpose": c.check.purpose,
                        "status": c.status,
                        "takes_date": c.check.tests().contains(&Test::PassportValidOnGivenDate),
                        "learns": learns(&c.check),
                    })
                })
                .collect(),
        )
    }
}

/// The two checks the setup page adds by default: the most common vault uses.
pub fn recommended_checks() -> Vec<Check> {
    alloc::vec![
        Check {
            name: "over-18".into(),
            purpose: "Adult-only signups, events and services".into(),
            all: Some(alloc::vec![Test::AgeOver(18)]),
            any: None,
        },
        Check {
            name: "passport-valid-for-trip".into(),
            purpose: "Travel: is the passport valid on the return date".into(),
            all: Some(alloc::vec![Test::PassportValidOnGivenDate]),
            any: None,
        },
    ]
}

/// A field the scanner verified, or the user corrected in its review step.
/// An unconfirmed OCR guess is `Unconfirmed`, and no test is answered from it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Field {
    Confirmed(String),
    Unconfirmed,
    Missing,
}

/// The passport fields tests read. Nothing else is kept.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ScannedPassport {
    pub date_of_birth: Field,
    pub nationality: Field,
    pub date_of_expiry: Field,
}

/// Reads the passport from a scanner record. The record must belong to the
/// calling user; a record owned by anyone else reads as "no passport".
pub fn passport_from_scan(record: &[u8], caller_hex: &str) -> Option<ScannedPassport> {
    passport_from_record(record, Some(caller_hex))
}

/// Reads the passport from a sample persona record, which belongs to no one.
pub fn passport_from_persona(record: &[u8]) -> Option<ScannedPassport> {
    passport_from_record(record, None)
}

fn passport_from_record(record: &[u8], owner: Option<&str>) -> Option<ScannedPassport> {
    #[derive(Deserialize)]
    struct Record {
        owner: String,
        submission: Submission,
    }
    #[derive(Deserialize)]
    struct Submission {
        documents: Vec<Document>,
    }
    #[derive(Deserialize)]
    struct Document {
        doc_type: String,
        fields: BTreeMap<String, RawField>,
    }
    #[derive(Deserialize)]
    struct RawField {
        value: String,
        validated: bool,
        #[serde(default)]
        user_edited: bool,
    }

    let record: Record = serde_json::from_slice(record).ok()?;
    match owner {
        Some(caller) if !record.owner.eq_ignore_ascii_case(caller) => return None,
        None if record.owner != "persona" => return None,
        _ => {}
    }
    let doc = record.submission.documents.into_iter().find(|d| d.doc_type == "passport")?;
    let field = |key: &str| match doc.fields.get(key) {
        Some(f) if f.validated || f.user_edited => Field::Confirmed(f.value.clone()),
        Some(_) => Field::Unconfirmed,
        None => Field::Missing,
    };
    Some(ScannedPassport {
        date_of_birth: field("date_of_birth"),
        nationality: field("nationality"),
        date_of_expiry: field("date_of_expiry"),
    })
}

/// One test's outcome: `Err(field)` when the passport can't answer it.
fn evaluate(t: &Test, p: &ScannedPassport, today: Date, given: Option<Date>) -> Result<bool, &'static str> {
    let confirmed = |f: &Field| match f {
        Field::Confirmed(v) => Some(v.clone()),
        _ => None,
    };
    let expiry = || confirmed(&p.date_of_expiry).and_then(|v| parse_date(&v)).ok_or("date_of_expiry");
    match t {
        Test::AgeOver(n) => {
            let dob = confirmed(&p.date_of_birth).and_then(|v| parse_date(&v)).ok_or("date_of_birth")?;
            Ok(age_on(dob, today) >= i64::from(*n))
        }
        Test::NationalityIn(l) | Test::NationalityNotIn(l) => {
            let nat = confirmed(&p.nationality).as_deref().and_then(alpha2).ok_or("nationality")?;
            let member = l.iter().any(|c| c == nat);
            Ok(if matches!(t, Test::NationalityIn(_)) { member } else { !member })
        }
        Test::PassportValidOn(d) => Ok(parse_date(d).ok_or("date")? <= expiry()?),
        Test::PassportValidForDays(n) => Ok(add_days(today, i64::from(*n)) <= expiry()?),
        Test::PassportValidOnGivenDate => Ok(given.ok_or("date")? <= expiry()?),
    }
}

/// Runs a check. `holds` is `None` when the passport can't answer; the
/// reason names the field only.
pub fn run(check: &Check, p: &ScannedPassport, today: Date, given: Option<Date>) -> (Option<bool>, Option<String>) {
    let mut results = Vec::new();
    for t in check.tests() {
        match evaluate(t, p, today, given) {
            Ok(b) => results.push(b),
            Err(field) => {
                let why = match field {
                    "date" => "this check needs a date (YYYY-MM-DD) when it runs".to_string(),
                    f => format!("{f} is missing or was not verified by the scanner or confirmed by the user"),
                };
                return (None, Some(why));
            }
        }
    }
    let holds = if check.any.is_some() { results.iter().any(|b| *b) } else { results.iter().all(|b| *b) };
    (Some(holds), None)
}

/// The `run-check` output: one boolean, never which test failed.
pub fn run_output(
    name: &str,
    holds: Option<bool>,
    reason: Option<String>,
    source: &str,
    today: Date,
    checks_left_today: u32,
) -> Value {
    let mut v = json!({
        "check": name,
        "holds": holds,
        "source": source,
        "checked_on": format_date(today),
        "checks_left_today": checks_left_today,
    });
    if let Some(r) = reason {
        v["reason"] = Value::String(r);
    }
    v
}

/// Records a date asked of a date-parameter check this month. Refuses a new
/// date once the month's allowance is used; repeating a date is free.
pub fn note_date(asked: &mut Vec<String>, date: &str) -> Result<(), String> {
    if asked.iter().any(|d| d == date) {
        return Ok(());
    }
    if asked.len() >= MAX_DATES_PER_MONTH {
        return Err(format!(
            "run-check: this check has been asked about {MAX_DATES_PER_MONTH} different dates this month; \
             ask about one of those again, or wait until next month"
        ));
    }
    asked.push(date.to_string());
    Ok(())
}

/// The `vault-state` output: whether the vault is ready and the user's checks. No passport values.
pub fn state_output(policy: Option<&Policy>, passport_on_file: bool, checks: &CheckSet, checks_left_today: u32) -> Value {
    match policy {
        None => json!({
            "ready": false,
            "passport_on_file": false,
            "checks": [],
            "checks_left_today": 0,
            "next_step": "The user has not connected a vault yet; send them the setup link.",
        }),
        Some(p) => json!({
            "ready": passport_on_file,
            "passport_on_file": passport_on_file,
            "checks": checks.view(),
            "checks_left_today": checks_left_today,
            "source": p.source(),
        }),
    }
}

pub fn usage_key(caller_hex: &str, today: Date) -> String {
    format!("{caller_hex}:{}", format_date(today))
}

pub fn dates_key(caller_hex: &str, check: &str, today: Date) -> String {
    format!("{caller_hex}:dates:{check}:{:04}-{:02}", today.0, today.1)
}

pub type Date = (i64, u32, u32);

/// Whole years from `dob` to `on`.
pub fn age_on(dob: Date, on: Date) -> i64 {
    let mut years = on.0 - dob.0;
    if (on.1, on.2) < (dob.1, dob.2) {
        years -= 1;
    }
    years
}

pub fn alpha2(code: &str) -> Option<&'static str> {
    let code = code.trim().to_ascii_uppercase();
    if code.len() == 2 {
        return ALPHA3_TO_ALPHA2.iter().find(|(_, a2)| *a2 == code).map(|(_, a2)| *a2);
    }
    ALPHA3_TO_ALPHA2
        .binary_search_by(|(a3, _)| (*a3).cmp(code.as_str()))
        .ok()
        .map(|i| ALPHA3_TO_ALPHA2[i].1)
}

pub fn parse_date(s: &str) -> Option<Date> {
    let b = s.as_bytes();
    if b.len() != 10 || b[4] != b'-' || b[7] != b'-' {
        return None;
    }
    let y: i64 = s[0..4].parse().ok()?;
    let m: u32 = s[5..7].parse().ok()?;
    let d: u32 = s[8..10].parse().ok()?;
    let leap = (y % 4 == 0 && y % 100 != 0) || y % 400 == 0;
    let days = match m {
        2 if leap => 29,
        2 => 28,
        4 | 6 | 9 | 11 => 30,
        1..=12 => 31,
        _ => return None,
    };
    (1..=days).contains(&d).then_some((y, m, d))
}

pub fn format_date((y, m, d): Date) -> String {
    format!("{y:04}-{m:02}-{d:02}")
}

/// Days since 1970-01-01 for a civil date (Howard Hinnant's algorithm).
pub fn days_from_civil((y, m, d): Date) -> i64 {
    let y = if m <= 2 { y - 1 } else { y };
    let era = y.div_euclid(400);
    let yoe = y.rem_euclid(400);
    let mp = i64::from((m + 9) % 12);
    let doy = (153 * mp + 2) / 5 + i64::from(d) - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146_097 + doe - 719_468
}

/// Days since 1970-01-01 to a civil date (Howard Hinnant's algorithm).
pub fn civil_from_days(z: i64) -> Date {
    let z = z + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = (doy - (153 * mp + 2) / 5 + 1) as u32;
    let m = if mp < 10 { mp + 3 } else { mp - 9 } as u32;
    (yoe + era * 400 + i64::from(m <= 2), m, d)
}

pub fn add_days(d: Date, n: i64) -> Date {
    civil_from_days(days_from_civil(d) + n)
}

pub fn today(cluster_secs: u64) -> Date {
    civil_from_days((cluster_secs / 86_400) as i64)
}
