use crate::{
    catalog,
    storage::{self, Error, Result, Store},
};
use rusqlite::{params, Connection, OptionalExtension};
use serde_json::{json, Value};
use std::{io::Write, path::Path};

fn s<'a>(c: &'a Value, k: &str) -> &'a str {
    c[k].as_str().unwrap_or("")
}
pub fn selected(root: &Path, db: &Connection, c: &Value) -> Result<Value> {
    let id = s(c, "asset_id");
    let row = db
        .query_row(
            "SELECT version_id,chosen_by,reason,revision FROM asset_selection WHERE asset_id=?1",
            [id],
            |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, String>(2)?,
                    r.get::<_, i64>(3)?,
                ))
            },
        )
        .optional()?;
    let Some((version, who, reason, rev)) = row else {
        return Ok(json!({"asset_id":id,"version_id":null,"revision":0}));
    };
    let mut data = storage::file_info(root, db, id, &version)?;
    data["chosen_by"] = json!(who);
    data["reason"] = json!(reason);
    data["revision"] = json!(rev);
    Ok(data)
}
pub fn select(
    root: &Path,
    db: &Connection,
    c: &Value,
    who: &str,
    reason: &str,
    expected: Option<i64>,
) -> Result<Value> {
    let id = s(c, "asset_id");
    let v = s(c, "version_id");
    storage::file_info(root, db, id, v)?;
    let tx = db.unchecked_transaction()?;
    let rev: i64 = tx.query_row(
        "SELECT coalesce((SELECT revision FROM asset_selection WHERE asset_id=?1),0)",
        [id],
        |r| r.get(0),
    )?;
    if expected.is_some_and(|x| x != rev) {
        return Err(Error("selection_changed"));
    }
    tx.execute("INSERT INTO asset_selection VALUES(?1,?2,?3,?4,?5) ON CONFLICT(asset_id) DO UPDATE SET version_id=excluded.version_id,chosen_by=excluded.chosen_by,reason=excluded.reason,revision=excluded.revision",params![id,v,who,reason,rev+1])?;
    tx.commit()?;
    selected(root, db, c)
}

pub fn init(db: &Connection) -> Result<()> {
    db.execute_batch("CREATE TABLE IF NOT EXISTS studio_batches(project_id TEXT NOT NULL REFERENCES projects(id),id TEXT NOT NULL,snapshot TEXT NOT NULL,state TEXT NOT NULL,results TEXT NOT NULL DEFAULT '[]',approval TEXT NOT NULL DEFAULT '',PRIMARY KEY(project_id,id));
 CREATE TABLE IF NOT EXISTS studio_eleven(job_id TEXT PRIMARY KEY REFERENCES generation_jobs(id),snapshot TEXT NOT NULL);
 UPDATE studio_batches SET state='interrupted' WHERE state IN ('queued','running','confirming');")?;
    Ok(())
}
pub fn schema() -> Value {
    let mut fields = json!({"type":{"enum":["synth","voice","evaluate","eleven"]},"preset":{"enum":["click","magic","impact","wind","loop"]},"duration_ms":{"type":"integer","minimum":50,"maximum":60000},"hz":{"type":"number","minimum":20,"maximum":4000},"bpm":{"type":"integer","minimum":40,"maximum":240},"seed":{"type":"integer","minimum":0,"maximum":4294967295u64},"notes":{"type":"array","minItems":1,"maxItems":64,"items":{"type":"integer","minimum":24,"maximum":96}},"versions":{"type":"array","minItems":2,"maxItems":8,"items":catalog::field_schema("version_id")},"job":{"type":"object","description":"job.submit arguments without protocol_version, op or project_id"}});
    fields["intensity"] = json!({"type":"integer","minimum":1,"maximum":100});
    fields["decay"] = json!({"type":"integer","minimum":20,"maximum":300});
    fields["texture"] = json!({"type":"integer","minimum":0,"maximum":100});
    fields["seamless"] = json!({"type":"boolean"});
    fields["timbre"] = json!({"enum":["pluck","bell","bass","reed"]});
    for key in [
        "asset_id",
        "version_id",
        "parent_version_id",
        "name",
        "text",
    ] {
        fields[key] = catalog::field_schema(key);
    }
    json!({"type":"array","minItems":1,"maxItems":10,"items":{"type":"object","required":["type"],"properties":fields,"additionalProperties":false}})
}
fn eleven(project: &str, item: &Value) -> Value {
    let mut j = item["job"].clone();
    j["op"] = json!("job.submit");
    j["protocol_version"] = json!(1);
    j["project_id"] = json!(project);
    j
}
pub fn validate(c: &Value) -> std::result::Result<(), &'static str> {
    let items = c["items"]
        .as_array()
        .filter(|x| (1..=10).contains(&x.len()))
        .ok_or("invalid_batch_size")?;
    let mut targets = std::collections::HashSet::new();
    for x in items {
        let action = s(x, "type");
        let fields = x.as_object().ok_or("invalid_item")?;
        let extra: &[&str] = match action {
            "eleven" => &["job"],
            "synth" => &[
                "version_id",
                "parent_version_id",
                "name",
                "asset_id",
                "preset",
                "duration_ms",
                "hz",
                "bpm",
                "notes",
                "seed",
                "intensity",
                "decay",
                "texture",
                "seamless",
                "timbre",
            ],
            "voice" => &[
                "version_id",
                "parent_version_id",
                "name",
                "asset_id",
                "text",
            ],
            "evaluate" => &["versions", "asset_id", "text"],
            _ => return Err("invalid_item_type"),
        };
        if fields
            .keys()
            .any(|k| k != "type" && !extra.contains(&k.as_str()))
        {
            return Err("unknown_item_field");
        }
        if action == "eleven" {
            if !x["job"].is_object()
                || ["project_id", "protocol_version", "op"]
                    .iter()
                    .any(|k| x["job"].get(*k).is_some())
            {
                return Err("invalid_job");
            }
            catalog::validate(&eleven(s(c, "project_id"), x))?;
            if !targets.insert((s(&x["job"], "asset_id"), s(&x["job"], "version_id"))) {
                return Err("invalid_or_duplicate_target");
            }
            continue;
        }
        if !catalog::valid_id(s(x, "asset_id")) {
            return Err("invalid_id");
        }
        if action != "evaluate" {
            if !catalog::valid_id(s(x, "version_id"))
                || x.get("parent_version_id")
                    .is_some_and(|_| !catalog::valid_id(s(x, "parent_version_id")))
                || !targets.insert((s(x, "asset_id"), s(x, "version_id")))
            {
                return Err("invalid_or_duplicate_target");
            }
            if s(x, "name").trim().is_empty()
                || s(x, "name").len() > 200
                || s(x, "name").contains('\0')
            {
                return Err("invalid_name");
            }
        }
        if action == "synth" {
            if !matches!(
                s(x, "preset"),
                "magic" | "click" | "impact" | "wind" | "loop"
            ) || !x["duration_ms"]
                .as_u64()
                .is_some_and(|n| (50..=60000).contains(&n))
                || [
                    ("intensity", 1, 100),
                    ("decay", 20, 300),
                    ("texture", 0, 100),
                ]
                .iter()
                .any(|&(key, min, max)| {
                    x.get(key)
                        .is_some_and(|v| !v.as_u64().is_some_and(|n| (min..=max).contains(&n)))
                })
                || x.get("seamless").is_some_and(|v| !v.is_boolean())
                || x.get("timbre")
                    .is_some_and(|_| !matches!(s(x, "timbre"), "pluck" | "bell" | "bass" | "reed"))
                || x.get("hz")
                    .is_some_and(|v| !v.as_f64().is_some_and(|n| (20.0..=4000.0).contains(&n)))
                || x.get("bpm")
                    .is_some_and(|v| !v.as_u64().is_some_and(|n| (40..=240).contains(&n)))
                || x.get("seed")
                    .is_some_and(|v| v.as_u64().unwrap_or(u64::MAX) > u32::MAX as u64)
                || x.get("notes").is_some_and(|v| {
                    !v.as_array().is_some_and(|a| {
                        (1..=64).contains(&a.len())
                            && a.iter()
                                .all(|m| (24..=96).contains(&m.as_u64().unwrap_or(0)))
                    })
                })
            {
                return Err("invalid_synth_recipe");
            }
        } else if s(x, "text").trim().is_empty()
            || s(x, "text").len() > 1024
            || s(x, "text").contains('\0')
        {
            return Err("invalid_prompt");
        }
        if action == "evaluate" {
            let a = x["versions"]
                .as_array()
                .filter(|a| (2..=8).contains(&a.len()))
                .ok_or("invalid_versions")?;
            if a.iter()
                .enumerate()
                .any(|(i, v)| !catalog::valid_id(v.as_str().unwrap_or("")) || a[..i].contains(v))
            {
                return Err("invalid_versions");
            }
        }
    }
    Ok(())
}
pub fn read(db: &Connection, c: &Value) -> Result<Value> {
    if c["op"] == "studio.list" {
        let mut page = storage::list(
            db,
            "SELECT id,state,rowid,
             json_extract(snapshot,'$.items[0].type'),
             coalesce(json_extract(snapshot,'$.items[0].asset_id'), json_extract(snapshot,'$.items[0].job.asset_id')),
             coalesce(json_extract(snapshot,'$.items[0].name'), json_extract(snapshot,'$.items[0].job.name')),
             json_array_length(snapshot,'$.items'),instr(results,'job_id')
             FROM studio_batches WHERE id>?1 AND ?2='' AND project_id=?4 ORDER BY id LIMIT ?3",
            c,&[s(c,"project_id")],
            &["batch_id","state","order","type","asset_id","name","count","tracked"]
        )?;
        // An ElevenLabs submission finishes before its generation job. Report
        // the effective status on the home page as well as in studio.get.
        for item in page["items"].as_array_mut().unwrap() {
            let tracked = item.as_object_mut().unwrap().remove("tracked");
            if tracked.and_then(|n| n.as_i64()).unwrap_or(0) > 0 && item["state"] == "completed" {
                let detail = read(
                    db,
                    &json!({"op":"studio.get","project_id":c["project_id"],"batch_id":item["batch_id"]}),
                )?;
                item["state"] = detail["state"].clone();
            }
        }
        return Ok(page);
    }
    let (mut state, results, approval,snapshot): (String, String, String,String) = db
        .query_row(
            "SELECT state,results,approval,snapshot FROM studio_batches WHERE project_id=?1 AND id=?2",
            params![s(c, "project_id"), s(c, "batch_id")],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?,r.get(3)?)),
        )
        .optional()?
        .ok_or(Error("batch_not_found"))?;
    let mut results: Vec<Value> =
        serde_json::from_str(&results).map_err(|_| Error("invalid_results"))?;
    let snapshot: Value = serde_json::from_str(&snapshot).map_err(|_| Error("invalid_batch"))?;
    let items = snapshot["items"].as_array().ok_or(Error("invalid_batch"))?;
    for (i, item) in results.iter_mut().enumerate() {
        let input = items.get(i).ok_or(Error("invalid_batch"))?;
        let target = if input["type"] == "eleven" {
            &input["job"]
        } else {
            input
        };
        item["asset_id"] = target["asset_id"].clone();
        item["name"] = target["name"].clone();
        item["version_id"] = target["version_id"].clone();
        if input["type"] == "synth" {
            item["recipe"] = input.clone();
        }
        if let Some(id) = item["data"]["job_id"].as_str() {
            let (status, error, credits): (String, Option<String>, Option<i64>) = db.query_row(
                "SELECT state,error,confirmed FROM generation_jobs WHERE project_id=?1 AND id=?2",
                params![s(c, "project_id"), id],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )?;
            if state == "completed" && matches!(status.as_str(), "queued" | "running") {
                state = "running".into();
            }
            if !matches!(status.as_str(), "queued" | "running" | "succeeded") {
                if state != "interrupted" {
                    state = "needs_attention".into();
                }
                item["ok"] = json!(false);
                item["error"] = json!(error.unwrap_or_else(|| status.clone()));
            }
            item["data"]["state"] = json!(status);
            item["data"]["confirmed_credits"] = json!(credits);
        }
    }
    // Never replay uncertain paid calls. Keep local version IDs for conflict checks.
    let mut retry = vec![];
    let mut uncertain = 0;
    if state == "interrupted" {
        for x in items.iter().skip(results.len()) {
            if x["type"] == "synth" {
                retry.push(x)
            } else {
                uncertain += 1;
            }
        }
    }
    Ok(
        json!({"batch_id":c["batch_id"],"state":state,"approval":approval,"results":results,"retry_local":retry,"unconfirmed_paid":uncertain}),
    )
}
pub fn command(store: &mut Store, c: &Value) -> Result<Value> {
    if c["op"] == "studio.submit" {
        let project = s(c, "project_id");
        let id = s(c, "batch_id");
        store.project(project)?;
        let snapshot = c.to_string();
        store.catalog.execute("INSERT OR IGNORE INTO studio_batches(project_id,id,snapshot,state) VALUES(?1,?2,?3,'queued')",params![project,id,snapshot])?;
        let prior: String = store.catalog.query_row(
            "SELECT snapshot FROM studio_batches WHERE project_id=?1 AND id=?2",
            params![project, id],
            |r| r.get(0),
        )?;
        if prior != snapshot {
            return Err(Error("batch_id_conflict"));
        }
    }
    read(&store.catalog, c)
}
pub fn pending(store: &Store) -> usize {
    store
        .catalog
        .query_row(
            "SELECT count(*) FROM studio_batches WHERE state='queued'",
            [],
            |r| r.get(0),
        )
        .unwrap_or(0)
}

#[cfg(windows)]
fn confirm(summary: &str) -> bool {
    use windows_sys::Win32::UI::WindowsAndMessaging::*;
    let wide = |s: &str| s.encode_utf16().chain(Some(0)).collect::<Vec<u16>>();
    let body=wide(&format!("아래 작업 묶음을 한 번 승인할까요?\n\n{summary}\n\n표시 비용은 예상치이며 실제 청구액은 달라질 수 있습니다.\n승인하면 대사 또는 평가 대상 음원과 요청문이 해당 서비스로 전송됩니다. 거절하면 이후 유료 요청을 보내지 않습니다."));
    unsafe {
        MessageBoxW(
            std::ptr::null_mut(),
            body.as_ptr(),
            wide("DK AI GameSound GenManager · 유료 작업 승인").as_ptr(),
            MB_YESNO | MB_ICONWARNING | MB_DEFBUTTON2 | MB_SETFOREGROUND,
        ) == IDYES
    }
}
#[cfg(not(windows))]
fn confirm(_: &str) -> bool {
    false
}

fn eleven_line(j: &Value) -> String {
    format!(
        "ElevenLabs · {} / {} · {} · {} · {} credits\n",
        s(j, "account_id"),
        s(j, "job_id"),
        s(j, "asset_id"),
        j["model_id"],
        j["reserve_credits"]
    )
}
pub fn approve_eleven(store: &Store, j: &Value) -> Result<()> {
    let approved: bool = store.catalog.query_row(
        "SELECT EXISTS(SELECT 1 FROM studio_eleven WHERE job_id=?1 AND snapshot=?2)",
        params![s(j, "job_id"), j.to_string()],
        |r| r.get(0),
    )?;
    if approved
        || confirm(&format!(
            "프로젝트 {}\n{}",
            s(j, "project_id"),
            eleven_line(j)
        ))
    {
        Ok(())
    } else {
        store.catalog.execute("UPDATE generation_jobs SET state='cancelled',error='approval_required' WHERE id=?1 AND attempted=0",[s(j,"job_id")])?;
        Err(Error("approval_required"))
    }
}

// USD planning allowances in microdollars. Re-price the remaining calls
// if a completed response consumes more tokens than its allowance.
fn allowance(x: &Value) -> u64 {
    match s(x, "type") {
        "voice" => 30_000,
        "evaluate" => 60_000 + 10_000 * x["versions"].as_array().map_or(0, Vec::len) as u64,
        _ => 0,
    }
}
fn debit(x: &Value, data: &Value) -> u64 {
    let u = &data["usage"];
    match (
        u["input_tokens"].as_u64(),
        u["output_tokens"].as_u64(),
        s(x, "type"),
    ) {
        (Some(input), Some(output), "evaluate") => input
            .saturating_mul(8)
            .saturating_add(output.saturating_mul(40)),
        (Some(input), Some(output), "voice") => input
            .saturating_mul(10)
            .saturating_add(output.saturating_mul(20)),
        _ => allowance(x),
    }
}
fn quotation(c: &Value, start: usize) -> String {
    let mut lines = String::new();
    let mut credits = 0u64;
    let mut budget = 0u64;
    let mut count = 0;
    for x in &c["items"].as_array().unwrap()[start..] {
        if x["type"] == "synth" {
            continue;
        }
        count += 1;
        budget += allowance(x);
        match s(x, "type") {
            "voice" => {
                lines += &format!(
                    "대사 {} / {} · {}자\n",
                    s(x, "asset_id"),
                    s(x, "version_id"),
                    s(x, "text").chars().count()
                );
            }
            "evaluate" => {
                lines += &format!("분석 {} · {}\n", s(x, "asset_id"), x["versions"]);
            }
            "eleven" => {
                credits += x["job"]["reserve_credits"].as_u64().unwrap();
                lines += &eleven_line(&x["job"]);
            }
            _ => {}
        }
    }
    if lines.is_empty() {
        return lines;
    }
    let mut quote = format!(
        "프로젝트 {} · 묶음 {}\n유료 작업 {count}건\n{lines}",
        s(c, "project_id"),
        s(c, "batch_id")
    );
    if budget > 0 {
        quote += &format!(
            "\nOpenAI 예상 한도 ${:.2} (대사 gpt-realtime-2.1-mini / 분석 gpt-6.3-astra)",
            budget as f64 / 1_000_000.
        );
    }
    if credits > 0 {
        quote += &format!("\nElevenLabs 예약 {credits} credits");
    }
    quote
}

pub fn tick(store: &mut Store) -> Result<bool> {
    process(store, confirm)
}
pub(crate) fn process(
    store: &mut Store,
    confirm: impl FnOnce(&str) -> bool + Copy,
) -> Result<bool> {
    let next: Option<(i64, String)> = store
        .catalog
        .query_row(
            "SELECT rowid,snapshot FROM studio_batches WHERE state='queued' ORDER BY rowid LIMIT 1",
            [],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()?;
    let Some((row, snapshot)) = next else {
        return Ok(false);
    };
    let c: Value = serde_json::from_str(&snapshot).map_err(|_| Error("invalid_batch"))?;
    store.catalog.execute(
        "UPDATE studio_batches SET state='running' WHERE rowid=?1",
        [row],
    )?;
    validate(&c).map_err(Error)?;
    let mut balance = 0u64;
    let mut results = vec![];
    let mut allowed = None;
    for (i, x) in c["items"].as_array().unwrap().iter().enumerate() {
        let paid = x["type"] != "synth";
        if paid && (allowed.is_none() || (allowed == Some(true) && allowance(x) > balance)) {
            let quote = quotation(&c, i);
            balance = c["items"].as_array().unwrap()[i..]
                .iter()
                .map(allowance)
                .sum();
            store.catalog.execute(
                "UPDATE studio_batches SET state='confirming' WHERE rowid=?1",
                [row],
            )?;
            let yes = confirm(&quote);
            store.catalog.execute(
                "UPDATE studio_batches SET state='running',approval=approval||?2 WHERE rowid=?1",
                params![
                    row,
                    format!("{}\n{}", if yes { "approved" } else { "declined" }, quote)
                ],
            )?;
            allowed = Some(yes);
        }
        let result = if paid && allowed == Some(false) {
            Err(Error("approval_required"))
        } else {
            execute_item(store, &c, x, row, i)
        };
        if paid {
            let used = result
                .as_ref()
                .map(|data| debit(x, data))
                .unwrap_or_else(|_| allowance(x));
            balance = balance.saturating_sub(used);
        }
        results.push(match result {
            Ok(data) => json!({"ok":data.get("error").is_none(),"data":data}),
            Err(e) => json!({"ok":false,"error":e.0}),
        });
        store.catalog.execute(
            "UPDATE studio_batches SET results=?2 WHERE rowid=?1",
            params![row, json!(results).to_string()],
        )?;
    }
    let state = if results.iter().all(|v| v["ok"] == true) {
        "completed"
    } else {
        "needs_attention"
    };
    store.catalog.execute(
        "UPDATE studio_batches SET state=?2 WHERE rowid=?1",
        params![row, state],
    )?;
    Ok(true)
}

fn execute_item(store: &mut Store, c: &Value, x: &Value, row: i64, i: usize) -> Result<Value> {
    let project = s(c, "project_id");
    let asset = s(x, "asset_id");
    let version = s(x, "version_id");
    if x["type"] == "eleven" {
        let j = eleven(project, x);
        let result = crate::generation::command(store, &j)?;
        store.catalog.execute(
            "INSERT OR IGNORE INTO studio_eleven VALUES(?1,?2)",
            params![s(&j, "job_id"), j.to_string()],
        )?;
        return Ok(json!({"job_id":j["job_id"],"state":result["state"],"track":"job.get"}));
    }
    let (root, db) = store.project(project)?;
    if x["type"] == "evaluate" {
        #[cfg(windows)]
        {
            let expected = selected(&root, &db, x)?["revision"].as_i64().unwrap();
            let mut files = vec![];
            let mut size = 0u64;
            for v in x["versions"].as_array().unwrap() {
                let info = storage::file_info(&root, &db, asset, v.as_str().unwrap())?;
                size += info["bytes"].as_u64().unwrap();
                if size > 24 * 1024 * 1024 || !matches!(s(&info, "extension"), "wav" | "mp3") {
                    return Err(Error("analysis_requires_wav_mp3_under_24_mib"));
                }
                files.push(info);
            }
            let (choice, reason, usage) = crate::openai::evaluate(&files, s(x, "text"))?;
            for f in &files {
                storage::file_info(&root, &db, asset, s(f, "version_id"))?;
            }
            let selected = select(
                &root,
                &db,
                &json!({"asset_id":asset,"version_id":choice}),
                "ai",
                &reason,
                Some(expected),
            )?;
            return Ok(
                json!({"version_id":selected["version_id"],"reason":reason,"usage":usage,"hashes":files.iter().map(|v|&v["sha256"]).collect::<Vec<_>>() }),
            );
        }
        #[cfg(not(windows))]
        return Err(Error("windows_required"));
    }
    let kind = if x["type"] == "voice" {
        "voice"
    } else if x["preset"] == "loop" {
        "bgm"
    } else {
        "sfx"
    };
    let mut import = json!({"op":"asset.candidate","protocol_version":1,"project_id":project,"asset_id":asset,"version_id":version,"name":x["name"],"kind":kind,"source_note":format!("{} · {} #{}",s(x,"type"),s(c,"batch_id"),i+1)});
    if let Some(p) = x.get("parent_version_id") {
        import["parent_version_id"] = p.clone();
    }
    if db.query_row(
        "SELECT EXISTS(SELECT 1 FROM versions WHERE asset_id=?1 AND id=?2)",
        params![asset, version],
        |r| r.get::<_, bool>(0),
    )? {
        return Err(Error("version_id_conflict"));
    }
    if db.query_row(
        "SELECT EXISTS(SELECT 1 FROM assets WHERE id=?1 AND (name!=?2 OR kind!=?3))",
        params![asset, s(x, "name"), kind],
        |r| r.get::<_, bool>(0),
    )? {
        return Err(Error("asset_id_conflict"));
    }
    if let Some(p) = x.get("parent_version_id") {
        storage::file_info(&root, &db, asset, p.as_str().unwrap())?;
    } else if db.query_row(
        "SELECT EXISTS(SELECT 1 FROM versions WHERE asset_id=?1 AND role='original')",
        [asset],
        |r| r.get::<_, bool>(0),
    )? {
        return Err(Error("candidate_parent_required"));
    }
    if store.catalog.query_row("SELECT EXISTS(SELECT 1 FROM generation_jobs WHERE project_id=?1 AND asset_id=?2 AND version_id=?3 UNION ALL SELECT 1 FROM audio_operations WHERE project_id=?1 AND asset_id=?2 AND version_id=?3 AND kind='audio.edit')",params![project,asset,version],|r|r.get::<_,bool>(0))?{return Err(Error("target_reserved"))}
    let dir = store.root.join("studio");
    storage::directory(&dir)?;
    let file = dir.join(format!("batch-{row}-{i}.wav"));
    storage::no_link(&file)?;
    if file.exists() {
        return Err(Error("studio_output_exists"));
    }
    let (bytes, usage) = if x["type"] == "voice" {
        #[cfg(windows)]
        {
            crate::openai::voice(s(x, "text"))?
        }
        #[cfg(not(windows))]
        return Err(Error("windows_required"));
    } else {
        (crate::synth::render(x), Value::Null)
    };
    let mut o = std::fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&file)?;
    o.write_all(&bytes)?;
    o.sync_all()?;
    drop(o);
    import["source_path"] = json!(file);
    let data = store.execute(&import);
    if data["ok"] != true {
        return Ok(
            json!({"state":"output_ready","asset_id":asset,"version_id":version,"error":data["error"],"usage":usage}),
        );
    }
    Ok(json!({"asset_id":asset,"version_id":version,"sha256":data["data"]["sha256"],"usage":usage}))
}

#[cfg(test)]
mod studio12 {
    use super::*;

    #[test]
    fn interrupted_batch_keeps_finished_outputs_and_only_offers_local_recovery() {
        let db = Connection::open_in_memory().unwrap();
        db.execute_batch(
            "CREATE TABLE projects(id TEXT PRIMARY KEY); INSERT INTO projects VALUES('one');",
        )
        .unwrap();
        init(&db).unwrap();
        let local = json!({"type":"synth","asset_id":"hit","name":"검격","preset":"impact","duration_ms":800,"version_id":"first"});
        let mut other = local.clone();
        other["asset_id"] = json!("second");
        let voice = json!({"type":"voice","asset_id":"hero","name":"hero","version_id":"first","text":"hello"});
        let snapshot = json!({"items":[local,voice,other]});
        let results = json!([{"ok":true,"data":{"asset_id":"hit","version_id":"first"}}]);
        db.execute("INSERT INTO studio_batches(project_id,id,state,snapshot,results) VALUES('one','mix','running',?1,?2)",params![snapshot.to_string(),results.to_string()]).unwrap();
        init(&db).unwrap();
        let list = read(&db, &json!({"op":"studio.list","project_id":"one"})).unwrap();
        assert_eq!(list["items"][0]["count"], 3);
        assert_eq!(list["items"][0]["name"], "검격");
        let row = read(
            &db,
            &json!({"op":"studio.get","project_id":"one","batch_id":"mix"}),
        )
        .unwrap();
        assert_eq!(row["state"], "interrupted");
        assert_eq!(row["results"][0]["recipe"], local);
        assert_eq!(row["retry_local"], json!([other]));
        assert_eq!(row["unconfirmed_paid"], 1);
        assert!(!row.to_string().contains("hello"));
    }
    #[test]
    fn new_synthesis_controls_are_bounded_and_audible_in_pcm() {
        for (preset, key, value, bad) in [
            ("impact", "intensity", json!(45), json!(0)),
            ("click", "decay", json!(150), json!(301)),
            ("wind", "texture", json!(90), json!(-1)),
            ("wind", "seamless", json!(true), json!("yes")),
            ("loop", "timbre", json!("bell"), json!("unknown")),
        ] {
            let mut x = json!({"type":"synth","asset_id":"a","version_id":"one","name":"A","preset":preset,"duration_ms":800});
            let before = crate::synth::render(&x);
            x[key] = value;
            validate(&json!({"items":[x]})).unwrap();
            let wav = crate::synth::render(&x);
            assert_eq!(wav.len(), 44 + 800 * 48);
            assert!(before != wav);
            x[key] = bad;
            assert_eq!(validate(&json!({"items":[x]})), Err("invalid_synth_recipe"));
        }
    }
}
