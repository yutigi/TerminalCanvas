//! The models a Claude account's custom endpoint offers, from its `/v1/models` list.
//!
//! Anthropic, OpenAI-compatible servers, and routers all answer `{"data": [{"id": …}, …]}`.

use reqwest::StatusCode;
use serde_json::Value;
use tc_core::accounts;

const ANSWER_LIMIT: usize = 8 * 1024 * 1024;
const MODEL_LIMIT: usize = 2000;

/// Asks the endpoint at `url`, an address `tc_core::accounts` has validated, for its models.
pub async fn list(url: &str, key: Option<&str>) -> Result<Vec<String>, String> {
    let mut request = crate::http::client()?.get(format!("{url}/v1/models"));
    if let Some(key) = key {
        // As Claude Code sends the key of an endpoint.
        request = request.bearer_auth(key);
    }
    let response = request.send().await.map_err(|error| {
        if error.is_timeout() {
            "The endpoint did not answer in time.".to_owned()
        } else {
            "Could not reach the endpoint. Check the address and that the server is running.".to_owned()
        }
    })?;
    let status = response.status();
    if matches!(status, StatusCode::UNAUTHORIZED | StatusCode::FORBIDDEN) {
        return Err(format!(
            "The endpoint needs a valid API key to list its models ({status})."
        ));
    }
    if !status.is_success() {
        return Err(format!("The endpoint does not list its models ({status})."));
    }
    let answer = crate::http::body(response, ANSWER_LIMIT)
        .await
        .map_err(|_| "The endpoint's model list was cut off.")?
        .ok_or("The endpoint's model list is too long.")?;
    parse(&answer).ok_or_else(|| "The endpoint did not answer with a model list.".into())
}

/// The model names in the server's order, without those an account could not save. `None` when the
/// answer is not a model list.
fn parse(answer: &[u8]) -> Option<Vec<String>> {
    let answer: Value = serde_json::from_slice(answer).ok()?;
    let mut models: Vec<String> = Vec::new();
    let mut seen = std::collections::HashSet::new();
    for entry in answer.get("data")?.as_array()? {
        let Some(id) = entry.get("id").and_then(Value::as_str) else {
            continue;
        };
        if models.len() < MODEL_LIMIT && !id.is_empty() && accounts::is_model_name(id) && seen.insert(id) {
            models.push(id.to_owned());
        }
    }
    Some(models)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn model_lists_are_read_in_order_without_unusable_names() {
        let long = "a".repeat(201);
        let answer = serde_json::json!({ "object": "list", "data": [
            { "id": "z/model.gguf", "object": "model" }, { "id": "a" }, { "id": "z/model.gguf" },
            { "id": "" }, { "id": " padded" }, { "id": "a\nb" }, { "id": long }, { "id": 5 }, "text",
        ] });
        assert_eq!(parse(answer.to_string().as_bytes()).unwrap(), ["z/model.gguf", "a"]);
        assert_eq!(parse(br#"{"data":[]}"#).unwrap(), Vec::<String>::new());
        for bad in [&b"<html>"[..], b"[]", b"{}", br#"{"data":{}}"#] {
            assert_eq!(parse(bad), None);
        }
    }
}
