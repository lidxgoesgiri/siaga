//! Offline geocoding and incident clustering.
//!
//! GeoNames `cities15000` (CC BY 4.0, <https://www.geonames.org/>) is held in memory; lookups are
//! limited to the event's bounding box. Incidents group geocoded messages by place, similarity and
//! time window.

mod cluster;
mod geocoder;

pub use cluster::{ClusterConfig, OnlineClusterer};
pub use geocoder::GeoNamesGeocoder;

/// Mean Earth radius in kilometres, as used by [`haversine_km`].
pub const EARTH_RADIUS_KM: f64 = 6371.0088;

/// Great-circle distance in kilometres between two WGS84 points given in degrees.
pub fn haversine_km(lat1: f64, lon1: f64, lat2: f64, lon2: f64) -> f64 {
    let (phi1, phi2) = (lat1.to_radians(), lat2.to_radians());
    let dphi = (lat2 - lat1).to_radians();
    let dlambda = (lon2 - lon1).to_radians();
    let a = (dphi / 2.0).sin().powi(2) + phi1.cos() * phi2.cos() * (dlambda / 2.0).sin().powi(2);
    2.0 * EARTH_RADIUS_KM * a.sqrt().min(1.0).asin()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn haversine_known_distances() {
        assert_eq!(haversine_km(29.76, -95.36, 29.76, -95.36), 0.0);
        // Houston to Corpus Christi is about 300 km.
        let d = haversine_km(29.76328, -95.36327, 27.80058, -97.39638);
        assert!((d - 294.0).abs() < 5.0, "{d}");
        // A quarter of the meridian.
        let q = haversine_km(0.0, 0.0, 90.0, 0.0);
        assert!((q - std::f64::consts::FRAC_PI_2 * EARTH_RADIUS_KM).abs() < 1e-6);
    }
}
