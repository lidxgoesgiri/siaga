//! Offline geocoding.

use siaga_contract::BoundingBox;

/// A place a message names.
#[derive(Debug, Clone, PartialEq)]
pub struct Place {
    pub name: String,
    pub lat: f64,
    pub lon: f64,
    /// GeoNames `geonameid`.
    pub geonameid: u32,
    /// How sure the match is, from 0 to 1.
    pub confidence: f64,
}

/// Finds the place a text names, without calling any outside service.
pub trait Geocoder: Send + Sync {
    /// The best place named in `text` that lies inside `bbox` (the event's area), or `None`.
    /// `text` is the extracted location when there is one, else the message itself.
    fn geocode(&self, text: &str, bbox: &BoundingBox) -> Option<Place>;

    /// The same for a whole country (ISO 3166-1 alpha-2), when the area is not known closer.
    fn geocode_in_country(&self, text: &str, country: &str) -> Option<Place>;
}
