use only_vault_ai::claims::*;

// A sample persona with a passport (GB, born 1990, expires 2031) and bills
// (lives in Singapore, address proof 20 days old, SGD 72,000 a year).
const PERSONA: &str = r#"{"owner":"persona","received_at":0,"submission":{"schema":"pde.submission/v1","documents":[
 {"doc_type":"passport","fields":{
   "nationality":{"value":"GBR","validated":true},
   "date_of_birth":{"value":"1990-04-12","validated":true},
   "date_of_expiry":{"value":"2031-04-11","validated":true}}},
 {"doc_type":"bills","fields":{
   "residence_country":{"value":"SGP","validated":true},
   "address_proof_age_days":{"value":"20","validated":true},
   "annual_income":{"value":"72000","validated":true},
   "income_currency":{"value":"SGD","validated":true}}}]}}"#;
const TODAY: Date = (2026, 12, 2);

fn data() -> VaultData {
    data_from_persona(PERSONA.as_bytes()).unwrap()
}

fn check(json: &str) -> Check {
    parse_check(json.as_bytes(), "test").unwrap()
}

fn money(amount: u64, currency: &str) -> Params {
    Params { amount: Some(Money { amount, currency: currency.into() }), ..Params::default() }
}

/// Japan's visa-free list, abridged to the countries the tests need plus enough to pass the minimum.
fn visa_free() -> Vec<String> {
    ["GB", "US", "SG", "FR", "DE", "AU", "NZ", "CA", "IE", "IT", "ES", "NL"].iter().map(|s| s.to_string()).collect()
}

#[test]
fn persona_reports_both_kinds_of_data() {
    assert_eq!(data().on_file(), vec!["passport", "bills"]);
    let bills_only = PERSONA.replace(r#""doc_type":"passport""#, r#""doc_type":"other""#);
    assert_eq!(data_from_persona(bills_only.as_bytes()).unwrap().on_file(), vec!["bills"]);
}

#[test]
fn visa_check_takes_the_agents_list_once_approved() {
    let c = check(r#"{"name":"visa-free-entry","purpose":"Travel: can this passport enter without a visa","all":["nationality_in_given_list"]}"#);
    assert_eq!(c.params().into_iter().collect::<Vec<_>>(), vec![Param::Countries]);
    let p = run_params(&c, &RunInput { countries: Some(visa_free()), ..RunInput::default() }).unwrap();
    assert_eq!(run(&c, &data(), TODAY, &p), (Some(true), None));
    let not_gb: Vec<String> = visa_free().into_iter().filter(|c| c != "GB").chain(["BR".to_string()]).collect();
    let p = run_params(&c, &RunInput { countries: Some(not_gb.clone()), ..RunInput::default() }).unwrap();
    assert_eq!(run(&c, &data(), TODAY, &p).0, Some(false));
}

#[test]
fn visa_lists_must_be_long_and_few() {
    let c = check(r#"{"name":"visa-free-entry","purpose":"p","all":["nationality_in_given_list"]}"#);
    let short: Vec<String> = vec!["GB".into(), "gbr".into(), "US".into()];
    assert!(run_params(&c, &RunInput { countries: Some(short.clone()), ..RunInput::default() }).is_err(), "a short list could single out a country");
    let dupes: Vec<String> = std::iter::repeat_n("GB".to_string(), 12).collect();
    assert!(run_params(&c, &RunInput { countries: Some(dupes.clone()), ..RunInput::default() }).is_err(), "duplicates don't count towards the minimum");
    assert!(run_params(&c, &RunInput::default()).is_err());
    assert!(run_params(&c, &RunInput { date: Some("2027-01-01".into()), countries: Some(visa_free()), ..RunInput::default() }).is_err(), "no date on a list check");

    let mut asked = Vec::new();
    for i in 0..MAX_LISTS_PER_MONTH {
        note_param(&mut asked, &format!("list-{i}"), MAX_LISTS_PER_MONTH, Param::Countries).unwrap();
    }
    note_param(&mut asked, "list-0", MAX_LISTS_PER_MONTH, Param::Countries).expect("repeating a list is free");
    assert!(note_param(&mut asked, "list-new", MAX_LISTS_PER_MONTH, Param::Countries).is_err());
}

#[test]
fn income_is_compared_only_to_the_nearest_band() {
    let c = check(r#"{"name":"income-at-least","purpose":"Loans and cards: minimum yearly income","all":["income_at_least_given"]}"#);
    let d = data(); // 72,000 SGD: band 70,000 to 80,000
    assert_eq!(run(&c, &d, TODAY, &money(30_000, "SGD")).0, Some(true));
    assert_eq!(run(&c, &d, TODAY, &money(70_000, "SGD")).0, Some(true));
    assert_eq!(run(&c, &d, TODAY, &money(80_000, "SGD")).0, Some(false));
    assert_eq!(run(&c, &d, TODAY, &money(120_000, "SGD")).0, Some(false));
    let (holds, reason) = run(&c, &d, TODAY, &money(75_000, "SGD"));
    assert_eq!(holds, None, "75,000 is inside the band: no answer, so no finer cut");
    assert!(reason.unwrap().contains("nearest 10000"));
    let (holds, reason) = run(&c, &d, TODAY, &money(30_000, "USD"));
    assert_eq!(holds, None);
    assert!(!reason.unwrap().contains("SGD"), "the reason never names the currency on file");
    assert!(run_params(&c, &RunInput { amount: Some(30_000), currency: Some("sgd".into()), ..RunInput::default() }).is_err(), "currency is three capitals");
    assert!(run_params(&c, &RunInput { amount: Some(0), currency: Some("SGD".into()), ..RunInput::default() }).is_err());
}

#[test]
fn residence_and_address_proof() {
    let d = data();
    assert_eq!(run(&check(r#"{"name":"lives-in-sg","purpose":"p","all":[{"resident_in":["SGP"]}]}"#), &d, TODAY, &Params::default()).0, Some(true));
    assert_eq!(run(&check(r#"{"name":"lives-in-gb","purpose":"p","all":[{"resident_in":["GB"]}]}"#), &d, TODAY, &Params::default()).0, Some(false));
    assert_eq!(run(&check(r#"{"name":"proof-90","purpose":"p","all":[{"address_proof_within_days":90}]}"#), &d, TODAY, &Params::default()).0, Some(true));
    assert_eq!(run(&check(r#"{"name":"proof-14","purpose":"p","all":[{"address_proof_within_days":14}]}"#), &d, TODAY, &Params::default()).0, Some(false));
    // A scanned bill gives a date, not an age.
    let scan = PERSONA
        .replace(r#""owner":"persona""#, r#""owner":"aa""#)
        .replace(r#""address_proof_age_days":{"value":"20""#, r#""address_proof_date":{"value":"2026-11-01""#);
    let s = data_from_scan(scan.as_bytes(), "AA").unwrap();
    assert_eq!(run(&check(r#"{"name":"proof-31","purpose":"p","all":[{"address_proof_within_days":31}]}"#), &s, TODAY, &Params::default()).0, Some(true));
    assert_eq!(run(&check(r#"{"name":"proof-30","purpose":"p","all":[{"address_proof_within_days":30}]}"#), &s, TODAY, &Params::default()).0, Some(false));
}

#[test]
fn a_loan_check_combines_passport_and_bills() {
    let c = check(r#"{"name":"sg-card-basics","purpose":"Singapore cards: 21+, resident","all":[{"age_over":21},{"resident_in":["SG"]},{"address_proof_within_days":90}]}"#);
    assert_eq!(run(&c, &data(), TODAY, &Params::default()), (Some(true), None));
}

#[test]
fn the_budget_covers_the_new_fields() {
    let mut set = CheckSet::default();
    for n in [10_000u64, 20_000, 30_000] {
        set.add(check(&format!(r#"{{"name":"inc-{n}","purpose":"p","all":[{{"income_at_least":{{"amount":{n},"currency":"SGD"}}}}]}}"#)), TODAY).unwrap();
    }
    assert!(set.propose(check(r#"{"name":"inc-4","purpose":"p","all":[{"income_at_least":{"amount":40000,"currency":"SGD"}}]}"#), TODAY).is_err());
    set.add(check(r#"{"name":"visa-a","purpose":"p","all":["nationality_in_given_list"]}"#), TODAY).unwrap();
    assert!(set.propose(check(r#"{"name":"visa-b","purpose":"p","all":["nationality_in_given_list"]}"#), TODAY).is_err(), "one list-taking check");
    set.add(check(r#"{"name":"inc-given","purpose":"p","all":["income_at_least_given"]}"#), TODAY).unwrap();
    assert!(set.propose(check(r#"{"name":"inc-given-2","purpose":"p","all":["income_at_least_given"]}"#), TODAY).is_err(), "one amount-taking check");
    assert!(parse_check(br#"{"name":"twice","purpose":"p","all":["income_at_least_given","income_at_least_given"]}"#, "t").is_err());
}

#[test]
fn outputs_carry_no_values_and_offer_launch_only_when_asked() {
    let c = check(r#"{"name":"income-at-least","purpose":"p","all":["income_at_least_given"]}"#);
    let (h, r) = run(&c, &data(), TODAY, &money(30_000, "SGD"));
    let out = run_output(&c.name, h, r, SOURCE_PERSONA, TODAY, 19, true, None).to_string();
    for secret in ["72000", "SGP", "\"SG\"", "GBR", "1990"] {
        assert!(!out.contains(secret), "output leaked {secret}: {out}");
    }
    assert!(out.contains(LAUNCH_OFFER));
    assert!(!run_output(&c.name, h, None, SOURCE_PERSONA, TODAY, 19, false, None).to_string().contains("launch_offer"));
    let mut set = CheckSet::default();
    set.add(c, TODAY).unwrap();
    let v = &set.view()[0];
    assert_eq!(v["takes"], serde_json::json!(["amount"]));
    assert_eq!(v["takes_date"], false);
}

#[test]
fn the_launch_list_holds_each_account_once() {
    let mut list = LaunchList::default();
    let entry = |acct: &str, ai: &str, data: &str| LaunchEntry { account: acct.into(), ai: ai.into(), data: data.into(), on: "2026-12-02".into() };
    assert!(list.join(entry("did:t3n:aa", "muse", "passport")));
    assert!(!list.join(entry("did:t3n:aa", "n8n", "finance")), "a second yes changes nothing");
    assert!(list.join(entry("did:t3n:bb", "n8n", "finance")));
    let s = list.summary();
    assert_eq!(s["total"], 2);
    assert_eq!(s["by_ai"]["muse"], 1);
    assert_eq!(s["by_data"]["finance"], 1);
    assert_eq!(launch_ai(Some("claude-code")), "claude-code");
    assert_eq!(launch_ai(Some("<script>")), "unknown");
    assert_eq!(launch_ai(None), "unknown");
    assert!(LAUNCH_DONE.contains("Only Vault AI launches live"));
}

#[test]
fn policies_take_an_intent() {
    assert_eq!(parse_policy(br#"{"persona":"alex","daily_limit":20,"intent":"finance"}"#).unwrap().intent.as_deref(), Some("finance"));
    assert!(parse_policy(br#"{"persona":"alex","daily_limit":20,"intent":"pets"}"#).is_err());
}

#[test]
fn sample_data_gets_higher_monthly_value_limits() {

    assert_eq!(param_limit(MAX_AMOUNTS_PER_MONTH, false), MAX_AMOUNTS_PER_MONTH);
    assert_eq!(param_limit(MAX_AMOUNTS_PER_MONTH, true), MAX_AMOUNTS_PER_MONTH * 4);
}

#[test]
fn the_launch_offer_takes_a_yes_or_a_no() {
    assert_eq!(launch_said_yes(None), Ok(true));
    assert_eq!(launch_said_yes(Some("yes")), Ok(true));
    assert_eq!(launch_said_yes(Some("no")), Ok(false));
    assert!(launch_said_yes(Some("maybe")).is_err());
    assert_ne!(answered_key("ab"), "offered:ab");
    assert!(LAUNCH_DECLINED.contains("I want this launched"));
}
