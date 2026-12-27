//! A run as stored, and its conversion to the API's `Run`.

use siaga_contract::{AgentsRecord, Alpha, LlmMode, Run, RunState, RunStatus, TeamKeys, Timestamp};
use siaga_core::{Gate, Place, Thresholds};
use sqlx::PgExecutor;
use uuid::Uuid;

use crate::catalog::EventEntry;
use crate::error::{AppError, AppResult};
use crate::person;
use crate::state::{AppState, Geo};

#[derive(Debug, Clone)]
pub struct RunRow {
    pub id: Uuid,
    pub event_id: String,
    pub status: String,
    pub speed: f64,
    pub alpha: f64,
    pub llm_mode: String,
    pub audit_rate: f64,
    pub audit_seed: i64,
    pub model_id: String,
    pub model_version: String,
    pub calibration_version: String,
    pub replay_pos: i32,
    pub event_t: f64,
    /// Messages of the event; `replay_pos` of them are sent.
    pub n_messages: i32,
    pub last_seq: i64,
    pub created_at: Timestamp,
    pub expires_at: Timestamp,
    /// The shift-response guardrail may lower alpha on an alarm.
    pub auto_guardrail: bool,
    /// Opens the report link and nothing else.
    pub report_key: Uuid,
    /// Each opens the page of its team and nothing else.
    pub sar_key: Uuid,
    pub medical_key: Uuid,
    pub logistics_key: Uuid,
    /// Where the towns of a visitor's own messages are looked up.
    pub country: Option<String>,
    /// The agents write the drafts; `false` once their record has cost them that.
    pub agents_on_duty: bool,
    pub agents_decided: i32,
    pub agents_corrected: i32,
}

impl RunRow {
    pub fn status(&self) -> RunStatus {
        parse_status(&self.status)
    }

    pub fn alpha(&self) -> Alpha {
        Alpha::from_value(self.alpha).unwrap_or(Alpha::Five)
    }

    pub fn llm_mode(&self) -> LlmMode {
        if self.llm_mode == "simulated_down" {
            LlmMode::SimulatedDown
        } else {
            LlmMode::On
        }
    }

    pub fn progress(&self) -> f64 {
        if self.n_messages <= 0 {
            if self.status() == RunStatus::Stopped {
                1.0
            } else {
                0.0
            }
        } else {
            (f64::from(self.replay_pos) / f64::from(self.n_messages)).clamp(0.0, 1.0)
        }
    }

    pub fn agents(&self) -> AgentsRecord {
        AgentsRecord {
            on_duty: self.agents_on_duty,
            decided: self.agents_decided.max(0) as u64,
            corrected: self.agents_corrected.max(0) as u64,
        }
    }

    pub fn run_state(&self) -> RunState {
        RunState {
            status: self.status(),
            speed: self.speed,
            progress: self.progress(),
            agents: Some(self.agents()),
        }
    }
}

pub fn parse_status(s: &str) -> RunStatus {
    match s {
        "playing" => RunStatus::Playing,
        "paused" => RunStatus::Paused,
        _ => RunStatus::Stopped,
    }
}

pub fn status_str(s: RunStatus) -> &'static str {
    match s {
        RunStatus::Playing => "playing",
        RunStatus::Paused => "paused",
        RunStatus::Stopped => "stopped",
    }
}

pub fn llm_mode_str(m: LlmMode) -> &'static str {
    match m {
        LlmMode::On => "on",
        LlmMode::SimulatedDown => "simulated_down",
    }
}

/// Loads a run; `for_update` locks its row for the transaction.
pub async fn load<'e>(exec: impl PgExecutor<'e>, id: Uuid, for_update: bool) -> AppResult<RunRow> {
    let row = if for_update {
        sqlx::query_as!(
            RunRow,
            r#"SELECT id, event_id, status, speed, alpha, llm_mode, audit_rate, audit_seed, model_id,
                      model_version, calibration_version, replay_pos, event_t,
                      (SELECT e.n_messages FROM events e WHERE e.id = runs.event_id) AS "n_messages!",
                      last_seq, created_at, expires_at, auto_guardrail, report_key, sar_key, medical_key,
                      logistics_key, country, agents_on_duty, agents_decided, agents_corrected
                 FROM runs WHERE id = $1 AND expires_at > now() FOR UPDATE"#,
            id
        )
        .fetch_optional(exec)
        .await?
    } else {
        sqlx::query_as!(
            RunRow,
            r#"SELECT id, event_id, status, speed, alpha, llm_mode, audit_rate, audit_seed, model_id,
                      model_version, calibration_version, replay_pos, event_t,
                      (SELECT e.n_messages FROM events e WHERE e.id = runs.event_id) AS "n_messages!",
                      last_seq, created_at, expires_at, auto_guardrail, report_key, sar_key, medical_key,
                      logistics_key, country, agents_on_duty, agents_decided, agents_corrected
                 FROM runs WHERE id = $1 AND expires_at > now()"#,
            id
        )
        .fetch_optional(exec)
        .await?
    };
    row.ok_or_else(|| AppError::not_found("run"))
}

/// The runs that have not stopped, the newest first.
pub async fn open<'e>(exec: impl PgExecutor<'e>) -> AppResult<Vec<RunRow>> {
    Ok(sqlx::query_as!(
        RunRow,
        r#"SELECT id, event_id, status, speed, alpha, llm_mode, audit_rate, audit_seed, model_id,
                  model_version, calibration_version, replay_pos, event_t,
                  (SELECT e.n_messages FROM events e WHERE e.id = runs.event_id) AS "n_messages!",
                  last_seq, created_at, expires_at, auto_guardrail, report_key, sar_key, medical_key,
                  logistics_key, country, agents_on_duty, agents_decided, agents_corrected
             FROM runs WHERE status <> 'stopped' AND expires_at > now()
            ORDER BY created_at DESC"#
    )
    .fetch_all(exec)
    .await?)
}

/// The run's event and gate.
pub fn entry<'a>(state: &'a AppState, run: &RunRow) -> AppResult<&'a EventEntry> {
    state
        .catalog
        .get(&run.event_id)
        .ok_or_else(|| AppError::internal(format!("run {} replays unknown event {}", run.id, run.event_id)))
}

/// The place that `text` names in the run's country, or else in the area of its event.
pub fn find_place(geo: &Geo, run: &RunRow, entry: &EventEntry, text: &str) -> Option<Place> {
    match &run.country {
        Some(country) => geo.geocoder.geocode_in_country(text, country),
        None => geo.geocoder.geocode(text, &entry.event.bbox),
    }
}

/// Thresholds at the run's alpha; none certifiable means nothing passes.
pub fn thresholds(gate: &dyn Gate, alpha: Alpha) -> Thresholds {
    gate.thresholds(alpha).unwrap_or(Thresholds {
        alpha,
        tau0: None,
        tau1: None,
    })
}

pub fn to_api(state: &AppState, run: &RunRow) -> AppResult<Run> {
    let entry = entry(state, run)?;
    Ok(Run {
        id: run.id,
        event: run.event_id.clone(),
        event_name: entry.event.name.clone(),
        status: run.status(),
        speed: run.speed,
        progress: run.progress(),
        alpha: run.alpha(),
        alpha_options: entry.gate.alpha_options(),
        llm: state.extractor.state(run.id),
        model_id: run.model_id.clone(),
        model_version: run.model_version.clone(),
        calibration_version: run.calibration_version.clone(),
        audit_rate: run.audit_rate,
        audit_seed: run.audit_seed.max(0) as u64,
        created_at: run.created_at,
        expires_at: run.expires_at,
        auto_guardrail: Some(run.auto_guardrail),
        agents: Some(run.agents()),
        report_key: Some(run.report_key),
        // Whoever has the key of a team can answer for it.
        team_keys: person::may_act().then_some(TeamKeys {
            sar: run.sar_key,
            medical: run.medical_key,
            logistics: run.logistics_key,
        }),
        country: run.country.clone(),
    })
}
