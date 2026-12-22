//! Physical folders are scoped to the managed Sounds tree. Never move an
//! imported file at its original source_path, even during migration.
use super::*;
use std::collections::HashSet;
const DEFAULTS: [&str; 4] = ["효과음", "배경음악", "캐릭터 음성", "환경음"];
const CLASS: &str =
    "CASE a.kind WHEN 'voice' THEN '캐릭터 음성' WHEN 'bgm' THEN '배경음악' ELSE '효과음' END";

pub(super) fn schema(db: &Connection) -> Result<i64> {
    Ok(db.pragma_query_value(None, "user_version", |r| r.get(0))?)
}

pub(super) fn init(root: &Path, db: &Connection) -> Result<()> {
    db.execute_batch("CREATE TABLE folders(folder TEXT PRIMARY KEY COLLATE NOCASE);
    CREATE TABLE classification(asset TEXT PRIMARY KEY REFERENCES assets(id),folder TEXT REFERENCES folders(folder),tags TEXT NOT NULL);
    CREATE TABLE locations(asset TEXT,version TEXT,path TEXT NOT NULL UNIQUE COLLATE NOCASE,
       PRIMARY KEY(asset,version), FOREIGN KEY(asset,version) REFERENCES versions(asset_id,id));
    PRAGMA user_version=2;")?;
    for folder in DEFAULTS {
        add_folder(root, db, folder)?;
    }
    Ok(())
}

// Validate each component again when reading paths persisted by a previous session.
fn resolve(root: &Path, relative: &str, create: bool) -> Result<PathBuf> {
    if relative.len() > 1024 {
        return Err(Error("invalid_library_path"));
    }
    let mut p = root.join("Sounds");
    let mut parts = relative.split('/').peekable();
    no_link(&p)?;
    if create {
        directory(&p)?
    }
    while let Some(part) = parts.next() {
        let stem = part
            .split('.')
            .next()
            .unwrap_or("")
            .trim_end()
            .to_lowercase();
        if part.is_empty()
            || part.trim() != part
            || part.ends_with('.')
            || part.contains(['\\', ':', '*', '?', '"', '<', '>', '|'])
            || part.chars().any(char::is_control)
            || matches!(
                stem.as_str(),
                "con" | "prn" | "aux" | "nul" | "conin$" | "conout$"
            )
            || ((stem.starts_with("com") || stem.starts_with("lpt"))
                && stem.chars().count() == 4
                && stem.ends_with([
                    '0', '1', '2', '3', '4', '5', '6', '7', '8', '9', '¹', '²', '³',
                ]))
        {
            return Err(Error("invalid_library_path"));
        }
        p.push(part);
        no_link(&p)?;
        if create && parts.peek().is_some() {
            directory(&p)?;
        }
    }
    Ok(p)
}
fn add_folder(root: &Path, db: &Connection, folder: &str) -> Result<()> {
    resolve(root, folder, false)?;
    let mut sub = String::new();
    for part in folder.split('/') {
        if !sub.is_empty() {
            sub.push('/')
        }
        sub.push_str(part);
        if part.len() > 120 || sub.len() > 200 {
            return Err(Error("invalid_library_path"));
        }
        directory(&resolve(root, &sub, true)?)?;
        db.execute("INSERT OR IGNORE INTO folders VALUES(?1)", [&sub])?;
        if !db.query_row(
            "SELECT EXISTS(SELECT 1 FROM folders WHERE folder=?1 COLLATE BINARY)",
            [&sub],
            |r| r.get::<_, bool>(0),
        )? {
            return Err(Error("folder_case_conflict"));
        }
    }
    Ok(())
}
pub(super) fn assets(db: &Connection, c: &Value) -> Result<Value> {
    let mut data=list(db,&format!("SELECT a.id,name,kind,COALESCE(l.folder,{CLASS}) AS parent,coalesce(l.tags,'[]') FROM assets a LEFT JOIN classification l ON l.asset=a.id
    WHERE a.id>?1 AND instr(lower(name),lower(?2))>0 AND (?4='' OR kind=?4) AND (?5='' OR parent=?5 OR instr(parent,?5||'/')=1)
    AND (?6='' OR EXISTS(SELECT 1 FROM json_each(l.tags) WHERE value=?6)) ORDER BY a.id LIMIT ?3"),c,
    &[text(c,"kind"),text(c,"folder"),text(c,"tag")],&["asset_id","name","kind","folder","tags"])?;
    for item in data["items"].as_array_mut().unwrap() {
        item["tags"] =
            serde_json::from_str(text(item, "tags")).map_err(|_| Error("invalid_tags"))?;
    }
    Ok(data)
}

fn folder_for(db: &Connection, a: &str) -> Result<String> {
    db.query_row(&format!("SELECT COALESCE(l.folder,{CLASS}) FROM assets a LEFT JOIN classification l ON a.id=l.asset WHERE a.id=?1"),[a],|r|r.get(0)).optional()?.ok_or(Error("asset_not_found"))
}
fn relative(db: &Connection, a: &str, v: &str, role: &str, ext: &str) -> Result<String> {
    if let Some(path) = db
        .query_row(
            "SELECT path FROM locations WHERE asset=?1 AND version=?2",
            [a, v],
            |r| r.get(0),
        )
        .optional()?
    {
        return Ok(path);
    }
    Ok(format!("{}/{a}/{role}/{v}.{ext}", folder_for(db, a)?))
}

pub(super) fn path(
    db: &Connection,
    root: &Path,
    a: &str,
    v: &str,
    role: &str,
    ext: &str,
    create: bool,
) -> Result<PathBuf> {
    let rel = relative(db, a, v, role, ext)?;
    if create
        && db.query_row(
            "SELECT EXISTS(SELECT 1 FROM locations WHERE path=?1 AND (asset!=?2 OR version!=?3))",
            [&rel, a, v],
            |row| row.get::<_, bool>(0),
        )?
    {
        return Err(Error("library_file_in_use"));
    }
    resolve(root, &rel, create)
}

#[derive(Debug)]
struct Record {
    asset: String,
    version: String,
    role: String,
    ext: String,
    sha: String,
    bytes: u64,
}
impl Record {
    fn valid(&self, p: &Path) -> Result<bool> {
        no_link(p)?;
        if !p.is_file() || p.metadata()?.len() != self.bytes {
            return Ok(false);
        }
        Ok(hash_file(p)?.0 == self.sha)
    }
    fn rel(&self, db: &Connection) -> Result<String> {
        relative(db, &self.asset, &self.version, &self.role, &self.ext)
    }
}
fn records(db: &Connection, asset: &str) -> Result<Vec<Record>> {
    let mut q=db.prepare("SELECT asset_id,id,role,extension,sha256,bytes FROM versions WHERE state='ready' AND (?1='' OR asset_id=?1) ORDER BY asset_id,id")?;
    let rows = q.query_map([asset], |r| {
        Ok(Record {
            asset: r.get(0)?,
            version: r.get(1)?,
            role: r.get(2)?,
            ext: r.get(3)?,
            sha: r.get(4)?,
            bytes: r.get(5)?,
        })
    })?;
    Ok(rows.collect::<rusqlite::Result<Vec<_>>>()?)
}

fn idle(cat: &Connection, db: &Connection, id: &str) -> Result<()> {
    if cat.query_row("SELECT EXISTS(SELECT 1 FROM studio_batches WHERE project_id=?1 AND state IN ('queued','running','confirming')
      UNION ALL SELECT 1 FROM generation_jobs WHERE project_id=?1 AND state IN ('queued','running','output_ready')
      UNION ALL SELECT 1 FROM audio_operations WHERE project_id=?1 AND state IN ('queued','processing','running','output_ready'))",[id],|r|r.get::<_,bool>(0))?
      ||db.query_row("SELECT EXISTS(SELECT 1 FROM versions WHERE state!='ready')",[],|r|r.get::<_,bool>(0))? {
        return Err(Error("project_busy"))
    }
    Ok(())
}
fn checked_copy(source: &Path, destination: &Path) -> Result<()> {
    let mut out = OpenOptions::new()
        .create_new(true)
        .write(true)
        .open(destination)?;
    std::io::copy(&mut File::open(source)?, &mut out)?;
    out.sync_all()?;
    if hash_file(source)? != hash_file(destination)? {
        return Err(Error("backup_mismatch"));
    }
    Ok(())
}
fn backup(cat: &Connection, db: &Connection, root: &Path, files: &[Record]) -> Result<PathBuf> {
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_err(|_| Error("clock_error"))?
        .as_nanos();
    // The catalog can contain records for other projects. Keep it under the
    // application data root rather than publishing it in a project folder.
    let private = Path::new(cat.path().ok_or(Error("invalid_app_root"))?)
        .parent()
        .ok_or(Error("invalid_app_root"))?;
    let dir = private.join(format!("backup-v1-{now}"));
    fs::create_dir(&dir)?;
    for (name, conn) in [("catalog.sqlite3", cat), ("project.sqlite3", db)] {
        let dest = dir.join(name);
        conn.execute(
            "VACUUM INTO ?1",
            [dest.to_str().ok_or(Error("non_unicode_path"))?],
        )?;
        let copy = Connection::open_with_flags(dest, rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY)?;
        let integrity: String = copy.query_row("PRAGMA integrity_check", [], |row| row.get(0))?;
        if integrity != "ok" {
            return Err(Error("backup_mismatch"));
        }
    }
    checked_copy(&root.join("project.json"), &dir.join("project.json"))?;
    for name in ["originals", "candidates", "imports"] {
        directory(&dir.join(name))?
    }
    for f in files {
        let (_, source) = version_paths(db, root, &f.asset, &f.version, &f.role, &f.ext, false)?;
        if !f.valid(&source)? {
            return Err(Error("asset_integrity_mismatch"));
        }
        let (_, target) = version_paths(db, &dir, &f.asset, &f.version, &f.role, &f.ext, true)?;
        checked_copy(&source, &target)?;
    }
    Ok(dir)
}

// The source stays authoritative until the DB switch commits. A committed
// intent allows retry after a crash without replacing an unrelated target.
fn relocate(
    cat: &Connection,
    root: &Path,
    db: &mut Connection,
    c: &Value,
    migrate: bool,
) -> Result<Value> {
    let asset = text(c, "asset_id");
    let folder = text(c, "folder");
    idle(cat, db, text(c, "project_id"))?;
    let files = records(db, asset)?;
    let backup = if migrate {
        Some(backup(cat, db, root, &files)?)
    } else {
        None
    };
    let mut moves = vec![];
    db.execute_batch("CREATE TABLE IF NOT EXISTS library_moves(source TEXT PRIMARY KEY,destination TEXT NOT NULL,sha TEXT NOT NULL,done INTEGER NOT NULL DEFAULT 0)")?;
    for f in &files {
        let (_, src) = version_paths(db, root, &f.asset, &f.version, &f.role, &f.ext, false)?;
        if !f.valid(&src)? {
            return Err(Error("asset_integrity_mismatch"));
        }
        let group = if migrate {
            db.query_row(
                &format!("SELECT {CLASS} FROM assets a WHERE id=?1"),
                [&f.asset],
                |r| r.get::<_, String>(0),
            )?
        } else {
            folder.to_string()
        };
        let dest = format!("{}/{}/{}/{}.{}", group, f.asset, f.role, f.version, f.ext);
        let target = resolve(root, &dest, false)?;
        if !migrate && db.query_row(
            "SELECT EXISTS(SELECT 1 FROM locations WHERE path=?1 AND (asset!=?2 OR version!=?3))",
            [&dest,&f.asset,&f.version], |row|row.get::<_,bool>(0)
        )? {
            return Err(Error("library_file_in_use"));
        }
        if src == target {
            continue;
        }
        let old = src
            .strip_prefix(root)
            .map_err(|_| Error("invalid_library_path"))?
            .to_string_lossy()
            .replace('\\', "/");
        let resume:bool=db.query_row("SELECT EXISTS(SELECT 1 FROM library_moves WHERE source=?1 AND destination=?2 AND sha=?3 AND done=0)",params![old,dest,f.sha],|r|r.get(0))?;
        if target.try_exists()? && !(resume && f.valid(&target)?) {
            return Err(Error("library_target_exists"));
        }
        moves.push((old, dest, src, target, f));
    }
    let tx = db.transaction()?;
    for (old, dest, _, _, f) in &moves {
        tx.execute(
            "INSERT OR REPLACE INTO library_moves VALUES(?1,?2,?3,0)",
            params![old, dest, f.sha],
        )?;
    }
    tx.commit()?;
    let tx = db.transaction()?;
    if migrate {
        init(root, &tx)?
    } else {
        add_folder(root, &tx, folder)?;
        tx.execute("INSERT INTO classification VALUES(?1,?2,?3) ON CONFLICT(asset) DO UPDATE SET folder=excluded.folder,tags=excluded.tags",params![asset,folder,c["tags"].to_string()])?;
        tx.execute("DELETE FROM locations WHERE asset=?1", [asset])?;
    }
    for (old, dest, src, target, f) in &moves {
        check_source(root, old)?;
        resolve(root, dest, true)?;
        if !target.try_exists()? {
            fs::hard_link(src, target).map_err(|_| Error("atomic_publish_failed"))?;
        }
        if !f.valid(target)? {
            return Err(Error("asset_integrity_mismatch"));
        }
        tx.execute("UPDATE library_moves SET done=1 WHERE source=?1", [old])?;
    }
    event(&tx, text(c, "op"), asset)?;
    tx.commit()?;
    // Only remove the old managed link if both paths still contain the expected bytes.
    let mut retained = 0;
    for (old, dest, src, target, f) in &moves {
        if check_source(root, old).is_ok()
            && resolve(root, dest, false).is_ok()
            && f.valid(src).unwrap_or(false)
            && f.valid(target).unwrap_or(false)
            && fs::remove_file(src).is_ok()
        {
            db.execute("DELETE FROM library_moves WHERE source=?1", [old])?;
        } else {
            retained += 1
        }
    }
    Ok(if migrate {
        json!({"backup":backup,"retained":retained})
    } else {
        json!({"asset_id":asset,"folder":folder,"tags":c["tags"],"retained":retained})
    })
}

fn check_source(root: &Path, relative: &str) -> Result<()> {
    let mut p = root.to_path_buf();
    for part in relative.split('/') {
        p.push(part);
        no_link(&p)?;
    }
    Ok(())
}

fn discover(
    base: &Path,
    p: &Path,
    known: &HashSet<String>,
    output: &mut Vec<String>,
) -> Result<()> {
    no_link(p)?;
    if !p.try_exists()? || p.as_os_str().len().saturating_sub(base.as_os_str().len()) > 1025 {
        return Ok(());
    }
    for e in fs::read_dir(p)? {
        let entry = e?;
        let file = entry.path();
        let m = fs::symlink_metadata(&file)?;
        if linked(&m) {
            continue;
        }
        if m.is_dir() {
            discover(base, &file, known, output)?
        } else if m.is_file() {
            let Some(name) = file.strip_prefix(base).ok().and_then(Path::to_str) else {
                continue;
            };
            let rel = name.replace('\\', "/");
            if rel.len() <= 1024 && !known.contains(&rel.to_lowercase()) {
                output.push(rel)
            }
        }
    }
    Ok(())
}
fn scan(db: &Connection, root: &Path, c: &Value) -> Result<Value> {
    let files = records(db, "")?;
    let mut known = HashSet::new();
    for f in &files {
        known.insert(f.rel(db)?.to_lowercase());
    }
    let mut matches = None;
    let mut items = vec![];
    let mut next = None;
    let limit = c["limit"].as_u64().unwrap_or(10) as usize;
    for f in &files {
        let cursor = format!("{}:{}", f.asset, f.version);
        let after = text(c, "after").split_once(':').unwrap_or(("", ""));
        if (f.asset.as_str(), f.version.as_str()) <= after {
            continue;
        }
        let expected = f.rel(db)?;
        let p = resolve(root, &expected, false)?;
        if f.valid(&p)? {
            continue;
        }
        if matches.is_none() {
            let base = root.join("Sounds");
            let mut all = Vec::new();
            discover(&base, &base, &known, &mut all)?;
            all.sort();
            matches = Some(all);
        }
        let mut paths = vec![];
        for rel in matches.as_ref().unwrap() {
            if !rel.to_lowercase().ends_with(&format!(".{}", f.ext)) {
                continue;
            }
            if let Ok(candidate) = resolve(root, rel, false) {
                if f.valid(&candidate)? {
                    paths.push(rel);
                    if paths.len() == 16 {
                        break;
                    }
                }
            }
        }
        items.push(json!({"asset_id":f.asset,"version_id":f.version,"path":expected,"reason":if p.try_exists()?{"changed"}else{"missing"},"matches":paths}));
        if items.len() == limit || serde_json::to_vec(&items).unwrap().len() > 30000 {
            next = Some(cursor);
            break;
        }
    }
    Ok(json!({"items":items,"next":next,"next_after":next}))
}

#[cfg(windows)]
fn confirm(prompt: &str) -> bool {
    use windows_sys::Win32::UI::WindowsAndMessaging::*;
    let wide = |s: &str| s.encode_utf16().chain(Some(0)).collect::<Vec<_>>();
    unsafe {
        MessageBoxW(
            std::ptr::null_mut(),
            wide(prompt).as_ptr(),
            wide("DK AI GameSound GenManager · 라이브러리").as_ptr(),
            MB_YESNO | MB_ICONWARNING | MB_DEFBUTTON2 | MB_SETFOREGROUND,
        ) == IDYES
    }
}
#[cfg(not(windows))]
fn confirm(_: &str) -> bool {
    false
}

fn relink(root: &Path, db: &Connection, c: &Value, approve: fn(&str) -> bool) -> Result<Value> {
    let a = text(c, "asset_id");
    let v = text(c, "version_id");
    let dest = text(c, "path");
    let f = records(db, a)?
        .into_iter()
        .find(|r| r.version == v)
        .ok_or(Error("version_not_found"))?;
    let old = f.rel(db)?;
    if old == dest {
        return file_info(root, db, a, v);
    }
    if !dest.to_lowercase().ends_with(&format!(".{}", f.ext))
        || !f.valid(&resolve(root, dest, false)?)?
        || f.valid(&resolve(root, &old, false)?)?
    {
        return Err(Error("library_match_invalid"));
    }
    for other in records(db, "")? {
        if other.rel(db)?.to_lowercase() == dest.to_lowercase() {
            return Err(Error("library_file_in_use"));
        }
    }
    if !approve(&format!("프로젝트 {} · {a} / {v}\n\n기존 위치  {old}\n발견 위치  {dest}\n\n내용이 일치하는 이 파일에 다시 연결할까요?",text(c,"project_id"))){return Err(Error("library_confirmation_required"))}
    // The file may have been restored while the native dialog was open.
    if f.valid(&resolve(root, &old, false)?)? {
        return Err(Error("library_match_invalid"));
    }
    let tx = db.unchecked_transaction()?;
    let info = apply_match(&tx, root, &f, dest)?;
    tx.commit()?;
    Ok(info)
}

fn apply_match(tx: &Connection, root: &Path, f: &Record, dest: &str) -> Result<Value> {
    let (a, v) = (f.asset.as_str(), f.version.as_str());
    tx.execute("INSERT INTO locations VALUES(?1,?2,?3) ON CONFLICT(asset,version) DO UPDATE SET path=excluded.path",params![a,v,dest])?;
    // A whole asset may have been moved in Explorer. Once all versions
    // agree on the same canonical folder, future versions should follow.
    let suffix = format!("/{a}/{role}/{v}.{ext}", role = f.role, ext = f.ext);
    if let Some(group) = dest
        .strip_suffix(&suffix)
        .filter(|g| g.len() <= 200 && g.split('/').all(|part| part.len() <= 120))
    {
        let mut complete = true;
        for other in records(&tx, a)? {
            let wanted = format!("{group}/{a}/{}/{}.{}", other.role, other.version, other.ext);
            if other.rel(&tx)? != wanted || !other.valid(&resolve(root, &wanted, false)?)? {
                complete = false;
                break;
            }
        }
        if complete {
            add_folder(root, &tx, group)?;
            tx.execute("INSERT INTO classification VALUES(?1,?2,'[]') ON CONFLICT(asset) DO UPDATE SET folder=excluded.folder",[a,group])?;
            tx.execute("DELETE FROM locations WHERE asset=?1", [a])?;
        }
    }
    let info = file_info(root, &tx, a, v)?;
    event(tx, "library.relink", a)?;
    Ok(info)
}

// Batch confirmation is only offered for missing files with a one-to-one match.
// Rescan inside the engine so a client cannot supply a pre-approved mapping.
fn relink_group(
    root: &Path,
    db: &Connection,
    id: &str,
    approve: fn(&str) -> bool,
) -> Result<Value> {
    let mut issues = Vec::new();
    let mut after = Value::Null;
    loop {
        let page = scan(db, root, &json!({"after":after}))?;
        issues.extend(page["items"].as_array().unwrap().iter().cloned());
        after = page["next_after"].clone();
        if after.is_null() {
            break;
        }
    }
    let mut used = HashSet::new();
    let mut ambiguous = HashSet::new();
    for issue in &issues {
        for path in issue["matches"].as_array().unwrap() {
            let key = path.as_str().unwrap().to_lowercase();
            if !used.insert(key.clone()) {
                ambiguous.insert(key);
            }
        }
    }
    issues.retain(|item| {
        item["reason"] == "missing"
            && item["matches"].as_array().unwrap().len() == 1
            && !ambiguous.contains(&item["matches"][0].as_str().unwrap().to_lowercase())
    });
    if issues.is_empty() {
        return Err(Error("library_match_invalid"));
    }
    let summary = issues
        .iter()
        .take(5)
        .map(|i| {
            format!(
                "{} → {}",
                text(i, "path"),
                i["matches"][0].as_str().unwrap()
            )
        })
        .collect::<Vec<_>>()
        .join("\n");
    let prompt=format!("프로젝트 {id} · {}개 다시 연결\n\n{}\n\n파일 내용과 경로 후보가 일대일로 일치하는 모든 항목을 연결할까요? 목록은 최대 5개까지 표시됩니다. 파일은 옮기지 않습니다.",issues.len(),summary);
    if !approve(&prompt) {
        return Err(Error("library_confirmation_required"));
    }
    let tx = db.unchecked_transaction()?;
    let files = records(&tx, "")?;
    for issue in &issues {
        let f = files
            .iter()
            .find(|f| f.asset == issue["asset_id"] && f.version == issue["version_id"])
            .ok_or(Error("version_not_found"))?;
        let dest = issue["matches"][0].as_str().unwrap();
        if resolve(root, text(issue, "path"), false)?.try_exists()?
            || !f.valid(&resolve(root, dest, false)?)?
        {
            return Err(Error("library_match_invalid"));
        }
        apply_match(&tx, root, f, dest)?;
    }
    tx.commit()?;
    Ok(json!({"relinked":issues.len()}))
}

pub(super) fn command(
    cat: &Connection,
    root: &Path,
    db: &mut Connection,
    c: &Value,
) -> Result<Value> {
    let id = text(c, "project_id");
    let legacy = schema(db)? == 1;
    match text(c, "op") {
        "library.status" => {
            let count = db.query_row("SELECT count(*) FROM assets", [], |r| r.get::<_, i64>(0))?;
            let folders = if legacy {
                vec![]
            } else {
                db.prepare("SELECT folder FROM folders ORDER BY folder")?
                    .query_map([], |r| r.get::<_, String>(0))?
                    .collect::<rusqlite::Result<Vec<_>>>()?
            };
            Ok(json!({"legacy":legacy,"count":count,"root":root,"folders":folders}))
        }
        "library.migrate" if !legacy => Ok(json!({"legacy":false,"reused":true})),
        "library.migrate" => {
            if !confirm(&format!("프로젝트 {id}\n{}\n\n앱 데이터 폴더에 프로젝트 DB, 카탈로그와 등록 음원을 백업한 다음 전체 음원을 새 Sounds 폴더로 옮깁니다. 기존 파일 경로가 변경되며 구버전 사용 시 백업 복원이 필요합니다. 진행할까요?",root.display())){return Err(Error("library_confirmation_required"))}
            relocate(cat, root, db, c, true)
        }
        _ if legacy => Err(Error("library_migration_required")),
        "library.folder" => {
            let tx = db.transaction()?;
            add_folder(root, &tx, text(c, "folder"))?;
            tx.commit()?;
            Ok(json!({"folder":c["folder"]}))
        }
        "library.set" => {
            let a = text(c, "asset_id");
            if folder_for(db, a)? == text(c, "folder") {
                db.execute("INSERT INTO classification VALUES(?1,?2,?3) ON CONFLICT(asset) DO UPDATE SET tags=excluded.tags",params![a,text(c,"folder"),c["tags"].to_string()])?;
                Ok(json!({"asset_id":a,"folder":c["folder"],"tags":c["tags"]}))
            } else {
                relocate(cat, root, db, c, false)
            }
        }
        "library.scan" => scan(db, root, c),
        "library.relink_group" => {
            idle(cat, db, id)?;
            relink_group(root, db, id, confirm)
        }
        "library.relink" => {
            idle(cat, db, id)?;
            relink(root, db, c, confirm)
        }
        _ => Err(Error("unsupported_operation")),
    }
}

#[cfg(test)]
mod tests;
