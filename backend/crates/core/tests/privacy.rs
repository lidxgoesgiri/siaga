//! The Rust phone mask agrees with the shared test cases.

use std::path::PathBuf;

use siaga_contract::PhoneMaskCases;
use siaga_core::privacy::{PHONE_MASK, mask_phones};

#[test]
fn masks_like_the_shared_cases() {
    let path = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("../../../contracts/fixtures/data/phone-mask-cases.json");
    let cases: PhoneMaskCases =
        serde_json::from_str(&std::fs::read_to_string(path).expect("read")).expect("parse");
    assert_eq!(cases.mask, PHONE_MASK);
    for case in &cases.cases {
        assert_eq!(mask_phones(&case.input), case.expected, "{}", case.why);
    }
}
