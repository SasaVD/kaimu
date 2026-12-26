//! Runs the site from an isolated agent's copy, so the user can look at the
//! result before applying it. The server belongs to the review dialog: it
//! stops with it, with the copy, and with the app.

use std::collections::HashMap;
use std::io::{BufRead, BufReader, Read};
use std::net::{Ipv4Addr, TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::{Duration, Instant};

use super::review;

const START_TIMEOUT: Duration = Duration::from_secs(60);
const LOG_LINES: usize = 12;

struct Server {
    pid: u32,
    copy: PathBuf,
}

static SERVERS: Mutex<Option<HashMap<String, Server>>> = Mutex::new(None);

fn servers() -> MutexGuard<'static, Option<HashMap<String, Server>>> {
    SERVERS.lock().unwrap_or_else(|e| e.into_inner())
}

/// The dev command for the site in `dir`, listening on `port` of this Mac only.
fn dev_command(dir: &Path, port: u16) -> Result<Vec<String>, String> {
    let text = std::fs::read_to_string(dir.join("package.json"))
        .map_err(|_| "This project has no package.json, so there is no site to run.")?;
    let package: serde_json::Value =
        serde_json::from_str(&text).map_err(|e| format!("package.json: {e}"))?;
    let has = |name: &str| {
        ["dependencies", "devDependencies"].iter().any(|k| package[k].get(name).is_some())
    };
    // Astro and other tools bring their own Vite, so it is checked last.
    let (tool, args): (&str, &[&str]) = if has("astro") {
        ("astro", &["dev", "--host", "127.0.0.1", "--port"])
    } else if has("next") {
        ("next", &["dev", "-H", "127.0.0.1", "-p"])
    } else if has("vite") {
        ("vite", &["--host", "127.0.0.1", "--strictPort", "--port"])
    } else {
        return Err("UI Review works with Astro, Vite and Next.js projects.".into());
    };
    let bin = format!("node_modules/.bin/{tool}");
    if !dir.join(&bin).exists() {
        return Err("Dependencies are not installed in the agent's copy. Install them in the project, then start a new isolated agent.".into());
    }
    let mut command = vec![bin];
    command.extend(args.iter().map(|a| a.to_string()));
    command.push(port.to_string());
    Ok(command)
}

#[cfg(unix)]
fn kill_group(pid: u32) {
    // SAFETY: the server was started as the leader of its own process group.
    unsafe {
        libc::kill(-(pid as libc::pid_t), libc::SIGKILL);
    }
}
#[cfg(not(unix))]
fn kill_group(_pid: u32) {}

fn stop_where(pick: impl Fn(&str, &Server) -> bool) {
    if let Some(map) = servers().as_mut() {
        map.retain(|id, server| {
            let stop = pick(id, server);
            if stop {
                kill_group(server.pid);
            }
            !stop
        });
    }
}

pub fn stop_all() {
    stop_where(|_, _| true);
}

/// Before a copy is removed: its server would write into the deleted folder.
pub(super) fn stop_in(copy: &Path) {
    let running = servers().as_ref().is_some_and(|m| m.values().any(|s| s.copy == copy));
    if running {
        stop_where(|_, server| server.copy == copy);
        // Killed processes need a moment to let go of their files.
        std::thread::sleep(Duration::from_millis(200));
    }
}

fn keep_tail(stream: impl Read + Send + 'static, log: Arc<Mutex<Vec<String>>>) {
    std::thread::spawn(move || {
        for line in BufReader::new(stream).lines().map_while(Result::ok) {
            let mut log = log.lock().unwrap_or_else(|e| e.into_inner());
            if log.len() == LOG_LINES {
                log.remove(0);
            }
            log.push(line);
        }
    });
}

fn start(project: &Path, copy: PathBuf, id: String) -> Result<String, String> {
    let port = TcpListener::bind((Ipv4Addr::LOCALHOST, 0))
        .and_then(|l| l.local_addr())
        .map_err(|e| format!("no free port: {e}"))?
        .port();
    let command = dev_command(&copy, port)?;
    // A login shell finds Node where the user's terminal does.
    let shell = std::env::var("SHELL").unwrap_or_else(|_| "/bin/sh".into());
    let mut cmd = Command::new(shell);
    cmd.current_dir(&copy)
        .args(["-lc", &format!("exec {}", command.join(" "))])
        .env("ASTRO_TELEMETRY_DISABLED", "1")
        .env("NEXT_TELEMETRY_DISABLED", "1");
    #[cfg(unix)]
    if let Some(path) = crate::modules::cli_agent::augmented_path() {
        cmd.env("PATH", path);
    }
    // The agent wrote this code, so it gets the same limits as the agent.
    let mut cmd = crate::modules::cli_agent::write_protect(cmd, &project.to_string_lossy())?;
    let mut child = cmd
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("could not start the site: {e}"))?;
    let pid = child.id();
    servers().get_or_insert_default().insert(id.clone(), Server { pid, copy });
    let log = Arc::new(Mutex::new(Vec::new()));
    if let Some(out) = child.stdout.take() {
        keep_tail(out, log.clone());
    }
    if let Some(err) = child.stderr.take() {
        keep_tail(err, log.clone());
    }

    let deadline = Instant::now() + START_TIMEOUT;
    let failure = loop {
        if !matches!(child.try_wait(), Ok(None)) {
            break "The site stopped while starting.";
        }
        if TcpStream::connect((Ipv4Addr::LOCALHOST, port)).is_ok() {
            // Collect the exit status, and drop the entry before the system
            // can give its process id to something else.
            std::thread::spawn(move || {
                let _ = child.wait();
                if let Some(map) = servers().as_mut() {
                    map.remove(&id);
                }
            });
            return Ok(format!("http://127.0.0.1:{port}"));
        }
        if Instant::now() > deadline {
            break "The site did not start within a minute.";
        }
        std::thread::sleep(Duration::from_millis(100));
    };
    stop_where(|other, _| other == id);
    let _ = child.wait();
    let log = log.lock().unwrap_or_else(|e| e.into_inner()).join("\n");
    Err(format!("{failure}\n{log}"))
}

/// Resolves with the site's address once it answers.
#[tauri::command]
pub async fn copy_preview_start(
    project_root: String,
    key: String,
    id: String,
) -> Result<String, String> {
    let copy = review::copy_dir(&project_root, &key)?;
    tokio::task::spawn_blocking(move || start(Path::new(&project_root), copy, id))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub fn copy_preview_stop(id: String) {
    stop_where(|other, _| other == id);
}

#[cfg(all(test, target_os = "macos"))]
mod tests {
    use super::*;
    use std::os::unix::fs::PermissionsExt;

    /// A project whose "vite" is a script, and a copy of it.
    fn site(name: &str, vite: &str) -> (PathBuf, PathBuf) {
        let base = std::env::temp_dir().join(format!("kaimu-preview-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&base);
        let (project, copy) = (base.join("project"), base.join("copy"));
        std::fs::create_dir_all(&project).unwrap();
        std::fs::create_dir_all(copy.join("node_modules/.bin")).unwrap();
        std::fs::write(copy.join("package.json"), r#"{"devDependencies":{"vite":"7"}}"#).unwrap();
        let bin = copy.join("node_modules/.bin/vite");
        std::fs::write(&bin, vite).unwrap();
        std::fs::set_permissions(&bin, std::fs::Permissions::from_mode(0o755)).unwrap();
        (project, copy)
    }

    #[test]
    fn serves_the_copy_cannot_write_to_the_project_and_stops_with_the_copy() {
        let (project, copy) = site(
            "serve",
            "#!/bin/sh\necho x > ../project/leak.txt\nexec /usr/bin/python3 -m http.server --bind 127.0.0.1 \"$5\"\n",
        );
        let url = start(&project, copy.clone(), "serve".into()).unwrap();
        let address = url.trim_start_matches("http://").to_string();
        assert!(TcpStream::connect(&address).is_ok());
        assert!(!project.join("leak.txt").exists());
        stop_in(&copy);
        let gone = (0..50).any(|_| {
            std::thread::sleep(Duration::from_millis(50));
            TcpStream::connect(&address).is_err()
        });
        assert!(gone, "the server outlived its copy");
        std::fs::remove_dir_all(project.parent().unwrap()).unwrap();
    }

    #[test]
    fn a_site_that_fails_to_start_reports_why() {
        let (project, copy) = site("fail", "#!/bin/sh\necho 'broken config' >&2\nexit 1\n");
        let err = start(&project, copy, "fail".into()).unwrap_err();
        assert!(err.contains("broken config"), "{err}");
        std::fs::remove_dir_all(project.parent().unwrap()).unwrap();
    }

    #[test]
    fn picks_the_framework_and_not_the_vite_inside_it() {
        let (project, copy) = site("pick", "");
        std::fs::write(
            copy.join("package.json"),
            r#"{"dependencies":{"astro":"5"},"devDependencies":{"vite":"7"}}"#,
        )
        .unwrap();
        std::fs::write(copy.join("node_modules/.bin/astro"), "").unwrap();
        assert_eq!(dev_command(&copy, 5000).unwrap()[..2], ["node_modules/.bin/astro", "dev"]);
        std::fs::write(copy.join("package.json"), "{}").unwrap();
        assert!(dev_command(&copy, 5000).unwrap_err().contains("Astro"));
        std::fs::remove_dir_all(project.parent().unwrap()).unwrap();
    }
}
