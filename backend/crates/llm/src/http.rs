//! One chat completions request and the classification of its failures.

use serde_json::{Value, json};

use crate::schema::{SYSTEM_PROMPT, answer_schema, json_mode_hint, repair_prompt, user_prompt};
use crate::{OpenRouterConfig, Reasoning};

/// Strict structured outputs, or plain JSON mode for models without them.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Mode {
    Strict,
    Json,
}

pub(crate) struct ChatRequest<'a> {
    pub model: &'a str,
    pub mode: Mode,
    pub text: &'a str,
    /// The invalid answer and what was wrong with it, to ask for a correction.
    pub repair: Option<(&'a str, &'a str)>,
}

pub(crate) struct ChatAnswer {
    pub content: String,
    /// The model that answered, as OpenRouter reports it.
    pub model: String,
    pub prompt_tokens: u32,
    pub completion_tokens: u32,
    pub cost_usd: f64,
}

#[derive(Debug)]
pub(crate) enum CallError {
    /// The model or its providers do not support strict JSON schema output.
    StrictUnsupported(String),
    /// 429 for the account's daily free-model quota.
    DailyQuota,
    /// 429 from the upstream provider.
    UpstreamRateLimited,
    /// 401 or 403.
    Auth(u16),
    /// Another 4xx: the request itself is wrong, retrying does not help.
    Rejected(u16, String),
    /// 5xx.
    Server(u16),
    /// Timeout or connection failure.
    Transport(String),
    /// 200 without a usable completion.
    BadResponse(String),
}

impl std::fmt::Display for CallError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            CallError::StrictUnsupported(m) => write!(f, "strict JSON schema not supported: {m}"),
            CallError::DailyQuota => f.write_str("daily quota exhausted"),
            CallError::UpstreamRateLimited => f.write_str("rate-limited upstream"),
            CallError::Auth(s) => write!(f, "authentication refused ({s})"),
            CallError::Rejected(s, m) => write!(f, "request rejected ({s}): {m}"),
            CallError::Server(s) => write!(f, "server error {s}"),
            CallError::Transport(m) => write!(f, "transport: {m}"),
            CallError::BadResponse(m) => write!(f, "bad response: {m}"),
        }
    }
}

impl std::error::Error for CallError {}

/// The request body. `max_tokens` 512, temperature 0,
/// `provider.require_parameters` so OpenRouter only routes to providers that honour
/// `response_format`, and with [`Reasoning::Off`] `reasoning.enabled` false, so a reasoning
/// model spends the tokens on the answer.
pub(crate) fn body(request: &ChatRequest<'_>, reasoning: Reasoning) -> Value {
    let mut system = SYSTEM_PROMPT.to_string();
    if request.mode == Mode::Json {
        system.push('\n');
        system.push_str(&json_mode_hint());
    }
    let mut messages = vec![
        json!({ "role": "system", "content": system }),
        json!({ "role": "user", "content": user_prompt(request.text) }),
    ];
    if let Some((previous, error)) = request.repair {
        messages.push(json!({ "role": "assistant", "content": previous }));
        messages.push(json!({ "role": "user", "content": repair_prompt(error) }));
    }
    let response_format = match request.mode {
        Mode::Strict => json!({
            "type": "json_schema",
            "json_schema": { "name": "extraction", "strict": true, "schema": answer_schema() }
        }),
        Mode::Json => json!({ "type": "json_object" }),
    };
    let mut body = json!({
        "model": request.model,
        "messages": messages,
        "max_tokens": 512,
        "temperature": 0,
        "response_format": response_format,
        "provider": { "require_parameters": true }
    });
    if reasoning == Reasoning::Off {
        body["reasoning"] = json!({ "enabled": false });
    }
    body
}

pub(crate) async fn call(
    http: &reqwest::Client,
    config: &OpenRouterConfig,
    request: &ChatRequest<'_>,
) -> Result<ChatAnswer, CallError> {
    let url = format!("{}/chat/completions", config.base_url.trim_end_matches('/'));
    let mut builder = http.post(url).json(&body(request, config.reasoning));
    if let Some(key) = &config.api_key {
        builder = builder.bearer_auth(key);
    }
    if let Some(referer) = &config.referer {
        builder = builder.header("HTTP-Referer", referer);
    }
    if let Some(title) = &config.title {
        builder = builder.header("X-Title", title);
    }
    let response = builder
        .send()
        .await
        .map_err(|e| CallError::Transport(transport_message(&e)))?;
    let status = response.status().as_u16();
    let text = response
        .text()
        .await
        .map_err(|e| CallError::Transport(transport_message(&e)))?;
    if !(200..300).contains(&status) {
        return Err(classify(status, &text));
    }
    let value: Value = serde_json::from_str(&text).map_err(|e| CallError::BadResponse(e.to_string()))?;
    if let Some(error) = value.get("error") {
        // OpenRouter can report a provider failure inside a 200.
        let code = error.get("code").and_then(Value::as_u64).unwrap_or(502) as u16;
        return Err(classify(code, &text));
    }
    let content = value
        .pointer("/choices/0/message/content")
        .and_then(Value::as_str)
        .ok_or_else(|| CallError::BadResponse("no choices[0].message.content".into()))?
        .to_string();
    let usage = value.get("usage");
    let tokens = |key: &str| {
        usage
            .and_then(|u| u.get(key))
            .and_then(Value::as_u64)
            .unwrap_or(0)
            .min(u64::from(u32::MAX)) as u32
    };
    Ok(ChatAnswer {
        content,
        model: value
            .get("model")
            .and_then(Value::as_str)
            .unwrap_or(request.model)
            .to_string(),
        prompt_tokens: tokens("prompt_tokens"),
        completion_tokens: tokens("completion_tokens"),
        cost_usd: usage
            .and_then(|u| u.get("cost"))
            .and_then(Value::as_f64)
            .unwrap_or(0.0),
    })
}

fn transport_message(e: &reqwest::Error) -> String {
    if e.is_timeout() {
        "timeout".to_string()
    } else {
        e.to_string()
    }
}

/// Sorts an error response by what to do about it.
pub(crate) fn classify(status: u16, body: &str) -> CallError {
    let lower = body.to_lowercase();
    let message = serde_json::from_str::<Value>(body)
        .ok()
        .and_then(|v| {
            v.pointer("/error/message")
                .and_then(Value::as_str)
                .map(str::to_string)
        })
        .unwrap_or_else(|| body.chars().take(200).collect());
    match status {
        429 if lower.contains("free-models-per-day")
            || lower.contains("per-day")
            || lower.contains("daily") =>
        {
            CallError::DailyQuota
        }
        429 => CallError::UpstreamRateLimited,
        401 | 403 => CallError::Auth(status),
        402 => CallError::DailyQuota,
        400 | 404
            if [
                "response_format",
                "json_schema",
                "structured output",
                "require_parameters",
                "no endpoints found",
            ]
            .iter()
            .any(|k| lower.contains(k)) =>
        {
            CallError::StrictUnsupported(message)
        }
        408 => CallError::Transport("timeout (408)".into()),
        400..=499 => CallError::Rejected(status, message),
        _ => CallError::Server(status),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn classifies_errors() {
        let daily = r#"{"error":{"code":429,"message":"Rate limit exceeded: free-models-per-day"}}"#;
        assert!(matches!(classify(429, daily), CallError::DailyQuota));
        let upstream = r#"{"error":{"code":429,"message":"Provider returned error","metadata":{"raw":"model is temporarily rate-limited upstream"}}}"#;
        assert!(matches!(classify(429, upstream), CallError::UpstreamRateLimited));
        assert!(matches!(classify(401, "{}"), CallError::Auth(401)));
        assert!(matches!(classify(403, "{}"), CallError::Auth(403)));
        assert!(matches!(
            classify(400, r#"{"error":{"message":"bad"}}"#),
            CallError::Rejected(400, _)
        ));
        let no_endpoint = r#"{"error":{"code":404,"message":"No endpoints found that can handle the requested parameters."}}"#;
        assert!(matches!(
            classify(404, no_endpoint),
            CallError::StrictUnsupported(_)
        ));
        assert!(matches!(classify(503, ""), CallError::Server(503)));
        assert!(matches!(classify(408, ""), CallError::Transport(_)));
    }

    #[test]
    fn strict_body_has_the_schema_and_routing() {
        let b = body(
            &ChatRequest {
                model: "m:free",
                mode: Mode::Strict,
                text: "help",
                repair: None,
            },
            Reasoning::Off,
        );
        assert_eq!(b["response_format"]["type"], "json_schema");
        assert_eq!(b["response_format"]["json_schema"]["strict"], true);
        assert_eq!(b["provider"]["require_parameters"], true);
        assert_eq!(b["max_tokens"], 512);
        assert_eq!(b["reasoning"]["enabled"], false);
        assert_eq!(b["messages"].as_array().map(Vec::len), Some(2));
        let j = body(
            &ChatRequest {
                model: "m",
                mode: Mode::Json,
                text: "help",
                repair: Some(("{", "eof")),
            },
            Reasoning::Off,
        );
        assert_eq!(j["response_format"]["type"], "json_object");
        assert_eq!(j["reasoning"]["enabled"], false);
        assert_eq!(j["messages"].as_array().map(Vec::len), Some(4));
    }

    #[test]
    fn model_reasoning_sends_no_reasoning_field() {
        let b = body(
            &ChatRequest {
                model: "m",
                mode: Mode::Strict,
                text: "help",
                repair: None,
            },
            Reasoning::Model,
        );
        assert!(b.get("reasoning").is_none());
    }
}
