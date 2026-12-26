//! The replayable events: catalog entry, replay corpus, and the gate built from the event's
//! leave-one-event-out model and calibration.

use std::collections::BTreeMap;
use std::path::Path;
use std::sync::Arc;

use serde::de::DeserializeOwned;
use sha2::{Digest, Sha256};
use siaga_contract::{
    BoundingBox, Calibration, CatalogEvent, ClassifierModel, EventCatalog, EventKind, EventSummary,
    Provenance, ReplayCorpus,
};
use siaga_core::{CoreError, Gate};

/// Builds a gate from a model file and its calibration file.
pub type GateFactory = dyn Fn(ClassifierModel, Calibration) -> Result<Arc<dyn Gate>, CoreError> + Send + Sync;

/// The event that replays nothing: its runs sort the visitor's own messages.
pub const OWN_MESSAGES: &str = "own_messages";
/// The model behind it, trained on the 18 events outside the lockbox or on a desk's own labels.
const OWN_MESSAGES_MODEL: &str = "final";

/// One replayable event.
#[derive(Clone)]
pub struct EventEntry {
    pub event: CatalogEvent,
    pub corpus: Arc<ReplayCorpus>,
    pub calibration: Arc<Calibration>,
    /// SHA-256 of the calibration file, stored with the copied thresholds.
    pub calibration_hash: String,
    pub gate: Arc<dyn Gate>,
    pub n_p0: u64,
    pub duration_s: f64,
}

impl std::fmt::Debug for EventEntry {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("EventEntry")
            .field("event", &self.event.id)
            .field("messages", &self.corpus.messages.len())
            .field("model_id", &self.gate.model_id())
            .finish()
    }
}

impl EventEntry {
    pub fn new(
        event: CatalogEvent,
        corpus: ReplayCorpus,
        calibration: Calibration,
        calibration_hash: String,
        gate: Arc<dyn Gate>,
    ) -> Self {
        let n_p0 = corpus.messages.iter().filter(|m| m.is_p0).count() as u64;
        let duration_s = corpus.messages.iter().map(|m| m.t).fold(0.0, f64::max);
        Self {
            event,
            corpus: Arc::new(corpus),
            calibration: Arc::new(calibration),
            calibration_hash,
            gate,
            n_p0,
            duration_s,
        }
    }

    /// The entry of [`OWN_MESSAGES`].
    pub fn own_messages(calibration: Calibration, calibration_hash: String, gate: Arc<dyn Gate>) -> Self {
        let event = CatalogEvent {
            id: OWN_MESSAGES.into(),
            name: "Your messages".into(),
            // The table of events asks for a year and a kind. Nobody reads these two.
            year: 2026,
            kind: EventKind::Flood,
            countries: Vec::new(),
            // No town lies in here: places are looked up in the run's country, if it has one.
            bbox: BoundingBox {
                min_lat: 0.0,
                min_lon: 0.0,
                max_lat: 0.0,
                max_lon: 0.0,
            },
            lockbox: false,
        };
        let corpus = ReplayCorpus {
            commit: calibration.commit.clone(),
            generated_at: calibration.generated_at,
            fixture: calibration.fixture,
            event: event.id.clone(),
            event_name: event.name.clone(),
            model_id: calibration.model_id.clone(),
            start_at: calibration.generated_at,
            messages: Vec::new(),
        };
        Self::new(event, corpus, calibration, calibration_hash, gate)
    }

    pub fn is_own_messages(&self) -> bool {
        self.event.id == OWN_MESSAGES
    }

    pub fn summary(&self) -> EventSummary {
        EventSummary {
            id: self.event.id.clone(),
            name: self.event.name.clone(),
            year: self.event.year,
            kind: self.event.kind,
            n_messages: self.corpus.messages.len() as u64,
            n_p0: self.n_p0,
            duration_s: self.duration_s,
            model_id: self.gate.model_id().to_owned(),
            alpha_options: self.gate.alpha_options(),
        }
    }
}

/// Every replayable event and [`OWN_MESSAGES`], by id.
#[derive(Debug, Default, Clone)]
pub struct Catalog {
    pub events: BTreeMap<String, EventEntry>,
    /// Loaded from the fixture files, not from real results.
    pub fixture: bool,
}

impl Catalog {
    pub fn get(&self, id: &str) -> Option<&EventEntry> {
        self.events.get(id)
    }

    /// The events with posts to replay, for a visitor to choose from.
    pub fn summaries(&self) -> Vec<EventSummary> {
        let replayable = self.events.values().filter(|e| !e.is_own_messages());
        replayable.map(EventEntry::summary).collect()
    }

    pub fn from_entries(entries: impl IntoIterator<Item = EventEntry>, fixture: bool) -> Self {
        Self {
            events: entries.into_iter().map(|e| (e.event.id.clone(), e)).collect(),
            fixture,
        }
    }

    /// Loads `data_dir` (`events.json`, `replay/<event>.json`, `models/<model_id>.json`,
    /// `calibration/<model_id>.json`). The `final` model alone is enough to sort own messages. When
    /// there is neither that nor a replayable event, falls back to the fixture files in
    /// `fixture_dir` unless `production` is set.
    pub fn load(
        data_dir: &Path,
        fixture_dir: &Path,
        production: bool,
        factory: &GateFactory,
    ) -> Result<Self, String> {
        let catalog = Self::load_data_dir(data_dir, factory)?;
        if !catalog.events.is_empty() {
            if production && catalog.fixture {
                return Err("fixture data cannot be served with SIAGA_ENV=production".into());
            }
            return Ok(catalog);
        }
        if production {
            return Err(format!(
                "no replayable event and no models/{OWN_MESSAGES_MODEL}.json in {}",
                data_dir.display()
            ));
        }
        tracing::warn!(dir = %fixture_dir.display(), "no replayable event and no model in the data directory; serving fixtures");
        Self::load_fixtures(fixture_dir, factory)
    }

    fn load_data_dir(dir: &Path, factory: &GateFactory) -> Result<Self, String> {
        let events_path = dir.join("events.json");
        let mut fixture = false;
        let mut entries = Vec::new();
        let mut events = Vec::new();
        if events_path.exists() {
            let (catalog, _): (EventCatalog, _) = read_json(&events_path)?;
            fixture = catalog.fixture;
            events = catalog.events;
        }
        for event in events {
            let replay_path = dir.join("replay").join(format!("{}.json", event.id));
            if !replay_path.exists() {
                continue;
            }
            let (corpus, _): (ReplayCorpus, _) = read_json(&replay_path)?;
            let model_path = dir.join("models").join(format!("{}.json", corpus.model_id));
            let calibration_path = dir.join("calibration").join(format!("{}.json", corpus.model_id));
            let entry = build_entry(event, corpus, &model_path, &calibration_path, factory)?;
            fixture |= entry.corpus.is_fixture() || entry.calibration.is_fixture();
            entries.push(entry);
        }
        let file = format!("{OWN_MESSAGES_MODEL}.json");
        let model_path = dir.join("models").join(&file);
        if !entries.is_empty() || model_path.exists() {
            let calibration_path = dir.join("calibration").join(&file);
            let (calibration, hash, gate) =
                read_gate(OWN_MESSAGES_MODEL, &model_path, &calibration_path, factory)?;
            fixture |= calibration.is_fixture();
            entries.push(EventEntry::own_messages(calibration, hash, gate));
        }
        Ok(Self::from_entries(entries, fixture))
    }

    /// The fixture layout: `events.json`, `replay.json`, `model.json`, `calibration.json`.
    pub fn load_fixtures(dir: &Path, factory: &GateFactory) -> Result<Self, String> {
        let (catalog, _): (EventCatalog, _) = read_json(&dir.join("events.json"))?;
        let (corpus, _): (ReplayCorpus, _) = read_json(&dir.join("replay.json"))?;
        let event = catalog
            .events
            .into_iter()
            .find(|e| e.id == corpus.event)
            .ok_or_else(|| format!("{} is not in events.json", corpus.event))?;
        let entry = build_entry(
            event,
            corpus,
            &dir.join("model.json"),
            &dir.join("calibration.json"),
            factory,
        )?;
        let own = EventEntry::own_messages(
            entry.calibration.as_ref().clone(),
            entry.calibration_hash.clone(),
            entry.gate.clone(),
        );
        Ok(Self::from_entries([entry, own], true))
    }
}

fn build_entry(
    event: CatalogEvent,
    corpus: ReplayCorpus,
    model_path: &Path,
    calibration_path: &Path,
    factory: &GateFactory,
) -> Result<EventEntry, String> {
    if corpus.event != event.id {
        return Err(format!(
            "replay corpus for {} is filed under {}",
            corpus.event, event.id
        ));
    }
    if corpus.messages.windows(2).any(|w| w[1].t < w[0].t) {
        return Err(format!("replay corpus {} is not in event-time order", event.id));
    }
    let (calibration, calibration_hash, gate) =
        read_gate(&corpus.model_id, model_path, calibration_path, factory)?;
    Ok(EventEntry::new(
        event,
        corpus,
        calibration,
        calibration_hash,
        gate,
    ))
}

/// The gate of `model_id`, with its calibration and the hash of the calibration file.
fn read_gate(
    model_id: &str,
    model_path: &Path,
    calibration_path: &Path,
    factory: &GateFactory,
) -> Result<(Calibration, String, Arc<dyn Gate>), String> {
    let (model, _): (ClassifierModel, _) = read_json(model_path)?;
    let (calibration, hash): (Calibration, _) = read_json(calibration_path)?;
    if model.model_id != model_id || calibration.model_id != model_id {
        return Err(format!("model and calibration must both be {model_id}"));
    }
    let gate = factory(model, calibration.clone()).map_err(|e| format!("{model_id}: {e}"))?;
    Ok((calibration, hash, gate))
}

fn read_json<T: DeserializeOwned>(path: &Path) -> Result<(T, String), String> {
    let bytes = std::fs::read(path).map_err(|e| format!("cannot read {}: {e}", path.display()))?;
    let value = serde_json::from_slice(&bytes).map_err(|e| format!("invalid {}: {e}", path.display()))?;
    Ok((value, hex::encode(Sha256::digest(&bytes))))
}
