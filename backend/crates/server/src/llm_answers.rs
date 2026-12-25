//! The LLM's answers in Postgres (`llm_answers`), keyed by the hash of what was asked (a masked
//! message text, or a question of the incident agent), so a restart does not send the provider a
//! question it has already answered.

use async_trait::async_trait;
use serde_json::Value;
use siaga_llm::CachedAnswer;
use siaga_llm::store::AnswerStore;
use sqlx::PgPool;
use sqlx::types::Json;

const GET: &str = "SELECT answer FROM llm_answers WHERE text_hash = $1";
const PUT: &str = "INSERT INTO llm_answers (text_hash, answer) VALUES ($1, $2)
    ON CONFLICT (text_hash) DO UPDATE SET answer = EXCLUDED.answer, created_at = now()";

#[derive(Debug, Clone)]
pub struct PgAnswerStore {
    pool: PgPool,
}

impl PgAnswerStore {
    pub fn new(pool: PgPool) -> Self {
        Self { pool }
    }
}

#[async_trait]
impl AnswerStore for PgAnswerStore {
    async fn get(&self, key: &str) -> Result<Option<CachedAnswer<Value>>, String> {
        let found = sqlx::query_scalar::<_, Json<CachedAnswer<Value>>>(GET)
            .bind(key)
            .fetch_optional(&self.pool)
            .await
            .map_err(|e| e.to_string())?;
        Ok(found.map(|Json(answer)| answer))
    }

    async fn put(&self, key: &str, answer: &CachedAnswer<Value>) -> Result<(), String> {
        sqlx::query(PUT)
            .bind(key)
            .bind(Json(answer))
            .execute(&self.pool)
            .await
            .map_err(|e| e.to_string())?;
        Ok(())
    }
}
