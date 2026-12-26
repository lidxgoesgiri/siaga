//! The word net: plain words of distress that always bring a message to a person.
//!
//! The classifier is certified on a miss rate, so a few cries for help may still score below the
//! line. A message that says "trapped" or "send rescue" is read whatever its score. The net only
//! adds messages to the queue: it changes no score, no threshold and no miss count. When a person
//! sent the message, the server also calls it urgent for such a word; in replayed posts most of
//! these words are news or prayers.

use std::sync::LazyLock;

use regex::Regex;

#[allow(clippy::expect_used)]
static DISTRESS: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(concat!(
        r"(?i)\b(?:trapped|stuck|stranded|buried|rubble|collapsed|collapsing|screaming|drowning|drowned",
        r"|unconscious|bleeding|dying|heart attack|s\.?o\.?s|not breathing|can(?:no|['’]?)t breathe",
        r"|(?:can(?:no|['’]?)t|unable to) (?:get out|escape|evacuate)",
        r"|send (?:help|rescue|boats?|(?:an )?ambulance)|(?:help|rescue|save) us|please (?:rescue|save|send)",
        r"|(?:needs?|needing|awaiting|waiting for) (?:to be )?(?:rescue|rescued|rescuing)",
        r"|needs? (?:an? |some )?(?:urgent |immediate |medical )*(?:help|assistance|ambulance|doctor|evacuation)",
        r"|on (?:the |a |my |our |their |his |her )?roof(?:top)?s?",
        r"|water (?:is |levels? )?(?:is )?(?:still )?rising)\b",
    ))
    .expect("valid pattern")
});

/// The first word or phrase of distress in `text`, in lower case.
pub fn distress_word(text: &str) -> Option<String> {
    find(text).map(|m| m.as_str().to_lowercase())
}

pub(crate) fn find(text: &str) -> Option<regex::Match<'_>> {
    DISTRESS.find(text)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn plain_words_of_distress_are_found() {
        for (text, word) in [
            (
                "Building collapsed on 5th street, people screaming under the rubble",
                "collapsed",
            ),
            ("Bridge fell with cars on it, send rescue", "send rescue"),
            ("We are STUCK on the second floor with two kids", "stuck"),
            ("My mother needs an ambulance now", "needs an ambulance"),
            ("please help us, the water is still rising", "help us"),
            ("He can’t breathe", "can’t breathe"),
            ("Family of 5 on their rooftop in Aluva", "on their rooftop"),
            ("S.O.S. from the school", "s.o.s"),
        ] {
            assert_eq!(distress_word(text).as_deref(), Some(word), "{text}");
        }
    }

    #[test]
    fn other_posts_and_parts_of_words_are_not() {
        for text in [
            "",
            "Donate to the relief fund today #KeralaSOS",
            "The governor thanked every volunteer",
            "Our podcast on hurricane season is out",
            "He was untrapped in talent",
        ] {
            assert_eq!(distress_word(text), None, "{text}");
        }
    }
}
