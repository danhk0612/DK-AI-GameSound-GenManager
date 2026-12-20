use serde_json::{json, Value};
use std::{
    io::Write,
    process::{Command, Stdio},
    time::{Duration, Instant},
};
fn cli() -> Command {
    let mut cmd = Command::new("codex");
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x08000000);
    }
    cmd.env_remove("OPENAI_API_KEY").env_remove("CODEX_API_KEY");
    cmd
}
fn subscribed() -> bool {
    cli().args(["login", "status"]).output().is_ok_and(|o| {
        o.status.success()
            && [o.stdout, o.stderr]
                .iter()
                .any(|v| String::from_utf8_lossy(v).contains("Logged in using ChatGPT"))
    })
}
#[tauri::command]
pub async fn connections() -> Value {
    tauri::async_runtime::spawn_blocking(|| {
        #[cfg(windows)]
        let openai = dk_gamesound::openai::configured();
        #[cfg(not(windows))]
        let openai = false;
        json!({"codex":subscribed(),"openai":openai})
    })
    .await
    .unwrap_or(Value::Null)
}
#[tauri::command]
pub async fn openai_key(key: Option<String>) -> Result<(), String> {
    #[cfg(windows)]
    {
        let r = match key {
            Some(k) => dk_gamesound::openai::save(k),
            None => dk_gamesound::openai::forget(),
        };
        r.map_err(|e| e.0.to_string())
    }
    #[cfg(not(windows))]
    Err("windows_required".into())
}
fn generate(prompt: String, count: usize) -> Result<Value, &'static str> {
    if !(1..=10).contains(&count) || prompt.trim().is_empty() || prompt.len() > 4096 {
        return Err("invalid_brief");
    }
    if !subscribed() {
        return Err("codex_chatgpt_required");
    }
    let dir = tempfile::Builder::new()
        .prefix("dk-sound-")
        .tempdir()
        .map_err(|_| "codex_workspace_failed")?;
    let schema = json!({"type":"object","additionalProperties":false,"required":["recipes"],"properties":{"recipes":{"type":"array","items":{"type":"object","additionalProperties":false,"required":["preset","duration_ms","hz","bpm","notes","seed"],"properties":{"preset":{"type":"string","enum":["click","impact","magic","wind","loop"]},"duration_ms":{"type":"integer"},"hz":{"type":"integer"},"bpm":{"type":"integer"},"notes":{"type":"array","items":{"type":"integer"}},"seed":{"type":"integer"}}}}}});
    std::fs::write(dir.path().join("schema.json"), schema.to_string())
        .map_err(|_| "codex_schema_failed")?;
    let mut child = cli()
        .current_dir(dir.path())
        .args([
            "exec",
            "--ignore-user-config",
            "--skip-git-repo-check",
            "--ephemeral",
            "--sandbox",
            "read-only",
            "--output-schema",
            "schema.json",
            "--output-last-message",
            "result.json",
            "-",
        ])
        .stdin(Stdio::piped())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|_| "codex_start_failed")?;
    let input=format!("Return exactly {count} variations of one sound. No tools. Data only. All must be loop for music, otherwise choose click/impact/magic/wind. duration_ms 50..60000, hz 20..4000, bpm 40..240, notes 1..64 MIDI numbers 24..96, seed 1..1000000. Vary frequency and timing. Brief: {prompt}");
    child
        .stdin
        .take()
        .ok_or("codex_stdin")?
        .write_all(input.as_bytes())
        .map_err(|_| "codex_stdin")?;
    let end = Instant::now() + Duration::from_secs(180);
    loop {
        if let Some(status) = child.try_wait().map_err(|_| "codex_wait")? {
            if !status.success() {
                return Err("codex_exec_failed");
            }
            break;
        }
        if Instant::now() > end {
            let _ = child.kill();
            let _ = child.wait();
            return Err("codex_timeout");
        }
        std::thread::sleep(Duration::from_millis(150));
    }
    let result: Value = serde_json::from_slice(
        &std::fs::read(dir.path().join("result.json")).map_err(|_| "codex_output_missing")?,
    )
    .map_err(|_| "codex_bad_json")?;
    let mut items = result["recipes"]
        .as_array()
        .filter(|a| a.len() == count)
        .ok_or("codex_count_mismatch")?
        .clone();
    for (i, x) in items.iter_mut().enumerate() {
        if !x.is_object() {
            return Err("invalid_recipe");
        }
        x["type"] = json!("synth");
        x["asset_id"] = json!("preview");
        x["version_id"] = json!(format!("v{i}"));
        x["name"] = json!("preview");
    }
    let cmd = json!({"protocol_version":1,"op":"studio.submit","batch_id":"preview","project_id":"preview","items":items});
    dk_gamesound::catalog::validate(&cmd)?;
    Ok(result["recipes"].clone())
}
#[tauri::command]
pub async fn design(prompt: String, count: usize) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || generate(prompt, count))
        .await
        .map_err(|_| "codex_worker_failed")?
        .map_err(str::to_string)
}
