use only_vault_ai::claims::*;

fn entry(doc_type: &str, fields: &[(&str, &str)], sample: bool) -> Vec<u8> {
    let fields: serde_json::Map<String, serde_json::Value> = fields
        .iter()
        .map(|(k, v)| (k.to_string(), serde_json::json!({ "value": v, "validated": true })))
        .collect();
    serde_json::to_vec(&serde_json::json!({ "doc_type": doc_type, "fields": fields, "sample": sample })).unwrap()
}

fn alex() -> Vec<Vec<u8>> {
    vec![
        entry("passport", &[("date_of_birth", "1990-04-12"), ("nationality", "GBR"), ("date_of_expiry", "2031-04-11")], true),
        entry("bill", &[("residence_country", "SGP"), ("address_proof_age_days", "20")], true),
        entry("bank_statement", &[("annual_income", "72000"), ("income_currency", "SGD")], true),
        entry("birth_certificate", &[("child_age_days", "535")], true),
        entry("vaccination_record", &[("vaccinations", r#"[{"vaccine":"MMR","dose":1,"age_months":12}]"#)], true),
    ]
}

fn check(json: &str) -> Check {
    parse_check(json.as_bytes(), "test").unwrap()
}

const TODAY: Date = (2026, 12, 3);

#[test]
fn every_document_has_its_own_map_entry() {
    assert_eq!(OWN_DOCUMENTS.len(), 5);
    assert!(OWN_DOCUMENTS.contains(&("finance", "bank-statement")));
    let d = data_from_entries(&alex()).unwrap();
    assert_eq!(d.on_file(), vec!["passport", "bills", "health"]);
    assert!(d.sample, "copies of a persona's documents are sample data");
    let c = check(r#"{"name":"income-at-least","purpose":"p","all":["income_at_least_given"]}"#);
    let p = Params { amount: Some(Money { amount: 50_000, currency: "SGD".into() }), ..Params::default() };
    assert_eq!(run(&c, &d, TODAY, &p).0, Some(true));
}

#[test]
fn removing_one_document_leaves_the_others() {
    let mut entries = alex();
    entries[2] = Vec::new(); // the bank statement, removed
    let d = data_from_entries(&entries).unwrap();
    let income = check(r#"{"name":"income-at-least","purpose":"p","all":["income_at_least_given"]}"#);
    let p = Params { amount: Some(Money { amount: 50_000, currency: "SGD".into() }), ..Params::default() };
    let (holds, reason) = run(&income, &d, TODAY, &p);
    assert_eq!(holds, None, "no bank statement, no income answer");
    assert!(reason.unwrap().contains("annual_income"));
    let lives = check(r#"{"name":"lives-in-sgp","purpose":"p","all":[{"resident_in":["SG"]}]}"#);
    assert_eq!(run(&lives, &d, TODAY, &Params::default()).0, Some(true), "the bill is still there");
    assert_eq!(run(&check(r#"{"name":"over-18","purpose":"p","all":[{"age_over":18}]}"#), &d, TODAY, &Params::default()).0, Some(true));
    assert!(data_from_entries(&[Vec::new(), Vec::new()]).is_none(), "everything removed: nothing on file");
}

#[test]
fn relative_dates_are_trusted_only_on_sample_copies() {
    let own = vec![entry("bill", &[("residence_country", "SGP"), ("address_proof_age_days", "20")], false)];
    let d = data_from_entries(&own).unwrap();
    assert!(!d.sample);
    let recent = check(r#"{"name":"address-proof-recent","purpose":"p","all":[{"address_proof_within_days":90}]}"#);
    assert_eq!(run(&recent, &d, TODAY, &Params::default()).0, None, "real documents need a real date");
}

#[test]
fn policies_name_their_own_maps() {
    let p = parse_policy(br#"{"own_maps":true,"sample":"alex","daily_limit":20,"intent":"finance"}"#).unwrap();
    assert_eq!(p.source(), SOURCE_PERSONA);
    assert_eq!(parse_policy(br#"{"own_maps":true,"daily_limit":20}"#).unwrap().source(), SOURCE_SCAN);
    assert!(parse_policy(br#"{"own_maps":true,"persona":"alex","daily_limit":20}"#).is_err(), "one source only");
    assert!(parse_policy(br#"{"persona":"alex","sample":"alex","daily_limit":20}"#).is_err(), "sample goes with own maps");
}

/// Alex's documents exactly as the setup page writes them (app/scripts/own-maps-fixture.mjs).
#[test]
fn the_pages_sample_entries_answer_like_the_persona() {
    #[derive(serde::Deserialize)]
    struct Entry {
        map: String,
        key: String,
        value: String,
    }
    let entries: Vec<Entry> = serde_json::from_str(include_str!("fixtures/alex-own-maps.json")).unwrap();
    // The page writes each document exactly where the vault reads it for the selected persona.
    for (e, (tail, key)) in entries.iter().zip(OWN_DOCUMENTS) {
        assert_eq!((e.map.as_str(), e.key.as_str()), (*tail, own_key(Some("alex"), key).as_str()));
    }
    let raw: Vec<Vec<u8>> = entries.into_iter().map(|e| e.value.into_bytes()).collect();
    let d = data_from_entries(&raw).unwrap();
    assert_eq!(d.on_file(), vec!["passport", "bills", "health"]);
    assert!(d.sample);
    let over21 = check(r#"{"name":"over-21","purpose":"p","all":[{"age_over":21}]}"#);
    assert_eq!(run(&over21, &d, TODAY, &Params::default()).0, Some(true));
    let recent = check(r#"{"name":"address-proof-recent","purpose":"p","all":[{"address_proof_within_days":90}]}"#);
    assert_eq!(run(&recent, &d, TODAY, &Params::default()).0, Some(true));
    let next = check(r#"{"name":"next-vaccination","purpose":"p","all":["next_vaccination_given_schedule"]}"#);
    let schedule = vec![ScheduleItem { vaccine: "DTaP-IPV-Hib".into(), dose: 4, age_months: 18 }];
    let p = Params { schedule: Some(schedule), ..Params::default() };
    assert_eq!(details(&next, &d, &p, TODAY).unwrap()["next"]["dose"], 4);
}

#[test]
fn the_vault_reads_only_the_selected_personas_entries() {
    assert_eq!(own_key(Some("alex"), "passport"), "alex/passport");
    assert_eq!(own_key(None, "passport"), "passport", "a user's own documents have no prefix");
}

#[test]
fn a_sample_policy_carries_its_persona_details_and_vault_state_returns_them() {
    let p = parse_policy(br#"{"own_maps":true,"sample":"sam","daily_limit":20,"about":"you live in the United States and are paid in USD"}"#).unwrap();
    let state = state_output(Some(&p), &["bills"], &CheckSet::default(), 20);
    assert_eq!(state["about_the_user"], "you live in the United States and are paid in USD");
    // Never for real documents, and never empty or long.
    assert!(parse_policy(br#"{"own_maps":true,"daily_limit":20,"about":"x"}"#).is_err());
    assert!(parse_policy(br#"{"own_maps":true,"sample":"sam","daily_limit":20,"about":""}"#).is_err());
    let long = format!(r#"{{"own_maps":true,"sample":"sam","daily_limit":20,"about":"{}"}}"#, "x".repeat(301));
    assert!(parse_policy(long.as_bytes()).is_err());
}
