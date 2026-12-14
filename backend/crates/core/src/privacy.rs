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
/// least 9 ASCII digits, no ASCII letter, digit or underscore right before or after it, and does
/// not read as decimal coordinates (see [`is_coordinates`]).
pub fn mask_phones(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut last = 0;
    for m in CANDIDATE.find_iter(text) {
        let before = text[..m.start()].chars().next_back();
        let after = text[m.end()..].chars().next();
        let digits = m.as_str().bytes().filter(u8::is_ascii_digit).count();
        if digits >= MIN_DIGITS && !wordish(before) && !wordish(after) && !is_coordinates(m.as_str()) {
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

/// A candidate such as `18.4655 -66.1057` is a place, not a phone number: split at spaces,
/// hyphens and parentheses, it is exactly two decimals, each with 1 to 3 digits, a dot and at
/// least 4 digits, and a whole part of at most 180 that starts with 0 only when it is 0. One
/// decimal alone (`021.5551234`) or a leading zero (`081.2345`) is a phone number written with a
/// dot.
fn is_coordinates(candidate: &str) -> bool {
    let parts: Vec<&str> = candidate
        .split([' ', '-', '(', ')'])
        .filter(|p| !p.is_empty())
        .collect();
    parts.len() == 2 && parts.iter().all(|p| is_coordinate(p))
}

fn is_coordinate(part: &str) -> bool {
    let Some((whole, fraction)) = part.split_once('.') else {
        return false;
    };
    (1..=3).contains(&whole.len())
        && (whole == "0" || !whole.starts_with('0'))
        && fraction.len() >= 4
        && whole.bytes().chain(fraction.bytes()).all(|b| b.is_ascii_digit())
        && whole.parse::<u16>().is_ok_and(|w| w <= 180)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn non_ascii_neighbours_do_not_block_the_mask() {
        assert_eq!(mask_phones("é0812-3456-7890é"), "é[phone]é");
        assert_eq!(mask_phones(""), "");
    }

    #[test]
    fn coordinates_need_every_part_to_be_a_decimal_in_range() {
        assert!(is_coordinates("18.4655 -66.1057"));
        assert!(is_coordinates("(29.7604 -95.3698"));
        assert!(is_coordinates("6.2088 106.8456"));
        assert!(!is_coordinates("713.555.0188"));
        assert!(!is_coordinates("18.465 -66.105"));
        assert!(!is_coordinates("812.34567 12.34567"));
        assert!(!is_coordinates("12.3456 7890"));
        assert!(!is_coordinates("+18.4655 -66.1057"));
        assert!(!is_coordinates(" - "));
        assert!(is_coordinates("0.1807 -78.4678"));
        assert!(!is_coordinates("021.5551234"));
        assert!(!is_coordinates("62.81234567890"));
        assert!(!is_coordinates("021.2934 5678.1234"));
        assert!(!is_coordinates("18.4655 -66.1057 18.4700"));
    }
}
