//! Phone number masking (the rule in `contracts/README.md`, cases in
//! `contracts/fixtures/data/phone-mask-cases.json`).
//!
//! A candidate is a leftmost-first, non-overlapping match of `\+?\(?[0-9][0-9 ().-]*[0-9]`. It
//! becomes `[phone]` when it has at least 9 digits and neither neighbouring character is an ASCII
//! letter, digit or underscore.

use std::sync::LazyLock;

use regex::Regex;

pub const MASK: &str = "[phone]";

static CANDIDATE: LazyLock<Regex> = LazyLock::new(|| {
    #[allow(clippy::unwrap_used)] // A literal pattern, checked by the tests.
    Regex::new(r"\+?\(?[0-9][0-9 ().\-]*[0-9]").unwrap()
});

fn is_word(c: Option<char>) -> bool {
    c.is_some_and(|c| c.is_ascii_alphanumeric() || c == '_')
}

/// `text` with every phone number replaced by `[phone]`.
pub fn mask_phones(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut last = 0;
    for m in CANDIDATE.find_iter(text) {
        let digits = m.as_str().bytes().filter(u8::is_ascii_digit).count();
        let before = text[..m.start()].chars().next_back();
        let after = text[m.end()..].chars().next();
        if digits >= 9 && !is_word(before) && !is_word(after) {
            out.push_str(&text[last..m.start()]);
            out.push_str(MASK);
            last = m.end();
        }
    }
    out.push_str(&text[last..]);
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn masks_like_the_shared_cases() {
        let path = concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/../../../contracts/fixtures/data/phone-mask-cases.json"
        );
        let raw = std::fs::read_to_string(path).expect("phone-mask-cases.json");
        let cases: siaga_contract::PhoneMaskCases = serde_json::from_str(&raw).expect("cases");
        assert!(!cases.cases.is_empty());
        for case in cases.cases {
            assert_eq!(mask_phones(&case.input), case.expected, "{}", case.why);
        }
    }
}
