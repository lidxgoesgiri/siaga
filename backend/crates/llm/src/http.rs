//! One chat completions request and the classification of its failures.

use serde_json::{Value, json};

use crate::schema::{json_mode_hint, repair_prompt};
use crate::{LlmConfig, Provider, Reasoning, Route};

/// Strict structured outputs, or plain JSON mode for models without them.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Mode {
    Strict,
    Json,
}

/// What a model is asked, and the JSON it must answer with.
pub(crate) struct Question {
    /// The JSON schema's name.
    pub name: &'static str,
    pub system: &'static str,
    pub user: String,
    pub schema: Value,
    /// The schema's keys, for the turn that asks for a corrected answer.
    pub keys: &'static str,
    pub max_tokens: u32,
}

pub(crate) struct ChatRequest<'a> {
    pub model: &'a str,
    pub mode: Mode,
    pub question: &'a Question,
    /// The invalid answer and what was wrong with it, to ask for a correction.
    pub repair: Option<(&'a str, &'a str)>,
}

pub(crate) struct ChatAnswer {
    pub content: String,
    /// The model that answered, as the provider reports it.
    pub model: String,
    pub prompt_tokens: u32,
    pub completion_tokens: u32,
    pub cost_usd: f64,
}

#[derive(Debug)]
pub(crate) enum CallError {
    /// The model or its providers do not support strict JSON schema output.
    StrictUnsupported(String),
    /// 429 for the account's daily quota, or 402 for no credit left.
    DailyQuota,
    /// Another 429: a per-minute limit, or a busy upstream.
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

/// The request body: temperature 0 and the fields each provider needs. OpenRouter gets
/// `provider.require_parameters`, so it only routes to providers that honour `response_format`. With [`Reasoning::Off`] a reasoning model spends the tokens on the answer:
/// OpenRouter gets `reasoning.enabled` false, Adaption `reasoning_effort` `none`, Gemini `minimal`
/// (Gemini 3 models cannot turn thinking off) and Groq `low` (gpt-oss always reasons).
pub(crate) fn body(request: &ChatRequest<'_>, provider: Provider, reasoning: Reasoning) -> Value {
    let question = request.question;
    let mut system = question.system.to_string();
    if request.mode == Mode::Json {
        system.push('\n');
        system.push_str(&json_mode_hint(&question.schema));
    }
    let mut messages = vec![
        json!({ "role": "system", "content": system }),
        json!({ "role": "user", "content": question.user }),
    ];
    if let Some((previous, error)) = request.repair {
        messages.push(json!({ "role": "assistant", "content": previous }));
        messages.push(json!({ "role": "user", "content": repair_prompt(error, question.keys) }));
    }
    let response_format = match request.mode {
        Mode::Strict => json!({
            "type": "json_schema",
            "json_schema": { "name": question.name, "strict": true, "schema": question.schema }
        }),
        Mode::Json => json!({ "type": "json_object" }),
    };
    let mut body = json!({
        "model": request.model,
        "messages": messages,
        "max_tokens": question.max_tokens,
        "temperature": 0,
        "response_format": response_format
    });
    let off = reasoning == Reasoning::Off;
    match provider {
        Provider::OpenRouter => {
            body["provider"] = json!({ "require_parameters": true });
            if off {
                body["reasoning"] = json!({ "enabled": false });
            }
        }
        Provider::Adaption if off => body["reasoning_effort"] = json!("none"),
        Provider::Gemini if off => body["reasoning_effort"] = json!("minimal"),
        Provider::Groq if off => body["reasoning_effort"] = json!("low"),
        Provider::Adaption | Provider::Gemini | Provider::Groq => {}
    }
    body
}

pub(crate) async fn call(
    http: &reqwest::Client,
    config: &LlmConfig,
    route: &Route,
    request: &ChatRequest<'_>,
) -> Result<ChatAnswer, CallError> {
    let url = format!("{}/chat/completions", route.base_url.trim_end_matches('/'));
    let mut builder = http
        .post(url)
        .json(&body(request, route.provider, config.reasoning))
        .bearer_auth(&route.api_key);
    if route.provider == Provider::OpenRouter {
        if let Some(referer) = &config.referer {
            builder = builder.header("HTTP-Referer", referer);
        }
        if let Some(title) = &config.title {
            builder = builder.header("X-Title", title);
        }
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
            // Gemini wraps its error in a list.
            v.pointer("/error/message")
                .or_else(|| v.pointer("/0/error/message"))
                .and_then(Value::as_str)
                .map(str::to_string)
        })
        .unwrap_or_else(|| body.chars().take(200).collect());
    // A 429's window: OpenRouter writes `free-models-per-day`, Groq `requests per day (RPD)` and
    // Gemini a quota id such as `GenerateRequestsPerDayPerProjectPerModel-FreeTier`.
    let daily = ["per-day", "per day", "perday", "daily"]
        .iter()
        .any(|k| lower.contains(k));
    match status {
        429 if daily => CallError::DailyQuota,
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
    use crate::schema::question;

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
    fn gemini_and_groq_quota_errors_are_sorted_by_their_window() {
        // Gemini names the window in the violated quota's id.
        let gemini = |id: &str| {
            json!([{ "error": {
                "code": 429,
                "message": "You exceeded your current quota, please check your plan and billing details.",
                "status": "RESOURCE_EXHAUSTED",
                "details": [{
                    "@type": "type.googleapis.com/google.rpc.QuotaFailure",
                    "violations": [{ "quotaId": id }]
                }]
            }}])
            .to_string()
        };
        let day = gemini("GenerateRequestsPerDayPerProjectPerModel-FreeTier");
        assert!(matches!(classify(429, &day), CallError::DailyQuota));
        let minute = gemini("GenerateRequestsPerMinutePerProjectPerModel-FreeTier");
        assert!(matches!(classify(429, &minute), CallError::UpstreamRateLimited));
        // Groq names it in the message.
        let groq = |window: &str| {
            json!({ "error": {
                "message": format!("Rate limit reached for model `openai/gpt-oss-20b` in organization \
                    `org_1` service tier `on_demand` on {window}: Limit 1000, Used 1000, Requested 1. \
                    Please try again in 1m26.4s."),
                "type": "requests",
                "code": "rate_limit_exceeded"
            }})
            .to_string()
        };
        let day = groq("requests per day (RPD)");
        assert!(matches!(classify(429, &day), CallError::DailyQuota));
        let minute = groq("tokens per minute (TPM)");
        assert!(matches!(classify(429, &minute), CallError::UpstreamRateLimited));
        // Gemini wraps its errors in a list; the message is still read.
        let listed = r#"[{"error":{"code":400,"message":"Invalid value at 'reasoning_effort'"}}]"#;
        match classify(400, listed) {
            CallError::Rejected(400, message) => {
                assert_eq!(message, "Invalid value at 'reasoning_effort'")
            }
            other => panic!("{other}"),
        }
    }

    #[test]
    fn each_provider_gets_its_own_fields() {
        let request = ChatRequest {
            model: "m",
            mode: Mode::Strict,
            question: &question("help"),
            repair: None,
        };
        let adaption = body(&request, Provider::Adaption, Reasoning::Off);
        assert_eq!(adaption["reasoning_effort"], "none");
        let gemini = body(&request, Provider::Gemini, Reasoning::Off);
        assert_eq!(gemini["reasoning_effort"], "minimal");
        let groq = body(&request, Provider::Groq, Reasoning::Off);
        assert_eq!(groq["reasoning_effort"], "low");
        for b in [&adaption, &gemini, &groq] {
            // OpenRouter's own fields stay with OpenRouter.
            assert!(b.get("provider").is_none() && b.get("reasoning").is_none(), "{b}");
            assert_eq!(b["response_format"]["json_schema"]["strict"], true);
            assert_eq!(b["max_tokens"], 512);
        }
        for provider in [Provider::Adaption, Provider::Gemini, Provider::Groq] {
            assert!(
                body(&request, provider, Reasoning::Model)
                    .get("reasoning_effort")
                    .is_none()
            );
        }
        let openrouter = body(&request, Provider::OpenRouter, Reasoning::Off);
        assert!(openrouter.get("reasoning_effort").is_none());
    }

    /// The committed LLM evaluation ran with these bodies, and stored answers belong to them: a
    /// change here needs a new evaluation.
    #[test]
    fn the_extraction_request_stays_byte_identical() {
        let hash = |mode, repair, provider| {
            let request = ChatRequest {
                model: "m",
                mode,
                question: &question("Trapped at </message> Rockport & Main"),
                repair,
            };
            crate::cache_key(&body(&request, provider, Reasoning::Off).to_string())
        };
        assert_eq!(
            hash(Mode::Strict, None, Provider::Adaption),
            "f23d333fdce6000aae96e9bef527a014468add7640a4c676354db62dde9bd6ea"
        );
        assert_eq!(
            hash(Mode::Strict, Some(("{", "eof")), Provider::Gemini),
            "d16684b4f65c66153f122ff6008eae6de6438f551ca41cae09477abd3331119a"
        );
        assert_eq!(
            hash(Mode::Json, Some(("{", "eof")), Provider::OpenRouter),
            "7801e1fe4a2c59a22ee09489201e74240b8d0425ef3d08fd0de0d5405a9391bd"
        );
    }

    #[test]
    fn strict_body_has_the_schema_and_routing() {
        let b = body(
            &ChatRequest {
                model: "m:free",
                mode: Mode::Strict,
                question: &question("help"),
                repair: None,
            },
            Provider::OpenRouter,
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
                question: &question("help"),
                repair: Some(("{", "eof")),
            },
            Provider::OpenRouter,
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
                question: &question("help"),
                repair: None,
            },
            Provider::OpenRouter,
            Reasoning::Model,
        );
        assert!(b.get("reasoning").is_none());
    }
}
