use only_vault_ai::claims::*;

// A sample family record: Mia, born 2022-03-12, with MMR dose 1 only and no yellow fever.
const RECORD: &str = r#"{"owner":"persona","received_at":0,"submission":{"schema":"pde.submission/v1","documents":[
 {"doc_type":"health","fields":{
   "child_date_of_birth":{"value":"2022-03-12","validated":true},
   "vaccinations":{"value":"[{\"vaccine\":\"Hepatitis B\",\"dose\":3,\"date\":\"2022-09-12\"},{\"vaccine\":\"MMR\",\"dose\":1,\"date\":\"2023-03-15\"},{\"vaccine\":\"Varicella\",\"dose\":1,\"date\":\"2023-03-15\"}]","validated":true}}}]}}"#;

fn data() -> VaultData {
    data_from_persona(RECORD.as_bytes()).unwrap()
}

fn check(json: &str) -> Check {
    parse_check(json.as_bytes(), "test").unwrap()
}

/// MMR dose 2 at 5 years; the rest already given.
fn schedule() -> Vec<ScheduleItem> {
    vec![
        ScheduleItem { vaccine: "mmr".into(), dose: 1, age_months: 12 },
        ScheduleItem { vaccine: "MMR".into(), dose: 2, age_months: 60 },
        ScheduleItem { vaccine: "hepatitis b".into(), dose: 3, age_months: 6 },
    ]
}

fn params(c: &Check, input: RunInput) -> Params {
    run_params(c, &input).unwrap()
}

#[test]
fn health_is_on_file() {
    assert_eq!(data().on_file(), vec!["health"]);
}

#[test]
fn due_soon_is_a_plain_yes_or_no() {
    let c = check(r#"{"name":"vaccine-due-soon","purpose":"Reminders","all":["vaccine_due_within_given_days"]}"#);
    let p = params(&c, RunInput { days: Some(14), schedule: Some(schedule()), ..RunInput::default() });
    // MMR dose 2 is due from 2027-03-12.
    assert_eq!(run(&c, &data(), (2026, 12, 2), &p), (Some(false), None));
    assert_eq!(run(&c, &data(), (2027, 3, 1), &p), (Some(true), None));
    assert_eq!(run(&c, &data(), (2027, 6, 1), &p), (Some(true), None), "overdue counts as due");
    assert_eq!(details(&c, &data(), &p), None, "no date or vaccine comes back");
    assert!(run_params(&c, &RunInput { days: Some(14), ..RunInput::default() }).is_err(), "needs a schedule");
    assert!(run_params(&c, &RunInput { days: Some(400), schedule: Some(schedule()), ..RunInput::default() }).is_err());
}

#[test]
fn missing_names_only_the_vaccines_asked_about() {
    let c = check(r#"{"name":"vaccinated-for-trip","purpose":"Travel","all":["vaccinated_against_given_list"]}"#);
    let p = params(&c, RunInput { vaccines: Some(vec!["Yellow Fever".into(), "mmr".into()]), ..RunInput::default() });
    assert_eq!(run(&c, &data(), (2026, 12, 2), &p).0, Some(false));
    let d = details(&c, &data(), &p).unwrap();
    assert_eq!(d["missing"], serde_json::json!(["yellow fever"]));
    let out = run_output(&c.name, Some(false), None, SOURCE_PERSONA, (2026, 12, 2), 19, false, Some(d)).to_string();
    for secret in ["2022", "2023", "hepatitis", "varicella"] {
        assert!(!out.to_lowercase().contains(secret), "leaked {secret}: {out}");
    }
}

#[test]
fn next_vaccination_gives_one_dose_and_its_date() {
    let c = check(r#"{"name":"next-vaccination","purpose":"Planning","all":["next_vaccination_given_schedule"]}"#);
    let p = params(&c, RunInput { schedule: Some(schedule()), ..RunInput::default() });
    assert_eq!(run(&c, &data(), (2026, 12, 2), &p).0, Some(true));
    assert_eq!(details(&c, &data(), &p).unwrap()["next"], serde_json::json!({ "vaccine": "mmr", "dose": 2, "due_from": "2027-03-12" }));
}

#[test]
fn health_values_are_limited_and_budgeted() {
    let mut set = CheckSet::default();
    set.add(check(r#"{"name":"vaccine-due-soon","purpose":"p","all":["vaccine_due_within_given_days"]}"#), (2026, 12, 2)).unwrap();
    set.add(check(r#"{"name":"next-vaccination","purpose":"p","all":["next_vaccination_given_schedule"]}"#), (2026, 12, 2)).unwrap();
    assert!(
        set.propose(check(r#"{"name":"next-again","purpose":"p","all":["next_vaccination_given_schedule"]}"#), (2026, 12, 2)).is_err(),
        "two schedule-taking checks at most"
    );
    let mut asked = Vec::new();
    for d in 1..=MAX_HEALTH_VALUES_PER_MONTH {
        note_param(&mut asked, &d.to_string(), MAX_HEALTH_VALUES_PER_MONTH, Param::Days).unwrap();
    }
    assert!(note_param(&mut asked, "99", MAX_HEALTH_VALUES_PER_MONTH, Param::Days).is_err());
}

#[test]
fn months_are_added_like_a_calendar() {
    assert_eq!(add_months((2022, 3, 12), 60), (2027, 3, 12));
    assert_eq!(add_months((2024, 1, 31), 1), (2024, 2, 29));
    assert_eq!(add_months((2023, 11, 30), 3), (2024, 2, 29));
}

#[test]
fn a_policy_can_be_for_health() {
    assert!(parse_policy(br#"{"persona":"alex","daily_limit":20,"intent":"health"}"#).is_ok());
}
