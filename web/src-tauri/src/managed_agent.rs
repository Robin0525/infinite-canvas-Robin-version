use sha2::{Digest, Sha256};
use std::{fs, path::Path, path::PathBuf, process::Command};
use tauri::{AppHandle, Manager};

fn hidden(command: &mut Command) {
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x08000000);
    }
}

fn unpack_runtime(archive: &Path, build: &Path, app_data: PathBuf) -> Result<PathBuf, String> {
    let hash = Sha256::digest(fs::read(build).map_err(|error| error.to_string())?);
    let directory = app_data.join("agent").join(format!("{hash:x}"));
    if directory.join("node.exe").is_file() {
        return Ok(directory);
    }
    let parent = directory.parent().ok_or("Agent 安装目录无效。")?;
    fs::create_dir_all(parent).map_err(|error| error.to_string())?;
    let staged = parent.join(format!("unpack-{:016x}", rand::random::<u64>()));
    fs::create_dir(&staged).map_err(|error| error.to_string())?;
    let system = std::env::var_os("SystemRoot").ok_or("无法定位 Windows 系统目录。")?;
    let mut tar = Command::new(PathBuf::from(system).join("System32").join("tar.exe"));
    hidden(&mut tar);
    let result = (|| {
        let output = tar
            .arg("-xf")
            .arg(archive)
            .arg("-C")
            .arg(&staged)
            .output()
            .map_err(|error| error.to_string())?;
        if !output.status.success()
            || !staged.join("node.exe").is_file()
            || !staged.join("dist/index.js").is_file()
        {
            return Err(format!(
                "无法解包随附 Agent。{}",
                String::from_utf8_lossy(&output.stderr)
            ));
        }
        match fs::rename(&staged, &directory) {
            Ok(()) => Ok(()),
            Err(_) if directory.join("node.exe").is_file() => Ok(()),
            Err(error) => Err(error.to_string()),
        }
    })();
    if staged.exists() {
        let _ = fs::remove_dir_all(&staged);
    }
    result.map(|()| directory)
}

#[tauri::command]
pub async fn desktop_agent(app: AppHandle, action: String) -> Result<serde_json::Value, String> {
    if !matches!(
        action.as_str(),
        "ensure" | "restart" | "plugin-check" | "plugin-update"
    ) {
        return Err("未知的 Agent 管理操作。".into());
    }
    let resources = app
        .path()
        .resource_dir()
        .map_err(|error| error.to_string())?;
    let archive = resources.join("canvas-agent-runtime.zip");
    if !archive.is_file() {
        return Ok(serde_json::json!({ "bundled": false }));
    }
    let profile = std::env::var_os("USERPROFILE").ok_or("无法定位 Windows 用户目录。")?;
    let file_name = if app.config().identifier == "com.internal.infinitecanvas" {
        "canvas-agent-desktop.json"
    } else {
        "canvas-agent-desktop-preview.json"
    };
    let configuration = std::path::PathBuf::from(profile)
        .join(".infinite-canvas")
        .join(file_name);
    let app_data = app
        .path()
        .app_local_data_dir()
        .map_err(|error| error.to_string())?;
    tauri::async_runtime::spawn_blocking(move || {
        let runtime = unpack_runtime(&archive, &resources.join("canvas-agent-build"), app_data)?;
        let mut command = Command::new(runtime.join("node.exe"));
        command
            .arg(runtime.join("managed-desktop.mjs"))
            .arg(action)
            .arg(configuration)
            .arg(resources.join("codex-plugin-marketplace"));
        hidden(&mut command);
        let result = command.output().map_err(|error| error.to_string())?;
        if !result.status.success() {
            return Err(String::from_utf8_lossy(&result.stderr).trim().to_owned());
        }
        serde_json::from_slice(&result.stdout).map_err(|error| error.to_string())
    })
    .await
    .map_err(|error| error.to_string())?
}
