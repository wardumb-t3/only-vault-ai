//! Named yes/no checks over the user's sealed data: a passport, and bills and
//! bank statements (where they live, how recent their address proof is, their
//! yearly income).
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
/// Who asked for Only Vault AI to launch on real data, and who was offered it.
pub const LAUNCH_MAP_TAIL: &str = "launch";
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
/// A country list the agent supplies at run time (a destination's visa-free
/// list) must name at least this many countries, so it can't single one out.
pub const MIN_GIVEN_LIST: usize = 10;
pub const MAX_GIVEN_LIST: usize = 250;
/// Distinct agent-supplied country lists per check per calendar month.
pub const MAX_LISTS_PER_MONTH: usize = 5;
/// Income is only ever compared to the nearest band, so repeated thresholds
/// can't pin it down more finely than this.
pub const INCOME_BAND: u64 = 10_000;
/// Distinct agent-supplied amounts per check per calendar month.
pub const MAX_AMOUNTS_PER_MONTH: usize = 5;
/// Distinct fixed income thresholds, residence lists and address-proof ages across active checks.
pub const MAX_INCOME_CUTS: usize = 3;
pub const MAX_RESIDENCE_LISTS: usize = 3;
pub const MAX_RECENCY_CUTS: usize = 3;
/// What the user set the vault up for; only used to count launch interest.
pub const INTENTS: [&str; 3] = ["passport", "finance", "health"];
/// Distinct "due within N days" windows, vaccine lists and schedules per check per calendar month.
pub const MAX_HEALTH_VALUES_PER_MONTH: usize = 5;
pub const MAX_DUE_WINDOW_DAYS: u32 = 120;
pub const MAX_SCHEDULE_ITEMS: usize = 40;
pub const MAX_VACCINES_PER_LIST: usize = 10;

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
    /// One of `INTENTS`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub intent: Option<String>,
    /// The documents are in the user's own maps (`OWN_DOCUMENTS`), one entry each.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub own_maps: Option<bool>,
    /// Which sample persona was copied into the user's own maps, for the page to show. Never read by a check.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sample: Option<String>,
    /// The sample persona's public details, as the agent should speak of them ("you live in Singapore…").
    /// Only with `sample`, so it never describes real documents. `vault-state` returns it, so
    /// switching persona doesn't need the user to brief every agent again.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub about: Option<String>,
}

impl Policy {
    pub fn source(&self) -> &'static str {
        if self.persona.is_some() || self.sample.is_some() { SOURCE_PERSONA } else { SOURCE_SCAN }
    }
}

/// The user's own maps and the one entry each document lives in. A map is
/// the unit of access, so each kind of data can be granted (and deleted) on
/// its own; an entry is one document, so each can be removed on its own.
/// The entry key a document is read from. Sample data keeps every persona
/// side by side (`alex/passport`), and the vault reads only the selected one;
/// a user's own documents have no prefix.
pub fn own_key(sample: Option<&str>, key: &str) -> String {
    match sample {
        Some(persona) => format!("{persona}/{key}"),
        None => key.to_string(),
    }
}

pub const OWN_DOCUMENTS: &[(&str, &str)] = &[
    ("identity", "passport"),
    ("finance", "bill"),
    ("finance", "bank-statement"),
    ("health", "birth-certificate"),
    ("health", "vaccination-record"),
];

pub fn valid_persona(name: &str) -> bool {
    (2..=20).contains(&name.len()) && name.bytes().all(|b| b.is_ascii_lowercase())
}

pub const MAX_ABOUT_CHARS: usize = 300;

pub fn parse_policy(bytes: &[u8]) -> Result<Policy, String> {
    let p: Policy = serde_json::from_slice(bytes)
        .map_err(|e| format!("set-policy: not a policy (line {}, column {})", e.line(), e.column()))?;
    match (&p.scanner_request_id, &p.persona, p.own_maps == Some(true)) {
        (Some(id), None, false) if !valid_request_id(id) => {
            return Err("set-policy: scanner_request_id: must be vault_ followed by 32 hex characters".to_string())
        }
        (None, Some(name), false) if !valid_persona(name) => {
            return Err("set-policy: persona: 2 to 20 lowercase letters".to_string())
        }
        (Some(_), None, false) | (None, Some(_), false) | (None, None, true) => {}
        _ => return Err("set-policy: give exactly one of scanner_request_id, persona or own_maps: true".to_string()),
    }
    if let Some(name) = &p.sample {
        if !valid_persona(name) || p.own_maps != Some(true) {
            return Err("set-policy: sample: a persona name, only with own_maps".to_string());
        }
    }
    if let Some(a) = &p.about {
        if p.sample.is_none() || a.is_empty() || a.chars().count() > MAX_ABOUT_CHARS {
            return Err(format!("set-policy: about: 1 to {MAX_ABOUT_CHARS} characters, only with sample"));
        }
    }
    if let Some(i) = &p.intent {
        if !INTENTS.contains(&i.as_str()) {
            return Err(format!("set-policy: intent: one of {}", INTENTS.join(", ")));
        }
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
    /// Nationality is in a list the agent supplies when it runs the check,
    /// such as a destination's visa-free countries. The list has at least
    /// `MIN_GIVEN_LIST` countries and few distinct lists are allowed a month.
    NationalityInGivenList,
    /// Lives in one of these countries, from the bills on file.
    ResidentIn(Vec<String>),
    /// The latest address proof is at most N days old.
    AddressProofWithinDays(u32),
    /// Yearly income is at least this amount, compared to the nearest `INCOME_BAND`.
    IncomeAtLeast(Money),
    /// Yearly income is at least an amount the agent supplies at run time.
    IncomeAtLeastGiven,
    /// A vaccination is due (or overdue) within a number of days the agent
    /// gives, by a schedule the agent gives. Never says which or when.
    VaccineDueWithinGivenDays,
    /// Every vaccine in a list the agent gives is on record. The answer
    /// also names which of those listed are missing, and nothing else.
    VaccinatedAgainstGivenList,
    /// Something is due by a schedule the agent gives. The answer also names
    /// the next vaccine, its dose and the date it's due from.
    NextVaccinationGivenSchedule,
}

/// One dose in a vaccination schedule the agent supplies: due at an age in months.
#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ScheduleItem {
    pub vaccine: String,
    pub dose: u32,
    pub age_months: u32,
}

/// One dose on record.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Shot {
    pub vaccine: String,
    pub dose: u32,
    /// When it was given. Sample personas give `age_months` instead, so they never go stale.
    #[serde(default)]
    pub date: Option<String>,
    #[serde(default)]
    pub age_months: Option<u32>,
}

/// Vaccine names compare case- and space-insensitively.
pub fn vaccine_key(name: &str) -> String {
    name.split_whitespace().collect::<Vec<_>>().join(" ").to_ascii_lowercase()
}

/// Common vaccine names, single and combined, and what each protects against.
/// Schedules and records name the same doses differently ("6-in-1",
/// "DTaP-IPV-Hib-HepB", "PCV13"), so doses are matched by what they cover.
const ANTIGENS: &[(&str, &[&str])] = &[
    ("bcg", &["tuberculosis"]),
    ("hepb", &["hepatitis b"]), ("hepatitisb", &["hepatitis b"]), ("hbv", &["hepatitis b"]),
    ("hepa", &["hepatitis a"]), ("hepatitisa", &["hepatitis a"]),
    ("dtap", &["diphtheria", "tetanus", "pertussis"]), ("dtpa", &["diphtheria", "tetanus", "pertussis"]),
    ("dtp", &["diphtheria", "tetanus", "pertussis"]), ("tdap", &["diphtheria", "tetanus", "pertussis"]),
    ("dt", &["diphtheria", "tetanus"]), ("td", &["diphtheria", "tetanus"]),
    ("diphtheria", &["diphtheria"]), ("tetanus", &["tetanus"]), ("pertussis", &["pertussis"]), ("whoopingcough", &["pertussis"]),
    ("ipv", &["polio"]), ("opv", &["polio"]), ("polio", &["polio"]),
    ("hib", &["hib"]),
    ("pcv", &["pneumococcal"]), ("pcv10", &["pneumococcal"]), ("pcv13", &["pneumococcal"]), ("pcv15", &["pneumococcal"]),
    ("pcv20", &["pneumococcal"]), ("ppsv23", &["pneumococcal"]), ("pneumococcal", &["pneumococcal"]),
    ("mmr", &["measles", "mumps", "rubella"]), ("mmrv", &["measles", "mumps", "rubella", "varicella"]),
    ("measles", &["measles"]), ("mumps", &["mumps"]), ("rubella", &["rubella"]),
    ("varicella", &["varicella"]), ("chickenpox", &["varicella"]), ("vzv", &["varicella"]),
    ("6in1", &["diphtheria", "tetanus", "pertussis", "polio", "hib", "hepatitis b"]),
    ("hexavalent", &["diphtheria", "tetanus", "pertussis", "polio", "hib", "hepatitis b"]),
    ("5in1", &["diphtheria", "tetanus", "pertussis", "polio", "hib"]),
    ("pentavalent", &["diphtheria", "tetanus", "pertussis", "polio", "hib"]),
    ("4in1", &["diphtheria", "tetanus", "pertussis", "polio"]),
    ("influenza", &["influenza"]), ("flu", &["influenza"]),
    ("hpv", &["hpv"]), ("rotavirus", &["rotavirus"]), ("rota", &["rotavirus"]),
    ("yellowfever", &["yellow fever"]), ("yf", &["yellow fever"]),
    ("menacwy", &["meningococcal"]), ("menb", &["meningococcal b"]), ("meningococcal", &["meningococcal"]),
    ("je", &["japanese encephalitis"]), ("japaneseencephalitis", &["japanese encephalitis"]),
    ("typhoid", &["typhoid"]), ("rabies", &["rabies"]), ("cholera", &["cholera"]),
];

fn alias(word: &str) -> Option<&'static [&'static str]> {
    ANTIGENS.iter().find(|(a, _)| *a == word).map(|(_, list)| *list)
}

/// What a vaccine name protects against. A known name, or else the known
/// parts of a combined name ("DTaP-IPV-Hib-HepB (6-in-1)"); an unknown name
/// stands for itself, so it still matches the same name on record.
pub fn antigens(name: &str) -> BTreeSet<String> {
    let squash = |s: &str| s.chars().filter(|c| c.is_ascii_alphanumeric()).collect::<String>().to_ascii_lowercase();
    if let Some(list) = alias(&squash(name)) {
        return list.iter().map(|a| a.to_string()).collect();
    }
    let mut out = BTreeSet::new();
    for part in name.split(|c: char| !c.is_ascii_alphanumeric() && c != ' ') {
        let whole = squash(part);
        if let Some(list) = alias(&whole) {
            out.extend(list.iter().map(|a| a.to_string()));
            continue;
        }
        for word in part.split_whitespace() {
            if let Some(list) = alias(&squash(word)) {
                out.extend(list.iter().map(|a| a.to_string()));
            }
        }
    }
    if out.is_empty() {
        out.insert(vaccine_key(name));
    }
    out
}

/// Doses on record that cover this antigen: the number of entries, or the
/// highest dose number recorded, whichever is more. Records list either each
/// dose or the latest one.
fn doses_covering(shots: &[Shot], antigen: &str) -> u32 {
    let covering: Vec<&Shot> = shots.iter().filter(|s| antigens(&s.vaccine).contains(antigen)).collect();
    (covering.len() as u32).max(covering.iter().map(|s| s.dose).max().unwrap_or(0))
}

/// An amount in a currency's main unit (dollars, not cents).
#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Money {
    pub amount: u64,
    pub currency: String,
}

/// What a check needs from the agent when it runs.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub enum Param {
    Date,
    Countries,
    Amount,
    Days,
    Schedule,
    Vaccines,
}

impl Param {
    pub fn name(self) -> &'static str {
        match self {
            Param::Date => "date",
            Param::Countries => "countries",
            Param::Amount => "amount",
            Param::Days => "days",
            Param::Schedule => "schedule",
            Param::Vaccines => "vaccines",
        }
    }

    /// How many approved checks may take this value at run time.
    pub fn max_checks(self) -> usize {
        match self {
            Param::Schedule => 2,
            _ => MAX_DATE_PARAM_CHECKS,
        }
    }
}

impl Test {
    pub fn params(&self) -> &'static [Param] {
        match self {
            Test::PassportValidOnGivenDate => &[Param::Date],
            Test::NationalityInGivenList => &[Param::Countries],
            Test::IncomeAtLeastGiven => &[Param::Amount],
            Test::VaccineDueWithinGivenDays => &[Param::Days, Param::Schedule],
            Test::VaccinatedAgainstGivenList => &[Param::Vaccines],
            Test::NextVaccinationGivenSchedule => &[Param::Schedule],
            _ => &[],
        }
    }
}

/// What the agent supplied when it ran a check, validated by `run_params`.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Params {
    pub date: Option<Date>,
    pub countries: Option<Vec<String>>,
    pub amount: Option<Money>,
    pub days: Option<u32>,
    pub schedule: Option<Vec<ScheduleItem>>,
    /// Normalised with `vaccine_key`, sorted and de-duplicated.
    pub vaccines: Option<Vec<String>>,
}

/// What the agent sent with `run-check`, before validation.
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct RunInput {
    #[serde(default)]
    pub date: Option<String>,
    #[serde(default)]
    pub countries: Option<Vec<String>>,
    #[serde(default)]
    pub amount: Option<u64>,
    #[serde(default)]
    pub currency: Option<String>,
    #[serde(default)]
    pub days: Option<u32>,
    #[serde(default)]
    pub schedule: Option<Vec<ScheduleItem>>,
    #[serde(default)]
    pub vaccines: Option<Vec<String>>,
}

impl Params {
    pub fn date(d: Date) -> Self {
        Params { date: Some(d), ..Params::default() }
    }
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

    pub fn params(&self) -> BTreeSet<Param> {
        self.tests().iter().flat_map(|t| t.params().iter().copied()).collect()
    }
}

fn valid_currency(c: &str) -> bool {
    c.len() == 3 && c.bytes().all(|b| b.is_ascii_uppercase())
}

fn normalise_countries(list: &[String], op: &str) -> Result<Vec<String>, String> {
    let mut norm = BTreeSet::new();
    for code in list {
        norm.insert(alpha2(code).ok_or_else(|| format!("{op}: {code:?} is not an ISO country code"))?.to_string());
    }
    Ok(norm.into_iter().collect())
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
            Test::NationalityIn(list) | Test::NationalityNotIn(list) | Test::ResidentIn(list) => {
                if list.is_empty() || list.len() > MAX_COUNTRIES_PER_LIST {
                    return Err(format!("{op}: a country list has 1 to {MAX_COUNTRIES_PER_LIST} countries"));
                }
                *list = normalise_countries(list, op)?;
            }
            Test::AddressProofWithinDays(n) if !(1..=730).contains(n) => {
                return Err(format!("{op}: address_proof_within_days: between 1 and 730"));
            }
            Test::IncomeAtLeast(m) if m.amount == 0 || !valid_currency(&m.currency) => {
                return Err(format!("{op}: income_at_least: {{ amount: a whole number above 0, currency: like \"SGD\" }}"));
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
    let params: Vec<Param> = tests.iter().flat_map(|t| t.params().iter().copied()).collect();
    if params.len() != params.iter().collect::<BTreeSet<_>>().len() {
        return Err(format!("{op}: a check takes each run-time value (date, countries, amount, days, schedule, vaccines) at most once"));
    }
    Ok(c)
}

/// The cuts a set of checks makes on each field. The budget is on these.
#[derive(Debug, Default)]
struct Cuts {
    ages: BTreeSet<u32>,
    nationality_lists: BTreeSet<Vec<String>>,
    validity: BTreeSet<String>,
    residence_lists: BTreeSet<Vec<String>>,
    recency: BTreeSet<u32>,
    incomes: BTreeSet<Money>,
    param_checks: BTreeMap<Param, usize>,
}

fn cuts<'a>(checks: impl Iterator<Item = &'a Check>) -> Cuts {
    let mut c = Cuts::default();
    for check in checks {
        for p in check.params() {
            *c.param_checks.entry(p).or_default() += 1;
        }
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
                Test::ResidentIn(l) => {
                    c.residence_lists.insert(l.clone());
                }
                Test::AddressProofWithinDays(n) => {
                    c.recency.insert(*n);
                }
                Test::IncomeAtLeast(m) => {
                    c.incomes.insert(m.clone());
                }
                Test::PassportValidOnGivenDate
                | Test::NationalityInGivenList
                | Test::IncomeAtLeastGiven
                | Test::VaccineDueWithinGivenDays
                | Test::VaccinatedAgainstGivenList
                | Test::NextVaccinationGivenSchedule => {}
            }
        }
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
    if c.residence_lists.len() > MAX_RESIDENCE_LISTS {
        return over("different lists of countries you might live in", MAX_RESIDENCE_LISTS);
    }
    if c.recency.len() > MAX_RECENCY_CUTS {
        return over("different address-proof ages", MAX_RECENCY_CUTS);
    }
    if c.incomes.len() > MAX_INCOME_CUTS {
        return over("different income thresholds", MAX_INCOME_CUTS);
    }
    for (p, n) in &c.param_checks {
        if *n > p.max_checks() {
            return over(&format!("check that takes a {} when it runs", p.name()), p.max_checks());
        }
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
            Test::NationalityInGivenList => format!(
                "whether you are a citizen of one of the countries in a list your agent gives, such as a destination's visa-free list \
                 (at least {MIN_GIVEN_LIST} countries; at most {MAX_LISTS_PER_MONTH} different lists a month)"
            ),
            Test::ResidentIn(l) if l.len() == 1 => format!("whether you live in {}", l[0]),
            Test::ResidentIn(l) => format!("whether you live in one of: {}", l.join(", ")),
            Test::AddressProofWithinDays(n) => format!("whether your latest address proof is at most {n} days old"),
            Test::IncomeAtLeast(m) => format!(
                "whether your yearly income is at least {} {}, to the nearest {INCOME_BAND}",
                m.amount, m.currency
            ),
            Test::IncomeAtLeastGiven => format!(
                "whether your yearly income is at least an amount your agent gives, to the nearest {INCOME_BAND} \
                 (at most {MAX_AMOUNTS_PER_MONTH} different amounts a month)"
            ),
            Test::VaccineDueWithinGivenDays => format!(
                "whether a vaccination is due within a number of days your agent picks, by a schedule it gives \
                 (at most {MAX_HEALTH_VALUES_PER_MONTH} different windows and schedules a month)"
            ),
            Test::VaccinatedAgainstGivenList => {
                "which of the vaccines your agent names are missing from your records, and nothing else".to_string()
            }
            Test::NextVaccinationGivenSchedule => format!(
                "which vaccination is due next and from what date, by a schedule your agent gives \
                 (at most {MAX_HEALTH_VALUES_PER_MONTH} different schedules a month)"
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
                        "takes_date": c.check.params().contains(&Param::Date),
                        "takes": c.check.params().into_iter().map(Param::name).collect::<Vec<_>>(),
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

/// The fields tests read. Nothing else is kept.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct VaultData {
    pub has_passport: bool,
    pub has_bills: bool,
    pub date_of_birth: Field,
    pub nationality: Field,
    pub date_of_expiry: Field,
    pub residence_country: Field,
    pub address_proof_date: Field,
    /// Sample personas give the proof's age instead of a date, so they never go stale.
    pub address_proof_age_days: Option<i64>,
    pub annual_income: Field,
    pub income_currency: Field,
    pub has_health: bool,
    pub child_date_of_birth: Field,
    /// Sample personas give the child's age instead of a birth date, so the sample never goes stale.
    pub child_age_days: Option<i64>,
    /// `None` when the record has no readable vaccination list.
    pub vaccinations: Option<Vec<Shot>>,
    /// Sample data (a persona, or a persona's copy in the user's own maps).
    pub sample: bool,
}

impl VaultData {
    /// What is on file, for `vault-state`: kinds of document, never values.
    pub fn on_file(&self) -> Vec<&'static str> {
        let mut v = Vec::new();
        if self.has_passport {
            v.push("passport");
        }
        if self.has_bills {
            v.push("bills");
        }
        if self.has_health {
            v.push("health");
        }
        v
    }
}

/// Reads the user's data from a scanner record. The record must belong to the
/// calling user; a record owned by anyone else reads as "nothing on file".
pub fn data_from_scan(record: &[u8], caller_hex: &str) -> Option<VaultData> {
    data_from_record(record, Some(caller_hex))
}

/// Reads a sample persona's record, which belongs to no one.
pub fn data_from_persona(record: &[u8]) -> Option<VaultData> {
    data_from_record(record, None)
}

#[derive(Debug, Deserialize)]
struct Document {
    doc_type: String,
    fields: BTreeMap<String, RawField>,
    /// A copy of a sample persona's document: its relative dates are trusted.
    #[serde(default)]
    sample: bool,
}

#[derive(Debug, Deserialize)]
struct RawField {
    value: String,
    validated: bool,
    #[serde(default)]
    user_edited: bool,
}

fn data_from_record(record: &[u8], owner: Option<&str>) -> Option<VaultData> {
    #[derive(Deserialize)]
    struct Record {
        owner: String,
        submission: Submission,
    }
    #[derive(Deserialize)]
    struct Submission {
        documents: Vec<Document>,
    }

    let record: Record = serde_json::from_slice(record).ok()?;
    match owner {
        Some(caller) if !record.owner.eq_ignore_ascii_case(caller) => return None,
        None if record.owner != "persona" => return None,
        _ => {}
    }
    data_from_documents(&record.submission.documents, owner.is_none())
}

/// Reads the documents from the user's own maps: one JSON document per entry
/// (`{ doc_type, fields, sample? }`). An empty entry is a removed document.
/// The maps are the user's own, so no owner check: what's there is theirs.
pub fn data_from_entries(entries: &[Vec<u8>]) -> Option<VaultData> {
    let docs: Vec<Document> = entries.iter().filter(|e| !e.is_empty()).filter_map(|e| serde_json::from_slice(e).ok()).collect();
    let sample = !docs.is_empty() && docs.iter().all(|d| d.sample);
    let mut data = data_from_documents(&docs, sample)?;
    data.sample = sample;
    Some(data)
}

/// The fields checks read, from whichever documents hold them. `relative`
/// allows sample-only fields that give ages instead of dates.
fn data_from_documents(docs: &[Document], relative: bool) -> Option<VaultData> {
    let find = |kinds: &[&str]| docs.iter().find(|d| kinds.contains(&d.doc_type.as_str()));
    let passport = find(&["passport"]);
    let bill = find(&["bill", "bills"]);
    let bank = find(&["bank_statement", "bills"]);
    let birth = find(&["birth_certificate", "health"]);
    let jabs = find(&["vaccination_record", "health"]);
    if [passport, bill, bank, birth, jabs].iter().all(Option::is_none) {
        return None;
    }
    let field = |doc: Option<&Document>, key: &str| match doc.and_then(|d| d.fields.get(key)) {
        Some(f) if f.validated || f.user_edited => Field::Confirmed(f.value.clone()),
        Some(_) => Field::Unconfirmed,
        None => Field::Missing,
    };
    let relative_days = |doc: Option<&Document>, key: &str| match (relative, field(doc, key)) {
        (true, Field::Confirmed(v)) => v.parse().ok(),
        _ => None,
    };
    Some(VaultData {
        has_passport: passport.is_some(),
        has_bills: bill.is_some() || bank.is_some(),
        date_of_birth: field(passport, "date_of_birth"),
        nationality: field(passport, "nationality"),
        date_of_expiry: field(passport, "date_of_expiry"),
        residence_country: field(bill, "residence_country"),
        address_proof_date: field(bill, "address_proof_date"),
        address_proof_age_days: relative_days(bill, "address_proof_age_days"),
        annual_income: field(bank, "annual_income"),
        income_currency: field(bank, "income_currency"),
        has_health: birth.is_some() || jabs.is_some(),
        child_date_of_birth: field(birth, "child_date_of_birth"),
        child_age_days: relative_days(birth, "child_age_days"),
        vaccinations: match field(jabs, "vaccinations") {
            Field::Confirmed(v) => serde_json::from_str(&v).ok(),
            _ => None,
        },
        sample: relative,
    })
}

/// Validates what the agent supplied for a run against what the check takes.
pub fn run_params(check: &Check, input: &RunInput) -> Result<Params, String> {
    let wants = check.params();
    let mut out = Params::default();
    let unwanted = |p: Param| Err(format!("run-check: this check takes no {}", p.name()));
    match (wants.contains(&Param::Date), input.date.as_deref()) {
        (true, Some(d)) => out.date = Some(parse_date(d).ok_or("run-check: date must be YYYY-MM-DD")?),
        (true, None) => return Err("run-check: this check needs a date (YYYY-MM-DD)".to_string()),
        (false, Some(_)) => return unwanted(Param::Date),
        (false, None) => {}
    }
    match (wants.contains(&Param::Countries), input.countries.as_deref()) {
        (true, Some(list)) => {
            let norm = normalise_countries(list, "run-check")?;
            if !(MIN_GIVEN_LIST..=MAX_GIVEN_LIST).contains(&norm.len()) {
                return Err(format!(
                    "run-check: countries: give the full list, {MIN_GIVEN_LIST} to {MAX_GIVEN_LIST} different countries"
                ));
            }
            out.countries = Some(norm);
        }
        (true, None) => return Err("run-check: this check needs countries (a list of ISO country codes)".to_string()),
        (false, Some(_)) => return unwanted(Param::Countries),
        (false, None) => {}
    }
    match (wants.contains(&Param::Amount), input.amount, input.currency.as_deref()) {
        (true, Some(a), Some(c)) if a > 0 && valid_currency(c) => {
            out.amount = Some(Money { amount: a, currency: c.to_string() });
        }
        (true, _, _) => {
            return Err("run-check: this check needs amount (a whole number above 0) and currency (like \"SGD\")".to_string())
        }
        (false, None, None) => {}
        (false, _, _) => return unwanted(Param::Amount),
    }
    match (wants.contains(&Param::Days), input.days) {
        (true, Some(d)) if (1..=MAX_DUE_WINDOW_DAYS).contains(&d) => out.days = Some(d),
        (true, _) => return Err(format!("run-check: this check needs days, 1 to {MAX_DUE_WINDOW_DAYS}")),
        (false, Some(_)) => return unwanted(Param::Days),
        (false, None) => {}
    }
    match (wants.contains(&Param::Schedule), &input.schedule) {
        (true, Some(items)) => {
            let ok = (1..=MAX_SCHEDULE_ITEMS).contains(&items.len())
                && items.iter().all(|i| {
                    let k = vaccine_key(&i.vaccine);
                    (2..=40).contains(&k.len()) && (1..=10).contains(&i.dose) && i.age_months <= 216
                });
            if !ok {
                return Err(format!(
                    "run-check: schedule: 1 to {MAX_SCHEDULE_ITEMS} items of {{ vaccine, dose (1 to 10), age_months (0 to 216) }}"
                ));
            }
            // Names are kept as given, so the answer uses the schedule's own words.
            let mut norm: Vec<ScheduleItem> = items
                .iter()
                .map(|i| ScheduleItem { vaccine: i.vaccine.split_whitespace().collect::<Vec<_>>().join(" "), dose: i.dose, age_months: i.age_months })
                .collect();
            norm.sort_by_key(|i| (vaccine_key(&i.vaccine), i.dose, i.age_months));
            norm.dedup_by_key(|i| (vaccine_key(&i.vaccine), i.dose, i.age_months));
            out.schedule = Some(norm);
        }
        (true, None) => return Err("run-check: this check needs a schedule".to_string()),
        (false, Some(_)) => return unwanted(Param::Schedule),
        (false, None) => {}
    }
    match (wants.contains(&Param::Vaccines), &input.vaccines) {
        (true, Some(list)) => {
            let norm: BTreeSet<String> = list.iter().map(|v| vaccine_key(v)).filter(|v| v.len() >= 2).collect();
            if norm.is_empty() || norm.len() > MAX_VACCINES_PER_LIST {
                return Err(format!("run-check: vaccines: 1 to {MAX_VACCINES_PER_LIST} vaccine names"));
            }
            out.vaccines = Some(norm.into_iter().collect());
        }
        (true, None) => return Err("run-check: this check needs vaccines (a list of vaccine names)".to_string()),
        (false, Some(_)) => return unwanted(Param::Vaccines),
        (false, None) => {}
    }
    Ok(out)
}

/// The run-time values a run used, each with its monthly allowance, for `note_param`.
pub fn param_log(p: &Params) -> Vec<(Param, String, usize)> {
    let mut v = Vec::new();
    if let Some(d) = p.date {
        v.push((Param::Date, format_date(d), MAX_DATES_PER_MONTH));
    }
    if let Some(l) = &p.countries {
        v.push((Param::Countries, l.join(","), MAX_LISTS_PER_MONTH));
    }
    if let Some(m) = &p.amount {
        v.push((Param::Amount, format!("{} {}", m.amount, m.currency), MAX_AMOUNTS_PER_MONTH));
    }
    if let Some(d) = p.days {
        v.push((Param::Days, d.to_string(), MAX_HEALTH_VALUES_PER_MONTH));
    }
    if let Some(sch) = &p.schedule {
        let canon = sch.iter().map(|i| format!("{}#{}@{}", vaccine_key(&i.vaccine), i.dose, i.age_months)).collect::<Vec<_>>().join(",");
        v.push((Param::Schedule, canon, MAX_HEALTH_VALUES_PER_MONTH));
    }
    if let Some(l) = &p.vaccines {
        v.push((Param::Vaccines, l.join(","), MAX_HEALTH_VALUES_PER_MONTH));
    }
    v
}

/// Adds whole months to a date, keeping the day where the month allows.
pub fn add_months((y, m, d): Date, months: u32) -> Date {
    let total = y * 12 + i64::from(m - 1) + i64::from(months);
    let (ny, nm) = (total.div_euclid(12), (total.rem_euclid(12) + 1) as u32);
    let last = (28..=31).rev().find(|&day| parse_date(&format!("{ny:04}-{nm:02}-{day:02}")).is_some()).unwrap_or(28);
    (ny, nm, d.min(last))
}

/// The earliest dose in the schedule not yet on record, with the date it's due
/// from. A dose counts as given when every disease the scheduled vaccine
/// covers has at least that many doses on record, whatever they were called.
pub fn next_due(p: &VaultData, schedule: &[ScheduleItem], today: Date) -> Result<Option<(ScheduleItem, Date)>, &'static str> {
    let dob = match (p.child_age_days, &p.child_date_of_birth) {
        (Some(days), _) => add_days(today, -days),
        (None, Field::Confirmed(v)) => parse_date(v).ok_or("child_date_of_birth")?,
        _ => return Err("child_date_of_birth"),
    };
    let shots = p.vaccinations.as_ref().ok_or("vaccinations")?;
    let given = |item: &ScheduleItem| antigens(&item.vaccine).iter().all(|a| doses_covering(shots, a) >= item.dose);
    Ok(schedule
        .iter()
        .filter(|i| !given(i))
        .map(|i| (i.clone(), add_months(dob, i.age_months)))
        .min_by(|a, b| (a.1, &a.0).cmp(&(b.1, &b.0))))
}

/// Vaccines from `wanted` with something they cover not on record at all.
pub fn missing_vaccines(p: &VaultData, wanted: &[String]) -> Result<Vec<String>, &'static str> {
    let shots = p.vaccinations.as_ref().ok_or("vaccinations")?;
    Ok(wanted.iter().filter(|w| antigens(w).iter().any(|a| doses_covering(shots, a) == 0)).cloned().collect())
}

/// The extra answer some health checks give, besides yes or no: which of the
/// named vaccines are missing, or which dose is next and from when.
pub fn details(check: &Check, p: &VaultData, params: &Params, today: Date) -> Option<Value> {
    let mut out = serde_json::Map::new();
    for t in check.tests() {
        match t {
            Test::VaccinatedAgainstGivenList => {
                if let Ok(m) = missing_vaccines(p, params.vaccines.as_deref().unwrap_or(&[])) {
                    out.insert("missing".into(), json!(m));
                }
            }
            Test::NextVaccinationGivenSchedule => {
                if let Ok(next) = next_due(p, params.schedule.as_deref().unwrap_or(&[]), today) {
                    out.insert(
                        "next".into(),
                        next.map_or(Value::Null, |(i, d)| {
                            json!({ "vaccine": i.vaccine, "dose": i.dose, "due_from": format_date(d), "overdue": d < today })
                        }),
                    );
                }
            }
            _ => {}
        }
    }
    (!out.is_empty()).then_some(Value::Object(out))
}

/// Compares income with `min` to the nearest band: certain yes, certain no,
/// or `Err("income_close")` when the band straddles the threshold.
fn income_at_least(p: &VaultData, min: &Money) -> Result<bool, &'static str> {
    let confirmed = |f: &Field| match f {
        Field::Confirmed(v) => Some(v.clone()),
        _ => None,
    };
    let income: u64 = confirmed(&p.annual_income).and_then(|v| v.parse().ok()).ok_or("annual_income")?;
    let currency = confirmed(&p.income_currency).ok_or("income_currency")?;
    if currency != min.currency {
        return Err("income_other_currency");
    }
    let floor = income / INCOME_BAND * INCOME_BAND;
    if floor >= min.amount {
        Ok(true)
    } else if floor + INCOME_BAND <= min.amount {
        Ok(false)
    } else {
        Err("income_close")
    }
}

/// One test's outcome: `Err(field)` when the passport can't answer it.
fn evaluate(t: &Test, p: &VaultData, today: Date, params: &Params) -> Result<bool, &'static str> {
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
        Test::NationalityInGivenList => {
            let l = params.countries.as_ref().ok_or("countries")?;
            let nat = confirmed(&p.nationality).as_deref().and_then(alpha2).ok_or("nationality")?;
            Ok(l.iter().any(|c| c == nat))
        }
        Test::ResidentIn(l) => {
            let home = confirmed(&p.residence_country).as_deref().and_then(alpha2).ok_or("residence_country")?;
            Ok(l.iter().any(|c| c == home))
        }
        Test::AddressProofWithinDays(n) => {
            let age = match p.address_proof_age_days {
                Some(a) => a,
                None => {
                    let d = confirmed(&p.address_proof_date).and_then(|v| parse_date(&v)).ok_or("address_proof_date")?;
                    days_from_civil(today) - days_from_civil(d)
                }
            };
            Ok((0..=i64::from(*n)).contains(&age))
        }
        Test::IncomeAtLeast(m) => income_at_least(p, m),
        Test::IncomeAtLeastGiven => income_at_least(p, params.amount.as_ref().ok_or("amount")?),
        Test::VaccineDueWithinGivenDays => {
            let days = params.days.ok_or("days")?;
            let next = next_due(p, params.schedule.as_deref().ok_or("schedule")?, today)?;
            Ok(next.is_some_and(|(_, due)| due <= add_days(today, i64::from(days))))
        }
        Test::VaccinatedAgainstGivenList => Ok(missing_vaccines(p, params.vaccines.as_deref().ok_or("vaccines")?)?.is_empty()),
        Test::NextVaccinationGivenSchedule => Ok(next_due(p, params.schedule.as_deref().ok_or("schedule")?, today)?.is_some()),
        Test::PassportValidOn(d) => Ok(parse_date(d).ok_or("date")? <= expiry()?),
        Test::PassportValidForDays(n) => Ok(add_days(today, i64::from(*n)) <= expiry()?),
        Test::PassportValidOnGivenDate => Ok(params.date.ok_or("date")? <= expiry()?),
    }
}

/// Runs a check. `holds` is `None` when the data can't answer; the reason
/// names the field only.
pub fn run(check: &Check, p: &VaultData, today: Date, params: &Params) -> (Option<bool>, Option<String>) {
    let mut results = Vec::new();
    for t in check.tests() {
        match evaluate(t, p, today, params) {
            Ok(b) => results.push(b),
            Err(field) => {
                let why = match field {
                    "date" => "this check needs a date (YYYY-MM-DD) when it runs".to_string(),
                    "countries" => "this check needs a country list when it runs".to_string(),
                    "amount" => "this check needs an amount and currency when it runs".to_string(),
                    "days" | "schedule" | "vaccines" => format!("this check needs {field} when it runs"),
                    "income_close" => format!(
                        "the income is too close to this amount to tell; the vault only compares to the nearest {INCOME_BAND}"
                    ),
                    "income_other_currency" => "the statements are in a different currency from this amount".to_string(),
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
// Each argument is one output field; a struct would only rename them.
#[allow(clippy::too_many_arguments)]
pub fn run_output(
    name: &str,
    holds: Option<bool>,
    reason: Option<String>,
    source: &str,
    today: Date,
    checks_left_today: u32,
    launch_offer: bool,
    details: Option<Value>,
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
    if let (Some(true | false), Some(d)) = (holds, details) {
        v["details"] = d;
    }
    if launch_offer {
        v["launch_offer"] = Value::String(LAUNCH_OFFER.to_string());
    }
    v
}

/// Sample data is public, so the monthly limits on distinct run-time values only
/// need to keep a demo from looking unlimited, not to protect anything: they're
/// raised so people trying it out don't run into them.
pub const SAMPLE_PARAM_FACTOR: usize = 4;

pub fn param_limit(max: usize, sample: bool) -> usize {
    if sample { max * SAMPLE_PARAM_FACTOR } else { max }
}

/// Records a run-time value (date, country list, amount) asked of a check this
/// month. Refuses a new one once the month's allowance is used; repeating one is free.
pub fn note_param(asked: &mut Vec<String>, value: &str, max: usize, kind: Param) -> Result<(), String> {
    if asked.iter().any(|d| d == value) {
        return Ok(());
    }
    if asked.len() >= max {
        let what = match kind {
            Param::Date => "dates",
            Param::Countries => "country lists",
            Param::Amount => "amounts",
            Param::Days => "time windows",
            Param::Schedule => "schedules",
            Param::Vaccines => "vaccine lists",
        };
        return Err(format!(
            "run-check: this check has been asked about {max} different {what} this month; \
             ask about one of those again, or wait until next month"
        ));
    }
    asked.push(value.to_string());
    Ok(())
}

/// Dates only, as before; kept for callers that log a date.
pub fn note_date(asked: &mut Vec<String>, date: &str) -> Result<(), String> {
    note_param(asked, date, MAX_DATES_PER_MONTH, Param::Date)
}

/// The `vault-state` output: whether the vault is ready, what kinds of data are on file, and the user's checks. No values.
pub fn state_output(policy: Option<&Policy>, on_file: &[&str], checks: &CheckSet, checks_left_today: u32) -> Value {
    let passport_on_file = on_file.contains(&"passport");
    match policy {
        None => json!({
            "ready": false,
            "passport_on_file": false,
            "on_file": [],
            "checks": [],
            "checks_left_today": 0,
            "next_step": "The user has not connected a vault yet; send them the setup link.",
        }),
        Some(p) => {
            let mut v = json!({
                "ready": !on_file.is_empty(),
                "passport_on_file": passport_on_file,
                "on_file": on_file,
                "checks": checks.view(),
                "checks_left_today": checks_left_today,
                "source": p.source(),
            });
            if let Some(a) = &p.about {
                v["about_the_user"] = Value::String(a.clone());
            }
            v
        }
    }
}

pub fn usage_key(caller_hex: &str, today: Date) -> String {
    format!("{caller_hex}:{}", format_date(today))
}

pub fn dates_key(caller_hex: &str, check: &str, today: Date) -> String {
    format!("{caller_hex}:dates:{check}:{:04}-{:02}", today.0, today.1)
}

/// The monthly log of one kind of run-time value. Dates keep their old key.
pub fn param_key(caller_hex: &str, kind: Param, check: &str, today: Date) -> String {
    match kind {
        Param::Date => dates_key(caller_hex, check, today),
        k => format!("{caller_hex}:{}:{check}:{:04}-{:02}", k.name(), today.0, today.1),
    }
}

// ---------------------------------------------------------------- launch interest

/// What the agent adds after an answer from sample data, until the user says yes or no.
pub const LAUNCH_OFFER: &str =
    "That was sample data. Want this with your real data? Say yes and I'll get your account on the priority list for launch day.";
/// What the agent tells the user once they're on the list.
pub const LAUNCH_DONE: &str =
    "Done! 🎉 Your account is on the priority list. When Only Vault AI launches live, you'll be among the first in.";
/// What the agent tells the user when they say no.
pub const LAUNCH_DECLINED: &str =
    "No problem, I won't ask again. If you change your mind, press I want this launched on your manage page.";
/// Key of the single record listing who asked; each user's yes-or-no flag uses `answered_key`.
pub const LAUNCH_LIST_KEY: &str = "list";

/// Set once the user has answered the launch offer, yes or no. A new key rather
/// than 0.8's `offered:` flag, so accounts that saw the offer and never answered get asked again.
pub fn answered_key(caller_hex: &str) -> String {
    format!("answered:{caller_hex}")
}

/// The user's answer to the launch offer: yes unless they said no. A missing answer
/// is yes, so the page's "I want this launched" button and 0.8 agents keep working.
pub fn launch_said_yes(raw: Option<&str>) -> Result<bool, String> {
    match raw.map(str::trim) {
        None | Some("yes") => Ok(true),
        Some("no") => Ok(false),
        Some(_) => Err("request-launch: answer is \"yes\" or \"no\"".to_string()),
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct LaunchEntry {
    /// The account, `did:t3n:<hex>`.
    pub account: String,
    pub ai: String,
    pub data: String,
    pub on: String,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct LaunchList {
    pub entries: Vec<LaunchEntry>,
}

/// The `ai` a request names: a short slug, or "unknown".
pub fn launch_ai(raw: Option<&str>) -> String {
    match raw.map(str::trim) {
        Some(a) if (1..=20).contains(&a.len()) && a.bytes().all(|b| matches!(b, b'a'..=b'z' | b'0'..=b'9' | b'-')) => a.to_string(),
        _ => "unknown".to_string(),
    }
}

impl LaunchList {
    /// Adds the account once. Returns false if it was already on the list.
    pub fn join(&mut self, entry: LaunchEntry) -> bool {
        if self.entries.iter().any(|e| e.account == entry.account) {
            return false;
        }
        self.entries.push(entry);
        true
    }

    /// Totals and the priority list, for the operator only.
    pub fn summary(&self) -> Value {
        let mut by_ai: BTreeMap<&str, u32> = BTreeMap::new();
        let mut by_data: BTreeMap<&str, u32> = BTreeMap::new();
        for e in &self.entries {
            *by_ai.entry(&e.ai).or_default() += 1;
            *by_data.entry(&e.data).or_default() += 1;
        }
        json!({ "total": self.entries.len(), "by_ai": by_ai, "by_data": by_data, "accounts": self.entries })
    }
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
