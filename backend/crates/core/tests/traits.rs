//! The traits stay dyn-compatible: the server holds them as `Arc<dyn …>` / `Box<dyn …>`.

use std::sync::Arc;

use siaga_core::{Clusterer, Embedder, Extractor, Gate, Geocoder};

#[test]
fn traits_can_be_trait_objects() {
    let gate: Option<Arc<dyn Gate>> = None;
    let embedder: Option<Arc<dyn Embedder>> = None;
    let extractor: Option<Arc<dyn Extractor>> = None;
    let geocoder: Option<Arc<dyn Geocoder>> = None;
    let clusterer: Option<Box<dyn Clusterer>> = None;
    assert!(gate.is_none() && embedder.is_none() && extractor.is_none());
    assert!(geocoder.is_none() && clusterer.is_none());
}

#[test]
fn trait_objects_are_send_and_sync() {
    fn shared<T: Send + Sync + ?Sized>() {}
    fn owned<T: Send + ?Sized>() {}
    shared::<dyn Gate>();
    shared::<dyn Embedder>();
    shared::<dyn Extractor>();
    shared::<dyn Geocoder>();
    owned::<dyn Clusterer>();
}
