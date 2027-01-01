//! The AI apps of this computer, and what each of them needs to work in Lattice (47.11).
//!
//! ChatGPT and Claude start `Lattice --mcp <app>` (`bridge`), and Qwen asks an
//! address of this PC (`qwen`), with a token made for that app which the page asked
//! the server for. What is left here is telling each app about it, in the way that
//! app has: a file of ChatGPT's, an extension Claude asks its user about, a few
//! lines to paste in Qwen.

use std::fs;
use std::io::{Cursor, ErrorKind, Write};
use std::path::{Path, PathBuf};

use serde_json::{json, Map, Value};
use tauri::http::{Method, Request};
use tauri::{AppHandle, Manager, Url};
use toml_edit::{value, Array, DocumentMut, Item, Table};
use zip::write::SimpleFileOptions;

use crate::bridge::{self, APPS};
use crate::os;
use crate::qwen::Desk;

/// What the server is called in each app.
const NAME: &str = "lattice";

/// The address that opens each app, and its name: how the system knows it is here.
fn known_by(app: &str) -> (&'static str, &'static str) {
    match app {
        // ChatGPT keeps the address of Codex, which it took in
        "chatgpt" => ("codex", "ChatGPT"),
        "claude" => ("claude", "Claude"),
        _ => ("qwen", "Qwen"),
    }
}

fn is_here(app: &str) -> bool {
    let (scheme, name) = known_by(app);
    os::has_app(scheme, name)
}

/// An app that was connected finds Lattice again.
pub fn start(app: &AppHandle) {
    if let Some(folder) = crate::data_folder(app) {
        open_desk(app, &folder);
    }
}

fn open_desk(app: &AppHandle, folder: &Path) {
    app.state::<Desk>().open(folder, format!("{}/mcp", crate::server::SITE));
}

pub fn answer(app: &AppHandle, name: &str, request: &Request<Vec<u8>>) -> Option<Value> {
    let folder = crate::data_folder(app)?;
    if (request.method(), name) == (&Method::GET, "apps") {
        return Some(view(app, &folder));
    }
    let url = Url::parse(&request.uri().to_string()).ok()?;
    let one = url.query_pairs().find(|(name, _)| name == "app")?.1.into_owned();
    let one = *APPS.iter().find(|known| **known == one)?;
    match (request.method(), name) {
        (&Method::POST, "apps/connect") => {
            let token: Value = serde_json::from_slice(request.body()).ok()?;
            token["id"].as_str().and(token["secret"].as_str())?;
            Some(connect(app, &folder, one, request.body()).unwrap_or_else(|why| json!({ "failed": why })))
        }
        (&Method::POST, "apps/disconnect") => {
            let _ = fs::remove_file(bridge::token_file(&folder, one));
            if one == "chatgpt" {
                if let Err(why) = change_config(&config_file()?, forget) {
                    return Some(json!({ "failed": why }));
                }
            }
            Some(view(app, &folder))
        }
        (&Method::POST, "apps/open") => {
            let (scheme, name) = known_by(one);
            Some(json!({ "opened": os::open_app(scheme, name) }))
        }
        _ => None,
    }
}

fn view(app: &AppHandle, folder: &Path) -> Value {
    let of = |app: &&str| ((*app).to_owned(), json!({ "here": is_here(app), "token": bridge::token(folder, app, "id") }));
    let mut all: Map<_, _> = APPS.iter().map(of).collect();
    // each time: the page may be closed before it is pasted
    all["qwen"]["text"] = json!(app.state::<Desk>().address(folder).map(|address| to_paste(&address)));
    Value::Object(all)
}

/// Why not, in a word the page has a sentence for: `config` a file of the app's that
/// cannot be read, `disk` one that cannot be written, `place` that Lattice is not where it can be started from tomorrow.
fn connect(app: &AppHandle, folder: &Path, one: &str, token: &[u8]) -> Result<Value, &'static str> {
    let program = std::env::current_exe().map_err(|_| "disk")?;
    if one != "qwen" && !os::stays(&program) {
        return Err("place");
    }
    let kept = os::sealed(token, b"", true).ok_or("disk")?;
    let mut said = json!({});
    match one {
        "chatgpt" => change_config(&config_file().ok_or("disk")?, |config| remember(config, &program))?,
        "claude" => {
            let file = downloads(app).ok_or("disk")?.join("Lattice.mcpb");
            fs::write(&file, extension(&program).ok_or("disk")?).map_err(|_| "disk")?;
            said["file"] = json!(file);
        }
        _ => {}
    }
    fs::write(bridge::token_file(folder, one), kept).map_err(|_| "disk")?;
    if one == "qwen" {
        open_desk(app, folder);
        said["text"] = json!(to_paste(&app.state::<Desk>().address(folder).ok_or("disk")?));
    }
    if let Some(file) = said["file"].as_str().filter(|_| std::env::var_os("LATTICE_DOWNLOADS").is_none()) {
        let _ = tauri_plugin_opener::reveal_item_in_dir(file);
    }
    Ok(said)
}

/* ---------------- ChatGPT ---------------- */

/// Where ChatGPT, the Codex command and its extensions read their servers from.
fn config_file() -> Option<PathBuf> {
    let home = std::env::var_os("CODEX_HOME").map(PathBuf::from);
    Some(home.or_else(|| Some(std::env::home_dir()?.join(".codex")))?.join("config.toml"))
}

/// Change it and nothing else in it: comments and order stay, and who may read it.
fn change_config(file: &Path, change: impl FnOnce(&mut DocumentMut) -> bool) -> Result<(), &'static str> {
    // it may be a link to where somebody keeps all such files
    let real = fs::canonicalize(file);
    let file = real.as_deref().unwrap_or(file);
    let text = match fs::read_to_string(file) {
        Ok(text) => text,
        Err(error) if error.kind() == ErrorKind::NotFound => String::new(),
        Err(_) => return Err("config"),
    };
    let mut config: DocumentMut = text.parse().map_err(|_| "config")?;
    if !change(&mut config) {
        return Ok(());
    }
    let beside = file.with_extension("toml.lattice");
    let folder = file.parent().ok_or("disk")?;
    let written = fs::create_dir_all(folder).and_then(|()| fs::write(&beside, config.to_string())).and_then(|()| if file.exists() { os::swap(file, &beside) } else { fs::rename(&beside, file) });
    written.map_err(|_| {
        let _ = fs::remove_file(&beside);
        "disk"
    })
}

fn is_ours(server: &Item) -> bool {
    server.get("args").and_then(Item::as_array).is_some_and(|args| args.iter().any(|word| word.as_str() == Some("--mcp")))
}

/// Our server in it, under a name that is free: the user may have written one of the same name.
fn remember(config: &mut DocumentMut, program: &Path) -> bool {
    forget(config);
    let servers = config.entry("mcp_servers").or_insert_with(|| {
        let mut servers = Table::new();
        servers.set_implicit(true);
        Item::Table(servers)
    });
    let Some(servers) = servers.as_table_like_mut() else { return false };
    let name = if servers.contains_key(NAME) { "lattice-program" } else { NAME };
    let mut server = Table::new();
    server["command"] = value(program.display().to_string());
    server["args"] = value(Array::from_iter(["--mcp", "chatgpt"]));
    servers.insert(name, Item::Table(server));
    true
}

fn forget(config: &mut DocumentMut) -> bool {
    let Some(servers) = config.get_mut("mcp_servers").and_then(Item::as_table_like_mut) else { return false };
    let ours: Vec<String> = servers.iter().filter(|(_, server)| is_ours(server)).map(|(name, _)| name.to_owned()).collect();
    for name in &ours {
        servers.remove(name);
    }
    !ours.is_empty()
}

/* ---------------- Claude ---------------- */

/// Where a file the user has to pick is found at once.
fn downloads(app: &AppHandle) -> Option<PathBuf> {
    // a walk brings its own
    std::env::var_os("LATTICE_DOWNLOADS").map(PathBuf::from).or_else(|| app.path().download_dir().ok())
}

/// An extension of Claude's (an MCP bundle, manifest 0.3): what to start, and a picture.
fn extension(program: &Path) -> Option<Vec<u8>> {
    let package: Value = serde_json::from_str(include_str!("../../package.json")).ok()?;
    let version = package["version"].as_str()?;
    let manifest = json!({
        "manifest_version": "0.3",
        "name": NAME,
        "display_name": "Lattice",
        "version": version,
        "description": "Work in your Lattice projects: presentations, films and boards.",
        "long_description": "Made by the Lattice program on this computer. It starts that program, which holds the permission you gave, and works for as long as you leave it.",
        "author": { "name": "Lattice", "url": "https://lattice-apps.com" },
        "icon": "icon.png",
        "server": {
            "type": "binary",
            "entry_point": "README.txt",
            "mcp_config": { "command": program, "args": ["--mcp", "claude"], "env": {} },
        },
        "tools_generated": true,
        "compatibility": { "platforms": [if cfg!(windows) { "win32" } else { "darwin" }] },
    });
    let mut bundle = zip::ZipWriter::new(Cursor::new(Vec::new()));
    let as_it_is = SimpleFileOptions::default().compression_method(zip::CompressionMethod::Stored);
    let read_me = format!("This extension starts {}, which is not in it.\n", program.display());
    let manifest = manifest.to_string();
    for (name, bytes) in [("manifest.json", manifest.as_bytes()), ("README.txt", read_me.as_bytes()), ("icon.png", picture()?)] {
        bundle.start_file(name, as_it_is).ok()?;
        bundle.write_all(bytes).ok()?;
    }
    Some(bundle.finish().ok()?.into_inner())
}

/// The largest picture of the program's own icon, which is a PNG.
fn picture() -> Option<&'static [u8]> {
    const ICON: &[u8] = include_bytes!("../icons/icon.ico");
    let number = |at: usize| Some(u32::from_le_bytes(ICON.get(at..at + 4)?.try_into().ok()?) as usize);
    let count = usize::from(*ICON.get(4)?);
    let pictures = (0..count).filter_map(|one| Some((number(6 + 16 * one + 8)?, number(6 + 16 * one + 12)?)));
    let (size, at) = pictures.max()?;
    ICON.get(at..at + size).filter(|picture| picture.starts_with(b"\x89PNG"))
}

/* ---------------- Qwen ---------------- */

/// It takes a server only from its own settings, as these lines.
fn to_paste(address: &str) -> String {
    let servers = json!({ "mcpServers": { NAME: { "type": "streamable-http", "url": address } } });
    serde_json::to_string_pretty(&servers).unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Read;

    const HERE: &str = r"C:\Program Files\Lattice\Lattice.exe";

    #[test]
    fn chatgpts_file_keeps_all_that_is_the_users() {
        let folder = std::env::temp_dir().join(format!("lattice-apps-{}", std::process::id()));
        let file = folder.join("config.toml");
        let read = || fs::read_to_string(&file).unwrap();
        let add = || change_config(&file, |config| remember(config, Path::new(HERE)));
        // none yet, and then twice
        add().unwrap();
        let alone = read();
        assert_eq!(alone, "[mcp_servers.lattice]\ncommand = 'C:\\Program Files\\Lattice\\Lattice.exe'\nargs = [\"--mcp\", \"chatgpt\"]\n");
        add().unwrap();
        assert_eq!(read(), alone);

        let theirs = "# mine\nmodel = \"gpt-6\"\n\n[mcp_servers.lattice]\nurl = \"https://lattice-apps.com/mcp\" # by hand\n\n[tui]\ntheme = 'dark'\n";
        fs::write(&file, theirs).unwrap();
        add().unwrap();
        assert!(read().starts_with(theirs.split("[tui]").next().unwrap()) && read().contains("[mcp_servers.lattice-program]"), "{}", read());
        change_config(&file, forget).unwrap();
        assert_eq!(read(), theirs);

        fs::write(&file, "not = = toml").unwrap();
        assert_eq!(add(), Err("config"));
        assert_eq!(read(), "not = = toml");
        fs::remove_dir_all(&folder).unwrap();
    }

    /// It may hold keys of the user's, and be kept elsewhere with others like it.
    #[cfg(unix)]
    #[test]
    fn chatgpts_file_stays_as_private_and_where_it_was() {
        use std::os::unix::fs::{symlink, PermissionsExt};
        let folder = std::env::temp_dir().join(format!("lattice-apps-link-{}", std::process::id()));
        fs::create_dir_all(&folder).unwrap();
        let (kept, file) = (folder.join("mine.toml"), folder.join("config.toml"));
        fs::write(&kept, "model = \"gpt-6\"\n").unwrap();
        fs::set_permissions(&kept, fs::Permissions::from_mode(0o600)).unwrap();
        symlink(&kept, &file).unwrap();
        change_config(&file, |config| remember(config, Path::new(HERE))).unwrap();
        assert!(fs::symlink_metadata(&file).unwrap().is_symlink());
        assert!(fs::read_to_string(&kept).unwrap().contains("[mcp_servers.lattice]"));
        assert_eq!(fs::metadata(&kept).unwrap().permissions().mode() & 0o777, 0o600);
        fs::remove_dir_all(&folder).unwrap();
    }

    #[test]
    fn claudes_extension_says_what_to_start() {
        let mut bundle = zip::ZipArchive::new(Cursor::new(extension(Path::new(HERE)).unwrap())).unwrap();
        let mut text = String::new();
        bundle.by_name("manifest.json").unwrap().read_to_string(&mut text).unwrap();
        let manifest: Value = serde_json::from_str(&text).unwrap();
        assert_eq!(manifest["server"]["mcp_config"]["command"], HERE);
        assert_eq!(manifest["server"]["mcp_config"]["args"], json!(["--mcp", "claude"]));
        for name in [&manifest["icon"], &manifest["server"]["entry_point"]] {
            assert!(bundle.by_name(name.as_str().unwrap()).is_ok());
        }
    }
}
