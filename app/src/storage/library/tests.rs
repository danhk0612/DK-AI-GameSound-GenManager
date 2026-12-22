use super::*;

struct Sandbox(PathBuf);
impl Drop for Sandbox {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

fn setup(legacy: bool) -> (Sandbox, Store, PathBuf) {
    let dir = std::env::temp_dir().join(format!(
        "dk 분류 {}-{}",
        std::process::id(),
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos()
    ));
    fs::create_dir(&dir).unwrap();
    let mut store = Store::open(&dir.join("settings")).unwrap();
    assert_eq!(store.execute(&json!({"protocol_version":1,"op":"project.create","project_id":"p","name":"게임","workspace":dir}))["ok"],true);
    let (root, db) = store.project("p").unwrap();
    if legacy {
        db.execute_batch("DROP TABLE locations; DROP TABLE classification; DROP TABLE folders; PRAGMA user_version=1;").unwrap();
    }
    drop(db);
    fs::write(dir.join("source.wav"), b"immutable").unwrap();
    let mut c = json!({"protocol_version":1,"op":"asset.import","project_id":"p","asset_id":"sword","version_id":"a","kind":"sfx","name":"검격","source_path":dir.join("source.wav"),"source_note":"test"});
    assert_eq!(store.execute(&c)["ok"], true);
    c["parent_version_id"] = json!("a");
    c["version_id"] = json!("b");
    assert_eq!(store.execute(&c)["ok"], true);
    assert_eq!(store.execute(&json!({"protocol_version":1,"project_id":"p","op":"asset.selected.set","asset_id":"sword","version_id":"b"}))["ok"],true);
    (Sandbox(dir), store, root)
}

#[test]
fn moved_search_selected_and_relink() {
    let (tmp, mut store, root) = setup(false);
    let mut req = json!({"protocol_version":1,"project_id":"p","op":"library.set","asset_id":"sword","folder":"효과음/전투","tags":["금속","검"]});
    let result = store.execute(&req);
    assert_eq!(result["ok"], true, "{result}");
    let data=store.execute(&json!({"op":"asset.list","project_id":"p","protocol_version":1,"tag":"금속","folder":"효과음"}));
    assert_eq!(data["data"]["items"][0]["tags"], req["tags"], "{data}");
    let get =
        json!({"protocol_version":1,"project_id":"p","op":"asset.selected.get","asset_id":"sword"});
    let selected = store.execute(&get);
    let original = PathBuf::from(selected["data"]["path"].as_str().unwrap());
    assert!(original.ends_with("Sounds/효과음/전투/sword/candidate/b.wav"));
    fs::rename(&original, root.join("Sounds/이동.wav")).unwrap();
    fs::write(root.join("Sounds/같은 이름.wav"), b"different").unwrap();
    let scan = store.execute(&json!({"op":"library.scan","protocol_version":1,"project_id":"p"}));
    assert_eq!(
        scan["data"]["items"][0]["matches"],
        json!(["이동.wav"]),
        "{scan}"
    );
    let (_, db) = store.project("p").unwrap();
    let reconnect = json!({"project_id":"p","asset_id":"sword","version_id":"b","path":"이동.wav"});
    assert!(relink(&root, &db, &reconnect, |_| false).is_err());
    relink(&root, &db, &reconnect, |_| true).unwrap();
    let selected = store.execute(&get);
    assert_eq!(selected["data"]["version_id"], "b");
    assert_eq!(
        selected["data"]["path"],
        json!(root.join("Sounds/이동.wav"))
    );
    req["folder"] = json!("../unsafe");
    assert_eq!(store.execute(&req)["error"]["code"], "invalid_library_path");
    assert_eq!(fs::read(tmp.0.join("source.wav")).unwrap(), b"immutable");
}

#[test]
fn backup_restores_v1_and_layout_switch_is_repeatable() {
    let (_tmp, mut store, root) = setup(true);
    let (_, mut db) = store.project("p").unwrap();
    let migrate = json!({"op":"library.migrate","protocol_version":1,"project_id":"p"});
    assert_eq!(
        store.execute(&json!({"op":"library.status","protocol_version":1,"project_id":"p"}))
            ["data"]["legacy"],
        true
    );
    let dest = root.join("Sounds/효과음/sword/original/a.wav");
    fs::create_dir_all(dest.parent().unwrap()).unwrap();
    fs::write(&dest, b"unrelated").unwrap();
    let err = relocate(&store.catalog, &root, &mut db, &migrate, true).unwrap_err();
    assert_eq!(err.0, "library_target_exists");
    assert_eq!(fs::read(&dest).unwrap(), b"unrelated");
    assert_eq!(schema(&db).unwrap(), 1);
    fs::remove_file(&dest).unwrap();
    // Model interruption immediately after publication, before DB switch.
    let old = "originals/sword/a/source.wav";
    let sha = hash_file(&root.join(old)).unwrap().0;
    db.execute(
        "INSERT INTO library_moves VALUES(?1,'효과음/sword/original/a.wav',?2,0)",
        params![old, sha],
    )
    .unwrap();
    fs::hard_link(root.join(old), &dest).unwrap();
    let res = relocate(&store.catalog, &root, &mut db, &migrate, true).unwrap();
    assert_eq!(res["retained"], 0);
    let backup = PathBuf::from(res["backup"].as_str().unwrap());
    let old_db = database(&backup.join("project.sqlite3"), SCHEMA, false, 1).unwrap();
    assert!(backup.join("catalog.sqlite3").exists());
    assert_eq!(
        file_info(&backup, &old_db, "sword", "b").unwrap()["sha256"],
        sha
    );
    assert_eq!(file_info(&root, &db, "sword", "b").unwrap()["sha256"], sha);
    assert_eq!(schema(&db).unwrap(), 2);
    assert!(database(&root.join("project.sqlite3"), SCHEMA, false, 1).is_err());
    assert_eq!(store.execute(&migrate)["data"]["reused"], true);
    assert!(!root.join(old).exists());
}

#[test]
fn verified_folder_relink_preserves_tags_and_future_import_path() {
    let (tmp, mut store, root) = setup(false);
    let tagged = json!({"protocol_version":1,"project_id":"p","op":"library.set","asset_id":"sword","folder":"효과음","tags":["무기"]});
    assert_eq!(store.execute(&tagged)["ok"], true);
    let (_, db) = store.project("p").unwrap();
    fs::rename(
        root.join("Sounds/효과음/sword"),
        root.join("Sounds/환경음/sword"),
    )
    .unwrap();
    let page = scan(&db, &root, &json!({"limit":1})).unwrap();
    assert_eq!(page["items"][0]["matches"].as_array().unwrap().len(), 2);
    for (id, name) in [("a", "original/a.wav"), ("b", "candidate/b.wav")] {
        let c = json!({"asset_id":"sword","version_id":id,"path":format!("환경음/sword/{name}")});
        relink(&root, &db, &c, |_| true).unwrap();
    }
    drop(db);
    drop(store);
    let mut store = Store::open(&tmp.0.join("settings")).unwrap();
    let moved=store.execute(&json!({"protocol_version":1,"project_id":"p","op":"asset.list","folder":"환경음","tag":"무기"}));
    assert_eq!(moved["data"]["items"][0]["asset_id"], "sword");
    let candidate=store.execute(&json!({"protocol_version":1,"op":"asset.import","project_id":"p","asset_id":"sword","parent_version_id":"b","version_id":"c","kind":"sfx","name":"검격","source_path":tmp.0.join("source.wav"),"source_note":"test"}));
    assert_eq!(
        candidate["data"]["path"],
        json!(root.join("Sounds/환경음/sword/candidate/c.wav"))
    );
}

#[test]
fn tag_filter_pages_once_per_asset_and_rejects_bad_paths() {
    let (tmp, mut store, _) = setup(false);
    for i in 0..11 {
        let a = format!("s{i}");
        let c = json!({"protocol_version":1,"op":"asset.import","project_id":"p","asset_id":a,"version_id":"a","kind":"sfx","name":"검격","source_path":tmp.0.join("source.wav"),"source_note":"test"});
        assert_eq!(store.execute(&c)["ok"], true);
        assert_eq!(store.execute(&json!({"protocol_version":1,"project_id":"p","op":"library.set","asset_id":a,"folder":"효과음","tags":["금속","공격"]}))["ok"],true);
    }
    let mut find = json!({"protocol_version":1,"project_id":"p","op":"asset.list","tag":"금속"});
    let first = store.execute(&find);
    assert_eq!(first["data"]["items"].as_array().unwrap().len(), 10);
    find["after"] = first["data"]["next_after"].clone();
    let second = store.execute(&find);
    assert_eq!(second["data"]["items"].as_array().unwrap().len(), 1);
    for folder in ["A/../B", "/A", "C:/tmp", "A/COM2.txt", "A/name."] {
        let c =
            json!({"protocol_version":1,"op":"library.folder","project_id":"p","folder":folder});
        assert_eq!(store.execute(&c)["error"]["code"], "invalid_library_path");
    }
}

#[test]
fn bulk_requires_confirmation_and_excludes_ambiguous_files() {
    let (tmp, mut store, root) = setup(false);
    let c = json!({"protocol_version":1,"op":"asset.import","project_id":"p","asset_id":"bell","version_id":"first","name":"종","kind":"sfx","source_path":tmp.0.join("bell.wav"),"source_note":"test"});
    fs::write(tmp.0.join("bell.wav"), b"unique").unwrap();
    assert_eq!(store.execute(&c)["ok"], true);
    let (_, db) = store.project("p").unwrap();
    fs::rename(root.join("Sounds/효과음"), root.join("Sounds/옮긴 폴더")).unwrap();
    assert!(relink_group(&root, &db, "p", |_| false).is_err());
    assert_eq!(
        scan(&db, &root, &json!({})).unwrap()["items"]
            .as_array()
            .unwrap()
            .len(),
        3
    );
    assert_eq!(
        relink_group(&root, &db, "p", |_| true).unwrap()["relinked"],
        1
    );
    assert_eq!(
        scan(&db, &root, &json!({})).unwrap()["items"]
            .as_array()
            .unwrap()
            .len(),
        2
    );
    assert_eq!(folder_for(&db, "bell").unwrap(), "옮긴 폴더");
}
