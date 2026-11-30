use crate::error::{AppError, AppResult};
use regex::Regex;
use std::collections::HashSet;
use std::sync::{LazyLock, RwLock};

#[cfg(not(test))]
const KEYRING_SERVICE: &str = "dev.shipfast.app";

static KNOWN_RUNTIME_SECRETS: LazyLock<RwLock<HashSet<String>>> =
    LazyLock::new(|| RwLock::new(HashSet::new()));

static SECRET_PATTERNS: LazyLock<Vec<(&'static str, Regex)>> = LazyLock::new(|| {
    vec![
        (
            "PRIVATE_KEY",
            Regex::new(r"(?s)-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----.*?-----END [A-Z0-9 ]*PRIVATE KEY-----")
                .expect("valid private key regex"),
        ),
        (
            "ANTHROPIC_KEY",
            Regex::new(r"sk-ant-[A-Za-z0-9_\-]{12,}").expect("valid anthropic regex"),
        ),
        (
            "OPENAI_KEY",
            Regex::new(r"sk-(?:proj-|svcacct-)?[A-Za-z0-9_\-]{16,}").expect("valid openai regex"),
        ),
        (
            "GOOGLE_API_KEY",
            Regex::new(r"AIza[0-9A-Za-z\-_]{24,}").expect("valid google regex"),
        ),
        (
            "GITHUB_TOKEN",
            Regex::new(r"(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}")
                .expect("valid github regex"),
        ),
        (
            "AWS_ACCESS_KEY",
            Regex::new(r"AKIA[0-9A-Z]{16}").expect("valid aws regex"),
        ),
        (
            "BEARER_TOKEN",
            Regex::new(r"(?i)(Bearer\s+)[A-Za-z0-9\._\-]{16,}").expect("valid bearer regex"),
        ),
        (
            "GENERIC_KEY_ASSIGN",
            Regex::new(r#"(?i)((?:api[_-]?key|secret|token|password)\s*[:=]\s*["']?)[A-Za-z0-9_\-\.]{16,}["']?"#)
                .expect("valid assign regex"),
        ),
    ]
});

pub fn register_runtime_secret(secret: &str) {
    let trimmed = secret.trim();
    if trimmed.len() >= 8 {
        if let Ok(mut guard) = KNOWN_RUNTIME_SECRETS.write() {
            guard.insert(trimmed.to_string());
        }
    }
}

pub fn redact_secrets(input: &str) -> String {
    if input.is_empty() {
        return String::new();
    }
    let mut output = input.to_string();

    if let Ok(guard) = KNOWN_RUNTIME_SECRETS.read() {
        for secret in guard.iter() {
            if output.contains(secret) {
                output = output.replace(secret, "[REDACTED_CREDENTIAL]");
            }
        }
    }

    for (label, regex) in SECRET_PATTERNS.iter() {
        if *label == "BEARER_TOKEN" || *label == "GENERIC_KEY_ASSIGN" {
            output = regex
                .replace_all(&output, |caps: &regex::Captures| {
                    let prefix = caps.get(1).map(|m| m.as_str()).unwrap_or("");
                    format!("{prefix}[REDACTED_{label}]")
                })
                .into_owned();
        } else {
            output = regex
                .replace_all(&output, format!("[REDACTED_{label}]"))
                .into_owned();
        }
    }

    output
}

#[cfg(not(test))]
pub fn store_secret(account_key: &str, secret: &str) -> AppResult<()> {
    let entry = keyring::Entry::new(KEYRING_SERVICE, account_key)
        .map_err(|e| AppError::Security(format!("Keyring initialization failed: {e}")))?;
    entry
        .set_password(secret)
        .map_err(|e| AppError::Security(format!("Failed to persist secret in OS keyring: {e}")))?;
    register_runtime_secret(secret);
    Ok(())
}

#[cfg(not(test))]
pub fn get_secret(account_key: &str) -> AppResult<Option<String>> {
    let entry = keyring::Entry::new(KEYRING_SERVICE, account_key)
        .map_err(|e| AppError::Security(format!("Keyring initialization failed: {e}")))?;
    match entry.get_password() {
        Ok(val) => {
            register_runtime_secret(&val);
            Ok(Some(val))
        }
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(e) => Err(AppError::Security(format!(
            "Failed to read secret from OS keyring: {e}"
        ))),
    }
}

#[cfg(not(test))]
pub fn delete_secret(account_key: &str) -> AppResult<()> {
    let entry = keyring::Entry::new(KEYRING_SERVICE, account_key)
        .map_err(|e| AppError::Security(format!("Keyring initialization failed: {e}")))?;
    match entry.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(e) => Err(AppError::Security(format!(
            "Failed to remove secret from OS keyring: {e}"
        ))),
    }
}

#[cfg(test)]
mod test_store {
    use super::*;
    use std::collections::HashMap;
    use std::sync::Mutex;

    static TEST_KEYRING: LazyLock<Mutex<HashMap<String, String>>> =
        LazyLock::new(|| Mutex::new(HashMap::new()));

    pub fn store_secret(account_key: &str, secret: &str) -> AppResult<()> {
        TEST_KEYRING
            .lock()
            .map_err(|_| AppError::Internal("lock poisoned".into()))?
            .insert(account_key.to_string(), secret.to_string());
        register_runtime_secret(secret);
        Ok(())
    }

    pub fn get_secret(account_key: &str) -> AppResult<Option<String>> {
        let val = TEST_KEYRING
            .lock()
            .map_err(|_| AppError::Internal("lock poisoned".into()))?
            .get(account_key)
            .cloned();
        if let Some(ref s) = val {
            register_runtime_secret(s);
        }
        Ok(val)
    }

    pub fn delete_secret(account_key: &str) -> AppResult<()> {
        TEST_KEYRING
            .lock()
            .map_err(|_| AppError::Internal("lock poisoned".into()))?
            .remove(account_key);
        Ok(())
    }
}

#[cfg(test)]
pub use test_store::{delete_secret, get_secret, store_secret};

pub fn provider_secret_key(provider_id: &str) -> String {
    format!("provider:{provider_id}")
}

pub fn has_secret(account_key: &str) -> bool {
    matches!(get_secret(account_key), Ok(Some(v)) if !v.trim().is_empty())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn redacts_common_provider_tokens_and_runtime_secrets() {
        register_runtime_secret("my-custom-secret-value-12345");
        let fake_openai = concat!("sk-proj-", "abc1234567890xyz");
        let fake_anthropic = concat!("sk-ant-", "secret1234567890");
        let fake_github = concat!("ghp_", "abcdefghijklmnopqrstuvwxyz1234");
        let sample = format!(
            "OpenAI: {fake_openai} Anthropic: {fake_anthropic} GitHub: {fake_github} Custom: my-custom-secret-value-12345"
        );
        let redacted = redact_secrets(&sample);
        assert!(!redacted.contains(fake_openai));
        assert!(!redacted.contains(fake_anthropic));
        assert!(!redacted.contains(fake_github));
        assert!(!redacted.contains("my-custom-secret-value-12345"));
        assert!(redacted.contains("[REDACTED_OPENAI_KEY]"));
        assert!(redacted.contains("[REDACTED_ANTHROPIC_KEY]"));
        assert!(redacted.contains("[REDACTED_GITHUB_TOKEN]"));
        assert!(redacted.contains("[REDACTED_CREDENTIAL]"));
    }

    #[test]
    fn keyring_test_store_round_trip() {
        let key = provider_secret_key("test-provider-1");
        store_secret(&key, "sk-test-roundtrip-123456789").unwrap();
        assert!(has_secret(&key));
        assert_eq!(
            get_secret(&key).unwrap().as_deref(),
            Some("sk-test-roundtrip-123456789")
        );
        delete_secret(&key).unwrap();
        assert!(!has_secret(&key));
    }
}
