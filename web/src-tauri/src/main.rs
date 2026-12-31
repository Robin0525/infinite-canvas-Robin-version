#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use rand::{distributions::Alphanumeric, Rng};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    collections::HashMap,
    io::{Read, Write},
    net::{TcpListener, TcpStream},
    path::PathBuf,
    process::Command,
    sync::Mutex,
    thread,
    time::{Duration, Instant},
};
use tauri::{Manager, State};
use tauri_plugin_dialog::DialogExt;
mod waifu2x;
mod managed_agent;

#[tauri::command]
fn save_download(app: tauri::AppHandle, filename: String, bytes: Vec<u8>) -> Result<bool, String> {
    let Some(path) = app
        .dialog()
        .file()
        .set_file_name(&filename)
        .blocking_save_file()
    else {
        return Ok(false);
    };
    std::fs::write(
        path.as_path()
            .ok_or("The selected path is not a local file")?,
        bytes,
    )
    .map_err(|error| error.to_string())?;
    Ok(true)
}

#[derive(Default)]
struct ExportDownloadSessions(Mutex<HashMap<String, (PathBuf, PathBuf)>>);

#[tauri::command]
fn begin_export_download(
    app: tauri::AppHandle,
    sessions: State<ExportDownloadSessions>,
    filename: String,
) -> Result<Option<String>, String> {
    let Some(target) = app.dialog().file().set_file_name(&filename).blocking_save_file() else {
        return Ok(None);
    };
    let target = target.as_path().ok_or("The selected path is not a local file")?.to_path_buf();
    let id: String = rand::thread_rng().sample_iter(&Alphanumeric).take(32).map(char::from).collect();
    let temp = std::env::temp_dir().join(format!("infinite-canvas-export-{id}.tmp"));
    std::fs::File::create(&temp).map_err(|error| error.to_string())?;
    sessions.0.lock().map_err(|error| error.to_string())?.insert(id.clone(), (temp, target));
    Ok(Some(id))
}

#[tauri::command]
fn append_export_download(sessions: State<ExportDownloadSessions>, id: String, chunk: String) -> Result<(), String> {
    let path = sessions.0.lock().map_err(|error| error.to_string())?.get(&id).map(|paths| paths.0.clone()).ok_or("Export session not found")?;
    let bytes = base64::engine::general_purpose::STANDARD.decode(chunk).map_err(|error| error.to_string())?;
    std::fs::OpenOptions::new().append(true).open(path).and_then(|mut file| file.write_all(&bytes)).map_err(|error| error.to_string())
}

#[tauri::command]
fn finish_export_download(sessions: State<ExportDownloadSessions>, id: String) -> Result<(), String> {
    let (temp, target) = sessions.0.lock().map_err(|error| error.to_string())?.remove(&id).ok_or("Export session not found")?;
    let result = if temp.parent() == target.parent() {
        std::fs::rename(&temp, target)
    } else {
        std::fs::copy(&temp, target).map(|_| ())
    }.map_err(|error| error.to_string());
    let _ = std::fs::remove_file(temp);
    result
}

const LIBRARY_MANIFEST: &str = ".robin-library.json";

#[derive(Default, Deserialize, Serialize)]
struct LibraryManifest {
    folders: Vec<Vec<String>>,
    files: Vec<LibraryEntry>,
}

#[derive(Deserialize, Serialize)]
struct LibraryEntry {
    path: Vec<String>,
    stamp: String,
}

#[tauri::command]
async fn choose_canvas_library_directory(app: tauri::AppHandle) -> Result<Option<String>, String> {
    let Some(selection) = app.dialog().file().blocking_pick_folder() else { return Ok(None) };
    let parent = selection.as_path().ok_or("请选择本地文件夹")?;
    for index in 1.. {
        let name = if index == 1 { "Infinite Canvas Robin Version".into() } else { format!("Infinite Canvas Robin Version ({index})") };
        let root = parent.join(name);
        match std::fs::create_dir(&root) {
            Ok(()) => {
                std::fs::write(root.join(LIBRARY_MANIFEST), r#"{"folders":[],"files":[]}"#).map_err(|error| error.to_string())?;
                let root = root.to_string_lossy().into_owned();
                let config = app.path().app_local_data_dir().map_err(|error| error.to_string())?;
                std::fs::create_dir_all(&config).map_err(|error| error.to_string())?;
                std::fs::write(config.join("canvas-library-directory.txt"), &root).map_err(|error| error.to_string())?;
                return Ok(Some(root));
            }
            Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => continue,
            Err(error) => return Err(error.to_string()),
        }
    }
    unreachable!()
}

fn library_root(app: &tauri::AppHandle, root: &str) -> Result<PathBuf, String> {
    let config = app.path().app_local_data_dir().map_err(|error| error.to_string())?;
    let authorized = std::fs::read_to_string(config.join("canvas-library-directory.txt")).map_err(|error| error.to_string())?;
    if authorized != root { return Err("请重新选择画布本地目录".into()); }
    let root = std::fs::canonicalize(root).map_err(|error| error.to_string())?;
    if !root.join(LIBRARY_MANIFEST).is_file() { return Err("找不到画布目录的索引文件".into()); }
    Ok(root)
}

fn library_path(root: &std::path::Path, segments: &[String], create_dirs: bool) -> Result<PathBuf, String> {
    if segments.is_empty() || segments.len() > 64 { return Err("画布路径无效".into()); }
    let mut path = root.to_path_buf();
    for segment in segments {
        if segment.is_empty() || segment.ends_with(['.', ' ']) || segment.chars().any(|c| c.is_control() || "<>:\"/\\|?*".contains(c)) {
            return Err("画布路径无效".into());
        }
        path.push(segment);
        match std::fs::symlink_metadata(&path) {
            Ok(_) => {
                let resolved = std::fs::canonicalize(&path).map_err(|error| error.to_string())?;
                if resolved != path { return Err("画布目录中存在重定向路径".into()); }
            }
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
                if create_dirs { std::fs::create_dir(&path).map_err(|error| error.to_string())?; }
            }
            Err(error) => return Err(error.to_string()),
        }
    }
    Ok(path)
}

fn library_file(root: &std::path::Path, segments: &[String], create_dirs: bool) -> Result<PathBuf, String> {
    let (filename, parents) = segments.split_last().ok_or("画布路径无效")?;
    if !filename.ends_with(".zip") { return Err("画布备份必须是 ZIP 文件".into()); }
    if create_dirs && !parents.is_empty() { library_path(root, parents, true)?; }
    library_path(root, segments, false)
}

#[tauri::command]
fn read_canvas_library_manifest(app: tauri::AppHandle, root: String) -> Result<LibraryManifest, String> {
    let root = library_root(&app, &root)?;
    let json = std::fs::read(root.join(LIBRARY_MANIFEST)).map_err(|error| error.to_string())?;
    let mut manifest: LibraryManifest = serde_json::from_slice(&json).map_err(|error| error.to_string())?;
    manifest.files.retain(|file| library_file(&root, &file.path, false).is_ok_and(|path| path.is_file()));
    Ok(manifest)
}

#[tauri::command]
fn begin_canvas_library_export(app: tauri::AppHandle, sessions: State<ExportDownloadSessions>, root: String, path: Vec<String>) -> Result<String, String> {
    let root = library_root(&app, &root)?;
    let target = library_file(&root, &path, true)?;
    let id: String = rand::thread_rng().sample_iter(&Alphanumeric).take(32).map(char::from).collect();
    let temp = target.with_file_name(format!(".canvas-{id}.tmp"));
    std::fs::OpenOptions::new().write(true).create_new(true).open(&temp).map_err(|error| error.to_string())?;
    sessions.0.lock().map_err(|error| error.to_string())?.insert(id.clone(), (temp, target));
    Ok(id)
}

#[tauri::command]
fn commit_canvas_library_manifest(app: tauri::AppHandle, root: String, manifest: LibraryManifest) -> Result<(), String> {
    let previous = read_canvas_library_manifest(app.clone(), root.clone())?;
    let root = library_root(&app, &root)?;
    for folder in &manifest.folders { library_path(&root, folder, true)?; }
    for file in &manifest.files {
        if !library_file(&root, &file.path, false)?.is_file() { return Err("工作流备份尚未保存".into()); }
    }
    let current_files: std::collections::HashSet<_> = manifest.files.iter().map(|file| file.path.join("/").to_lowercase()).collect();
    let current_folders: std::collections::HashSet<_> = manifest.folders.iter().map(|path| path.join("/").to_lowercase()).collect();
    let temp = root.join(".robin-library.tmp");
    let bytes = serde_json::to_vec_pretty(&manifest).map_err(|error| error.to_string())?;
    if std::fs::symlink_metadata(&temp).is_ok() { std::fs::remove_file(&temp).map_err(|error| error.to_string())?; }
    std::fs::OpenOptions::new().write(true).create_new(true).open(&temp)
        .and_then(|mut file| file.write_all(&bytes)).map_err(|error| error.to_string())?;
    std::fs::rename(&temp, root.join(LIBRARY_MANIFEST)).map_err(|error| error.to_string())?;
    for file in previous.files {
        if !current_files.contains(&file.path.join("/").to_lowercase()) {
            if let Ok(path) = library_file(&root, &file.path, false) { let _ = std::fs::remove_file(path); }
        }
    }
    let mut folders = previous.folders;
    folders.sort_unstable_by_key(|folder| std::cmp::Reverse(folder.len()));
    for folder in folders {
        if !current_folders.contains(&folder.join("/").to_lowercase()) {
            if let Ok(path) = library_path(&root, &folder, false) { let _ = std::fs::remove_dir(path); }
        }
    }
    Ok(())
}

#[tauri::command]
fn reset_canvas_library_directory(app: tauri::AppHandle) -> Result<(), String> {
    let config = app.path().app_local_data_dir().map_err(|error| error.to_string())?;
    match std::fs::remove_file(config.join("canvas-library-directory.txt")) {
        Ok(()) => Ok(()),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(error) => Err(error.to_string()),
    }
}

#[tauri::command]
fn cancel_export_download(sessions: State<ExportDownloadSessions>, id: String) -> Result<(), String> {
    if let Some((temp, _)) = sessions.0.lock().map_err(|error| error.to_string())?.remove(&id) {
        let _ = std::fs::remove_file(temp);
    }
    Ok(())
}

#[derive(Deserialize)]
struct GoogleTokenResponse {
    access_token: Option<String>,
    expires_in: Option<u64>,
    refresh_token: Option<String>,
    error: Option<String>,
    error_description: Option<String>,
}

#[tauri::command]
async fn google_oauth_authorize(
    client_id: String,
    client_secret: String,
) -> Result<(String, u64, String), String> {
    let listener = TcpListener::bind("127.0.0.1:0").map_err(|error| error.to_string())?;
    let port = listener
        .local_addr()
        .map_err(|error| error.to_string())?
        .port();
    listener
        .set_nonblocking(true)
        .map_err(|error| error.to_string())?;
    let redirect_uri = format!("http://127.0.0.1:{port}");
    let state: String = rand::thread_rng()
        .sample_iter(&Alphanumeric)
        .take(32)
        .map(char::from)
        .collect();
    let verifier: String = rand::thread_rng()
        .sample_iter(&Alphanumeric)
        .take(64)
        .map(char::from)
        .collect();
    let challenge = URL_SAFE_NO_PAD.encode(Sha256::digest(verifier.as_bytes()));
    let auth_url = format!(
        "https://accounts.google.com/o/oauth2/v2/auth?client_id={}&redirect_uri={}&response_type=code&scope={}&state={}&code_challenge={}&code_challenge_method=S256&access_type=offline&prompt=consent",
        urlencoding::encode(client_id.trim()), urlencoding::encode(&redirect_uri), urlencoding::encode("https://www.googleapis.com/auth/drive.readonly"), state, challenge
    );
    open_browser(&auth_url)?;
    let expected_state = state.clone();
    let (code, mut browser_stream) =
        tauri::async_runtime::spawn_blocking(move || -> Result<(String, TcpStream), String> {
            let started = Instant::now();
            loop {
                match listener.accept() {
                    Ok((mut stream, _)) => {
                        let mut request = [0_u8; 8192];
                        let size = stream.read(&mut request).unwrap_or(0);
                        let line = String::from_utf8_lossy(&request[..size])
                            .lines()
                            .next()
                            .unwrap_or("")
                            .to_string();
                        let target = line.split_whitespace().nth(1).unwrap_or("/");
                        let parsed = url::Url::parse(&format!("http://127.0.0.1{target}"))
                            .map_err(|error| error.to_string())?;
                        let params = parsed
                            .query_pairs()
                            .collect::<std::collections::HashMap<_, _>>();
                        let result = if params.get("state").map(|value| value.as_ref())
                            != Some(expected_state.as_str())
                        {
                            Err("Google 授权状态校验失败，请重试".to_string())
                        } else if let Some(error) = params.get("error") {
                            Err(format!("Google 授权失败：{error}"))
                        } else {
                            params
                                .get("code")
                                .map(|value| value.to_string())
                                .ok_or_else(|| "Google 授权没有返回登录凭证".to_string())
                        };
                        return match result {
                            Ok(code) => Ok((code, stream)),
                            Err(error) => {
                                write_oauth_response(&mut stream, false, &error);
                                Err(error)
                            }
                        };
                    }
                    Err(error)
                        if error.kind() == std::io::ErrorKind::WouldBlock
                            && started.elapsed() < Duration::from_secs(120) =>
                    {
                        thread::sleep(Duration::from_millis(100))
                    }
                    Err(error) if error.kind() == std::io::ErrorKind::WouldBlock => {
                        return Err("等待 Google 登录超时，请重新连接".to_string())
                    }
                    Err(error) => return Err(error.to_string()),
                }
            }
        })
        .await
        .map_err(|error| error.to_string())??;
    let token_result = async {
        let response = reqwest::Client::new()
            .post("https://oauth2.googleapis.com/token")
            .form(&[
                ("client_id", client_id.trim()),
                ("client_secret", client_secret.trim()),
                ("code", code.as_str()),
                ("code_verifier", verifier.as_str()),
                ("grant_type", "authorization_code"),
                ("redirect_uri", redirect_uri.as_str()),
            ])
            .send()
            .await
            .map_err(|error| error.to_string())?;
        let token: GoogleTokenResponse =
            response.json().await.map_err(|error| error.to_string())?;
        let access_token = token.access_token.ok_or_else(|| {
            token
                .error_description
                .or(token.error)
                .unwrap_or_else(|| "Google 未返回访问令牌".to_string())
        })?;
        let refresh_token = token
            .refresh_token
            .ok_or_else(|| "Google 未返回刷新令牌，请撤销应用授权后重新连接".to_string())?;
        Ok::<(String, u64, String), String>((
            access_token,
            token.expires_in.unwrap_or(3600),
            refresh_token,
        ))
    }
    .await;
    match token_result {
        Ok(value) => {
            write_oauth_response(&mut browser_stream, true, "授权凭证已成功返回无限画板");
            Ok(value)
        }
        Err(error) => {
            write_oauth_response(&mut browser_stream, false, &error);
            Err(error)
        }
    }
}

#[tauri::command]
async fn google_oauth_refresh(
    client_id: String,
    client_secret: String,
    refresh_token: String,
) -> Result<(String, u64), String> {
    let response = reqwest::Client::new()
        .post("https://oauth2.googleapis.com/token")
        .form(&[
            ("client_id", client_id.trim()),
            ("client_secret", client_secret.trim()),
            ("refresh_token", refresh_token.trim()),
            ("grant_type", "refresh_token"),
        ])
        .send()
        .await
        .map_err(|error| error.to_string())?;
    let token: GoogleTokenResponse = response.json().await.map_err(|error| error.to_string())?;
    let access_token = token.access_token.ok_or_else(|| {
        token
            .error_description
            .or(token.error)
            .unwrap_or_else(|| "Google 刷新登录状态失败，请重新连接".to_string())
    })?;
    Ok((access_token, token.expires_in.unwrap_or(3600)))
}

fn write_oauth_response(stream: &mut TcpStream, success: bool, detail: &str) {
    let status = if success { "200 OK" } else { "400 Bad Request" };
    let title = if success {
        "Google 授权完成"
    } else {
        "Google 授权失败"
    };
    let safe_detail = detail
        .replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;");
    let body = format!("<html><body><h3>{title}</h3><p>{safe_detail}</p><p>请关闭此页面并返回无限画板。</p></body></html>");
    let response = format!("HTTP/1.1 {status}\r\nContent-Type: text/html; charset=utf-8\r\nCache-Control: no-store\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.as_bytes().len());
    let _ = stream.write_all(response.as_bytes());
}

#[tauri::command]
fn open_system_browser(url: String) -> Result<(), String> {
    open_browser(&url)
}

#[tauri::command]
fn bundled_codex_plugin_path(app: tauri::AppHandle) -> Result<String, String> {
    let path = app
        .path()
        .resource_dir()
        .map_err(|error| error.to_string())?
        .join("codex-plugin-marketplace");
    if !path.exists() {
        return Err("Bundled Codex plugin was not found".to_string());
    }
    Ok(path.to_string_lossy().to_string())
}

#[tauri::command]
fn install_update(app: tauri::AppHandle, filename: String, bytes: Vec<u8>) -> Result<(), String> {
    let safe_name = std::path::Path::new(&filename)
        .file_name()
        .and_then(|value| value.to_str())
        .ok_or("Invalid update filename")?;
    if bytes.is_empty() || !safe_name.to_ascii_lowercase().ends_with(".exe") {
        return Err("Invalid Windows update installer".to_string());
    }
    let update_dir = std::env::temp_dir()
        .join("InfiniteCanvasRobinVersion")
        .join("updates");
    std::fs::create_dir_all(&update_dir).map_err(|error| error.to_string())?;
    let installer_path = update_dir.join(safe_name);
    std::fs::write(&installer_path, bytes).map_err(|error| error.to_string())?;
    Command::new(&installer_path)
        .spawn()
        .map_err(|error| error.to_string())?;
    app.exit(0);
    Ok(())
}

fn open_browser(url: &str) -> Result<(), String> {
    Command::new("rundll32.exe")
        .args(["url.dll,FileProtocolHandler", url])
        .spawn()
        .map_err(|error| error.to_string())?;
    Ok(())
}

fn main() {
    tauri::Builder::default()
        .manage(ExportDownloadSessions::default())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_http::init())
        .invoke_handler(tauri::generate_handler![
            waifu2x::waifu2x_online,
            managed_agent::desktop_agent,
            save_download,
            begin_export_download,
            choose_canvas_library_directory,
            reset_canvas_library_directory,
            read_canvas_library_manifest,
            begin_canvas_library_export,
            commit_canvas_library_manifest,
            append_export_download,
            finish_export_download,
            cancel_export_download,
            google_oauth_authorize,
            google_oauth_refresh,
            open_system_browser,
            bundled_codex_plugin_path,
            install_update
        ])
        .run(tauri::generate_context!())
        .expect("运行无限画板桌面版时发生错误");
}
