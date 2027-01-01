//! The key of an encrypted vault, with the system (`os::sealed`, docs/architecture/encryption-at-rest.md).
//!
//! Two things, for the page alone. Windows, or a Mac's Keychain, seals the key for this user and
//! opens it again: that is how a vault opens without a password. What it sealed is
//! kept by the page, beside the vault, and not here.
//!
//! And the key of a vault that is open stays in the memory of the program, never on
//! the disk, so that a page that is reloaded does not ask for the password: what the
//! service worker does on the site, which the program has not. Locking and signing
//! out forget it, and so does closing the program.

use std::collections::HashMap;
use std::sync::{Mutex, MutexGuard};

use serde_json::{json, Value};
use tauri::http::{Method, Request, StatusCode};
use tauri::{AppHandle, Manager, Url};

use crate::folders::Said;
use crate::os::sealed;

const KEY_BYTES: usize = 32;
/// What the system makes of a key is some hundreds of bytes at most.
const SEALED_BYTES: usize = 4096;

type Key = [u8; KEY_BYTES];

/// The keys of the vaults that are open, by the name each key has.
#[derive(Default)]
pub struct Open(Mutex<HashMap<String, Key>>);

impl Open {
    fn all(&self) -> MutexGuard<'_, HashMap<String, Key>> {
        self.0.lock().unwrap_or_else(|broken| broken.into_inner())
    }
    fn drop(&self, id: &str) {
        if let Some(mut key) = self.all().remove(id) {
            key.fill(0);
        }
    }
}

/// Nobody is signed in any more: whoever comes next has a password of their own.
pub fn forget(app: &AppHandle) {
    let open = app.state::<Open>();
    let mut all = open.all();
    all.values_mut().for_each(|key| key.fill(0));
    all.clear();
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|byte| format!("{byte:02x}")).collect()
}

fn unhex(text: &[u8]) -> Option<Vec<u8>> {
    let digit = |byte: u8| char::from(byte).to_digit(16);
    let pair = |pair: &[u8]| Some((digit(pair[0])? * 16 + digit(pair[1])?) as u8);
    (text.len() % 2 == 0 && text.len() <= SEALED_BYTES * 2).then(|| text.chunks(2).map(pair).collect())?
}

fn is_a_name(id: &str) -> bool {
    id.len() == 32 && id.bytes().all(|byte| byte.is_ascii_hexdigit())
}

/// What was sealed for one vault does not open as another's.
fn bound(id: &str) -> Vec<u8> {
    format!("lattice/key/1/{id}").into_bytes()
}

/// Everything under `/program/vault-key`. A page of another site was already refused.
pub fn answer(app: &AppHandle, name: &str, request: &Request<Vec<u8>>) -> Option<Said> {
    let url = Url::parse(&request.uri().to_string()).ok()?;
    let id = url.query_pairs().find(|(name, _)| name == "id")?.1.into_owned();
    if request.method() != Method::POST || !is_a_name(&id) {
        return None;
    }
    let (status, value) = asked(&app.state::<Open>(), name.strip_prefix("vault-key/")?, &id, request.body())?;
    Some((status, "application/json".into(), value.to_string().into_bytes()))
}

fn asked(open: &Open, what: &str, id: &str, body: &[u8]) -> Option<(StatusCode, Value)> {
    let given = |key: Option<Vec<u8>>| match key {
        Some(key) => (StatusCode::OK, json!({ "key": hex(&key) })),
        // after another computer, another user, or a password that an administrator set
        None => (StatusCode::UNPROCESSABLE_ENTITY, json!({ "why": "the system does not open it" })),
    };
    let key = || unhex(body).and_then(|key| Key::try_from(key).ok());
    Some(match what {
        "seal" => given(sealed(&key()?, &bound(id), true)),
        "open" => given(sealed(&unhex(body)?, &bound(id), false)),
        "hold" => {
            open.all().insert(id.into(), key()?);
            (StatusCode::OK, Value::Null)
        }
        // no key is an answer like another: the page asks for the password
        "held" => (StatusCode::OK, json!({ "key": open.all().get(id).map(|key| hex(key)) })),
        "drop" => {
            open.drop(id);
            (StatusCode::OK, Value::Null)
        }
        _ => return None,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    const ID: &str = "00112233445566778899aabbccddeeff";
    const OTHER: &str = "ffeeddccbbaa99887766554433221100";

    fn key_of(said: Option<(StatusCode, Value)>) -> Option<String> {
        said?.1["key"].as_str().map(str::to_owned)
    }

    #[test]
    fn what_the_system_sealed_reads_back_and_nothing_else_does() {
        for bound in [&b""[..], b"one"] {
            let kept = sealed(b"abc", bound, true).unwrap();
            assert!(!kept.windows(3).any(|part| part == b"abc"));
            assert_eq!(sealed(&kept, bound, false).unwrap(), b"abc");
            assert_eq!(sealed(&kept, b"another", false), None);
        }
        assert_eq!(sealed(b"abc", b"", false), None);
    }

    #[test]
    fn a_key_is_sealed_for_one_vault() {
        let open = Open::default();
        let key = "5a".repeat(KEY_BYTES);
        let kept = key_of(asked(&open, "seal", ID, key.as_bytes())).unwrap();
        assert!(!kept.contains(&key));
        assert_eq!(key_of(asked(&open, "open", ID, kept.as_bytes())), Some(key.clone()));
        let refused = asked(&open, "open", OTHER, kept.as_bytes()).unwrap();
        assert_eq!(refused.0, StatusCode::UNPROCESSABLE_ENTITY);
        // sealing one is not holding it
        assert_eq!(key_of(asked(&open, "held", ID, b"")), None);
        // what is not a key is not taken for one
        assert!(asked(&open, "seal", ID, b"5a").is_none() && asked(&open, "seal", ID, "zz".repeat(32).as_bytes()).is_none());
        assert!(asked(&open, "open", ID, b"abc").is_none());
    }

    #[test]
    fn an_open_key_is_held_until_it_is_dropped() {
        let open = Open::default();
        let (one, two) = ("01".repeat(KEY_BYTES), "02".repeat(KEY_BYTES));
        asked(&open, "hold", ID, one.as_bytes()).unwrap();
        asked(&open, "hold", OTHER, two.as_bytes()).unwrap();
        assert_eq!(key_of(asked(&open, "held", ID, b"")), Some(one.clone()));
        // it is given as often as the page is reloaded
        assert_eq!(key_of(asked(&open, "held", ID, b"")), Some(one));
        asked(&open, "drop", ID, b"").unwrap();
        assert_eq!(key_of(asked(&open, "held", ID, b"")), None);
        assert_eq!(key_of(asked(&open, "held", OTHER, b"")), Some(two));
    }

    #[test]
    fn a_name_is_what_the_page_calls_a_key() {
        assert!(is_a_name(ID));
        assert!(!is_a_name("") && !is_a_name("../00112233445566778899aabbccdde") && !is_a_name(&ID[1..]));
    }
}
