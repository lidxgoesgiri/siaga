//! Gazetteer lookup over GeoNames `cities15000.txt`.

use std::collections::HashMap;
use std::fs::File;
use std::io::{BufRead, BufReader};
use std::path::Path;

use siaga_contract::BoundingBox;
use siaga_core::{CoreError, Geocoder, Place};

/// Longest place name, in words, that the index holds and the lookup tries.
const MAX_NGRAM: usize = 4;
/// Names shorter than this (in characters, after normalisation) are never indexed.
const MIN_NAME_CHARS: usize = 3;
/// Alternate names shorter than this are never indexed.
const MIN_ALTERNATE_CHARS: usize = 4;
/// Columns up to and including `population`.
const MIN_COLUMNS: usize = 15;

/// Common English words that are also city names somewhere ("Most", "Of", "Hope", ...). A name
/// that normalises to one of these is not indexed.
const STOPWORDS: &[&str] = &[
    "about", "after", "again", "all", "also", "and", "any", "are", "around", "back", "bad", "bay", "been",
    "before", "best", "big", "both", "but", "by", "call", "came", "can", "city", "come", "could", "day",
    "did", "does", "done", "down", "each", "even", "every", "fire", "flood", "for", "from", "get", "give",
    "going", "good", "got", "had", "has", "have", "help", "her", "here", "him", "his", "home", "hope", "how",
    "its", "just", "last", "like", "live", "long", "made", "make", "many", "may", "more", "most", "much",
    "must", "near", "need", "new", "next", "nice", "not", "now", "off", "old", "one", "only", "other", "our",
    "out", "over", "own", "part", "people", "please", "power", "rain", "real", "safe", "said", "same", "see",
    "she", "should", "some", "still", "storm", "such", "take", "than", "that", "the", "their", "them",
    "then", "there", "these", "they", "this", "time", "too", "two", "under", "union", "until", "very",
    "want", "was", "water", "way", "well", "were", "what", "when", "where", "which", "while", "who", "why",
    "will", "wind", "with", "would", "year", "you", "your",
];

/// Countries, states and provinces. GeoNames lists some as alternate names of a city ("Puerto
/// Rico" for San Juan, "Maryland" for Maryland City, "Mexico" for Mexico City) or as the name of a
/// small town elsewhere ("Florida" in Cuba), but in a message they name the whole region, so they
/// are never indexed. Found by running `siaga-cli incidents` on the HumAID replay corpora.
const REGION_NAMES: &[&str] = &[
    // US states and territories.
    "alabama",
    "alaska",
    "arizona",
    "arkansas",
    "california",
    "colorado",
    "connecticut",
    "delaware",
    "florida",
    "georgia",
    "hawaii",
    "idaho",
    "illinois",
    "indiana",
    "iowa",
    "kansas",
    "kentucky",
    "louisiana",
    "maine",
    "maryland",
    "massachusetts",
    "michigan",
    "minnesota",
    "mississippi",
    "missouri",
    "montana",
    "nebraska",
    "nevada",
    "new hampshire",
    "new jersey",
    "new mexico",
    "new york",
    "north carolina",
    "north dakota",
    "ohio",
    "oklahoma",
    "oregon",
    "pennsylvania",
    "rhode island",
    "south carolina",
    "south dakota",
    "tennessee",
    "texas",
    "utah",
    "vermont",
    "virginia",
    "washington",
    "west virginia",
    "wisconsin",
    "wyoming",
    "puerto rico",
    "virgin islands",
    "us virgin islands",
    // Canadian provinces.
    "alberta",
    "british columbia",
    "manitoba",
    "ontario",
    "quebec",
    "saskatchewan",
    "nova scotia",
    "new brunswick",
    // Indian and Sri Lankan regions.
    "kerala",
    "karnataka",
    "tamil nadu",
    "maharashtra",
    "gujarat",
    "punjab",
    "kashmir",
    "azad kashmir",
    // Countries of the HumAID events and their neighbours.
    "mexico",
    "ecuador",
    "pakistan",
    "india",
    "sri lanka",
    "italy",
    "greece",
    "haiti",
    "cuba",
    "bahamas",
    "jamaica",
    "dominica",
    "dominican republic",
    "barbuda",
    "antigua",
    "mozambique",
    "zimbabwe",
    "malawi",
    "canada",
    "new zealand",
    "colombia",
    "peru",
    "nepal",
    "indonesia",
    "philippines",
    "venezuela",
    "usa",
    "america",
    "united states",
    "caribbean",
];

/// Words that are city names somewhere but, in the HumAID messages, name a storm or a person:
/// the storms of the HumAID events (the event's own storm would otherwise become its busiest
/// "place", e.g. Florence, SC for Hurricane Florence) and the Chief Minister of Kerala.
const NOT_PLACES: &[&str] = &[
    "harvey", "irma", "maria", "matthew", "matthews", "florence", "dorian", "idai", "michael", "pinarayi",
];

/// A place name right after one of these words names a storm ("Hurricane Florence").
const STORM_WORDS: &[&str] = &[
    "hurricane",
    "storm",
    "cyclone",
    "typhoon",
    "tropical",
    "depression",
];

/// Everyday English words of disaster messages that are also a town somewhere. The box of an event
/// keeps most of them out, a whole country does not, so there they name no place by themselves.
/// Found by looking up the words of the HumAID replay corpora in every country.
// shortcut: a town with such a name is not found either ("Mobile"); look at its capital letter
// once somebody needs one.
const EVERYDAY_WORDS: &[&str] = &[
    "acre",
    "along",
    "alot",
    "alter",
    "angle",
    "area",
    "aren",
    "bake",
    "banning",
    "bare",
    "basic",
    "bath",
    "begun",
    "blast",
    "bone",
    "boom",
    "born",
    "borne",
    "bow",
    "bra",
    "bust",
    "buy",
    "cage",
    "care",
    "cars",
    "chair",
    "chaparral",
    "coin",
    "cone",
    "date",
    "deal",
    "dick",
    "dig",
    "dire",
    "dome",
    "drama",
    "earnest",
    "ever",
    "fate",
    "federal",
    "flushing",
    "forest",
    "freshwater",
    "gale",
    "gap",
    "goes",
    "grants",
    "grass",
    "handy",
    "hire",
    "hit",
    "holiday",
    "human",
    "lawn",
    "lend",
    "lessen",
    "lil",
    "loan",
    "loop",
    "luck",
    "makes",
    "male",
    "man",
    "manage",
    "marks",
    "media",
    "medias",
    "meds",
    "mile",
    "mine",
    "mins",
    "mission",
    "mobile",
    "model",
    "mosquito",
    "nails",
    "name",
    "never",
    "normal",
    "okay",
    "opportunity",
    "pace",
    "pets",
    "pole",
    "pop",
    "proclamation",
    "punch",
    "rage",
    "reading",
    "rest",
    "retreat",
    "rich",
    "rise",
    "risen",
    "sake",
    "sale",
    "save",
    "say",
    "seaside",
    "seen",
    "semi",
    "shot",
    "shut",
    "side",
    "since",
    "sing",
    "siren",
    "slaughter",
    "sole",
    "soul",
    "sparks",
    "spike",
    "split",
    "spoken",
    "sue",
    "sunset",
    "surprise",
    "tale",
    "tall",
    "tame",
    "tank",
    "tape",
    "tell",
    "terrace",
    "ties",
    "tire",
    "tone",
    "torn",
    "tour",
    "tours",
    "trap",
    "turn",
    "veto",
    "warn",
    "wary",
    "wave",
    "wedding",
    "wil",
    "worth",
    "youd",
];

/// One gazetteer entry.
#[derive(Debug, Clone)]
struct Entry {
    geonameid: u32,
    name: String,
    /// ISO 3166-1 alpha-2.
    country: String,
    lat: f64,
    lon: f64,
    population: u64,
}

/// A place a normalised name points to.
#[derive(Debug, Clone, Copy)]
struct Candidate {
    /// Index into [`GeoNamesGeocoder::places`].
    place: usize,
    /// Whether the key came from `name`/`asciiname` rather than `alternatenames`.
    primary: bool,
}

/// [`Geocoder`] over GeoNames `cities15000.txt`, held in memory.
///
/// Names (`name`, `asciiname`, and `alternatenames` of at least four characters that are not
/// code-like) are lowercased and split into words on non-alphanumeric characters; the index maps
/// each such name of up to four words to the places carrying it. Names under three characters and
/// common English words ("of", "most", "hope", ...) are not indexed.
///
/// # Confidence
///
/// For a match whose normalised name has `len` characters in a text whose normalised form has
/// `text_len` characters:
///
/// ```text
/// confidence = 0.5
///            + 0.20 if the matched name is the place's primary name (name or asciiname)
///            + 0.15 * min(1, (len - 3) / 9)    // longer names are less ambiguous
///            + 0.15 * len / text_len           // the name is most of the text
/// ```
///
/// clamped to `[0, 1]`. A bare primary name of 12+ characters given as the whole text scores 1.0.
#[derive(Debug)]
pub struct GeoNamesGeocoder {
    places: Vec<Entry>,
    index: HashMap<String, Vec<Candidate>>,
}

impl GeoNamesGeocoder {
    /// Loads `cities15000.txt` (tab-separated, as GeoNames publishes it).
    pub fn load(path: &Path) -> Result<Self, CoreError> {
        let file = File::open(path)
            .map_err(|e| CoreError::InvalidModel(format!("cannot open {}: {e}", path.display())))?;
        Self::from_reader(BufReader::new(file))
    }

    /// Reads GeoNames rows from `reader`. Malformed lines (too few columns, bad id or coordinates,
    /// invalid UTF-8) are skipped; an input without a single valid row is an error.
    pub fn from_reader(mut reader: impl BufRead) -> Result<Self, CoreError> {
        let mut geocoder = Self {
            places: Vec::new(),
            index: HashMap::new(),
        };
        let mut buf = Vec::new();
        loop {
            buf.clear();
            let read = reader
                .read_until(b'\n', &mut buf)
                .map_err(|e| CoreError::InvalidModel(format!("reading GeoNames data: {e}")))?;
            if read == 0 {
                break;
            }
            let Ok(line) = std::str::from_utf8(&buf) else {
                continue;
            };
            let line = line.trim_end_matches(['\n', '\r']);
            if line.is_empty() || line.starts_with('#') {
                continue;
            }
            if let Some((entry, names)) = parse_line(line) {
                geocoder.insert(entry, names);
            }
        }
        if geocoder.places.is_empty() {
            return Err(CoreError::InvalidModel("no GeoNames places loaded".to_owned()));
        }
        geocoder.index.shrink_to_fit();
        Ok(geocoder)
    }

    /// Number of places loaded.
    pub fn len(&self) -> usize {
        self.places.len()
    }

    /// Whether no places are loaded (never true for a successfully loaded geocoder).
    pub fn is_empty(&self) -> bool {
        self.places.is_empty()
    }

    fn insert(&mut self, entry: Entry, names: Vec<(String, bool)>) {
        let place = self.places.len();
        self.places.push(entry);
        for (key, primary) in names {
            let candidates = self.index.entry(key).or_default();
            match candidates.iter_mut().find(|c| c.place == place) {
                Some(existing) => existing.primary |= primary,
                None => candidates.push(Candidate { place, primary }),
            }
        }
    }

    /// The best place `text` names among those `inside` accepts. None of the words in `skip` names
    /// one by itself.
    fn best(&self, text: &str, skip: &[&str], inside: impl Fn(&Entry) -> bool) -> Option<Place> {
        let tokens = tokenize(text);
        if tokens.is_empty() {
            return None;
        }
        let text_len = tokens.iter().map(|t| t.chars().count()).sum::<usize>() + tokens.len() - 1;

        // Best so far: (matched name length, population, primary, place index).
        let mut best: Option<(usize, u64, bool, usize)> = None;
        for start in 0..tokens.len() {
            if start > 0 && STORM_WORDS.contains(&tokens[start - 1].as_str()) {
                continue;
            }
            for n in 1..=MAX_NGRAM.min(tokens.len() - start) {
                let key = tokens[start..start + n].join(" ");
                if skip.contains(&key.as_str()) {
                    continue;
                }
                let Some(candidates) = self.index.get(&key) else {
                    continue;
                };
                let len = key.chars().count();
                for c in candidates {
                    let entry = &self.places[c.place];
                    if !inside(entry) {
                        continue;
                    }
                    let score = (len, entry.population, c.primary, c.place);
                    let better = best.is_none_or(|b| (score.0, score.1, score.2) > (b.0, b.1, b.2));
                    if better {
                        best = Some(score);
                    }
                }
            }
        }

        let (len, _, primary, place) = best?;
        let entry = &self.places[place];
        Some(Place {
            name: entry.name.clone(),
            lat: entry.lat,
            lon: entry.lon,
            geonameid: entry.geonameid,
            confidence: confidence(len, text_len, primary),
        })
    }
}

impl Geocoder for GeoNamesGeocoder {
    fn geocode(&self, text: &str, bbox: &BoundingBox) -> Option<Place> {
        self.best(text, &[], |entry| bbox.contains(entry.lat, entry.lon))
    }

    fn geocode_in_country(&self, text: &str, country: &str) -> Option<Place> {
        self.best(text, EVERYDAY_WORDS, |entry| entry.country == country)
    }
}

/// See the formula on [`GeoNamesGeocoder`].
fn confidence(len: usize, text_len: usize, primary: bool) -> f64 {
    let len_f = len as f64;
    let length = ((len_f - MIN_NAME_CHARS as f64) / 9.0).clamp(0.0, 1.0);
    let coverage = if text_len == 0 {
        0.0
    } else {
        (len_f / text_len as f64).min(1.0)
    };
    let primary = if primary { 0.2 } else { 0.0 };
    (0.5 + primary + 0.15 * length + 0.15 * coverage).clamp(0.0, 1.0)
}

/// Parses one row into its entry and its indexable names (normalised, with a primary flag).
fn parse_line(line: &str) -> Option<(Entry, Vec<(String, bool)>)> {
    let cols: Vec<&str> = line.split('\t').collect();
    if cols.len() < MIN_COLUMNS {
        return None;
    }
    let geonameid = cols[0].trim().parse::<u32>().ok()?;
    let name = cols[1].trim();
    if name.is_empty() {
        return None;
    }
    let lat = cols[4]
        .trim()
        .parse::<f64>()
        .ok()
        .filter(|v| (-90.0..=90.0).contains(v))?;
    let lon = cols[5]
        .trim()
        .parse::<f64>()
        .ok()
        .filter(|v| (-180.0..=180.0).contains(v))?;
    let population = match cols[14].trim() {
        "" => 0,
        p => p.parse::<u64>().ok()?,
    };

    let mut names = Vec::new();
    for primary_name in [name, cols[2].trim()] {
        if let Some(key) = index_key(primary_name) {
            names.push((key, true));
        }
    }
    for alternate in cols[3].split(',').map(str::trim) {
        if alternate.chars().count() < MIN_ALTERNATE_CHARS || is_code_like(alternate) {
            continue;
        }
        if let Some(key) = index_key(alternate) {
            names.push((key, false));
        }
    }

    let entry = Entry {
        geonameid,
        name: name.to_owned(),
        country: cols[8].trim().to_owned(),
        lat,
        lon,
        population,
    };
    Some((entry, names))
}

/// The normalised index key for a name, or `None` if the name should not be indexed.
fn index_key(name: &str) -> Option<String> {
    let tokens = tokenize(name);
    if tokens.is_empty() || tokens.len() > MAX_NGRAM {
        return None;
    }
    let key = tokens.join(" ");
    if key.chars().count() < MIN_NAME_CHARS
        || [STOPWORDS, REGION_NAMES, NOT_PLACES]
            .iter()
            .any(|list| list.contains(&key.as_str()))
    {
        return None;
    }
    Some(key)
}

/// Codes and numbers rather than names: anything with a digit, or a short all-caps word ("HOU").
fn is_code_like(name: &str) -> bool {
    name.chars().any(|c| c.is_ascii_digit())
        || (name.chars().count() <= 5 && name.chars().all(|c| c.is_ascii_uppercase()))
}

/// Lowercase words, split on anything that is not alphanumeric.
fn tokenize(text: &str) -> Vec<String> {
    text.split(|c: char| !c.is_alphanumeric())
        .filter(|t| !t.is_empty())
        .map(str::to_lowercase)
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tokenize_splits_on_punctuation_and_lowercases() {
        assert_eq!(
            tokenize("Help! Corpus-Christi, TX"),
            ["help", "corpus", "christi", "tx"]
        );
        assert!(tokenize("  ,;  ").is_empty());
    }

    #[test]
    fn index_key_filters_short_and_common_names() {
        assert_eq!(index_key("Port Arthur").as_deref(), Some("port arthur"));
        assert_eq!(index_key("Of"), None);
        assert_eq!(index_key("Most"), None);
        assert_eq!(index_key("a b c d e"), None);
        assert_eq!(index_key("Florida"), None);
        assert_eq!(index_key("Puerto Rico"), None);
        assert_eq!(index_key("Florence"), None);
        assert_eq!(index_key("Pinarayi"), None);
    }

    #[test]
    fn code_like_names() {
        assert!(is_code_like("HOU"));
        assert!(is_code_like("Area 51"));
        assert!(!is_code_like("Houston"));
    }

    #[test]
    fn confidence_is_bounded_and_ordered() {
        let full = confidence(12, 12, true);
        assert!((full - 1.0).abs() < 1e-12);
        assert!(confidence(7, 7, true) > confidence(7, 7, false));
        assert!(confidence(7, 7, true) > confidence(7, 70, true));
        assert!(confidence(3, 1000, false) >= 0.5);
    }
}
