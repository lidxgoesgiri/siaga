//! `contracts/schemas/common.schema.json`: definitions shared by every contract.

use std::fmt;

use serde::{Deserialize, Deserializer, Serialize, Serializer};

/// RFC 3339 date-time in UTC.
pub type Timestamp = chrono::DateTime<chrono::Utc>;
/// Git commit of the code that produced a file; a `-dirty` suffix fails the production guard.
pub type CommitSha = String;
/// HumAID event identifier in snake_case, e.g. `hurricane_harvey_2017`.
pub type EventId = String;
/// Tweet id as a decimal string (ids exceed 2^53, so never a JSON number).
pub type TweetId = String;
/// A probability in [0, 1].
pub type Probability = f64;

macro_rules! humaid_classes {
    ($($variant:ident => $field:ident),+ $(,)?) => {
        /// The 10 HumAID humanitarian classes.
        #[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize)]
        #[serde(rename_all = "snake_case")]
        pub enum HumaidClass {
            $($variant),+
        }

        impl HumaidClass {
            /// Every class, in the alphabetical order the classifier files use.
            pub const ALL: [HumaidClass; 10] = [$(HumaidClass::$variant),+];

            /// The class name as it appears in JSON.
            pub fn as_str(self) -> &'static str {
                match self {
                    $(HumaidClass::$variant => stringify!($field)),+
                }
            }
        }

        /// A count for every HumAID class.
        #[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
        #[serde(deny_unknown_fields)]
        pub struct ClassCounts {
            $(pub $field: u64),+
        }

        impl ClassCounts {
            pub fn get(&self, class: HumaidClass) -> u64 {
                match class {
                    $(HumaidClass::$variant => self.$field),+
                }
            }

            pub fn get_mut(&mut self, class: HumaidClass) -> &mut u64 {
                match class {
                    $(HumaidClass::$variant => &mut self.$field),+
                }
            }

            pub fn total(&self) -> u64 {
                0 $(+ self.$field)+
            }
        }

        /// Classifier probability for every HumAID class; they sum to 1.
        #[derive(Debug, Clone, Copy, Default, PartialEq, Serialize, Deserialize)]
        #[serde(deny_unknown_fields)]
        pub struct ClassProbabilities {
            $(pub $field: Probability),+
        }

        impl ClassProbabilities {
            pub fn get(&self, class: HumaidClass) -> Probability {
                match class {
                    $(HumaidClass::$variant => self.$field),+
                }
            }

            pub fn get_mut(&mut self, class: HumaidClass) -> &mut Probability {
                match class {
                    $(HumaidClass::$variant => &mut self.$field),+
                }
            }
        }
    };
}

humaid_classes! {
    CautionAndAdvice => caution_and_advice,
    DisplacedPeopleAndEvacuations => displaced_people_and_evacuations,
    InfrastructureAndUtilityDamage => infrastructure_and_utility_damage,
    InjuredOrDeadPeople => injured_or_dead_people,
    MissingOrFoundPeople => missing_or_found_people,
    NotHumanitarian => not_humanitarian,
    OtherRelevantInformation => other_relevant_information,
    RequestsOrUrgentNeeds => requests_or_urgent_needs,
    RescueVolunteeringOrDonationEffort => rescue_volunteering_or_donation_effort,
    SympathyAndSupport => sympathy_and_support,
}

impl HumaidClass {
    /// The three P0 classes whose probabilities add up to s0.
    pub const P0: [HumaidClass; 3] = [
        HumaidClass::InjuredOrDeadPeople,
        HumaidClass::MissingOrFoundPeople,
        HumaidClass::RequestsOrUrgentNeeds,
    ];

    /// The class whose probability is s1.
    pub const REQUESTS: HumaidClass = HumaidClass::RequestsOrUrgentNeeds;

    pub fn is_p0(self) -> bool {
        Self::P0.contains(&self)
    }
}

impl fmt::Display for HumaidClass {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(self.as_str())
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum EventKind {
    Earthquake,
    Hurricane,
    Cyclone,
    Flood,
    Wildfire,
}

/// s0 = sum of the three P0 class probabilities (combined guarantee); s1 = probability of
/// requests_or_urgent_needs (requests guarantee).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum ScoreName {
    #[serde(rename = "s0")]
    S0,
    #[serde(rename = "s1")]
    S1,
}

/// Target miss rate on the dial: 2%, 5% or 10%. Serialised as the number 0.02, 0.05 or 0.1.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub enum Alpha {
    Two,
    Five,
    Ten,
}

impl Alpha {
    pub const ALL: [Alpha; 3] = [Alpha::Two, Alpha::Five, Alpha::Ten];

    pub fn value(self) -> f64 {
        match self {
            Alpha::Two => 0.02,
            Alpha::Five => 0.05,
            Alpha::Ten => 0.1,
        }
    }

    /// The alpha whose value is `value` (within 1e-9), if any.
    pub fn from_value(value: f64) -> Option<Alpha> {
        Self::ALL.into_iter().find(|a| (a.value() - value).abs() < 1e-9)
    }
}

impl fmt::Display for Alpha {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Alpha::Two => f.write_str("2%"),
            Alpha::Five => f.write_str("5%"),
            Alpha::Ten => f.write_str("10%"),
        }
    }
}

impl Serialize for Alpha {
    fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        serializer.serialize_f64(self.value())
    }
}

impl<'de> Deserialize<'de> for Alpha {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        let value = f64::deserialize(deserializer)?;
        Alpha::from_value(value)
            .ok_or_else(|| serde::de::Error::custom(format!("alpha must be 0.02, 0.05 or 0.1, got {value}")))
    }
}

/// Where shown data came from: live = computed now, replay = a replayed dataset message,
/// cache = precomputed during the build, fallback = recorded run played back by the client.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Origin {
    Live,
    Replay,
    Cache,
    Fallback,
}

/// Geographic box in WGS84 degrees; min values are strictly below max values.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct BoundingBox {
    pub min_lat: f64,
    pub min_lon: f64,
    pub max_lat: f64,
    pub max_lon: f64,
}

impl BoundingBox {
    pub fn contains(&self, lat: f64, lon: f64) -> bool {
        (self.min_lat..=self.max_lat).contains(&lat) && (self.min_lon..=self.max_lon).contains(&lon)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn alpha_serialises_as_a_number() {
        let json = serde_json::to_string(&Alpha::ALL).expect("serialise");
        assert_eq!(json, "[0.02,0.05,0.1]");
        let back: Vec<Alpha> = serde_json::from_str(&json).expect("deserialise");
        assert_eq!(back, Alpha::ALL);
        assert!(serde_json::from_str::<Alpha>("0.03").is_err());
    }

    #[test]
    fn class_names_match_json() {
        for class in HumaidClass::ALL {
            let json = serde_json::to_string(&class).expect("serialise");
            assert_eq!(json, format!("\"{}\"", class.as_str()));
        }
        let mut sorted = HumaidClass::ALL;
        sorted.sort_by_key(|c| c.as_str());
        assert_eq!(sorted, HumaidClass::ALL, "ALL must be in alphabetical order");
    }

    #[test]
    fn counts_index_by_class() {
        let mut counts = ClassCounts::default();
        *counts.get_mut(HumaidClass::RequestsOrUrgentNeeds) += 2;
        *counts.get_mut(HumaidClass::NotHumanitarian) += 1;
        assert_eq!(counts.get(HumaidClass::RequestsOrUrgentNeeds), 2);
        assert_eq!(counts.total(), 3);
    }
}
