use base64::{engine::general_purpose::STANDARD, Engine};
use rand::random;
use std::sync::{mpsc, Mutex};
use tauri::{webview::DownloadEvent, AppHandle, WebviewUrl, WebviewWindowBuilder, WindowEvent};

const ORIGIN: &str = "https://www.waifu2x.net";
const PNG_HEADER: &[u8] = b"\x89PNG\r\n\x1a\n";
const MAX_INPUT: usize = 5_000_000;
const MAX_RESULT: u64 = 40_000_000;

fn read_result(path: &std::path::Path) -> Result<String, String> {
    let size = std::fs::metadata(path)
        .map_err(|error| error.to_string())?
        .len();
    if size > MAX_RESULT {
        return Err("waifu2x 结果文件过大。".into());
    }
    let bytes = std::fs::read(path).map_err(|error| error.to_string())?;
    let mime = if bytes.starts_with(PNG_HEADER) {
        "image/png"
    } else if bytes.starts_with(b"RIFF") && bytes.get(8..12) == Some(b"WEBP") {
        "image/webp"
    } else {
        return Err("waifu2x 未返回有效的图片文件。".into());
    };
    Ok(format!("data:{mime};base64,{}", STANDARD.encode(bytes)))
}

#[tauri::command]
pub async fn waifu2x_online(app: AppHandle, image: String) -> Result<Option<String>, String> {
    let Some(encoded) = image.strip_prefix("data:image/png;base64,") else {
        return Err("waifu2x 输入必须为 PNG。".into());
    };
    if encoded.len() > MAX_INPUT.div_ceil(3) * 4 {
        return Err("官网仅接受 5MB 以内的图片。".into());
    }
    let bytes = STANDARD
        .decode(encoded)
        .map_err(|error| error.to_string())?;
    if bytes.len() > MAX_INPUT {
        return Err("官网仅接受 5MB 以内的图片。".into());
    }
    if !bytes.starts_with(PNG_HEADER) {
        return Err("waifu2x 输入必须为 PNG。".into());
    }
    let script = include_str!("waifu2x-prefill.js").replace(
        "__CANVAS_IMAGE_BASE64__",
        &format!("\"{}\"", STANDARD.encode(bytes)),
    );
    let id = random::<u64>();
    let url = format!("{ORIGIN}/?style=photo&noise=-1&scale=2&format=0");
    let directory = std::env::temp_dir().join(format!("infinite-canvas-waifu2x-{id}"));
    std::fs::create_dir(&directory).map_err(|error| error.to_string())?;
    let path = directory.join("result.png");
    let (send, receive) = mpsc::channel::<Result<Option<String>, String>>();
    let download_sender = send.clone();
    let downloading = Mutex::new(None::<tauri::Url>);
    let window = WebviewWindowBuilder::new(
        &app,
        format!("waifu2x-{id}"),
        WebviewUrl::External(url.parse().expect("valid waifu2x URL")),
    )
    .title("waifu2x 在线放大 · 处理后点击官网下载")
    .inner_size(1050.0, 780.0)
    .initialization_script(script)
    .on_navigation(|url| url.origin().ascii_serialization() == ORIGIN)
    .on_download(move |_webview, event| {
        match event {
            DownloadEvent::Requested { url, destination } => {
                let mut active = downloading.lock().expect("waifu2x download state");
                if !url.as_str().starts_with("blob:https://www.waifu2x.net/") || active.is_some() {
                    return false;
                }
                *active = Some(url);
                *destination = path.clone();
            }
            DownloadEvent::Finished {
                url,
                path: actual,
                success,
            } => {
                let mut active = downloading.lock().expect("waifu2x download state");
                if active.as_ref() != Some(&url) {
                    return true;
                }
                *active = None;
                let result = if success && actual.as_ref() == Some(&path) {
                    read_result(&path).map(Some)
                } else {
                    Err("waifu2x 下载失败，请重新打开工具重试。".into())
                };
                let _ = download_sender.send(result);
            }
            _ => {}
        }
        true
    })
    .build();
    let window = match window {
        Ok(window) => window,
        Err(error) => {
            let _ = std::fs::remove_dir(&directory);
            return Err(error.to_string());
        }
    };
    window.on_window_event(move |event| {
        if matches!(event, WindowEvent::Destroyed) {
            let _ = send.send(Ok(None));
        }
    });
    let result = tauri::async_runtime::spawn_blocking(move || receive.recv()).await;
    let _ = window.close();
    let _ = std::fs::remove_file(directory.join("result.png"));
    let _ = std::fs::remove_dir(directory);
    result
        .map_err(|error| error.to_string())?
        .map_err(|error| error.to_string())?
}
