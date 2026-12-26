//! Geocoder tests against a committed excerpt of GeoNames `cities15000.txt`.

use std::io::Cursor;
use std::path::Path;

use siaga_contract::BoundingBox;
use siaga_core::{CoreError, Geocoder};
use siaga_geo::GeoNamesGeocoder;

const TEXAS: BoundingBox = BoundingBox {
    min_lat: 25.8,
    min_lon: -106.7,
    max_lat: 36.5,
    max_lon: -93.5,
};
const BRITISH_COLUMBIA: BoundingBox = BoundingBox {
    min_lat: 48.2,
    min_lon: -139.1,
    max_lat: 60.0,
    max_lon: -114.0,
};
const PUERTO_RICO: BoundingBox = BoundingBox {
    min_lat: 17.8,
    min_lon: -67.3,
    max_lat: 18.6,
    max_lon: -65.2,
};
const KERALA: BoundingBox = BoundingBox {
    min_lat: 8.1,
    min_lon: 74.8,
    max_lat: 12.8,
    max_lon: 77.5,
};

fn geocoder() -> GeoNamesGeocoder {
    let path = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/data/cities15000-excerpt.txt");
    GeoNamesGeocoder::load(&path).expect("excerpt loads")
}

#[test]
fn loads_every_excerpt_line() {
    assert_eq!(geocoder().len(), 23);
}

#[test]
fn finds_houston_in_texas() {
    let place = geocoder()
        .geocode("Water rising fast near Houston, need boat", &TEXAS)
        .expect("Houston");
    assert_eq!(place.name, "Houston");
    assert_eq!(place.geonameid, 4699066);
    assert!((place.lat - 29.76328).abs() < 1e-9 && (place.lon + 95.36327).abs() < 1e-9);
    assert!((0.0..=1.0).contains(&place.confidence));
}

#[test]
fn ambiguous_name_resolves_within_bbox() {
    let g = geocoder();
    let tx = g.geocode("Victoria", &TEXAS).expect("Victoria, TX");
    assert_eq!(tx.geonameid, 4739157);
    let bc = g.geocode("Victoria", &BRITISH_COLUMBIA).expect("Victoria, BC");
    assert_eq!(bc.geonameid, 6174041);

    let pr = g.geocode("San Juan", &PUERTO_RICO).expect("San Juan, PR");
    assert_eq!(pr.geonameid, 4568127);
    let tx = g.geocode("San Juan", &TEXAS).expect("San Juan, TX");
    assert_eq!(tx.geonameid, 4726440);
}

#[test]
fn a_whole_country_is_searched_by_its_code() {
    let g = geocoder();
    let ca = g.geocode_in_country("Victoria", "CA").expect("Victoria, BC");
    assert_eq!(ca.geonameid, 6174041);
    let us = g
        .geocode_in_country("stranded in Victoria", "US")
        .expect("Victoria, TX");
    assert_eq!(us.geonameid, 4739157);
    assert_eq!(g.geocode_in_country("Stranded in Kathmandu", "US"), None);
}

/// Somewhere in a whole country there is a town called almost anything.
#[test]
fn an_everyday_word_is_no_town_in_a_whole_country() {
    let data = "\
4076598\tMobile\tMobile\t\t30.69436\t-88.04305\tP\tPPLA2\tUS\t\tAL\t\t\t\t183289\t\t\t\t
4335045\tNew Orleans\tNew Orleans\t\t29.95465\t-90.07507\tP\tPPLA2\tUS\t\tLA\t\t\t\t389617\t\t\t\t
";
    let g = GeoNamesGeocoder::from_reader(Cursor::new(data)).expect("two rows");
    let clinic = "the mobile clinic is on its way to New Orleans";
    assert_eq!(
        g.geocode_in_country(clinic, "US").map(|p| p.name),
        Some("New Orleans".into())
    );
    assert_eq!(g.geocode_in_country("the mobile clinic is open", "US"), None);
    let gulf_coast = BoundingBox {
        min_lat: 28.0,
        min_lon: -92.0,
        max_lat: 32.0,
        max_lon: -86.0,
    };
    assert!(g.geocode("the mobile clinic is open", &gulf_coast).is_some());
}

#[test]
fn place_outside_bbox_is_none() {
    assert_eq!(geocoder().geocode("Stranded in Kathmandu", &TEXAS), None);
}

#[test]
fn multi_word_names_match_and_beat_shorter_ones() {
    let g = geocoder();
    let place = g
        .geocode("roof gone in corpus christi", &TEXAS)
        .expect("Corpus Christi");
    assert_eq!(place.name, "Corpus Christi");
    let place = g
        .geocode("Port Arthur shelter is full", &TEXAS)
        .expect("Port Arthur");
    assert_eq!(place.geonameid, 4720039);
    // The longer name wins over a more populous, shorter one in the same text.
    let place = g
        .geocode("Houston folks heading to Port Arthur", &TEXAS)
        .expect("a place");
    assert_eq!(place.name, "Port Arthur");
}

#[test]
fn no_place_is_none() {
    let g = geocoder();
    assert_eq!(g.geocode("we need water and food", &TEXAS), None);
    assert_eq!(g.geocode("", &TEXAS), None);
    // A substring of a name is not a whole-word match.
    assert_eq!(g.geocode("Houstonian", &TEXAS), None);
}

#[test]
fn case_insensitive() {
    let g = geocoder();
    for text in ["HOUSTON", "houston", "HoUsToN"] {
        assert_eq!(
            g.geocode(text, &TEXAS).map(|p| p.geonameid),
            Some(4699066),
            "{text}"
        );
    }
}

#[test]
fn common_words_and_codes_are_ignored() {
    let czech = BoundingBox {
        min_lat: 48.5,
        min_lon: 12.0,
        max_lat: 51.1,
        max_lon: 18.9,
    };
    let turkey = BoundingBox {
        min_lat: 35.8,
        min_lon: 25.6,
        max_lat: 42.2,
        max_lon: 44.9,
    };
    let g = geocoder();
    assert_eq!(g.geocode("most of the houses are flooded", &czech), None);
    assert_eq!(g.geocode("most of the houses are flooded", &turkey), None);
    // "HOU" is an alternate name of Houston, but code-like.
    assert_eq!(g.geocode("flight to HOU cancelled", &TEXAS), None);
}

#[test]
fn uses_alternate_names() {
    let place = geocoder()
        .geocode("Cochin port closed", &KERALA)
        .expect("Kochi via Cochin");
    assert_eq!(place.geonameid, 1273874);
    assert_eq!(place.name, "Kochi");
}

#[test]
fn confidence_prefers_bare_primary_names() {
    let g = geocoder();
    let bare = g.geocode("Corpus Christi", &TEXAS).expect("bare");
    let long = g
        .geocode(
            "several families still waiting for rescue on the north side of corpus christi",
            &TEXAS,
        )
        .expect("in a sentence");
    assert!(bare.confidence > long.confidence);
    assert!(bare.confidence <= 1.0 && long.confidence >= 0.5);
}

#[test]
fn malformed_lines_are_skipped() {
    let data = "\
not a geonames line
4699066\tHouston\tHouston\t\t29.76328\t-95.36327\tP\tPPLA2\tUS\t\tTX\t201\t\t\t2314157\t32\t28\tAmerica/Chicago\t2024-01-01
abc\tBroken\tBroken\t\t29.0\t-95.0\tP\tPPL\tUS\t\tTX\t\t\t\t1000\t\t\t\t
1\tNoLat\tNoLat\t\tx\t-95.0\tP\tPPL\tUS\t\tTX\t\t\t\t1000\t\t\t\t
2\tOffEarth\tOffEarth\t\t95.0\t-95.0\tP\tPPL\tUS\t\tTX\t\t\t\t1000\t\t\t\t

";
    let g = GeoNamesGeocoder::from_reader(Cursor::new(data)).expect("one valid line");
    assert_eq!(g.len(), 1);
    assert!(g.geocode("Houston", &TEXAS).is_some());
}

#[test]
fn invalid_utf8_line_is_skipped() {
    let mut data = b"\xff\xfe broken\n".to_vec();
    data.extend_from_slice(
        b"4699066\tHouston\tHouston\t\t29.76328\t-95.36327\tP\tPPLA2\tUS\t\tTX\t201\t\t\t2314157\t32\t28\tAmerica/Chicago\t2024-01-01\n",
    );
    let g = GeoNamesGeocoder::from_reader(Cursor::new(data)).expect("one valid line");
    assert_eq!(g.len(), 1);
}

#[test]
fn empty_or_all_malformed_input_is_an_error() {
    assert!(matches!(
        GeoNamesGeocoder::from_reader(Cursor::new("")),
        Err(CoreError::InvalidModel(_))
    ));
    assert!(matches!(
        GeoNamesGeocoder::from_reader(Cursor::new("garbage\nmore garbage\n")),
        Err(CoreError::InvalidModel(_))
    ));
}

#[test]
fn missing_file_is_an_error() {
    let err = GeoNamesGeocoder::load(Path::new("/nonexistent/cities15000.txt")).expect_err("missing");
    assert!(matches!(err, CoreError::InvalidModel(_)));
}

/// Loads the full file when `GEONAMES_CITIES15000` points at it:
/// `GEONAMES_CITIES15000=/path/cities15000.txt cargo test -p siaga-geo -- --ignored`.
#[test]
#[ignore = "needs the full GeoNames file"]
fn full_file_smoke() {
    let path = std::env::var("GEONAMES_CITIES15000").expect("GEONAMES_CITIES15000 is set");
    let g = GeoNamesGeocoder::load(Path::new(&path)).expect("full file loads");
    assert!(g.len() > 30_000);
    let cases = [
        ("Flooding reported in Houston", TEXAS, "Houston"),
        ("Victoria", TEXAS, "Victoria"),
        ("Victoria", BRITISH_COLUMBIA, "Victoria"),
        ("Port Arthur", TEXAS, "Port Arthur"),
        ("most of the roads are closed near Beaumont", TEXAS, "Beaumont"),
        ("San Juan sin luz", PUERTO_RICO, "San Juan"),
        ("Need help in Thrissur", KERALA, "Thrissur"),
    ];
    for (text, bbox, name) in cases {
        let place = g.geocode(text, &bbox).expect(text);
        assert_eq!(place.name, name, "{text}");
    }
    for text in [
        "please send help, water is rising and we need rescue now",
        "the storm surge hit the coast hard, power out everywhere",
    ] {
        assert_eq!(g.geocode(text, &TEXAS), None, "{text}");
    }
}

// False positives found by running `siaga-cli incidents` on the HumAID replay corpora.

#[test]
fn region_names_do_not_resolve_to_a_city() {
    // "Puerto Rico" is an alternate name of San Juan in GeoNames; the island is not a city.
    assert_eq!(
        geocoder().geocode("Puerto Rico needs help now", &PUERTO_RICO),
        None
    );
    let puebla = BoundingBox {
        min_lat: 18.0,
        min_lon: -99.6,
        max_lat: 19.8,
        max_lon: -97.6,
    };
    assert_eq!(geocoder().geocode("Mexico needs help", &puebla), None);
    assert_eq!(
        geocoder()
            .geocode("Quake in Mexico City", &puebla)
            .map(|p| p.name),
        Some("Mexico City".to_string())
    );
    // A city named in the same text still resolves.
    let p = geocoder()
        .geocode("Puerto Rico: no power in San Juan", &PUERTO_RICO)
        .expect("San Juan");
    assert_eq!(p.name, "San Juan");
}

#[test]
fn a_storm_name_is_not_a_place() {
    // "Hurricane Victoria" names a storm; Houston is the place.
    let p = geocoder()
        .geocode("Hurricane Victoria floods Houston", &TEXAS)
        .expect("Houston");
    assert_eq!(p.name, "Houston");
    assert_eq!(
        geocoder().geocode("Tropical Storm Victoria is coming", &TEXAS),
        None
    );
}
