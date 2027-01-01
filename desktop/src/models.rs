//! The model files Lattice's own workflows need, brought to ComfyUI's folder (47.10).
//!
//! What they are, where they come from and what they must be is `comfy/pins.json`,
//! read into the program when it is built: the page names one and nothing else. A
//! file takes its place only when it is, byte for byte, the one that was pinned.

use std::collections::HashMap;
use std::fs::{self, File, OpenOptions};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::Duration;

use serde_json::{json, Value};
use sha2::{Digest, Sha256};

use crate::os::free;

/// Left on the disk whatever is downloaded: Windows does badly without.
const SPARE: u64 = 1 << 30;

pub struct Model {
    name: String,
    folder: String,
    size: u64,
    sha256: String,
    source: String,
    licence: String,
    licence_url: String,
}

fn all() -> &'static [Model] {
    static ALL: OnceLock<Vec<Model>> = OnceLock::new();
    ALL.get_or_init(|| {
        let pins: Value = serde_json::from_str(include_str!("../../comfy/pins.json")).expect("pins.json is JSON");
        let read = |model: &Value| {
            let text = |key: &str| model[key].as_str().unwrap_or_else(|| panic!("a model without {key}")).to_owned();
            Model {
                name: text("id"),
                folder: text("installTo").strip_prefix("models/").expect("a folder of models").to_owned(),
                size: model["sizeBytes"].as_u64().expect("a size"),
                sha256: text("sha256"),
                source: text("source"),
                licence: text("licence"),
                licence_url: text("licenceUrl"),
            }
        };
        pins["models"].as_array().expect("a list of models").iter().map(read).collect()
    })
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum No {
    Network,
    Space,
    /// It is not the file that was pinned.
    Other,
    Disk,
    Cancelled,
}

impl No {
    fn name(self) -> &'static str {
        match self {
            No::Network => "network",
            No::Space => "space",
            No::Other => "other",
            No::Disk => "disk",
            No::Cancelled => "cancelled",
        }
    }
}

#[derive(Default)]
struct Going {
    got: u64,
    cancelled: bool,
    ended: Option<No>,
}

#[derive(Clone, Default)]
pub struct Models(Arc<Mutex<HashMap<String, Going>>>);

impl Models {
    fn with<T>(&self, name: &str, act: impl FnOnce(&mut Going) -> T) -> Option<T> {
        self.0.lock().unwrap_or_else(|broken| broken.into_inner()).get_mut(name).map(act)
    }

    /// Every model, and how it stands with these folders of ComfyUI's.
    pub fn view(&self, folders: &[PathBuf]) -> Value {
        let of = |model: &Model| {
            let going = self.with(&model.name, |going| (going.got, going.ended.map(No::name)));
            json!({
                "name": model.name,
                "size": model.size,
                "licence": model.licence,
                "licenceUrl": model.licence_url,
                "here": folders.iter().any(|folder| is_here(folder, model)),
                "got": going.filter(|(_, ended)| ended.is_none()).map(|(got, _)| got),
                "failed": going.and_then(|(_, ended)| ended),
            })
        };
        all().iter().map(of).collect()
    }

    pub fn cancel(&self, name: &str) {
        self.with(name, |going| going.cancelled = true);
    }

    /// Bring one into `folder`; `told` when it ended, however it did.
    pub fn bring(&self, name: &str, folder: &Path, told: impl FnOnce() + Send + 'static) -> Option<()> {
        let model = all().iter().find(|model| model.name == name)?;
        {
            let mut now = self.0.lock().unwrap_or_else(|broken| broken.into_inner());
            if now.get(name).is_some_and(|going| going.ended.is_none()) {
                return Some(());
            }
            now.insert(name.into(), Going::default());
        }
        let (models, place) = (self.clone(), folder.join(&model.folder).join(&model.name));
        std::thread::spawn(move || {
            let done = models.fetch(model, &model.source, &place);
            match done {
                Ok(()) | Err(No::Cancelled) => drop(models.0.lock().unwrap_or_else(|broken| broken.into_inner()).remove(&model.name)),
                Err(no) => drop(models.with(&model.name, |going| going.ended = Some(no))),
            }
            told();
        });
        Some(())
    }

    /// Beside its place under another name, going on from what an earlier time left.
    fn fetch(&self, model: &Model, source: &str, place: &Path) -> Result<(), No> {
        let part = place.with_file_name(format!("{}.lattice-part", model.name));
        let folder = place.parent().ok_or(No::Disk)?;
        fs::create_dir_all(folder).map_err(|_| No::Disk)?;
        let (mut hash, mut got) = (Sha256::new(), 0);
        if let Ok(mut kept) = File::open(&part) {
            let mut piece = vec![0; 1 << 20];
            loop {
                match kept.read(&mut piece).map_err(|_| No::Disk)? {
                    0 => break,
                    read => {
                        hash.update(&piece[..read]);
                        got += read as u64;
                    }
                }
                if self.is_cancelled(model, got) {
                    drop(kept);
                    let _ = fs::remove_file(&part);
                    return Err(No::Cancelled);
                }
            }
        }
        if got > model.size {
            let _ = fs::remove_file(&part);
            (hash, got) = (Sha256::new(), 0);
        }
        if free(folder).is_some_and(|free| free < model.size - got + SPARE) {
            return Err(No::Space);
        }
        if got < model.size {
            match tauri::async_runtime::block_on(self.download(model, source, &part, &mut hash, &mut got)) {
                Err(No::Cancelled) => {
                    let _ = fs::remove_file(&part);
                    return Err(No::Cancelled);
                }
                done => done?,
            }
        }
        let digest = hash.finalize().iter().map(|byte| format!("{byte:02x}")).collect::<String>();
        if got != model.size || digest != model.sha256 {
            let _ = fs::remove_file(&part);
            return Err(No::Other);
        }
        fs::rename(&part, place).map_err(|_| No::Disk)
    }

    /// Note how far it is, and say whether to go on.
    fn is_cancelled(&self, model: &Model, got: u64) -> bool {
        self.with(&model.name, |going| {
            going.got = got;
            going.cancelled
        })
        .unwrap_or(true)
    }

    async fn download(&self, model: &Model, source: &str, part: &Path, hash: &mut Sha256, got: &mut u64) -> Result<(), No> {
        let client = reqwest::Client::builder().connect_timeout(Duration::from_secs(20)).read_timeout(Duration::from_secs(60)).https_only(source.starts_with("https:")).build().map_err(|_| No::Network)?;
        let mut asked = client.get(source);
        if *got > 0 {
            asked = asked.header("range", format!("bytes={got}-"));
        }
        let mut answer = asked.send().await.and_then(|answer| answer.error_for_status()).map_err(|error| {
            eprintln!("{} did not come: {}", model.name, error.without_url());
            No::Network
        })?;
        let goes_on = answer.status().as_u16() == 206;
        if !goes_on {
            (*hash, *got) = (Sha256::new(), 0);
        }
        let mut file = OpenOptions::new().create(true).write(true).append(goes_on).truncate(!goes_on).open(part).map_err(|_| No::Disk)?;
        while let Some(piece) = answer.chunk().await.map_err(|_| No::Network)? {
            file.write_all(&piece).map_err(|_| No::Disk)?;
            hash.update(&piece);
            *got += piece.len() as u64;
            if *got > model.size {
                return Ok(());
            }
            if self.is_cancelled(model, *got) {
                return Err(No::Cancelled);
            }
        }
        Ok(())
    }
}

fn is_here(folder: &Path, model: &Model) -> bool {
    fs::metadata(folder.join(&model.folder).join(&model.name)).is_ok_and(|facts| facts.is_file() && facts.len() == model.size)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::net::TcpListener;

    #[test]
    fn every_pinned_model_can_be_brought() {
        assert_eq!(all().len(), 3);
        for model in all() {
            assert!(model.source.starts_with("https://") && model.licence_url.starts_with("https://"), "{}", model.name);
            assert!(model.sha256.len() == 64 && !model.name.contains(['/', '\\']) && !model.folder.contains(".."));
        }
    }

    /// A site with one file, that breaks off after `most` bytes of each answer.
    fn site(bytes: &'static [u8], most: usize) -> String {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let address = format!("http://{}/a", listener.local_addr().unwrap());
        std::thread::spawn(move || {
            for mut one in listener.incoming().flatten() {
                let mut asked = [0; 4096];
                let read = one.read(&mut asked).unwrap();
                let text = String::from_utf8_lossy(&asked[..read]).to_lowercase();
                let from: usize = text.split_once("range: bytes=").map_or(0, |(_, rest)| rest.split('-').next().unwrap().parse().unwrap());
                let status = if from > 0 { "206 Partial Content" } else { "200 OK" };
                let _ = write!(one, "HTTP/1.1 {status}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n", bytes.len() - from);
                let _ = one.write_all(&bytes[from..bytes.len().min(from + most)]);
            }
        });
        address
    }

    #[test]
    fn it_goes_on_from_where_it_stopped_and_takes_only_the_pinned_file() {
        #[allow(deprecated)] // as `server::start` does before anything is asked
        let _ = rustls::crypto::ring::default_provider().install_default();
        let folder = std::env::temp_dir().join(format!("lattice-models-{}", std::process::id()));
        let place = folder.join("vae").join("a.bin");
        let of = |bytes: &[u8]| Model {
            name: "a.bin".into(),
            folder: "vae".into(),
            size: bytes.len() as u64,
            sha256: Sha256::digest(bytes).iter().map(|byte| format!("{byte:02x}")).collect(),
            source: String::new(),
            licence: String::new(),
            licence_url: String::new(),
        };
        let models = Models::default();
        let fetch = |model: &Model, source: &str| {
            models.0.lock().unwrap().insert("a.bin".into(), Going::default());
            models.fetch(model, source, &place)
        };
        let model = of(b"0123456789");
        let source = site(b"0123456789", 6);
        assert_eq!(fetch(&model, &source), Err(No::Network), "broken off");
        assert!(!place.exists());
        assert_eq!(fetch(&model, &source), Ok(()), "the rest of it");
        assert_eq!(fs::read(&place).unwrap(), b"0123456789");
        assert!(is_here(&folder, &model) && !is_here(&folder, &of(b"0123")));

        fs::remove_file(&place).unwrap();
        assert_eq!(fetch(&of(b"9876543210"), &site(b"0123456789", 99)), Err(No::Other));
        assert_eq!(fetch(&of(b"0123"), &site(b"0123456789", 99)), Err(No::Other), "too long");
        assert_eq!(fs::read_dir(folder.join("vae")).unwrap().count(), 0, "nothing of it is left");

        models.0.lock().unwrap().insert("a.bin".into(), Going { cancelled: true, ..Going::default() });
        assert_eq!(models.fetch(&model, &site(b"0123456789", 99), &place), Err(No::Cancelled));
        assert_eq!(fs::read_dir(folder.join("vae")).unwrap().count(), 0);
        fs::remove_dir_all(&folder).unwrap();
    }
}
