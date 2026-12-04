//! Phone-number masking, as specified in `contracts/schemas/data/phone-mask-cases.schema.json`.
//!
//! The same rule as `siaga_ml.privacy.mask_phones` in Python; both are tested against
//! `contracts/fixtures/data/phone-mask-cases.json`, so the UI, logs and committed data agree.

use std::sync::LazyLock;

use regex::Regex;

/// What a masked number becomes.
pub const PHONE_MASK: &str = "[phone]";

const MIN_DIGITS: usize = 9;

#[allow(clippy::expect_used)]
static CANDIDATE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"\+?\(?[0-9][0-9 ().\-]*[0-9]").expect("valid pattern"));

/// Replaces every phone-like run of at least 9 digits that stands on its own by `[phone]`.
///
/// Candidates are leftmost-first, non-overlapping matches; a candidate is masked when it has at
/// least 9 ASCII digits and no ASCII letter, digit or underscore right before or after it.
pub fn mask_phones(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut last = 0;
    for m in CANDIDATE.find_iter(text) {
        let before = text[..m.start()].chars().next_back();
        let after = text[m.end()..].chars().next();
        let digits = m.as_str().bytes().filter(u8::is_ascii_digit).count();
        if digits >= MIN_DIGITS && !wordish(before) && !wordish(after) {
            out.push_str(&text[last..m.start()]);
            out.push_str(PHONE_MASK);
            last = m.end();
        }
    }
    out.push_str(&text[last..]);
    out
}

fn wordish(c: Option<char>) -> bool {
    c.is_some_and(|c| c.is_ascii_alphanumeric() || c == '_')
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn non_ascii_neighbours_do_not_block_the_mask() {
        assert_eq!(mask_phones("é0812-3456-7890é"), "é[phone]é");
        assert_eq!(mask_phones(""), "");
    }
}
