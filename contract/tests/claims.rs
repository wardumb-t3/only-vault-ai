use only_vault_ai::claims::*;

const SCANNED: &[u8] = include_bytes!("../examples/scanner-record.json");
const POLICY: &[u8] = include_bytes!("../examples/policy.json");
const LAUNCH: &[u8] = include_bytes!("../examples/checks/launch-eligible.json");
const SCHENGEN: &[u8] = include_bytes!("../examples/checks/schengen-trip.json");
const OWNER: &str = "1111111111111111111111111111111111111111";
// The specimen passport: born 1990-04-12, GBR, expires 2031-04-11.
const TODAY: Date = (2026, 11, 26);

fn passport() -> VaultData {
    data_from_scan(SCANNED, OWNER).unwrap()
}

fn check(json: &str) -> Check {
    parse_check(json.as_bytes(), "test").unwrap()
}

fn edit(bytes: &[u8], f: impl FnOnce(&mut serde_json::Value)) -> Vec<u8> {
    let mut v: serde_json::Value = serde_json::from_slice(bytes).unwrap();
    f(&mut v);
    serde_json::to_vec(&v).unwrap()
}

#[test]
fn example_checks_parse_and_answer() {
    let p = passport();
    let launch = parse_check(LAUNCH, "t").unwrap();
    assert_eq!(run(&launch, &p, TODAY, &Params::default()), (Some(true), None));
    let schengen = parse_check(SCHENGEN, "t").unwrap();
    assert_eq!(run(&schengen, &p, TODAY, &Params::default()).0, Some(true));
    assert_eq!(run(&schengen, &p, (2031, 1, 1), &Params::default()).0, Some(false), "105 days past 2031-01-01 is after expiry");
}

#[test]
fn country_lists_are_normalised() {
    let c = check(r#"{"name":"eu-ish","purpose":"p","any":[{"nationality_in":["gbr","FR","GB","DEU"]}]}"#);
    assert_eq!(c.tests()[0], Test::NationalityIn(vec!["DE".into(), "FR".into(), "GB".into()]));
    assert!(parse_check(br#"{"name":"bad","purpose":"p","all":[{"nationality_in":["XX"]}]}"#, "t").is_err());
}

#[test]
fn malformed_checks_are_refused() {
    for bad in [
        r#"{"name":"x","purpose":"p","all":[{"age_over":18}]}"#,
        r#"{"name":"Has Caps","purpose":"p","all":[{"age_over":18}]}"#,
        r#"{"name":"no-purpose","purpose":" ","all":[{"age_over":18}]}"#,
        r#"{"name":"both","purpose":"p","all":[{"age_over":18}],"any":[{"age_over":21}]}"#,
        r#"{"name":"neither","purpose":"p"}"#,
        r#"{"name":"empty","purpose":"p","all":[]}"#,
        r#"{"name":"six","purpose":"p","all":[{"age_over":1},{"age_over":2},{"age_over":3},{"age_over":4},{"age_over":5},{"age_over":6}]}"#,
        r#"{"name":"old","purpose":"p","all":[{"age_over":200}]}"#,
        r#"{"name":"unknown","purpose":"p","all":[{"date_of_birth_is":"1990-04-12"}]}"#,
        r#"{"name":"extra","purpose":"p","all":[{"age_over":18}],"output":"dob"}"#,
    ] {
        assert!(parse_check(bad.as_bytes(), "t").is_err(), "{bad}");
    }
}

#[test]
fn all_and_any_return_one_boolean() {
    let p = passport();
    let all = check(r#"{"name":"a-all","purpose":"p","all":[{"age_over":18},{"nationality_in":["FR"]}]}"#);
    let any = check(r#"{"name":"a-any","purpose":"p","any":[{"age_over":18},{"nationality_in":["FR"]}]}"#);
    assert_eq!(run(&all, &p, TODAY, &Params::default()).0, Some(false));
    assert_eq!(run(&any, &p, TODAY, &Params::default()).0, Some(true));
}

#[test]
fn age_boundary() {
    let p = passport();
    let c = check(r#"{"name":"over-36","purpose":"p","all":[{"age_over":36}]}"#);
    assert_eq!(run(&c, &p, (2026, 4, 11), &Params::default()).0, Some(false));
    assert_eq!(run(&c, &p, (2026, 4, 12), &Params::default()).0, Some(true));
}

#[test]
fn date_taking_check_needs_a_date_and_compares_with_expiry() {
    let p = passport();
    let c = recommended_checks().into_iter().find(|c| c.name == "passport-valid-for-trip").unwrap();
    assert_eq!(run(&c, &p, TODAY, &Params::date((2031, 4, 11))).0, Some(true));
    assert_eq!(run(&c, &p, TODAY, &Params::date((2031, 4, 12))).0, Some(false));
    let (holds, reason) = run(&c, &p, TODAY, &Params::default());
    assert_eq!(holds, None);
    assert!(reason.unwrap().contains("needs a date"));
}

#[test]
fn a_date_taking_check_can_be_asked_only_a_few_dates_a_month() {
    let mut asked = vec![];
    for d in ["2027-01-01", "2028-01-01", "2029-01-01"] {
        note_date(&mut asked, d).unwrap();
    }
    note_date(&mut asked, "2028-01-01").expect("repeating a date is free");
    assert!(note_date(&mut asked, "2030-01-01").is_err(), "a fourth new date this month is refused");
    assert_eq!(dates_key("ab", "trip", (2026, 11, 26)), "ab:dates:trip:2026-11");
}

#[test]
fn unconfirmed_fields_give_no_answer_and_no_value() {
    let rec = edit(SCANNED, |v| {
        let f = &mut v["submission"]["documents"][0]["fields"]["date_of_birth"];
        f["validated"] = false.into();
        f["user_edited"] = false.into();
    });
    let p = data_from_scan(&rec, OWNER).unwrap();
    let c = check(r#"{"name":"over-18","purpose":"p","all":[{"age_over":18}]}"#);
    let (holds, reason) = run(&c, &p, TODAY, &Params::default());
    assert_eq!(holds, None);
    let reason = reason.unwrap();
    assert!(reason.contains("date_of_birth") && !reason.contains("1990"));
    assert!(data_from_scan(SCANNED, "2222222222222222222222222222222222222222").is_none(), "someone else's scan");
}

#[test]
fn agents_propose_users_approve() {
    let mut set = CheckSet::default();
    set.propose(parse_check(LAUNCH, "t").unwrap(), TODAY).unwrap();
    assert_eq!(set.find("launch-eligible").unwrap().status, Status::Pending);
    assert!(set.active().is_empty(), "a proposal is not runnable");
    assert!(set.propose(parse_check(LAUNCH, "t").unwrap(), TODAY).is_err(), "names are unique");
    set.approve("launch-eligible").unwrap();
    assert_eq!(set.active().len(), 1);
    assert!(set.approve("launch-eligible").is_err(), "only pending checks are approved");
    assert!(set.remove("launch-eligible"));
    assert!(set.find("launch-eligible").is_none());
}

#[test]
fn pending_and_active_counts_are_capped() {
    let mut set = CheckSet::default();
    for i in 0..MAX_PENDING_CHECKS {
        set.propose(check(&format!(r#"{{"name":"p-{i}","purpose":"p","all":[{{"age_over":18}}]}}"#)), TODAY).unwrap();
    }
    assert!(set.propose(check(r#"{"name":"one-more","purpose":"p","all":[{"age_over":18}]}"#), TODAY).is_err());
    let mut set = CheckSet::default();
    for i in 0..MAX_ACTIVE_CHECKS {
        set.add(check(&format!(r#"{{"name":"a-{i}","purpose":"p","all":[{{"age_over":18}}]}}"#)), TODAY).unwrap();
    }
    assert!(set.add(check(r#"{"name":"eleven","purpose":"p","all":[{"age_over":18}]}"#), TODAY).is_err());
}

#[test]
fn the_budget_stops_searching_for_a_value() {
    // An agent trying to find the birth year one threshold at a time.
    let mut set = CheckSet::default();
    for age in [30, 31, 32] {
        let c = check(&format!(r#"{{"name":"over-{age}","purpose":"p","all":[{{"age_over":{age}}}]}}"#));
        set.propose(c, TODAY).unwrap();
        set.approve(&format!("over-{age}")).unwrap();
    }
    let fourth = check(r#"{"name":"over-33","purpose":"p","all":[{"age_over":33}]}"#);
    let err = set.propose(fourth, TODAY).unwrap_err();
    assert!(err.contains("too much"), "{err}");

    // Reusing an existing threshold is fine: it reveals nothing new.
    set.add(check(r#"{"name":"again","purpose":"p","all":[{"age_over":31}]}"#), TODAY).unwrap();

    // Country-by-country enumeration is capped the same way.
    let mut set = CheckSet::default();
    for (i, c) in ["FR", "DE", "IT"].iter().enumerate() {
        set.add(check(&format!(r#"{{"name":"nat-{i}","purpose":"p","all":[{{"nationality_in":["{c}"]}}]}}"#)), TODAY).unwrap();
    }
    assert!(set.add(check(r#"{"name":"nat-3","purpose":"p","all":[{"nationality_in":["ES"]}]}"#), TODAY).is_err());
    // The same list in a different order and form is not a new cut.
    set.add(check(r#"{"name":"nat-again","purpose":"p","any":[{"nationality_not_in":["fra"]}]}"#), TODAY).unwrap();

    // Only one check may take a date at run time.
    let mut set = CheckSet::default();
    for c in recommended_checks() {
        set.add(c, TODAY).unwrap();
    }
    assert!(set.add(check(r#"{"name":"trip-2","purpose":"p","all":[{"passport_valid_on_given_date":null}]}"#), TODAY).is_err());
}

#[test]
fn approval_rechecks_the_budget() {
    let mut set = CheckSet::default();
    for age in [30, 31, 32, 33] {
        set.propose(check(&format!(r#"{{"name":"over-{age}","purpose":"p","all":[{{"age_over":{age}}}]}}"#)), TODAY).unwrap();
    }
    for age in [30, 31, 32] {
        set.approve(&format!("over-{age}")).unwrap();
    }
    assert!(set.approve("over-33").is_err(), "fine when proposed, too much once the others were approved");
}

#[test]
fn learns_is_plain_words_and_warns_on_single_countries() {
    let l = learns(&parse_check(LAUNCH, "t").unwrap());
    assert_eq!(l[0], "whether you are over 18");
    assert!(l[1].contains("US") && l[1].contains("reveals your nationality"));
    assert!(l[2].contains("not which one failed"));
}

#[test]
fn outputs_carry_no_passport_values() {
    let p = passport();
    let mut set = CheckSet::default();
    for c in recommended_checks() {
        set.add(c, TODAY).unwrap();
    }
    set.add(parse_check(LAUNCH, "t").unwrap(), TODAY).unwrap();
    let mut outs = vec![state_output(Some(&parse_policy(POLICY).unwrap()), &["passport"], &set, 20).to_string()];
    for c in set.active() {
        let params = if c.name == "passport-valid-for-trip" { Params::date((2027, 1, 1)) } else { Params::default() };
        let (h, r) = run(c, &p, TODAY, &params);
        outs.push(run_output(&c.name, h, r, "document_scan", TODAY, 19, false, None).to_string());
    }
    for out in &outs {
        for secret in ["1990", "GBR", "\"GB\"", "2031", "000000000", "EXAMPLE", "ALEX", "vault_"] {
            assert!(!out.contains(secret), "output leaked {secret}: {out}");
        }
    }
    let v: serde_json::Value = serde_json::from_str(&outs[1]).unwrap();
    assert_eq!(v["holds"], true);
    assert_eq!(v["source"], "document_scan");
}

#[test]
fn policies_validate() {
    assert!(parse_policy(POLICY).is_ok());
    for bad in [
        edit(POLICY, |v| v["scanner_request_id"] = "req_1".into()),
        edit(POLICY, |v| v["daily_limit"] = 0.into()),
        edit(POLICY, |v| v["daily_limit"] = 1000.into()),
        edit(POLICY, |v| v["age_thresholds"] = serde_json::json!([18])),
    ] {
        assert!(parse_policy(&bad).is_err());
    }
}

#[test]
fn dates() {
    assert_eq!(add_days((2026, 11, 26), 105), (2027, 3, 11));
    assert_eq!(add_days((2028, 2, 28), 1), (2028, 2, 29));
    assert_eq!(today(1_795_660_800), (2026, 11, 26));
    for d in [(1970, 1, 1), (2000, 2, 29), (2031, 4, 11)] {
        assert_eq!(civil_from_days(days_from_civil(d)), d);
    }
}

#[test]
fn a_date_taking_test_is_written_as_a_plain_string() {
    let c = check(r#"{"name":"trip","purpose":"p","all":["passport_valid_on_given_date"]}"#);
    assert_eq!(c.tests(), [Test::PassportValidOnGivenDate]);
    assert_eq!(serde_json::to_value(&c).unwrap()["all"][0], "passport_valid_on_given_date");
}

const PERSONA: &[u8] = include_bytes!("../examples/persona-record.json");

#[test]
fn personas_are_read_without_an_owner_and_scans_still_need_one() {
    let p = data_from_persona(PERSONA).expect("a persona record reads");
    let c = check(r#"{"name":"over-18","purpose":"p","all":[{"age_over":18}]}"#);
    assert_eq!(run(&c, &p, TODAY, &Params::default()).0, Some(true));
    // A user's scan can't be passed off as a persona, and a persona isn't anyone's scan.
    assert!(data_from_persona(SCANNED).is_none());
    assert!(data_from_scan(PERSONA, OWNER).is_none());
}

#[test]
fn a_policy_names_exactly_one_data_source() {
    let persona = parse_policy(br#"{"persona":"alex","daily_limit":20}"#).unwrap();
    assert_eq!(persona.source(), "sample_persona");
    assert_eq!(parse_policy(POLICY).unwrap().source(), "document_scan");
    for bad in [
        r#"{"daily_limit":20}"#,
        r#"{"persona":"alex","scanner_request_id":"vault_0123456789abcdef0123456789abcdef","daily_limit":20}"#,
        r#"{"persona":"Alex!","daily_limit":20}"#,
    ] {
        assert!(parse_policy(bad.as_bytes()).is_err(), "{bad}");
    }
}
