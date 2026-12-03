//! Offline geocoding and incident clustering.
//!
//! GeoNames `cities15000` (CC BY 4.0) is held in memory; lookups are limited to the event's
//! bounding box. Incidents group geocoded messages by place, similarity and time window.

use std::path::Path;

use siaga_contract::{BoundingBox, Incident};
use siaga_core::{ClusterInput, Clusterer, CoreError, Geocoder, Place};

/// [`Geocoder`] over GeoNames `cities15000.txt`.
#[derive(Debug)]
pub struct GeoNamesGeocoder {
    _private: (),
}

impl GeoNamesGeocoder {
    /// Loads `cities15000.txt` (tab-separated, as GeoNames publishes it).
    pub fn load(path: &Path) -> Result<Self, CoreError> {
        todo!("GeoNamesGeocoder::load({})", path.display())
    }
}

impl Geocoder for GeoNamesGeocoder {
    fn geocode(&self, text: &str, bbox: &BoundingBox) -> Option<Place> {
        todo!("GeoNamesGeocoder::geocode({} chars, {bbox:?})", text.len())
    }
}

/// Clustering settings. Values come from configuration, not from this crate.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct ClusterConfig {
    pub radius_km: f64,
    pub window_s: f64,
    /// Cosine similarity at or above which two messages count as one report.
    pub duplicate_similarity: f64,
}

/// [`Clusterer`] that assigns each message as it arrives.
#[derive(Debug)]
pub struct OnlineClusterer {
    _private: (),
}

impl OnlineClusterer {
    pub fn new(config: ClusterConfig) -> Self {
        todo!("OnlineClusterer::new({config:?})")
    }
}

impl Clusterer for OnlineClusterer {
    fn assign(&mut self, input: ClusterInput) -> Incident {
        todo!("OnlineClusterer::assign({})", input.message_id)
    }

    fn incidents(&self) -> Vec<Incident> {
        todo!("OnlineClusterer::incidents")
    }
}
