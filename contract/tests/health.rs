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
    assert_eq!(details(&c, &data(), &p, (2026, 12, 2)), None, "no date or vaccine comes back");
    assert!(run_params(&c, &RunInput { days: Some(14), ..RunInput::default() }).is_err(), "needs a schedule");
    assert!(run_params(&c, &RunInput { days: Some(400), schedule: Some(schedule()), ..RunInput::default() }).is_err());
}

#[test]
fn missing_names_only_the_vaccines_asked_about() {
    let c = check(r#"{"name":"vaccinated-for-trip","purpose":"Travel","all":["vaccinated_against_given_list"]}"#);
    let p = params(&c, RunInput { vaccines: Some(vec!["Yellow Fever".into(), "mmr".into()]), ..RunInput::default() });
    assert_eq!(run(&c, &data(), (2026, 12, 2), &p).0, Some(false));
    let d = details(&c, &data(), &p, (2026, 12, 2)).unwrap();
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
    assert_eq!(details(&c, &data(), &p, (2026, 12, 2)).unwrap()["next"], serde_json::json!({ "vaccine": "MMR", "dose": 2, "due_from": "2027-03-12", "overdue": false }));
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

// Mia as the sample persona has her: 18 months old minus 13 days, with Singapore's schedule up to 15 months.
const MIA: &str = r#"{"owner":"persona","received_at":0,"submission":{"schema":"pde.submission/v1","documents":[
 {"doc_type":"health","fields":{
   "child_age_days":{"value":"535","validated":true},
   "vaccinations":{"value":"[{\"vaccine\":\"BCG\",\"dose\":1,\"age_months\":0},{\"vaccine\":\"Hepatitis B\",\"dose\":1,\"age_months\":0},{\"vaccine\":\"6-in-1 (DTaP-IPV-Hib-HepB)\",\"dose\":1,\"age_months\":2},{\"vaccine\":\"6-in-1 (DTaP-IPV-Hib-HepB)\",\"dose\":2,\"age_months\":4},{\"vaccine\":\"6-in-1 (DTaP-IPV-Hib-HepB)\",\"dose\":3,\"age_months\":6},{\"vaccine\":\"PCV13\",\"dose\":1,\"age_months\":2},{\"vaccine\":\"PCV13\",\"dose\":2,\"age_months\":4},{\"vaccine\":\"PCV13\",\"dose\":3,\"age_months\":12},{\"vaccine\":\"MMR\",\"dose\":1,\"age_months\":12},{\"vaccine\":\"MMR\",\"dose\":2,\"age_months\":15},{\"vaccine\":\"Varicella\",\"dose\":1,\"age_months\":12},{\"vaccine\":\"Varicella\",\"dose\":2,\"age_months\":15}]","validated":true}}}]}}"#;

/// Singapore's childhood schedule as an AI might pass it, in its own names.
fn singapore() -> Vec<ScheduleItem> {
    let i = |v: &str, dose: u32, age_months: u32| ScheduleItem { vaccine: v.into(), dose, age_months };
    vec![
        i("BCG", 1, 0), i("Hepatitis B", 1, 0), i("Hepatitis B", 2, 1),
        i("DTaP-IPV-Hib-HepB", 1, 2), i("DTaP-IPV-Hib-HepB", 2, 4), i("DTaP-IPV-Hib-HepB", 3, 6),
        i("PCV", 1, 2), i("PCV", 2, 4), i("PCV", 3, 12), i("MMR", 1, 12), i("MMR", 2, 15),
        i("Varicella", 1, 12), i("Varicella", 2, 15), i("DTaP-IPV-Hib", 4, 18), i("Tdap-IPV", 5, 120),
    ]
}

#[test]
fn doses_match_by_what_they_protect_against() {
    assert_eq!(antigens("6-in-1"), antigens("DTaP-IPV-Hib-HepB"));
    assert_eq!(antigens("DTaP-IPV-Hib-HepB (6-in-1)"), antigens("hexavalent"));
    assert!(antigens("PCV13").contains("pneumococcal"));
    assert!(antigens("MMRV").contains("varicella"));
    assert_eq!(antigens("Some New Vaccine"), ["some new vaccine".to_string()].into_iter().collect());
}

#[test]
fn mias_next_dose_is_the_booster_in_about_two_weeks() {
    let mia = data_from_persona(MIA.as_bytes()).unwrap();
    let today = (2026, 12, 3);
    let c = check(r#"{"name":"next-vaccination","purpose":"p","all":["next_vaccination_given_schedule"]}"#);
    let p = params(&c, RunInput { schedule: Some(singapore()), ..RunInput::default() });
    // Hepatitis B dose 2 is covered by the 6-in-1 doses, under any name.
    let next = details(&c, &mia, &p, today).unwrap()["next"].clone();
    assert_eq!(next["vaccine"], "DTaP-IPV-Hib");
    assert_eq!(next["dose"], 4);
    assert_eq!(next["overdue"], false);
    let soon = check(r#"{"name":"vaccine-due-soon","purpose":"p","all":["vaccine_due_within_given_days"]}"#);
    let p14 = params(&soon, RunInput { days: Some(14), schedule: Some(singapore()), ..RunInput::default() });
    assert_eq!(run(&soon, &mia, today, &p14).0, Some(true));
    let trip = check(r#"{"name":"vaccinated-for-trip","purpose":"p","all":["vaccinated_against_given_list"]}"#);
    let pt = params(&trip, RunInput { vaccines: Some(vec!["Yellow fever".into(), "Hepatitis B".into(), "MMR".into()]), ..RunInput::default() });
    assert_eq!(details(&trip, &mia, &pt, today).unwrap()["missing"], serde_json::json!(["yellow fever"]));
}

#[test]
fn a_past_due_date_says_overdue() {
    let c = check(r#"{"name":"next-vaccination","purpose":"p","all":["next_vaccination_given_schedule"]}"#);
    let p = params(&c, RunInput { schedule: Some(schedule()), ..RunInput::default() });
    let next = details(&c, &data(), &p, (2027, 6, 1)).unwrap()["next"].clone();
    assert_eq!(next["overdue"], true);
}
