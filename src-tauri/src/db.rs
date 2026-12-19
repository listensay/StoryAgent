use rusqlite::{Connection, OptionalExtension, Transaction, params};
use serde_json::{Map, Value, json};

const SCHEMA_SQL: &str = include_str!("schema.sql");

fn s_val<'a>(obj: &'a Map<String, Value>, key: &str) -> &'a str {
    obj.get(key).and_then(Value::as_str).unwrap_or("")
}

fn s_opt<'a>(obj: &'a Map<String, Value>, key: &str) -> Option<&'a str> {
    obj.get(key).and_then(Value::as_str)
}

fn i_val(obj: &Map<String, Value>, key: &str, default: i64) -> i64 {
    obj.get(key)
        .and_then(|v| v.as_i64().or_else(|| v.as_f64().map(|n| n as i64)))
        .unwrap_or(default)
}

fn i_opt(obj: &Map<String, Value>, key: &str) -> Option<i64> {
    obj.get(key)
        .and_then(|v| v.as_i64().or_else(|| v.as_f64().map(|n| n as i64)))
}

fn f_val(obj: &Map<String, Value>, key: &str, default: f64) -> f64 {
    obj.get(key).and_then(Value::as_f64).unwrap_or(default)
}

fn f_opt(obj: &Map<String, Value>, key: &str) -> Option<f64> {
    obj.get(key).and_then(Value::as_f64)
}

fn b_val(obj: &Map<String, Value>, key: &str, default: bool) -> i64 {
    if obj.get(key).and_then(Value::as_bool).unwrap_or(default) {
        1
    } else {
        0
    }
}

fn b_opt(obj: &Map<String, Value>, key: &str) -> Option<i64> {
    obj.get(key)
        .and_then(Value::as_bool)
        .map(|v| if v { 1 } else { 0 })
}

fn arr<'a>(obj: &'a Map<String, Value>, key: &str) -> &'a [Value] {
    obj.get(key)
        .and_then(Value::as_array)
        .map(Vec::as_slice)
        .unwrap_or(&[])
}

fn sub_obj<'a>(obj: &'a Map<String, Value>, key: &str) -> Option<&'a Map<String, Value>> {
    obj.get(key).and_then(Value::as_object)
}

fn err<E: std::fmt::Display>(e: E) -> String {
    e.to_string()
}

pub fn init_schema(db: &mut Connection) -> Result<(), String> {
    db.execute_batch("PRAGMA foreign_keys = ON;")
        .map_err(err)?;
    db.execute_batch(SCHEMA_SQL).map_err(err)?;
    migrate_legacy_workspace(db)?;
    Ok(())
}

fn table_exists(db: &Connection, name: &str) -> Result<bool, String> {
    db.query_row(
        "SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type='table' AND name=?1)",
        params![name],
        |row| row.get(0),
    )
    .map_err(err)
}

fn migrate_legacy_workspace(db: &mut Connection) -> Result<(), String> {
    if !table_exists(db, "workspace")? {
        return Ok(());
    }
    let has_settings: bool = db
        .query_row(
            "SELECT EXISTS(SELECT 1 FROM app_settings WHERE id=1)",
            [],
            |row| row.get(0),
        )
        .map_err(err)?;
    let legacy_raw: Option<String> = db
        .query_row("SELECT data FROM workspace WHERE id=1", [], |row| row.get(0))
        .optional()
        .map_err(err)?;

    let tx = db.transaction().map_err(err)?;
    if !has_settings
        && let Some(raw) = legacy_raw
        && let Ok(value) = serde_json::from_str::<Value>(&raw)
    {
        write_workspace_tx(&tx, &value)?;
    }
    tx.execute("DROP TABLE IF EXISTS workspace", [])
        .map_err(err)?;
    tx.commit().map_err(err)?;
    Ok(())
}

pub fn save_workspace(db: &mut Connection, value: &Value) -> Result<(), String> {
    let tx = db.transaction().map_err(err)?;
    write_workspace_tx(&tx, value)?;
    tx.execute("DROP TABLE IF EXISTS workspace", [])
        .map_err(err)?;
    tx.commit().map_err(err)?;
    Ok(())
}

fn clear_business_tables(tx: &Transaction<'_>) -> Result<(), String> {
    for table in [
        "app_settings",
        "book_search_history",
        "providers",
        "image_providers",
        "article_rules",
        "skills",
        "styles",
        "book_references",
        "projects",
        "creation_drafts",
        "jobs",
    ] {
        tx.execute(&format!("DELETE FROM {table}"), [])
            .map_err(err)?;
    }
    Ok(())
}

fn insert_article_rule(
    tx: &Transaction<'_>,
    sort_order: i64,
    rule: &Map<String, Value>,
) -> Result<(), String> {
    let search = sub_obj(rule, "search");
    tx.execute(
        "INSERT INTO article_rules (
            id, sort_order, name, site_url, encoding,
            catalog_title_selector, chapter_link_selector, chapter_title_selector,
            content_selector, exclude_selector, catalog_link_selector,
            has_search, search_url, search_method, search_body, search_encoding,
            search_result_selector, search_title_selector, search_link_selector,
            search_author_selector, search_intro_selector, search_next_selector, search_empty_selector
        ) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15,?16,?17,?18,?19,?20,?21,?22,?23)",
        params![
            s_val(rule, "id"),
            sort_order,
            s_val(rule, "name"),
            s_val(rule, "siteUrl"),
            s_val(rule, "encoding"),
            s_val(rule, "catalogTitleSelector"),
            s_val(rule, "chapterLinkSelector"),
            s_val(rule, "chapterTitleSelector"),
            s_val(rule, "contentSelector"),
            s_val(rule, "excludeSelector"),
            s_val(rule, "catalogLinkSelector"),
            if search.is_some() { 1 } else { 0 },
            search.map(|s| s_val(s, "url")),
            search.map(|s| s_val(s, "method")),
            search.map(|s| s_val(s, "body")),
            search.map(|s| s_val(s, "encoding")),
            search.map(|s| s_val(s, "resultSelector")),
            search.map(|s| s_val(s, "titleSelector")),
            search.map(|s| s_val(s, "linkSelector")),
            search.map(|s| s_val(s, "authorSelector")),
            search.map(|s| s_val(s, "introSelector")),
            search.map(|s| s_val(s, "nextSelector")),
            search.map(|s| s_val(s, "emptySelector")),
        ],
    )
    .map_err(err)?;
    Ok(())
}

fn insert_job_article_rule(
    tx: &Transaction<'_>,
    job_uid: i64,
    role: &str,
    rule: &Map<String, Value>,
) -> Result<(), String> {
    let search = sub_obj(rule, "search");
    tx.execute(
        "INSERT INTO job_article_rules (
            job_uid, role, id, name, site_url, encoding,
            catalog_title_selector, chapter_link_selector, chapter_title_selector,
            content_selector, exclude_selector, catalog_link_selector,
            has_search, search_url, search_method, search_body, search_encoding,
            search_result_selector, search_title_selector, search_link_selector,
            search_author_selector, search_intro_selector, search_next_selector, search_empty_selector
        ) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15,?16,?17,?18,?19,?20,?21,?22,?23,?24)",
        params![
            job_uid,
            role,
            s_val(rule, "id"),
            s_val(rule, "name"),
            s_val(rule, "siteUrl"),
            s_val(rule, "encoding"),
            s_val(rule, "catalogTitleSelector"),
            s_val(rule, "chapterLinkSelector"),
            s_val(rule, "chapterTitleSelector"),
            s_val(rule, "contentSelector"),
            s_val(rule, "excludeSelector"),
            s_val(rule, "catalogLinkSelector"),
            if search.is_some() { 1 } else { 0 },
            search.map(|s| s_val(s, "url")),
            search.map(|s| s_val(s, "method")),
            search.map(|s| s_val(s, "body")),
            search.map(|s| s_val(s, "encoding")),
            search.map(|s| s_val(s, "resultSelector")),
            search.map(|s| s_val(s, "titleSelector")),
            search.map(|s| s_val(s, "linkSelector")),
            search.map(|s| s_val(s, "authorSelector")),
            search.map(|s| s_val(s, "introSelector")),
            search.map(|s| s_val(s, "nextSelector")),
            search.map(|s| s_val(s, "emptySelector")),
        ],
    )
    .map_err(err)?;
    Ok(())
}

fn write_skill_pin(
    tx: &Transaction<'_>,
    table: &str,
    tasks_table: &str,
    files_table: &str,
    owner_col: &str,
    owner_id: rusqlite::types::Value,
    sort_order: i64,
    pin: &Map<String, Value>,
) -> Result<(), String> {
    let sql = format!(
        "INSERT INTO {table} ({owner_col}, sort_order, id, name, description, resource_mode, origin_reference_id, extraction_job_id, source, version, enabled, builtin)
         VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12)"
    );
    tx.execute(
        &sql,
        params![
            owner_id,
            sort_order,
            s_val(pin, "id"),
            s_val(pin, "name"),
            s_val(pin, "description"),
            s_opt(pin, "resourceMode"),
            s_opt(pin, "originReferenceId"),
            s_opt(pin, "extractionJobId"),
            s_val(pin, "source"),
            s_val(pin, "version"),
            b_val(pin, "enabled", true),
            b_val(pin, "builtin", false),
        ],
    )
    .map_err(err)?;
    let pin_uid = tx.last_insert_rowid();
    for (idx, task) in arr(pin, "tasks").iter().enumerate() {
        tx.execute(
            &format!("INSERT INTO {tasks_table} (pin_uid, sort_order, task) VALUES (?1,?2,?3)"),
            params![pin_uid, idx as i64, task.as_str().unwrap_or("")],
        )
        .map_err(err)?;
    }
    for (idx, file) in arr(pin, "files").iter().enumerate() {
        if let Some(f) = file.as_object() {
            tx.execute(
                &format!("INSERT INTO {files_table} (pin_uid, sort_order, path, content) VALUES (?1,?2,?3,?4)"),
                params![pin_uid, idx as i64, s_val(f, "path"), s_val(f, "content")],
            )
            .map_err(err)?;
        }
    }
    Ok(())
}

fn write_chapter(
    tx: &Transaction<'_>,
    project_id: &str,
    sort_order: i64,
    chapter: &Map<String, Value>,
    deleted: Option<(i64, Option<&str>, Option<&str>, &str)>,
) -> Result<i64, String> {
    let ed = sub_obj(chapter, "editorPosition");
    tx.execute(
        "INSERT INTO chapters (
            id, project_id, sort_order, is_deleted, deleted_index, deleted_next_id, deleted_prev_id, deleted_at,
            title, plan, content, summary, memory_hash, style_id,
            editor_start, editor_end, editor_scroll_top, updated_at
        ) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15,?16,?17,?18)",
        params![
            s_val(chapter, "id"),
            project_id,
            sort_order,
            if deleted.is_some() { 1 } else { 0 },
            deleted.map(|d| d.0),
            deleted.and_then(|d| d.1),
            deleted.and_then(|d| d.2),
            deleted.map(|d| d.3),
            s_val(chapter, "title"),
            s_val(chapter, "plan"),
            s_val(chapter, "content"),
            s_val(chapter, "summary"),
            s_opt(chapter, "memoryHash"),
            s_val(chapter, "styleId"),
            ed.and_then(|e| i_opt(e, "start")),
            ed.and_then(|e| i_opt(e, "end")),
            ed.and_then(|e| f_opt(e, "scrollTop")),
            s_val(chapter, "updatedAt"),
        ],
    )
    .map_err(err)?;
    let ch_uid = tx.last_insert_rowid();
    for (idx, ver) in arr(chapter, "versions").iter().enumerate() {
        if let Some(v) = ver.as_object() {
            tx.execute(
                "INSERT INTO chapter_versions (chapter_uid, sort_order, id, content, created_at, label) VALUES (?1,?2,?3,?4,?5,?6)",
                params![ch_uid, idx as i64, s_val(v, "id"), s_val(v, "content"), s_val(v, "createdAt"), s_val(v, "label")],
            )
            .map_err(err)?;
        }
    }
    for (idx, mat) in arr(chapter, "materialIds").iter().enumerate() {
        tx.execute(
            "INSERT INTO chapter_materials (chapter_uid, sort_order, material_id) VALUES (?1,?2,?3)",
            params![ch_uid, idx as i64, mat.as_str().unwrap_or("")],
        )
        .map_err(err)?;
    }
    Ok(ch_uid)
}

fn write_note(
    tx: &Transaction<'_>,
    project_id: &str,
    deleted_chapter_uid: Option<i64>,
    sort_order: i64,
    note: &Map<String, Value>,
) -> Result<(), String> {
    let rel = sub_obj(note, "relation");
    let pos = sub_obj(note, "graphPosition");
    tx.execute(
        "INSERT INTO notes (
            id, project_id, deleted_chapter_uid, sort_order, kind, title, body,
            chapter_id, status, relation_source_id, relation_target_id, graph_x, graph_y
        ) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13)",
        params![
            s_val(note, "id"),
            project_id,
            deleted_chapter_uid,
            sort_order,
            s_val(note, "kind"),
            s_val(note, "title"),
            s_val(note, "body"),
            s_val(note, "chapterId"),
            if s_val(note, "status").is_empty() { "planned" } else { s_val(note, "status") },
            rel.map(|r| s_val(r, "sourceId")),
            rel.map(|r| s_val(r, "targetId")),
            pos.and_then(|p| f_opt(p, "x")),
            pos.and_then(|p| f_opt(p, "y")),
        ],
    )
    .map_err(err)?;
    Ok(())
}

fn write_project(
    tx: &Transaction<'_>,
    sort_order: i64,
    project: &Map<String, Value>,
    deleted: Option<(i64, &str)>,
) -> Result<(), String> {
    let project_id = s_val(project, "id");
    let cover_draft = sub_obj(project, "coverDraft");
    tx.execute(
        "INSERT INTO projects (
            id, sort_order, is_deleted, deleted_index, deleted_at, writing_chapter_id,
            title, form, genre, theme, audience, target_words, synopsis, outline,
            cover, cover_draft_selected_id, style_id, created_at, updated_at
        ) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15,?16,?17,?18,?19)",
        params![
            project_id,
            sort_order,
            if deleted.is_some() { 1 } else { 0 },
            deleted.map(|d| d.0),
            deleted.map(|d| d.1),
            s_opt(project, "writingChapterId"),
            s_val(project, "title"),
            s_val(project, "form"),
            s_val(project, "genre"),
            s_val(project, "theme"),
            s_val(project, "audience"),
            i_val(project, "targetWords", 0),
            s_val(project, "synopsis"),
            s_val(project, "outline"),
            s_val(project, "cover"),
            cover_draft.map(|cd| s_val(cd, "selectedId")),
            s_val(project, "styleId"),
            s_val(project, "createdAt"),
            s_val(project, "updatedAt"),
        ],
    )
    .map_err(err)?;

    for (idx, rid) in arr(project, "referenceIds").iter().enumerate() {
        tx.execute(
            "INSERT INTO project_references (project_id, sort_order, reference_id) VALUES (?1,?2,?3)",
            params![project_id, idx as i64, rid.as_str().unwrap_or("")],
        )
        .map_err(err)?;
    }
    for (idx, sid) in arr(project, "skillIds").iter().enumerate() {
        tx.execute(
            "INSERT INTO project_skills (project_id, sort_order, skill_id) VALUES (?1,?2,?3)",
            params![project_id, idx as i64, sid.as_str().unwrap_or("")],
        )
        .map_err(err)?;
    }
    if let Some(cd) = cover_draft {
        for (idx, round) in arr(cd, "rounds").iter().enumerate() {
            if let Some(r) = round.as_object() {
                tx.execute(
                    "INSERT INTO project_cover_draft_rounds (project_id, sort_order, id, instruction, prompt, data_url, created_at) VALUES (?1,?2,?3,?4,?5,?6,?7)",
                    params![project_id, idx as i64, s_val(r, "id"), s_val(r, "instruction"), s_val(r, "prompt"), s_val(r, "dataUrl"), s_val(r, "createdAt")],
                )
                .map_err(err)?;
            }
        }
    }
    for (idx, pin) in arr(project, "skillPins").iter().enumerate() {
        if let Some(p) = pin.as_object() {
            write_skill_pin(
                tx,
                "project_skill_pins",
                "project_skill_pin_tasks",
                "project_skill_pin_files",
                "project_id",
                project_id.to_owned().into(),
                idx as i64,
                p,
            )?;
        }
    }
    for (idx, ch) in arr(project, "chapters").iter().enumerate() {
        if let Some(c) = ch.as_object() {
            write_chapter(tx, project_id, idx as i64, c, None)?;
        }
    }
    for (idx, note) in arr(project, "notes").iter().enumerate() {
        if let Some(n) = note.as_object() {
            write_note(tx, project_id, None, idx as i64, n)?;
        }
    }
    for (idx, src) in arr(project, "memorySources").iter().enumerate() {
        if let Some(m) = src.as_object() {
            let ev = sub_obj(m, "evidence");
            tx.execute(
                "INSERT INTO memory_sources (
                    id, project_id, sort_order, chapter_id, kind, title, body, origin,
                    subject, phase, hash, evidence_quote, evidence_start, retired
                ) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14)",
                params![
                    s_val(m, "id"),
                    project_id,
                    idx as i64,
                    s_val(m, "chapterId"),
                    s_val(m, "kind"),
                    s_val(m, "title"),
                    s_val(m, "body"),
                    s_val(m, "origin"),
                    s_opt(m, "subject"),
                    s_opt(m, "phase"),
                    s_opt(m, "hash"),
                    ev.map(|e| s_val(e, "quote")),
                    ev.and_then(|e| i_opt(e, "start")),
                    b_opt(m, "retired"),
                ],
            )
            .map_err(err)?;
        }
    }
    for (idx, link) in arr(project, "memoryLinks").iter().enumerate() {
        if let Some(l) = link.as_object() {
            let rev = sub_obj(l, "review");
            tx.execute(
                "INSERT INTO memory_links (
                    id, project_id, sort_order, from_id, to_id, kind, reason, origin,
                    historical, review_result, review_from_hash, review_to_hash
                ) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12)",
                params![
                    s_val(l, "id"),
                    project_id,
                    idx as i64,
                    s_val(l, "fromId"),
                    s_val(l, "toId"),
                    s_val(l, "kind"),
                    s_val(l, "reason"),
                    s_val(l, "origin"),
                    b_opt(l, "historical"),
                    rev.map(|r| s_val(r, "result")),
                    rev.map(|r| s_val(r, "fromHash")),
                    rev.map(|r| s_val(r, "toHash")),
                ],
            )
            .map_err(err)?;
        }
    }
    Ok(())
}

fn write_scores_and_annotations(
    tx: &Transaction<'_>,
    owner_kind: &str,
    owner_id: i64,
    obj: &Map<String, Value>,
) -> Result<(), String> {
    for (idx, score) in arr(obj, "scores").iter().enumerate() {
        if let Some(n) = score.as_f64() {
            tx.execute(
                "INSERT INTO job_training_scores (owner_kind, owner_id, sort_order, num_value, is_empty) VALUES (?1,?2,?3,?4,0)",
                params![owner_kind, owner_id, idx as i64, n],
            )
            .map_err(err)?;
        } else {
            tx.execute(
                "INSERT INTO job_training_scores (owner_kind, owner_id, sort_order, num_value, is_empty) VALUES (?1,?2,?3,NULL,1)",
                params![owner_kind, owner_id, idx as i64],
            )
            .map_err(err)?;
        }
    }
    for (idx, ann) in arr(obj, "annotations").iter().enumerate() {
        if let Some(a) = ann.as_object() {
            tx.execute(
                "INSERT INTO job_training_annotations (
                    owner_kind, owner_id, sort_order, case_index, target, start_pos, end_pos, quote, feedback
                ) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9)",
                params![
                    owner_kind,
                    owner_id,
                    idx as i64,
                    i_val(a, "caseIndex", 0),
                    s_val(a, "target"),
                    i_val(a, "start", 0),
                    i_val(a, "end", 0),
                    s_val(a, "quote"),
                    s_val(a, "feedback"),
                ],
            )
            .map_err(err)?;
        }
    }
    Ok(())
}

fn write_job(
    tx: &Transaction<'_>,
    scope: &str,
    scope_project_id: Option<&str>,
    scope_chapter_uid: Option<i64>,
    sort_order: i64,
    job: &Map<String, Value>,
) -> Result<(), String> {
    let ai = sub_obj(job, "ai");
    let skill_target = sub_obj(job, "skillTarget");
    let novel_chat = sub_obj(job, "novelChat");
    let planning_chat = sub_obj(job, "planningChat");
    let training = sub_obj(job, "training");
    let training_review = training.and_then(|t| sub_obj(t, "review"));
    let collection = sub_obj(job, "collectionTask");
    let article = sub_obj(job, "articleTask");
    let article_page = article.and_then(|a| sub_obj(a, "page"));
    let creation = sub_obj(job, "creationTask");

    tx.execute(
        "INSERT INTO jobs (
            id, scope, scope_project_id, scope_chapter_uid, sort_order, project_id, kind,
            hidden_from_task_list, has_ai, ai_provider_id, ai_model, ai_effort,
            ai_temperature, ai_sampling, ai_max_tokens, ai_context_chars, ai_extra,
            style_id, instruction, target_words, source_id, source_text, source_title,
            status, error, preparation_base, skill_target_id, skill_target_snapshot,
            novel_chat_base, novel_chat_before, novel_chat_applied_base, novel_chat_undone,
            planning_chat_base, has_training, training_skill_id, training_initial_skill,
            training_best_skill, training_best_score, training_target_score, training_judge,
            training_original, training_chapter_title, training_mode, training_parent_job_id,
            training_approved_at, training_review_round, training_review_feedback,
            has_collection_task, collection_book_url, collection_title, collection_scope,
            collection_chapter_id, collection_reference_id, collection_done, collection_total,
            has_article_task, article_url, article_mode, article_page_title, article_page_url,
            article_page_text, article_reference_id, article_done, article_total,
            creation_draft_id, creation_round_id, creation_stage, created_at
        ) VALUES (
            ?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15,?16,?17,?18,?19,?20,?21,?22,?23,
            ?24,?25,?26,?27,?28,?29,?30,?31,?32,?33,?34,?35,?36,?37,?38,?39,?40,?41,?42,?43,?44,
            ?45,?46,?47,?48,?49,?50,?51,?52,?53,?54,?55,?56,?57,?58,?59,?60,?61,?62,?63,?64,?65,
            ?66,?67,?68
        )",
        params![
            s_val(job, "id"),
            scope,
            scope_project_id,
            scope_chapter_uid,
            sort_order,
            s_val(job, "projectId"),
            s_val(job, "kind"),
            b_opt(job, "hiddenFromTaskList"),
            if ai.is_some() { 1 } else { 0 },
            ai.map(|a| s_val(a, "providerId")),
            ai.map(|a| s_val(a, "model")),
            ai.map(|a| s_val(a, "effort")),
            ai.and_then(|a| f_opt(a, "temperature")),
            ai.map(|a| b_val(a, "sampling", false)),
            ai.and_then(|a| i_opt(a, "maxTokens")),
            ai.and_then(|a| i_opt(a, "contextChars")),
            ai.map(|a| s_val(a, "extra")),
            s_val(job, "styleId"),
            s_val(job, "instruction"),
            i_opt(job, "targetWords"),
            s_val(job, "sourceId"),
            s_val(job, "sourceText"),
            s_val(job, "sourceTitle"),
            s_val(job, "status"),
            s_val(job, "error"),
            s_opt(job, "preparationBase"),
            skill_target.map(|t| s_val(t, "id")),
            skill_target.map(|t| s_val(t, "snapshot")),
            novel_chat.map(|n| s_val(n, "base")),
            novel_chat.and_then(|n| s_opt(n, "before")),
            novel_chat.and_then(|n| s_opt(n, "appliedBase")),
            novel_chat.and_then(|n| b_opt(n, "undone")),
            planning_chat.map(|p| s_val(p, "base")),
            if training.is_some() { 1 } else { 0 },
            training.map(|t| s_val(t, "skillId")),
            training.map(|t| s_val(t, "initialSkill")),
            training.map(|t| s_val(t, "bestSkill")),
            training.and_then(|t| f_opt(t, "bestScore")),
            training.and_then(|t| f_opt(t, "targetScore")),
            training.map(|t| s_val(t, "judge")),
            training.and_then(|t| s_opt(t, "original")),
            training.and_then(|t| s_opt(t, "chapterTitle")),
            training.and_then(|t| s_opt(t, "mode")),
            training.and_then(|t| s_opt(t, "parentJobId")),
            training.and_then(|t| s_opt(t, "approvedAt")),
            training_review.and_then(|r| i_opt(r, "round")),
            training_review.map(|r| s_val(r, "feedback")),
            if collection.is_some() { 1 } else { 0 },
            collection.map(|c| s_val(c, "bookUrl")),
            collection.map(|c| s_val(c, "title")),
            collection.map(|c| s_val(c, "scope")),
            collection.map(|c| s_val(c, "chapterId")),
            collection.map(|c| s_val(c, "referenceId")),
            collection.and_then(|c| i_opt(c, "done")),
            collection.and_then(|c| i_opt(c, "total")),
            if article.is_some() { 1 } else { 0 },
            article.map(|a| s_val(a, "url")),
            article.map(|a| s_val(a, "mode")),
            article_page.map(|p| s_val(p, "title")),
            article_page.map(|p| s_val(p, "url")),
            article_page.map(|p| s_val(p, "text")),
            article.map(|a| s_val(a, "referenceId")),
            article.and_then(|a| i_opt(a, "done")),
            article.and_then(|a| i_opt(a, "total")),
            creation.map(|c| s_val(c, "draftId")),
            creation.map(|c| s_val(c, "roundId")),
            creation.map(|c| s_val(c, "stage")),
            s_val(job, "createdAt"),
        ],
    )
    .map_err(err)?;
    let job_uid = tx.last_insert_rowid();

    for (list_kind, list) in [
        ("cleared_chapters", arr(job, "clearedChatChapterIds")),
        ("skill_ids", arr(job, "skillIds")),
        (
            "novel_prev_jobs",
            novel_chat.map(|n| arr(n, "previousJobIds")).unwrap_or(&[]),
        ),
        (
            "planning_prev_jobs",
            planning_chat
                .map(|p| arr(p, "previousJobIds"))
                .unwrap_or(&[]),
        ),
    ] {
        for (idx, item) in list.iter().enumerate() {
            tx.execute(
                "INSERT INTO job_string_list (job_uid, list_kind, sort_order, value) VALUES (?1,?2,?3,?4)",
                params![job_uid, list_kind, idx as i64, item.as_str().unwrap_or("")],
            )
            .map_err(err)?;
        }
    }

    for (idx, pin) in arr(job, "skillPins").iter().enumerate() {
        if let Some(p) = pin.as_object() {
            write_skill_pin(
                tx,
                "job_skill_pins",
                "job_skill_pin_tasks",
                "job_skill_pin_files",
                "job_uid",
                job_uid.into(),
                idx as i64,
                p,
            )?;
        }
    }

    if let Some(c) = collection
        && let Some(r) = sub_obj(c, "rule")
    {
        insert_job_article_rule(tx, job_uid, "collection", r)?;
    }
    if let Some(a) = article {
        if let Some(r) = sub_obj(a, "rule") {
            insert_job_article_rule(tx, job_uid, "article", r)?;
        }
        for (idx, link) in arr(a, "links").iter().enumerate() {
            if let Some(l) = link.as_object() {
                tx.execute(
                    "INSERT INTO job_article_links (job_uid, list_kind, sort_order, title, url) VALUES (?1,'links',?2,?3,?4)",
                    params![job_uid, idx as i64, s_val(l, "title"), s_val(l, "url")],
                )
                .map_err(err)?;
            }
        }
        if let Some(p) = article_page {
            for (idx, ch) in arr(p, "chapters").iter().enumerate() {
                if let Some(c) = ch.as_object() {
                    tx.execute(
                        "INSERT INTO job_article_links (job_uid, list_kind, sort_order, title, url) VALUES (?1,'page_chapters',?2,?3,?4)",
                        params![job_uid, idx as i64, s_val(c, "title"), s_val(c, "url")],
                    )
                    .map_err(err)?;
                }
            }
        }
    }

    if let Some(t) = training {
        for (idx, case) in arr(t, "cases").iter().enumerate() {
            if let Some(c) = case.as_object() {
                tx.execute(
                    "INSERT INTO job_training_cases (job_uid, sort_order, title, brief, original) VALUES (?1,?2,?3,?4,?5)",
                    params![job_uid, idx as i64, s_val(c, "title"), s_val(c, "brief"), s_val(c, "original")],
                )
                .map_err(err)?;
            }
        }
        for (idx, file) in arr(t, "resourceFiles").iter().enumerate() {
            if let Some(f) = file.as_object() {
                tx.execute(
                    "INSERT INTO job_training_resource_files (job_uid, sort_order, path, content) VALUES (?1,?2,?3,?4)",
                    params![job_uid, idx as i64, s_val(f, "path"), s_val(f, "content")],
                )
                .map_err(err)?;
            }
        }
        for (idx, ev) in arr(t, "evaluations").iter().enumerate() {
            if let Some(e) = ev.as_object() {
                tx.execute(
                    "INSERT INTO job_training_evaluations (job_uid, sort_order, round, feedback, decision, source, satisfied) VALUES (?1,?2,?3,?4,?5,?6,?7)",
                    params![
                        job_uid,
                        idx as i64,
                        i_val(e, "round", 1),
                        s_val(e, "feedback"),
                        s_val(e, "decision"),
                        s_val(e, "source"),
                        b_opt(e, "satisfied"),
                    ],
                )
                .map_err(err)?;
                let eval_uid = tx.last_insert_rowid();
                write_scores_and_annotations(tx, "evaluation", eval_uid, e)?;
            }
        }
        if let Some(rev) = training_review {
            write_scores_and_annotations(tx, "review", job_uid, rev)?;
        }
    }

    for (idx, step) in arr(job, "steps").iter().enumerate() {
        let Some(st) = step.as_object() else { continue };
        let exec = sub_obj(st, "execution");
        let research = sub_obj(st, "research");
        let adoption = sub_obj(st, "paragraphAdoption");
        tx.execute(
            "INSERT INTO job_steps (
                job_uid, sort_order, id, chapter_id, title, status, output, reasoning,
                exec_summary, exec_started_at, exec_finished_at, research_profile,
                base_content, base_plan, selection, selection_start, selection_end,
                section, aggregate, intermediate, stage, round, case_index, adoption_content
            ) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15,?16,?17,?18,?19,?20,?21,?22,?23,?24)",
            params![
                job_uid,
                idx as i64,
                s_val(st, "id"),
                s_val(st, "chapterId"),
                s_val(st, "title"),
                s_val(st, "status"),
                s_val(st, "output"),
                s_opt(st, "reasoning"),
                exec.map(|e| s_val(e, "summary")),
                exec.map(|e| s_val(e, "startedAt")),
                exec.and_then(|e| s_opt(e, "finishedAt")),
                research.map(|r| s_val(r, "profile")),
                s_val(st, "baseContent"),
                s_val(st, "basePlan"),
                s_val(st, "selection"),
                i_val(st, "selectionStart", 0),
                i_val(st, "selectionEnd", 0),
                s_val(st, "section"),
                b_val(st, "aggregate", false),
                b_val(st, "intermediate", false),
                s_opt(st, "stage"),
                i_opt(st, "round"),
                i_opt(st, "caseIndex"),
                adoption.map(|a| s_val(a, "content")),
            ],
        )
        .map_err(err)?;
        let step_uid = tx.last_insert_rowid();

        for (i, id) in arr(st, "inputIds").iter().enumerate() {
            tx.execute(
                "INSERT INTO job_step_input_ids (step_uid, sort_order, input_id) VALUES (?1,?2,?3)",
                params![step_uid, i as i64, id.as_str().unwrap_or("")],
            )
            .map_err(err)?;
        }
        for (i, iss) in arr(st, "reviewIssues").iter().enumerate() {
            if let Some(issue) = iss.as_object() {
                let checked = sub_obj(issue, "checked");
                tx.execute(
                    "INSERT INTO job_step_review_issues (
                        step_uid, sort_order, id, category, quote, paragraph, reason, suggestion,
                        replacement, start_pos, status, checked_hash, checked_text, resolved_hash
                    ) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14)",
                    params![
                        step_uid,
                        i as i64,
                        s_val(issue, "id"),
                        s_val(issue, "category"),
                        s_val(issue, "quote"),
                        i_opt(issue, "paragraph"),
                        s_val(issue, "reason"),
                        s_val(issue, "suggestion"),
                        s_opt(issue, "replacement"),
                        i_val(issue, "start", 0),
                        s_val(issue, "status"),
                        checked.map(|c| s_val(c, "hash")),
                        checked.map(|c| s_val(c, "text")),
                        s_opt(issue, "resolvedHash"),
                    ],
                )
                .map_err(err)?;
            }
        }
        if let Some(ad) = adoption {
            for (i, edit) in arr(ad, "edits").iter().enumerate() {
                if let Some(e) = edit.as_object() {
                    tx.execute(
                        "INSERT INTO job_step_adoption_edits (step_uid, sort_order, para_index, text) VALUES (?1,?2,?3,?4)",
                        params![step_uid, i as i64, i_val(e, "index", 0), s_val(e, "text")],
                    )
                    .map_err(err)?;
                }
            }
            for (i, sel) in arr(ad, "selected").iter().enumerate() {
                tx.execute(
                    "INSERT INTO job_step_adoption_selected (step_uid, sort_order, para_index) VALUES (?1,?2,?3)",
                    params![step_uid, i as i64, sel.as_i64().unwrap_or(0)],
                )
                .map_err(err)?;
            }
        }
        if let Some(ex) = exec {
            for (i, sk) in arr(ex, "skills").iter().enumerate() {
                if let Some(s) = sk.as_object() {
                    tx.execute(
                        "INSERT INTO job_step_exec_skills (step_uid, sort_order, id, name, version, automatic) VALUES (?1,?2,?3,?4,?5,?6)",
                        params![step_uid, i as i64, s_val(s, "id"), s_val(s, "name"), s_val(s, "version"), b_opt(s, "automatic")],
                    )
                    .map_err(err)?;
                    let ex_uid = tx.last_insert_rowid();
                    for (fi, f) in arr(s, "files").iter().enumerate() {
                        tx.execute(
                            "INSERT INTO job_step_exec_skill_files (exec_skill_uid, sort_order, path) VALUES (?1,?2,?3)",
                            params![ex_uid, fi as i64, f.as_str().unwrap_or("")],
                        )
                        .map_err(err)?;
                    }
                    for (ci, c) in arr(s, "contents").iter().enumerate() {
                        if let Some(co) = c.as_object() {
                            tx.execute(
                                "INSERT INTO job_step_exec_skill_contents (exec_skill_uid, sort_order, path, content) VALUES (?1,?2,?3,?4)",
                                params![ex_uid, ci as i64, s_val(co, "path"), s_val(co, "content")],
                            )
                            .map_err(err)?;
                        }
                    }
                }
            }
        }
        if let Some(res) = research {
            for (i, mech) in arr(res, "mechanisms").iter().enumerate() {
                if let Some(m) = mech.as_object() {
                    tx.execute(
                        "INSERT INTO job_step_research_mechanisms (
                            step_uid, sort_order, title, category, trigger_text, effect, example, avoid, check_text
                        ) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9)",
                        params![
                            step_uid,
                            i as i64,
                            s_val(m, "title"),
                            s_val(m, "category"),
                            s_val(m, "trigger"),
                            s_val(m, "effect"),
                            s_val(m, "example"),
                            s_val(m, "avoid"),
                            s_val(m, "check"),
                        ],
                    )
                    .map_err(err)?;
                    let m_uid = tx.last_insert_rowid();
                    for (si, st_text) in arr(m, "steps").iter().enumerate() {
                        tx.execute(
                            "INSERT INTO job_step_research_steps (mechanism_uid, sort_order, step_text) VALUES (?1,?2,?3)",
                            params![m_uid, si as i64, st_text.as_str().unwrap_or("")],
                        )
                        .map_err(err)?;
                    }
                    for (ei, ev) in arr(m, "evidence").iter().enumerate() {
                        if let Some(e) = ev.as_object() {
                            tx.execute(
                                "INSERT INTO job_step_research_evidence (mechanism_uid, sort_order, start_pos, end_pos, quote) VALUES (?1,?2,?3,?4,?5)",
                                params![m_uid, ei as i64, i_val(e, "start", 1), i_opt(e, "end"), s_opt(e, "quote")],
                            )
                            .map_err(err)?;
                        }
                    }
                }
            }
        }
    }
    Ok(())
}

fn write_workspace_tx(tx: &Transaction<'_>, value: &Value) -> Result<(), String> {
    let Some(root) = value.as_object() else {
        return Err("项目数据无效".into());
    };
    clear_business_tables(tx)?;

    let proxy = sub_obj(root, "proxy");
    let ai_sel = sub_obj(root, "aiSelection");
    let img_sel = sub_obj(root, "imageSelection");
    let cover_opt = sub_obj(root, "coverOptions");
    let wp = sub_obj(root, "writingPreferences");

    tx.execute(
        "INSERT INTO app_settings (
            id, schema_version, proxy_mode, proxy_url,
            ai_provider_id, ai_model, ai_effort,
            image_provider_id, image_model,
            cover_size, cover_quality,
            editor_font_size, editor_background_color, editor_directory_width, editor_tools_width,
            article_rules_revision, active_project_id, updated_at
        ) VALUES (1,?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15,?16,?17)",
        params![
            i_val(root, "schemaVersion", 2),
            proxy.map(|p| s_val(p, "mode")).unwrap_or("system"),
            proxy.map(|p| s_val(p, "url")).unwrap_or(""),
            ai_sel.map(|a| s_val(a, "providerId")).unwrap_or(""),
            ai_sel.map(|a| s_val(a, "model")).unwrap_or(""),
            ai_sel.map(|a| s_val(a, "effort")).unwrap_or("default"),
            img_sel.map(|i| s_val(i, "providerId")).unwrap_or(""),
            img_sel.map(|i| s_val(i, "model")).unwrap_or(""),
            cover_opt.map(|c| s_val(c, "size")).unwrap_or("1024x1536"),
            cover_opt.map(|c| s_val(c, "quality")).unwrap_or("auto"),
            wp.map(|w| i_val(w, "fontSize", 18)).unwrap_or(18),
            wp.map(|w| s_val(w, "backgroundColor")).unwrap_or("#E8F1E6"),
            wp.map(|w| i_val(w, "directoryWidth", 220)).unwrap_or(220),
            wp.map(|w| i_val(w, "toolsWidth", 420)).unwrap_or(420),
            i_val(root, "articleRulesRevision", 0),
            s_val(root, "activeProjectId"),
            s_val(root, "updatedAt"),
        ],
    )
    .map_err(err)?;

    for (idx, q) in arr(root, "bookSearchHistory").iter().enumerate() {
        tx.execute(
            "INSERT INTO book_search_history (sort_order, query) VALUES (?1,?2)",
            params![idx as i64, q.as_str().unwrap_or("")],
        )
        .map_err(err)?;
    }

    for (idx, prov) in arr(root, "providers").iter().enumerate() {
        let Some(p) = prov.as_object() else { continue };
        let cli = sub_obj(p, "cli");
        let adv = sub_obj(p, "advanced");
        let pid = s_val(p, "id");
        tx.execute(
            "INSERT INTO providers (
                id, sort_order, name, protocol, base_url, cli_preset, cli_command, cli_args,
                has_key, enabled, concurrency, max_retries,
                adv_temperature, adv_sampling, adv_max_tokens, adv_context_chars, adv_extra
            ) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15,?16,?17)",
            params![
                pid,
                idx as i64,
                s_val(p, "name"),
                s_val(p, "protocol"),
                s_val(p, "baseUrl"),
                cli.map(|c| s_val(c, "preset")),
                cli.map(|c| s_val(c, "command")),
                cli.map(|c| s_val(c, "args")),
                b_val(p, "hasKey", false),
                b_val(p, "enabled", true),
                i_opt(p, "concurrency"),
                i_val(p, "maxRetries", 10),
                adv.map(|a| f_val(a, "temperature", 0.8)).unwrap_or(0.8),
                adv.map(|a| b_val(a, "sampling", false)).unwrap_or(0),
                adv.map(|a| i_val(a, "maxTokens", 8192)).unwrap_or(8192),
                adv.map(|a| i_val(a, "contextChars", 64000)).unwrap_or(64000),
                adv.map(|a| s_val(a, "extra")).unwrap_or("{}"),
            ],
        )
        .map_err(err)?;
        for (mi, model) in arr(p, "models").iter().enumerate() {
            tx.execute(
                "INSERT INTO provider_models (provider_id, sort_order, model) VALUES (?1,?2,?3)",
                params![pid, mi as i64, model.as_str().unwrap_or("")],
            )
            .map_err(err)?;
        }
    }

    for (idx, prov) in arr(root, "imageProviders").iter().enumerate() {
        let Some(p) = prov.as_object() else { continue };
        let pid = s_val(p, "id");
        tx.execute(
            "INSERT INTO image_providers (id, sort_order, name, base_url, has_key, enabled) VALUES (?1,?2,?3,?4,?5,?6)",
            params![pid, idx as i64, s_val(p, "name"), s_val(p, "baseUrl"), b_val(p, "hasKey", false), b_val(p, "enabled", true)],
        )
        .map_err(err)?;
        for (mi, model) in arr(p, "models").iter().enumerate() {
            tx.execute(
                "INSERT INTO image_provider_models (provider_id, sort_order, model) VALUES (?1,?2,?3)",
                params![pid, mi as i64, model.as_str().unwrap_or("")],
            )
            .map_err(err)?;
        }
    }

    for (idx, rule) in arr(root, "articleRules").iter().enumerate() {
        if let Some(r) = rule.as_object() {
            insert_article_rule(tx, idx as i64, r)?;
        }
    }

    for (idx, skill) in arr(root, "skills").iter().enumerate() {
        let Some(s) = skill.as_object() else { continue };
        let sid = s_val(s, "id");
        tx.execute(
            "INSERT INTO skills (
                id, sort_order, name, description, resource_mode, origin_reference_id,
                extraction_job_id, source, version, enabled, builtin
            ) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11)",
            params![
                sid,
                idx as i64,
                s_val(s, "name"),
                s_val(s, "description"),
                s_opt(s, "resourceMode"),
                s_opt(s, "originReferenceId"),
                s_opt(s, "extractionJobId"),
                s_val(s, "source"),
                s_val(s, "version"),
                b_val(s, "enabled", true),
                b_val(s, "builtin", false),
            ],
        )
        .map_err(err)?;
        for (ti, task) in arr(s, "tasks").iter().enumerate() {
            tx.execute(
                "INSERT INTO skill_tasks (skill_id, sort_order, task) VALUES (?1,?2,?3)",
                params![sid, ti as i64, task.as_str().unwrap_or("")],
            )
            .map_err(err)?;
        }
        for (fi, file) in arr(s, "files").iter().enumerate() {
            if let Some(f) = file.as_object() {
                tx.execute(
                    "INSERT INTO skill_files (skill_id, sort_order, path, content) VALUES (?1,?2,?3,?4)",
                    params![sid, fi as i64, s_val(f, "path"), s_val(f, "content")],
                )
                .map_err(err)?;
            }
        }
        for (ri, rev) in arr(s, "revisions").iter().enumerate() {
            if let Some(r) = rev.as_object() {
                let meta = sub_obj(r, "metadata");
                tx.execute(
                    "INSERT INTO skill_revisions (skill_id, sort_order, version, saved_at, meta_name, meta_description, meta_resource_mode) VALUES (?1,?2,?3,?4,?5,?6,?7)",
                    params![
                        sid,
                        ri as i64,
                        s_val(r, "version"),
                        s_val(r, "savedAt"),
                        meta.map(|m| s_val(m, "name")),
                        meta.map(|m| s_val(m, "description")),
                        meta.and_then(|m| s_opt(m, "resourceMode")),
                    ],
                )
                .map_err(err)?;
                let rev_id = tx.last_insert_rowid();
                if let Some(m) = meta {
                    for (ti, task) in arr(m, "tasks").iter().enumerate() {
                        tx.execute(
                            "INSERT INTO skill_revision_tasks (revision_id, sort_order, task) VALUES (?1,?2,?3)",
                            params![rev_id, ti as i64, task.as_str().unwrap_or("")],
                        )
                        .map_err(err)?;
                    }
                }
                for (fi, file) in arr(r, "files").iter().enumerate() {
                    if let Some(f) = file.as_object() {
                        tx.execute(
                            "INSERT INTO skill_revision_files (revision_id, sort_order, path, content) VALUES (?1,?2,?3,?4)",
                            params![rev_id, fi as i64, s_val(f, "path"), s_val(f, "content")],
                        )
                        .map_err(err)?;
                    }
                }
            }
        }
    }

    for (idx, style) in arr(root, "styles").iter().enumerate() {
        if let Some(st) = style.as_object() {
            tx.execute(
                "INSERT INTO styles (id, sort_order, name, content, source, created_at) VALUES (?1,?2,?3,?4,?5,?6)",
                params![s_val(st, "id"), idx as i64, s_val(st, "name"), s_val(st, "content"), s_val(st, "source"), s_val(st, "createdAt")],
            )
            .map_err(err)?;
        }
    }

    for (idx, reference) in arr(root, "references").iter().enumerate() {
        let Some(r) = reference.as_object() else { continue };
        let rid = s_val(r, "id");
        tx.execute(
            "INSERT INTO book_references (id, sort_order, title, source, kind, content, created_at, book_url) VALUES (?1,?2,?3,?4,?5,?6,?7,?8)",
            params![rid, idx as i64, s_val(r, "title"), s_val(r, "source"), s_val(r, "kind"), s_val(r, "content"), s_val(r, "createdAt"), s_opt(r, "bookUrl")],
        )
        .map_err(err)?;
        if let Some(rk) = sub_obj(r, "ranking") {
            tx.execute(
                "INSERT INTO reference_rankings (reference_id, platform, board, channel, category, source_url, collected_at, skipped) VALUES (?1,?2,?3,?4,?5,?6,?7,?8)",
                params![rid, s_val(rk, "platform"), s_val(rk, "board"), s_val(rk, "channel"), s_val(rk, "category"), s_val(rk, "sourceUrl"), s_val(rk, "collectedAt"), i_val(rk, "skipped", 0)],
            )
            .map_err(err)?;
            for (bi, book) in arr(rk, "books").iter().enumerate() {
                if let Some(b) = book.as_object() {
                    tx.execute(
                        "INSERT INTO reference_ranking_books (reference_id, sort_order, book_id, rank, title, author, genre, intro, words, status, url, cover_url) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12)",
                        params![rid, bi as i64, s_val(b, "id"), i_val(b, "rank", 1), s_val(b, "title"), s_val(b, "author"), s_val(b, "genre"), s_val(b, "intro"), s_val(b, "words"), s_val(b, "status"), s_val(b, "url"), s_opt(b, "coverUrl")],
                    )
                    .map_err(err)?;
                    let book_uid = tx.last_insert_rowid();
                    for (mi, metric) in arr(b, "metrics").iter().enumerate() {
                        if let Some(m) = metric.as_object() {
                            tx.execute(
                                "INSERT INTO reference_ranking_metrics (ranking_book_id, sort_order, label, value) VALUES (?1,?2,?3,?4)",
                                params![book_uid, mi as i64, s_val(m, "label"), s_val(m, "value")],
                            )
                            .map_err(err)?;
                        }
                    }
                }
            }
        }
        if let Some(col) = sub_obj(r, "collection") {
            let cat = sub_obj(col, "catalog");
            tx.execute(
                "INSERT INTO reference_collections (reference_id, catalog_book_url, catalog_title) VALUES (?1,?2,?3)",
                params![rid, cat.map(|c| s_val(c, "bookUrl")).unwrap_or(""), cat.map(|c| s_val(c, "title")).unwrap_or("")],
            )
            .map_err(err)?;
            if let Some(c) = cat {
                for (ci, ch) in arr(c, "chapters").iter().enumerate() {
                    if let Some(ch_obj) = ch.as_object() {
                        tx.execute(
                            "INSERT INTO reference_collection_catalog_chapters (reference_id, sort_order, chapter_id, title, url, readable) VALUES (?1,?2,?3,?4,?5,?6)",
                            params![rid, ci as i64, s_val(ch_obj, "id"), s_val(ch_obj, "title"), s_val(ch_obj, "url"), b_val(ch_obj, "readable", true)],
                        )
                        .map_err(err)?;
                    }
                }
            }
            for (ci, ch) in arr(col, "chapters").iter().enumerate() {
                if let Some(ch_obj) = ch.as_object() {
                    tx.execute(
                        "INSERT INTO reference_collection_cached_chapters (reference_id, sort_order, chapter_id, title, url, start_pos, end_pos) VALUES (?1,?2,?3,?4,?5,?6,?7)",
                        params![rid, ci as i64, s_val(ch_obj, "id"), s_val(ch_obj, "title"), s_val(ch_obj, "url"), i_val(ch_obj, "start", 0), i_val(ch_obj, "end", 0)],
                    )
                    .map_err(err)?;
                }
            }
        }
    }

    for (idx, project) in arr(root, "projects").iter().enumerate() {
        if let Some(p) = project.as_object() {
            write_project(tx, idx as i64, p, None)?;
        }
    }

    for (idx, dp) in arr(root, "deletedProjects").iter().enumerate() {
        if let Some(d) = dp.as_object()
            && let Some(p) = sub_obj(d, "project")
        {
            write_project(tx, idx as i64, p, Some((i_val(d, "index", 0), s_val(d, "deletedAt"))))?;
            let pid = s_val(p, "id");
            for (ji, job) in arr(d, "jobs").iter().enumerate() {
                if let Some(j) = job.as_object() {
                    write_job(tx, "deleted_project", Some(pid), None, ji as i64, j)?;
                }
            }
        }
    }

    for (idx, dc) in arr(root, "deletedChapters").iter().enumerate() {
        if let Some(d) = dc.as_object()
            && let Some(ch) = sub_obj(d, "chapter")
        {
            let pid = s_val(d, "projectId");
            let ch_uid = write_chapter(
                tx,
                pid,
                idx as i64,
                ch,
                Some((
                    i_val(d, "index", 0),
                    s_opt(d, "nextId"),
                    s_opt(d, "prevId"),
                    s_val(d, "deletedAt"),
                )),
            )?;
            for (ni, note) in arr(d, "notes").iter().enumerate() {
                if let Some(n) = note.as_object() {
                    write_note(tx, pid, Some(ch_uid), ni as i64, n)?;
                }
            }
            for (li, nid) in arr(d, "linkedNoteIds").iter().enumerate() {
                tx.execute(
                    "INSERT INTO deleted_chapter_linked_notes (chapter_uid, sort_order, note_id) VALUES (?1,?2,?3)",
                    params![ch_uid, li as i64, nid.as_str().unwrap_or("")],
                )
                .map_err(err)?;
            }
            for (ji, job) in arr(d, "jobs").iter().enumerate() {
                if let Some(j) = job.as_object() {
                    write_job(tx, "deleted_chapter", Some(pid), Some(ch_uid), ji as i64, j)?;
                }
            }
        }
    }

    if let Some(draft) = sub_obj(root, "creationDraft") {
        let sel = sub_obj(draft, "selections");
        let draft_id = s_val(draft, "id");
        tx.execute(
            "INSERT INTO creation_drafts (id, idea, genre, stage, sel_genre, sel_core, sel_outline, created_at) VALUES (?1,?2,?3,?4,?5,?6,?7,?8)",
            params![
                draft_id,
                s_val(draft, "idea"),
                s_opt(draft, "genre"),
                s_val(draft, "stage"),
                sel.map(|s| s_val(s, "genre")).unwrap_or(""),
                sel.map(|s| s_val(s, "core")).unwrap_or(""),
                sel.map(|s| s_val(s, "outline")).unwrap_or(""),
                s_val(draft, "createdAt"),
            ],
        )
        .map_err(err)?;
        for (ri, round) in arr(draft, "rounds").iter().enumerate() {
            let Some(r) = round.as_object() else { continue };
            tx.execute(
                "INSERT INTO creation_rounds (draft_id, sort_order, id, stage, context_key, instruction) VALUES (?1,?2,?3,?4,?5,?6)",
                params![draft_id, ri as i64, s_val(r, "id"), s_val(r, "stage"), s_val(r, "contextKey"), s_val(r, "instruction")],
            )
            .map_err(err)?;
            let round_uid = tx.last_insert_rowid();
            for (oi, opt) in arr(r, "options").iter().enumerate() {
                let Some(o) = opt.as_object() else { continue };
                tx.execute(
                    "INSERT INTO creation_options (
                        round_uid, sort_order, id, stage, title, genre, premise, theme, audience,
                        form, target_words, synopsis, setting, summary, outline
                    ) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15)",
                    params![
                        round_uid,
                        oi as i64,
                        s_val(o, "id"),
                        s_val(o, "stage"),
                        s_val(o, "title"),
                        s_opt(o, "genre"),
                        s_opt(o, "premise"),
                        s_opt(o, "theme"),
                        s_opt(o, "audience"),
                        s_opt(o, "form"),
                        i_opt(o, "targetWords"),
                        s_opt(o, "synopsis"),
                        s_opt(o, "setting"),
                        s_opt(o, "summary"),
                        s_opt(o, "outline"),
                    ],
                )
                .map_err(err)?;
                let opt_uid = tx.last_insert_rowid();
                for (ci, ch) in arr(o, "characters").iter().enumerate() {
                    if let Some(c) = ch.as_object() {
                        tx.execute(
                            "INSERT INTO creation_option_characters (option_uid, sort_order, name, role, motivation, arc, relations, body) VALUES (?1,?2,?3,?4,?5,?6,?7,?8)",
                            params![opt_uid, ci as i64, s_val(c, "name"), s_val(c, "role"), s_val(c, "motivation"), s_val(c, "arc"), s_val(c, "relations"), s_opt(c, "body")],
                        )
                        .map_err(err)?;
                    }
                }
                for (ri2, rel) in arr(o, "relationships").iter().enumerate() {
                    if let Some(rl) = rel.as_object() {
                        tx.execute(
                            "INSERT INTO creation_option_relationships (option_uid, sort_order, source, target, title, body) VALUES (?1,?2,?3,?4,?5,?6)",
                            params![opt_uid, ri2 as i64, s_val(rl, "source"), s_val(rl, "target"), s_val(rl, "title"), s_val(rl, "body")],
                        )
                        .map_err(err)?;
                    }
                }
                for (vi, vol) in arr(o, "volumes").iter().enumerate() {
                    if let Some(v) = vol.as_object() {
                        tx.execute(
                            "INSERT INTO creation_option_volumes (option_uid, sort_order, title, summary, turning_points, ending) VALUES (?1,?2,?3,?4,?5,?6)",
                            params![opt_uid, vi as i64, s_val(v, "title"), s_val(v, "summary"), s_val(v, "turningPoints"), s_val(v, "ending")],
                        )
                        .map_err(err)?;
                    }
                }
            }
        }
    }

    for (idx, job) in arr(root, "jobs").iter().enumerate() {
        if let Some(j) = job.as_object() {
            write_job(tx, "active", None, None, idx as i64, j)?;
        }
    }

    Ok(())
}

// =============================================================================
// Read side: reconstruct workspace strictly from normalized SQLite tables.
// =============================================================================

fn read_strings(db: &Connection, sql: &str, p: impl rusqlite::Params) -> Result<Vec<Value>, String> {
    let mut stmt = db.prepare(sql).map_err(err)?;
    let rows = stmt
        .query_map(p, |row| row.get::<_, String>(0))
        .map_err(err)?;
    rows.collect::<Result<Vec<_>, _>>()
        .map(|items| items.into_iter().map(Value::String).collect())
        .map_err(err)
}

fn read_files(db: &Connection, sql: &str, p: impl rusqlite::Params) -> Result<Vec<Value>, String> {
    let mut stmt = db.prepare(sql).map_err(err)?;
    let rows = stmt
        .query_map(p, |row| {
            Ok(json!({ "path": row.get::<_, String>(0)?, "content": row.get::<_, String>(1)? }))
        })
        .map_err(err)?;
    rows.collect::<Result<Vec<_>, _>>().map_err(err)
}

fn read_article_rule_from_row(row: &rusqlite::Row<'_>, offset: usize) -> rusqlite::Result<Value> {
    let has_search: i64 = row.get(offset + 9)?;
    let mut map = Map::new();
    map.insert("id".into(), Value::String(row.get(offset)?));
    map.insert("name".into(), Value::String(row.get(offset + 1)?));
    map.insert("siteUrl".into(), Value::String(row.get(offset + 2)?));
    map.insert("encoding".into(), Value::String(row.get(offset + 3)?));
    map.insert("catalogTitleSelector".into(), Value::String(row.get(offset + 4)?));
    map.insert("chapterLinkSelector".into(), Value::String(row.get(offset + 5)?));
    map.insert("chapterTitleSelector".into(), Value::String(row.get(offset + 6)?));
    map.insert("contentSelector".into(), Value::String(row.get(offset + 7)?));
    map.insert("excludeSelector".into(), Value::String(row.get(offset + 8)?));
    map.insert("catalogLinkSelector".into(), Value::String(row.get(offset + 21)?));
    if has_search != 0 {
        map.insert(
            "search".into(),
            json!({
                "url": row.get::<_, Option<String>>(offset + 10)?.unwrap_or_default(),
                "method": row.get::<_, Option<String>>(offset + 11)?.unwrap_or_default(),
                "body": row.get::<_, Option<String>>(offset + 12)?.unwrap_or_default(),
                "encoding": row.get::<_, Option<String>>(offset + 13)?.unwrap_or_default(),
                "resultSelector": row.get::<_, Option<String>>(offset + 14)?.unwrap_or_default(),
                "titleSelector": row.get::<_, Option<String>>(offset + 15)?.unwrap_or_default(),
                "linkSelector": row.get::<_, Option<String>>(offset + 16)?.unwrap_or_default(),
                "authorSelector": row.get::<_, Option<String>>(offset + 17)?.unwrap_or_default(),
                "introSelector": row.get::<_, Option<String>>(offset + 18)?.unwrap_or_default(),
                "nextSelector": row.get::<_, Option<String>>(offset + 19)?.unwrap_or_default(),
                "emptySelector": row.get::<_, Option<String>>(offset + 20)?.unwrap_or_default(),
            }),
        );
    }
    Ok(Value::Object(map))
}

fn read_skill_pins(
    db: &Connection,
    table: &str,
    tasks_table: &str,
    files_table: &str,
    owner_col: &str,
    owner_id: impl rusqlite::Params,
) -> Result<Vec<Value>, String> {
    let sql = format!(
        "SELECT uid, id, name, description, resource_mode, origin_reference_id, extraction_job_id, source, version, enabled, builtin
         FROM {table} WHERE {owner_col}=?1 ORDER BY sort_order"
    );
    let mut stmt = db.prepare(&sql).map_err(err)?;
    let rows = stmt
        .query_map(owner_id, |row| {
            Ok((
                row.get::<_, i64>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, String>(2)?,
                row.get::<_, String>(3)?,
                row.get::<_, Option<String>>(4)?,
                row.get::<_, Option<String>>(5)?,
                row.get::<_, Option<String>>(6)?,
                row.get::<_, String>(7)?,
                row.get::<_, String>(8)?,
                row.get::<_, i64>(9)? != 0,
                row.get::<_, i64>(10)? != 0,
            ))
        })
        .map_err(err)?;
    let mut out = Vec::new();
    for item in rows {
        let (uid, id, name, description, resource_mode, origin_ref, ext_job, source, version, enabled, builtin) = item.map_err(err)?;
        let tasks = read_strings(db, &format!("SELECT task FROM {tasks_table} WHERE pin_uid=?1 ORDER BY sort_order"), params![uid])?;
        let files = read_files(db, &format!("SELECT path, content FROM {files_table} WHERE pin_uid=?1 ORDER BY sort_order"), params![uid])?;
        let mut map = Map::new();
        map.insert("id".into(), Value::String(id));
        map.insert("name".into(), Value::String(name));
        map.insert("description".into(), Value::String(description));
        if let Some(rm) = resource_mode { map.insert("resourceMode".into(), Value::String(rm)); }
        if let Some(or) = origin_ref { map.insert("originReferenceId".into(), Value::String(or)); }
        if let Some(ej) = ext_job { map.insert("extractionJobId".into(), Value::String(ej)); }
        map.insert("tasks".into(), Value::Array(tasks));
        map.insert("source".into(), Value::String(source));
        map.insert("version".into(), Value::String(version));
        map.insert("enabled".into(), Value::Bool(enabled));
        map.insert("builtin".into(), Value::Bool(builtin));
        map.insert("files".into(), Value::Array(files));
        out.push(Value::Object(map));
    }
    Ok(out)
}

fn read_chapter_by_uid(db: &Connection, ch_uid: i64) -> Result<Value, String> {
    let row = db
        .query_row(
            "SELECT id, title, plan, content, summary, memory_hash, style_id, editor_start, editor_end, editor_scroll_top, updated_at
             FROM chapters WHERE uid=?1",
            params![ch_uid],
            |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, String>(2)?,
                    r.get::<_, String>(3)?,
                    r.get::<_, String>(4)?,
                    r.get::<_, Option<String>>(5)?,
                    r.get::<_, String>(6)?,
                    r.get::<_, Option<i64>>(7)?,
                    r.get::<_, Option<i64>>(8)?,
                    r.get::<_, Option<f64>>(9)?,
                    r.get::<_, String>(10)?,
                ))
            },
        )
        .map_err(err)?;
    let versions = {
        let mut stmt = db
            .prepare("SELECT id, content, created_at, label FROM chapter_versions WHERE chapter_uid=?1 ORDER BY sort_order")
            .map_err(err)?;
        let rows = stmt
            .query_map(params![ch_uid], |r| {
                Ok(json!({
                    "id": r.get::<_, String>(0)?,
                    "content": r.get::<_, String>(1)?,
                    "createdAt": r.get::<_, String>(2)?,
                    "label": r.get::<_, String>(3)?,
                }))
            })
            .map_err(err)?;
        rows.collect::<Result<Vec<_>, _>>().map_err(err)?
    };
    let materials = read_strings(db, "SELECT material_id FROM chapter_materials WHERE chapter_uid=?1 ORDER BY sort_order", params![ch_uid])?;
    let mut map = Map::new();
    map.insert("id".into(), Value::String(row.0));
    map.insert("title".into(), Value::String(row.1));
    map.insert("plan".into(), Value::String(row.2));
    map.insert("content".into(), Value::String(row.3));
    map.insert("summary".into(), Value::String(row.4));
    if let Some(h) = row.5 { map.insert("memoryHash".into(), Value::String(h)); }
    map.insert("styleId".into(), Value::String(row.6));
    if let (Some(st), Some(en), Some(sc)) = (row.7, row.8, row.9) {
        map.insert("editorPosition".into(), json!({ "start": st, "end": en, "scrollTop": sc }));
    }
    if !materials.is_empty() { map.insert("materialIds".into(), Value::Array(materials)); }
    map.insert("versions".into(), Value::Array(versions));
    map.insert("updatedAt".into(), Value::String(row.10));
    Ok(Value::Object(map))
}

fn read_notes(db: &Connection, project_id: &str, deleted_chapter_uid: Option<i64>) -> Result<Vec<Value>, String> {
    let sql = if deleted_chapter_uid.is_some() {
        "SELECT id, kind, title, body, chapter_id, status, relation_source_id, relation_target_id, graph_x, graph_y
         FROM notes WHERE project_id=?1 AND deleted_chapter_uid=?2 ORDER BY sort_order"
    } else {
        "SELECT id, kind, title, body, chapter_id, status, relation_source_id, relation_target_id, graph_x, graph_y
         FROM notes WHERE project_id=?1 AND deleted_chapter_uid IS NULL ORDER BY sort_order"
    };
    let mut stmt = db.prepare(sql).map_err(err)?;
    let mapper = |r: &rusqlite::Row<'_>| {
        let mut map = Map::new();
        map.insert("id".into(), Value::String(r.get(0)?));
        map.insert("kind".into(), Value::String(r.get(1)?));
        map.insert("title".into(), Value::String(r.get(2)?));
        map.insert("body".into(), Value::String(r.get(3)?));
        map.insert("chapterId".into(), Value::String(r.get(4)?));
        map.insert("status".into(), Value::String(r.get(5)?));
        if let (Some(src), Some(tgt)) = (r.get::<_, Option<String>>(6)?, r.get::<_, Option<String>>(7)?) {
            map.insert("relation".into(), json!({ "sourceId": src, "targetId": tgt }));
        }
        if let (Some(x), Some(y)) = (r.get::<_, Option<f64>>(8)?, r.get::<_, Option<f64>>(9)?) {
            map.insert("graphPosition".into(), json!({ "x": x, "y": y }));
        }
        Ok(Value::Object(map))
    };
    let rows = if let Some(ch_uid) = deleted_chapter_uid {
        stmt.query_map(params![project_id, ch_uid], mapper).map_err(err)?.collect::<Result<Vec<_>, _>>()
    } else {
        stmt.query_map(params![project_id], mapper).map_err(err)?.collect::<Result<Vec<_>, _>>()
    };
    rows.map_err(err)
}

fn read_project(db: &Connection, project_id: &str) -> Result<Value, String> {
    let row = db
        .query_row(
            "SELECT writing_chapter_id, title, form, genre, theme, audience, target_words, synopsis, outline, cover, cover_draft_selected_id, style_id, created_at, updated_at
             FROM projects WHERE id=?1",
            params![project_id],
            |r| {
                Ok((
                    r.get::<_, Option<String>>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, String>(2)?,
                    r.get::<_, String>(3)?,
                    r.get::<_, String>(4)?,
                    r.get::<_, String>(5)?,
                    r.get::<_, i64>(6)?,
                    r.get::<_, String>(7)?,
                    r.get::<_, String>(8)?,
                    r.get::<_, String>(9)?,
                    r.get::<_, Option<String>>(10)?,
                    r.get::<_, String>(11)?,
                    r.get::<_, String>(12)?,
                    r.get::<_, String>(13)?,
                ))
            },
        )
        .map_err(err)?;

    let ref_ids = read_strings(db, "SELECT reference_id FROM project_references WHERE project_id=?1 ORDER BY sort_order", params![project_id])?;
    let skill_ids = read_strings(db, "SELECT skill_id FROM project_skills WHERE project_id=?1 ORDER BY sort_order", params![project_id])?;
    let skill_pins = read_skill_pins(db, "project_skill_pins", "project_skill_pin_tasks", "project_skill_pin_files", "project_id", params![project_id])?;

    let ch_uids: Vec<i64> = {
        let mut stmt = db.prepare("SELECT uid FROM chapters WHERE project_id=?1 AND is_deleted=0 ORDER BY sort_order").map_err(err)?;
        let rows = stmt.query_map(params![project_id], |r| r.get(0)).map_err(err)?;
        rows.collect::<Result<Vec<_>, _>>().map_err(err)?
    };
    let mut chapters = Vec::with_capacity(ch_uids.len());
    for uid in ch_uids {
        chapters.push(read_chapter_by_uid(db, uid)?);
    }
    let notes = read_notes(db, project_id, None)?;

    let memory_sources = {
        let mut stmt = db
            .prepare("SELECT id, chapter_id, kind, title, body, origin, subject, phase, hash, evidence_quote, evidence_start, retired FROM memory_sources WHERE project_id=?1 ORDER BY sort_order")
            .map_err(err)?;
        let rows = stmt
            .query_map(params![project_id], |r| {
                let mut m = Map::new();
                m.insert("id".into(), Value::String(r.get(0)?));
                m.insert("chapterId".into(), Value::String(r.get(1)?));
                m.insert("kind".into(), Value::String(r.get(2)?));
                m.insert("title".into(), Value::String(r.get(3)?));
                m.insert("body".into(), Value::String(r.get(4)?));
                m.insert("origin".into(), Value::String(r.get(5)?));
                if let Some(v) = r.get::<_, Option<String>>(6)? { m.insert("subject".into(), Value::String(v)); }
                if let Some(v) = r.get::<_, Option<String>>(7)? { m.insert("phase".into(), Value::String(v)); }
                if let Some(v) = r.get::<_, Option<String>>(8)? { m.insert("hash".into(), Value::String(v)); }
                if let (Some(q), Some(st)) = (r.get::<_, Option<String>>(9)?, r.get::<_, Option<i64>>(10)?) {
                    m.insert("evidence".into(), json!({ "quote": q, "start": st }));
                }
                if let Some(v) = r.get::<_, Option<i64>>(11)? { m.insert("retired".into(), Value::Bool(v != 0)); }
                Ok(Value::Object(m))
            })
            .map_err(err)?;
        rows.collect::<Result<Vec<_>, _>>().map_err(err)?
    };
    let memory_links = {
        let mut stmt = db
            .prepare("SELECT id, from_id, to_id, kind, reason, origin, historical, review_result, review_from_hash, review_to_hash FROM memory_links WHERE project_id=?1 ORDER BY sort_order")
            .map_err(err)?;
        let rows = stmt
            .query_map(params![project_id], |r| {
                let mut m = Map::new();
                m.insert("id".into(), Value::String(r.get(0)?));
                m.insert("fromId".into(), Value::String(r.get(1)?));
                m.insert("toId".into(), Value::String(r.get(2)?));
                m.insert("kind".into(), Value::String(r.get(3)?));
                m.insert("reason".into(), Value::String(r.get(4)?));
                m.insert("origin".into(), Value::String(r.get(5)?));
                if let Some(v) = r.get::<_, Option<i64>>(6)? { m.insert("historical".into(), Value::Bool(v != 0)); }
                if let (Some(res), Some(fh), Some(th)) = (r.get::<_, Option<String>>(7)?, r.get::<_, Option<String>>(8)?, r.get::<_, Option<String>>(9)?) {
                    m.insert("review".into(), json!({ "result": res, "fromHash": fh, "toHash": th }));
                }
                Ok(Value::Object(m))
            })
            .map_err(err)?;
        rows.collect::<Result<Vec<_>, _>>().map_err(err)?
    };

    let mut map = Map::new();
    map.insert("id".into(), Value::String(project_id.to_owned()));
    if let Some(wc) = row.0 { map.insert("writingChapterId".into(), Value::String(wc)); }
    map.insert("title".into(), Value::String(row.1));
    map.insert("form".into(), Value::String(row.2));
    map.insert("genre".into(), Value::String(row.3));
    map.insert("theme".into(), Value::String(row.4));
    map.insert("audience".into(), Value::String(row.5));
    map.insert("targetWords".into(), json!(row.6));
    map.insert("synopsis".into(), Value::String(row.7));
    map.insert("outline".into(), Value::String(row.8));
    map.insert("cover".into(), Value::String(row.9));
    if let Some(selected_id) = row.10 {
        let mut stmt = db.prepare("SELECT id, instruction, prompt, data_url, created_at FROM project_cover_draft_rounds WHERE project_id=?1 ORDER BY sort_order").map_err(err)?;
        let rounds = stmt
            .query_map(params![project_id], |r| {
                Ok(json!({
                    "id": r.get::<_, String>(0)?,
                    "instruction": r.get::<_, String>(1)?,
                    "prompt": r.get::<_, String>(2)?,
                    "dataUrl": r.get::<_, String>(3)?,
                    "createdAt": r.get::<_, String>(4)?,
                }))
            })
            .map_err(err)?
            .collect::<Result<Vec<_>, _>>()
            .map_err(err)?;
        map.insert("coverDraft".into(), json!({ "selectedId": selected_id, "rounds": rounds }));
    }
    map.insert("styleId".into(), Value::String(row.11));
    map.insert("referenceIds".into(), Value::Array(ref_ids));
    map.insert("skillIds".into(), Value::Array(skill_ids));
    if !skill_pins.is_empty() { map.insert("skillPins".into(), Value::Array(skill_pins)); }
    map.insert("chapters".into(), Value::Array(chapters));
    map.insert("notes".into(), Value::Array(notes));
    if !memory_sources.is_empty() { map.insert("memorySources".into(), Value::Array(memory_sources)); }
    if !memory_links.is_empty() { map.insert("memoryLinks".into(), Value::Array(memory_links)); }
    map.insert("createdAt".into(), Value::String(row.12));
    map.insert("updatedAt".into(), Value::String(row.13));
    Ok(Value::Object(map))
}

fn read_scores_and_annotations(db: &Connection, owner_kind: &str, owner_id: i64) -> Result<(Vec<Value>, Vec<Value>), String> {
    let scores = {
        let mut stmt = db.prepare("SELECT num_value, is_empty FROM job_training_scores WHERE owner_kind=?1 AND owner_id=?2 ORDER BY sort_order").map_err(err)?;
        let rows = stmt
            .query_map(params![owner_kind, owner_id], |r| {
                let empty: i64 = r.get(1)?;
                if empty != 0 { Ok(Value::String(String::new())) } else { Ok(json!(r.get::<_, f64>(0)?)) }
            })
            .map_err(err)?;
        rows.collect::<Result<Vec<_>, _>>().map_err(err)?
    };
    let annotations = {
        let mut stmt = db.prepare("SELECT case_index, target, start_pos, end_pos, quote, feedback FROM job_training_annotations WHERE owner_kind=?1 AND owner_id=?2 ORDER BY sort_order").map_err(err)?;
        let rows = stmt
            .query_map(params![owner_kind, owner_id], |r| {
                Ok(json!({
                    "caseIndex": r.get::<_, i64>(0)?,
                    "target": r.get::<_, String>(1)?,
                    "start": r.get::<_, i64>(2)?,
                    "end": r.get::<_, i64>(3)?,
                    "quote": r.get::<_, String>(4)?,
                    "feedback": r.get::<_, String>(5)?,
                }))
            })
            .map_err(err)?;
        rows.collect::<Result<Vec<_>, _>>().map_err(err)?
    };
    Ok((scores, annotations))
}

fn read_job_by_uid(db: &Connection, job_uid: i64) -> Result<Value, String> {
    let mut stmt = db
        .prepare(
            "SELECT id, project_id, kind, hidden_from_task_list,
                    has_ai, ai_provider_id, ai_model, ai_effort, ai_temperature, ai_sampling, ai_max_tokens, ai_context_chars, ai_extra,
                    style_id, instruction, target_words, source_id, source_text, source_title, status, error,
                    preparation_base, skill_target_id, skill_target_snapshot,
                    novel_chat_base, novel_chat_before, novel_chat_applied_base, novel_chat_undone,
                    planning_chat_base,
                    has_training, training_skill_id, training_initial_skill, training_best_skill, training_best_score,
                    training_target_score, training_judge, training_original, training_chapter_title, training_mode,
                    training_parent_job_id, training_approved_at, training_review_round, training_review_feedback,
                    has_collection_task, collection_book_url, collection_title, collection_scope, collection_chapter_id,
                    collection_reference_id, collection_done, collection_total,
                    has_article_task, article_url, article_mode, article_page_title, article_page_url, article_page_text,
                    article_reference_id, article_done, article_total,
                    creation_draft_id, creation_round_id, creation_stage, created_at
             FROM jobs WHERE uid=?1",
        )
        .map_err(err)?;

    let mut map = stmt
        .query_row(params![job_uid], |r| {
            let mut m = Map::new();
            m.insert("id".into(), Value::String(r.get(0)?));
            m.insert("projectId".into(), Value::String(r.get(1)?));
            m.insert("kind".into(), Value::String(r.get(2)?));
            if let Some(v) = r.get::<_, Option<i64>>(3)? { m.insert("hiddenFromTaskList".into(), Value::Bool(v != 0)); }
            if r.get::<_, i64>(4)? != 0 {
                m.insert("ai".into(), json!({
                    "providerId": r.get::<_, Option<String>>(5)?.unwrap_or_default(),
                    "model": r.get::<_, Option<String>>(6)?.unwrap_or_default(),
                    "effort": r.get::<_, Option<String>>(7)?.unwrap_or_else(|| "default".into()),
                    "temperature": r.get::<_, Option<f64>>(8)?.unwrap_or(0.8),
                    "sampling": r.get::<_, Option<i64>>(9)?.unwrap_or(0) != 0,
                    "maxTokens": r.get::<_, Option<i64>>(10)?.unwrap_or(8192),
                    "contextChars": r.get::<_, Option<i64>>(11)?.unwrap_or(64000),
                    "extra": r.get::<_, Option<String>>(12)?.unwrap_or_else(|| "{}".into()),
                }));
            } else {
                m.insert("ai".into(), Value::Null);
            }
            m.insert("styleId".into(), Value::String(r.get(13)?));
            m.insert("instruction".into(), Value::String(r.get(14)?));
            if let Some(v) = r.get::<_, Option<i64>>(15)? { m.insert("targetWords".into(), json!(v)); }
            m.insert("sourceId".into(), Value::String(r.get(16)?));
            m.insert("sourceText".into(), Value::String(r.get(17)?));
            m.insert("sourceTitle".into(), Value::String(r.get(18)?));
            m.insert("status".into(), Value::String(r.get(19)?));
            m.insert("error".into(), Value::String(r.get(20)?));
            if let Some(v) = r.get::<_, Option<String>>(21)? { m.insert("preparationBase".into(), Value::String(v)); }
            if let (Some(id), Some(snap)) = (r.get::<_, Option<String>>(22)?, r.get::<_, Option<String>>(23)?) {
                m.insert("skillTarget".into(), json!({ "id": id, "snapshot": snap }));
            }
            if let Some(base) = r.get::<_, Option<String>>(24)? {
                let mut nc = Map::new();
                nc.insert("base".into(), Value::String(base));
                if let Some(v) = r.get::<_, Option<String>>(25)? { nc.insert("before".into(), Value::String(v)); }
                if let Some(v) = r.get::<_, Option<String>>(26)? { nc.insert("appliedBase".into(), Value::String(v)); }
                if let Some(v) = r.get::<_, Option<i64>>(27)? { nc.insert("undone".into(), Value::Bool(v != 0)); }
                m.insert("novelChat".into(), Value::Object(nc));
            }
            if let Some(base) = r.get::<_, Option<String>>(28)? {
                m.insert("planningChat".into(), json!({ "base": base, "previousJobIds": [] }));
            }
            if r.get::<_, i64>(29)? != 0 {
                let mut t = Map::new();
                t.insert("skillId".into(), Value::String(r.get::<_, Option<String>>(30)?.unwrap_or_default()));
                t.insert("initialSkill".into(), Value::String(r.get::<_, Option<String>>(31)?.unwrap_or_default()));
                t.insert("bestSkill".into(), Value::String(r.get::<_, Option<String>>(32)?.unwrap_or_default()));
                t.insert("bestScore".into(), json!(r.get::<_, Option<f64>>(33)?.unwrap_or(-1.0)));
                t.insert("targetScore".into(), json!(r.get::<_, Option<f64>>(34)?.unwrap_or(8.0)));
                t.insert("judge".into(), Value::String(r.get::<_, Option<String>>(35)?.unwrap_or_else(|| "human".into())));
                if let Some(v) = r.get::<_, Option<String>>(36)? { t.insert("original".into(), Value::String(v)); }
                if let Some(v) = r.get::<_, Option<String>>(37)? { t.insert("chapterTitle".into(), Value::String(v)); }
                if let Some(v) = r.get::<_, Option<String>>(38)? { t.insert("mode".into(), Value::String(v)); }
                if let Some(v) = r.get::<_, Option<String>>(39)? { t.insert("parentJobId".into(), Value::String(v)); }
                if let Some(v) = r.get::<_, Option<String>>(40)? { t.insert("approvedAt".into(), Value::String(v)); }
                if let Some(round) = r.get::<_, Option<i64>>(41)? {
                    t.insert("review".into(), json!({ "round": round, "feedback": r.get::<_, Option<String>>(42)?.unwrap_or_default(), "scores": [], "annotations": [] }));
                }
                m.insert("training".into(), Value::Object(t));
            }
            if r.get::<_, i64>(43)? != 0 {
                m.insert("collectionTask".into(), json!({
                    "bookUrl": r.get::<_, Option<String>>(44)?.unwrap_or_default(),
                    "title": r.get::<_, Option<String>>(45)?.unwrap_or_default(),
                    "scope": r.get::<_, Option<String>>(46)?.unwrap_or_default(),
                    "chapterId": r.get::<_, Option<String>>(47)?.unwrap_or_default(),
                    "referenceId": r.get::<_, Option<String>>(48)?.unwrap_or_default(),
                    "done": r.get::<_, Option<i64>>(49)?.unwrap_or(0),
                    "total": r.get::<_, Option<i64>>(50)?.unwrap_or(0),
                }));
            }
            if r.get::<_, i64>(51)? != 0 {
                let mut a = Map::new();
                a.insert("url".into(), Value::String(r.get::<_, Option<String>>(52)?.unwrap_or_default()));
                a.insert("mode".into(), Value::String(r.get::<_, Option<String>>(53)?.unwrap_or_default()));
                if let (Some(pt), Some(pu), Some(px)) = (r.get::<_, Option<String>>(54)?, r.get::<_, Option<String>>(55)?, r.get::<_, Option<String>>(56)?) {
                    a.insert("page".into(), json!({ "title": pt, "url": pu, "text": px, "chapters": [] }));
                }
                a.insert("referenceId".into(), Value::String(r.get::<_, Option<String>>(57)?.unwrap_or_default()));
                a.insert("done".into(), json!(r.get::<_, Option<i64>>(58)?.unwrap_or(0)));
                a.insert("total".into(), json!(r.get::<_, Option<i64>>(59)?.unwrap_or(0)));
                a.insert("links".into(), Value::Array(vec![]));
                m.insert("articleTask".into(), Value::Object(a));
            }
            if let (Some(d), Some(ri), Some(st)) = (r.get::<_, Option<String>>(60)?, r.get::<_, Option<String>>(61)?, r.get::<_, Option<String>>(62)?) {
                m.insert("creationTask".into(), json!({ "draftId": d, "roundId": ri, "stage": st }));
            }
            m.insert("createdAt".into(), Value::String(r.get(63)?));
            Ok(m)
        })
        .map_err(err)?;

    let cleared = read_strings(db, "SELECT value FROM job_string_list WHERE job_uid=?1 AND list_kind='cleared_chapters' ORDER BY sort_order", params![job_uid])?;
    if !cleared.is_empty() { map.insert("clearedChatChapterIds".into(), Value::Array(cleared)); }
    let skill_ids = read_strings(db, "SELECT value FROM job_string_list WHERE job_uid=?1 AND list_kind='skill_ids' ORDER BY sort_order", params![job_uid])?;
    if !skill_ids.is_empty() { map.insert("skillIds".into(), Value::Array(skill_ids)); }
    if let Some(Value::Object(nc)) = map.get_mut("novelChat") {
        let prev = read_strings(db, "SELECT value FROM job_string_list WHERE job_uid=?1 AND list_kind='novel_prev_jobs' ORDER BY sort_order", params![job_uid])?;
        nc.insert("previousJobIds".into(), Value::Array(prev));
    }
    if let Some(Value::Object(pc)) = map.get_mut("planningChat") {
        let prev = read_strings(db, "SELECT value FROM job_string_list WHERE job_uid=?1 AND list_kind='planning_prev_jobs' ORDER BY sort_order", params![job_uid])?;
        pc.insert("previousJobIds".into(), Value::Array(prev));
    }
    let pins = read_skill_pins(db, "job_skill_pins", "job_skill_pin_tasks", "job_skill_pin_files", "job_uid", params![job_uid])?;
    if !pins.is_empty() { map.insert("skillPins".into(), Value::Array(pins)); }

    let load_rule = |role: &str| -> Result<Option<Value>, String> {
        db.query_row(
            "SELECT id, name, site_url, encoding, catalog_title_selector, chapter_link_selector, chapter_title_selector, content_selector, exclude_selector,
                    has_search, search_url, search_method, search_body, search_encoding, search_result_selector, search_title_selector, search_link_selector,
                    search_author_selector, search_intro_selector, search_next_selector, search_empty_selector, catalog_link_selector
             FROM job_article_rules WHERE job_uid=?1 AND role=?2",
            params![job_uid, role],
            |r| read_article_rule_from_row(r, 0),
        )
        .optional()
        .map_err(err)
    };
    if let Some(Value::Object(col)) = map.get_mut("collectionTask")
        && let Some(rule) = load_rule("collection")?
    {
        col.insert("rule".into(), rule);
    }
    if let Some(Value::Object(art)) = map.get_mut("articleTask") {
        if let Some(rule) = load_rule("article")? {
            art.insert("rule".into(), rule);
        }
        let load_links = |kind: &str| -> Result<Vec<Value>, String> {
            let mut st = db.prepare("SELECT title, url FROM job_article_links WHERE job_uid=?1 AND list_kind=?2 ORDER BY sort_order").map_err(err)?;
            let rows = st.query_map(params![job_uid, kind], |r| Ok(json!({ "title": r.get::<_, String>(0)?, "url": r.get::<_, String>(1)? }))).map_err(err)?;
            rows.collect::<Result<Vec<_>, _>>().map_err(err)
        };
        art.insert("links".into(), Value::Array(load_links("links")?));
        if let Some(Value::Object(page)) = art.get_mut("page") {
            page.insert("chapters".into(), Value::Array(load_links("page_chapters")?));
        }
    }

    if let Some(Value::Object(t)) = map.get_mut("training") {
        let cases = {
            let mut st = db.prepare("SELECT title, brief, original FROM job_training_cases WHERE job_uid=?1 ORDER BY sort_order").map_err(err)?;
            let rows = st.query_map(params![job_uid], |r| Ok(json!({ "title": r.get::<_, String>(0)?, "brief": r.get::<_, String>(1)?, "original": r.get::<_, String>(2)? }))).map_err(err)?;
            rows.collect::<Result<Vec<_>, _>>().map_err(err)?
        };
        t.insert("cases".into(), Value::Array(cases));
        let rfiles = read_files(db, "SELECT path, content FROM job_training_resource_files WHERE job_uid=?1 ORDER BY sort_order", params![job_uid])?;
        if !rfiles.is_empty() { t.insert("resourceFiles".into(), Value::Array(rfiles)); }
        let eval_rows = {
            let mut st = db.prepare("SELECT uid, round, feedback, decision, source, satisfied FROM job_training_evaluations WHERE job_uid=?1 ORDER BY sort_order").map_err(err)?;
            let rows = st.query_map(params![job_uid], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, i64>(1)?, r.get::<_, String>(2)?, r.get::<_, String>(3)?, r.get::<_, String>(4)?, r.get::<_, Option<i64>>(5)?))).map_err(err)?;
            rows.collect::<Result<Vec<_>, _>>().map_err(err)?
        };
        let mut evals = Vec::with_capacity(eval_rows.len());
        for (e_uid, round, feedback, decision, source, satisfied) in eval_rows {
            let (scores, annotations) = read_scores_and_annotations(db, "evaluation", e_uid)?;
            let mut e = Map::new();
            e.insert("round".into(), json!(round));
            e.insert("scores".into(), Value::Array(scores));
            e.insert("feedback".into(), Value::String(feedback));
            e.insert("decision".into(), Value::String(decision));
            e.insert("source".into(), Value::String(source));
            if !annotations.is_empty() { e.insert("annotations".into(), Value::Array(annotations)); }
            if let Some(sat) = satisfied { e.insert("satisfied".into(), Value::Bool(sat != 0)); }
            evals.push(Value::Object(e));
        }
        t.insert("evaluations".into(), Value::Array(evals));
        if let Some(Value::Object(rev)) = t.get_mut("review") {
            let (scores, annotations) = read_scores_and_annotations(db, "review", job_uid)?;
            rev.insert("scores".into(), Value::Array(scores));
            rev.insert("annotations".into(), Value::Array(annotations));
        }
    }

    let step_rows = {
        let mut st = db
            .prepare(
                "SELECT uid, id, chapter_id, title, status, output, reasoning,
                        exec_summary, exec_started_at, exec_finished_at, research_profile,
                        base_content, base_plan, selection, selection_start, selection_end,
                        section, aggregate, intermediate, stage, round, case_index, adoption_content
                 FROM job_steps WHERE job_uid=?1 ORDER BY sort_order",
            )
            .map_err(err)?;
        let rows = st
            .query_map(params![job_uid], |r| {
                let mut m = Map::new();
                m.insert("id".into(), Value::String(r.get(1)?));
                m.insert("chapterId".into(), Value::String(r.get(2)?));
                m.insert("title".into(), Value::String(r.get(3)?));
                m.insert("status".into(), Value::String(r.get(4)?));
                m.insert("output".into(), Value::String(r.get(5)?));
                if let Some(v) = r.get::<_, Option<String>>(6)? { m.insert("reasoning".into(), Value::String(v)); }
                if let (Some(sum), Some(start)) = (r.get::<_, Option<String>>(7)?, r.get::<_, Option<String>>(8)?) {
                    let mut ex = Map::new();
                    ex.insert("summary".into(), Value::String(sum));
                    ex.insert("startedAt".into(), Value::String(start));
                    if let Some(fin) = r.get::<_, Option<String>>(9)? { ex.insert("finishedAt".into(), Value::String(fin)); }
                    ex.insert("skills".into(), Value::Array(vec![]));
                    m.insert("execution".into(), Value::Object(ex));
                }
                if let Some(prof) = r.get::<_, Option<String>>(10)? {
                    m.insert("research".into(), json!({ "profile": prof, "mechanisms": [] }));
                }
                m.insert("baseContent".into(), Value::String(r.get(11)?));
                m.insert("basePlan".into(), Value::String(r.get(12)?));
                m.insert("selection".into(), Value::String(r.get(13)?));
                m.insert("selectionStart".into(), json!(r.get::<_, i64>(14)?));
                m.insert("selectionEnd".into(), json!(r.get::<_, i64>(15)?));
                m.insert("section".into(), Value::String(r.get(16)?));
                m.insert("aggregate".into(), Value::Bool(r.get::<_, i64>(17)? != 0));
                m.insert("intermediate".into(), Value::Bool(r.get::<_, i64>(18)? != 0));
                if let Some(v) = r.get::<_, Option<String>>(19)? { m.insert("stage".into(), Value::String(v)); }
                if let Some(v) = r.get::<_, Option<i64>>(20)? { m.insert("round".into(), json!(v)); }
                if let Some(v) = r.get::<_, Option<i64>>(21)? { m.insert("caseIndex".into(), json!(v)); }
                if let Some(content) = r.get::<_, Option<String>>(22)? {
                    m.insert("paragraphAdoption".into(), json!({ "content": content, "selected": [] }));
                }
                Ok((r.get::<_, i64>(0)?, m))
            })
            .map_err(err)?;
        rows.collect::<Result<Vec<_>, _>>().map_err(err)?
    };
    let mut steps = Vec::with_capacity(step_rows.len());
    for (step_uid, mut sm) in step_rows {
        let input_ids = read_strings(db, "SELECT input_id FROM job_step_input_ids WHERE step_uid=?1 ORDER BY sort_order", params![step_uid])?;
        if !input_ids.is_empty() { sm.insert("inputIds".into(), Value::Array(input_ids)); }
        let issues = {
            let mut st = db.prepare("SELECT id, category, quote, paragraph, reason, suggestion, replacement, start_pos, status, checked_hash, checked_text, resolved_hash FROM job_step_review_issues WHERE step_uid=?1 ORDER BY sort_order").map_err(err)?;
            let rows = st.query_map(params![step_uid], |r| {
                let mut im = Map::new();
                im.insert("id".into(), Value::String(r.get(0)?));
                im.insert("category".into(), Value::String(r.get(1)?));
                im.insert("quote".into(), Value::String(r.get(2)?));
                if let Some(v) = r.get::<_, Option<i64>>(3)? { im.insert("paragraph".into(), json!(v)); }
                im.insert("reason".into(), Value::String(r.get(4)?));
                im.insert("suggestion".into(), Value::String(r.get(5)?));
                if let Some(v) = r.get::<_, Option<String>>(6)? { im.insert("replacement".into(), Value::String(v)); }
                im.insert("start".into(), json!(r.get::<_, i64>(7)?));
                im.insert("status".into(), Value::String(r.get(8)?));
                if let (Some(h), Some(t)) = (r.get::<_, Option<String>>(9)?, r.get::<_, Option<String>>(10)?) {
                    im.insert("checked".into(), json!({ "hash": h, "text": t }));
                }
                if let Some(v) = r.get::<_, Option<String>>(11)? { im.insert("resolvedHash".into(), Value::String(v)); }
                Ok(Value::Object(im))
            }).map_err(err)?;
            rows.collect::<Result<Vec<_>, _>>().map_err(err)?
        };
        if !issues.is_empty() { sm.insert("reviewIssues".into(), Value::Array(issues)); }
        if let Some(Value::Object(ad)) = sm.get_mut("paragraphAdoption") {
            let edits = {
                let mut st = db.prepare("SELECT para_index, text FROM job_step_adoption_edits WHERE step_uid=?1 ORDER BY sort_order").map_err(err)?;
                let rows = st.query_map(params![step_uid], |r| Ok(json!({ "index": r.get::<_, i64>(0)?, "text": r.get::<_, String>(1)? }))).map_err(err)?;
                rows.collect::<Result<Vec<_>, _>>().map_err(err)?
            };
            if !edits.is_empty() { ad.insert("edits".into(), Value::Array(edits)); }
            let selected = {
                let mut st = db.prepare("SELECT para_index FROM job_step_adoption_selected WHERE step_uid=?1 ORDER BY sort_order").map_err(err)?;
                let rows = st.query_map(params![step_uid], |r| Ok(json!(r.get::<_, i64>(0)?))).map_err(err)?;
                rows.collect::<Result<Vec<_>, _>>().map_err(err)?
            };
            ad.insert("selected".into(), Value::Array(selected));
        }
        if let Some(Value::Object(ex)) = sm.get_mut("execution") {
            let sk_rows = {
                let mut st = db.prepare("SELECT uid, id, name, version, automatic FROM job_step_exec_skills WHERE step_uid=?1 ORDER BY sort_order").map_err(err)?;
                let rows = st.query_map(params![step_uid], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?, r.get::<_, String>(2)?, r.get::<_, String>(3)?, r.get::<_, Option<i64>>(4)?))).map_err(err)?;
                rows.collect::<Result<Vec<_>, _>>().map_err(err)?
            };
            let mut skills = Vec::with_capacity(sk_rows.len());
            for (ex_uid, id, name, version, automatic) in sk_rows {
                let files = read_strings(db, "SELECT path FROM job_step_exec_skill_files WHERE exec_skill_uid=?1 ORDER BY sort_order", params![ex_uid])?;
                let contents = read_files(db, "SELECT path, content FROM job_step_exec_skill_contents WHERE exec_skill_uid=?1 ORDER BY sort_order", params![ex_uid])?;
                let mut s = Map::new();
                s.insert("id".into(), Value::String(id));
                s.insert("name".into(), Value::String(name));
                s.insert("version".into(), Value::String(version));
                if let Some(a) = automatic { s.insert("automatic".into(), Value::Bool(a != 0)); }
                s.insert("files".into(), Value::Array(files));
                if !contents.is_empty() { s.insert("contents".into(), Value::Array(contents)); }
                skills.push(Value::Object(s));
            }
            ex.insert("skills".into(), Value::Array(skills));
        }
        if let Some(Value::Object(res)) = sm.get_mut("research") {
            let mech_rows = {
                let mut st = db.prepare("SELECT uid, title, category, trigger_text, effect, example, avoid, check_text FROM job_step_research_mechanisms WHERE step_uid=?1 ORDER BY sort_order").map_err(err)?;
                let rows = st.query_map(params![step_uid], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?, r.get::<_, String>(2)?, r.get::<_, String>(3)?, r.get::<_, String>(4)?, r.get::<_, String>(5)?, r.get::<_, String>(6)?, r.get::<_, String>(7)?))).map_err(err)?;
                rows.collect::<Result<Vec<_>, _>>().map_err(err)?
            };
            let mut mechanisms = Vec::with_capacity(mech_rows.len());
            for (m_uid, title, category, trigger, effect, example, avoid, check) in mech_rows {
                let msteps = read_strings(db, "SELECT step_text FROM job_step_research_steps WHERE mechanism_uid=?1 ORDER BY sort_order", params![m_uid])?;
                let evidence = {
                    let mut st = db.prepare("SELECT start_pos, end_pos, quote FROM job_step_research_evidence WHERE mechanism_uid=?1 ORDER BY sort_order").map_err(err)?;
                    let rows = st.query_map(params![m_uid], |r| {
                        let mut em = Map::new();
                        em.insert("start".into(), json!(r.get::<_, i64>(0)?));
                        if let Some(e) = r.get::<_, Option<i64>>(1)? { em.insert("end".into(), json!(e)); }
                        if let Some(q) = r.get::<_, Option<String>>(2)? { em.insert("quote".into(), Value::String(q)); }
                        Ok(Value::Object(em))
                    }).map_err(err)?;
                    rows.collect::<Result<Vec<_>, _>>().map_err(err)?
                };
                mechanisms.push(json!({
                    "title": title, "category": category, "trigger": trigger, "steps": msteps,
                    "effect": effect, "example": example, "avoid": avoid, "check": check, "evidence": evidence,
                }));
            }
            res.insert("mechanisms".into(), Value::Array(mechanisms));
        }
        steps.push(Value::Object(sm));
    }
    map.insert("steps".into(), Value::Array(steps));
    Ok(Value::Object(map))
}

pub fn load_workspace(db: &Connection) -> Result<Option<Value>, String> {
    let settings = db
        .query_row(
            "SELECT schema_version, proxy_mode, proxy_url, ai_provider_id, ai_model, ai_effort,
                    image_provider_id, image_model, cover_size, cover_quality,
                    editor_font_size, editor_background_color, editor_directory_width, editor_tools_width,
                    article_rules_revision, active_project_id, updated_at
             FROM app_settings WHERE id=1",
            [],
            |r| {
                Ok((
                    r.get::<_, i64>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, String>(2)?,
                    r.get::<_, String>(3)?,
                    r.get::<_, String>(4)?,
                    r.get::<_, String>(5)?,
                    r.get::<_, String>(6)?,
                    r.get::<_, String>(7)?,
                    r.get::<_, String>(8)?,
                    r.get::<_, String>(9)?,
                    r.get::<_, i64>(10)?,
                    r.get::<_, String>(11)?,
                    r.get::<_, i64>(12)?,
                    r.get::<_, i64>(13)?,
                    r.get::<_, i64>(14)?,
                    r.get::<_, String>(15)?,
                    r.get::<_, String>(16)?,
                ))
            },
        )
        .optional()
        .map_err(err)?;

    let Some(st) = settings else {
        return Ok(None);
    };

    let history = read_strings(db, "SELECT query FROM book_search_history ORDER BY sort_order", [])?;

    let providers = {
        let rows = {
            let mut q = db
                .prepare("SELECT id, name, protocol, base_url, cli_preset, cli_command, cli_args, has_key, enabled, concurrency, max_retries, adv_temperature, adv_sampling, adv_max_tokens, adv_context_chars, adv_extra FROM providers ORDER BY sort_order")
                .map_err(err)?;
            let mapped = q.query_map([], |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, String>(2)?,
                    r.get::<_, String>(3)?,
                    r.get::<_, Option<String>>(4)?,
                    r.get::<_, Option<String>>(5)?,
                    r.get::<_, Option<String>>(6)?,
                    r.get::<_, i64>(7)? != 0,
                    r.get::<_, i64>(8)? != 0,
                    r.get::<_, Option<i64>>(9)?,
                    r.get::<_, i64>(10)?,
                    r.get::<_, f64>(11)?,
                    r.get::<_, i64>(12)? != 0,
                    r.get::<_, i64>(13)?,
                    r.get::<_, i64>(14)?,
                    r.get::<_, String>(15)?,
                ))
            }).map_err(err)?;
            mapped.collect::<Result<Vec<_>, _>>().map_err(err)?
        };
        let mut out = Vec::with_capacity(rows.len());
        for (id, name, protocol, base_url, cli_preset, cli_cmd, cli_args, has_key, enabled, concurrency, max_retries, temp, samp, max_tok, ctx_chars, extra) in rows {
            let models = read_strings(db, "SELECT model FROM provider_models WHERE provider_id=?1 ORDER BY sort_order", params![id])?;
            let mut p = Map::new();
            p.insert("id".into(), Value::String(id));
            p.insert("name".into(), Value::String(name));
            p.insert("protocol".into(), Value::String(protocol));
            p.insert("baseUrl".into(), Value::String(base_url));
            if let Some(preset) = cli_preset {
                p.insert("cli".into(), json!({ "preset": preset, "command": cli_cmd.unwrap_or_default(), "args": cli_args.unwrap_or_default() }));
            }
            p.insert("hasKey".into(), Value::Bool(has_key));
            p.insert("models".into(), Value::Array(models));
            p.insert("enabled".into(), Value::Bool(enabled));
            if let Some(c) = concurrency { p.insert("concurrency".into(), json!(c)); }
            p.insert("maxRetries".into(), json!(max_retries));
            p.insert("advanced".into(), json!({ "temperature": temp, "sampling": samp, "maxTokens": max_tok, "contextChars": ctx_chars, "extra": extra }));
            out.push(Value::Object(p));
        }
        out
    };

    let image_providers = {
        let rows = {
            let mut q = db.prepare("SELECT id, name, base_url, has_key, enabled FROM image_providers ORDER BY sort_order").map_err(err)?;
            let mapped = q.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?, r.get::<_, String>(2)?, r.get::<_, i64>(3)? != 0, r.get::<_, i64>(4)? != 0))).map_err(err)?;
            mapped.collect::<Result<Vec<_>, _>>().map_err(err)?
        };
        let mut out = Vec::with_capacity(rows.len());
        for (id, name, base_url, has_key, enabled) in rows {
            let models = read_strings(db, "SELECT model FROM image_provider_models WHERE provider_id=?1 ORDER BY sort_order", params![id])?;
            out.push(json!({ "id": id, "name": name, "baseUrl": base_url, "hasKey": has_key, "models": models, "enabled": enabled }));
        }
        out
    };

    let article_rules = {
        let mut q = db.prepare(
            "SELECT id, name, site_url, encoding, catalog_title_selector, chapter_link_selector, chapter_title_selector, content_selector, exclude_selector,
                    has_search, search_url, search_method, search_body, search_encoding, search_result_selector, search_title_selector, search_link_selector,
                    search_author_selector, search_intro_selector, search_next_selector, search_empty_selector, catalog_link_selector
             FROM article_rules ORDER BY sort_order",
        ).map_err(err)?;
        let rows = q.query_map([], |r| read_article_rule_from_row(r, 0)).map_err(err)?;
        rows.collect::<Result<Vec<_>, _>>().map_err(err)?
    };

    let skills = {
        let rows = {
            let mut q = db.prepare("SELECT id, name, description, resource_mode, origin_reference_id, extraction_job_id, source, version, enabled, builtin FROM skills ORDER BY sort_order").map_err(err)?;
            let mapped = q.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?, r.get::<_, String>(2)?, r.get::<_, Option<String>>(3)?, r.get::<_, Option<String>>(4)?, r.get::<_, Option<String>>(5)?, r.get::<_, String>(6)?, r.get::<_, String>(7)?, r.get::<_, i64>(8)? != 0, r.get::<_, i64>(9)? != 0))).map_err(err)?;
            mapped.collect::<Result<Vec<_>, _>>().map_err(err)?
        };
        let mut out = Vec::with_capacity(rows.len());
        for (id, name, desc, rm, or_ref, ej, source, version, enabled, builtin) in rows {
            let tasks = read_strings(db, "SELECT task FROM skill_tasks WHERE skill_id=?1 ORDER BY sort_order", params![id])?;
            let files = read_files(db, "SELECT path, content FROM skill_files WHERE skill_id=?1 ORDER BY sort_order", params![id])?;
            let rev_rows = {
                let mut rq = db.prepare("SELECT id, version, saved_at, meta_name, meta_description, meta_resource_mode FROM skill_revisions WHERE skill_id=?1 ORDER BY sort_order").map_err(err)?;
                let mapped = rq.query_map(params![id], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?, r.get::<_, String>(2)?, r.get::<_, Option<String>>(3)?, r.get::<_, Option<String>>(4)?, r.get::<_, Option<String>>(5)?))).map_err(err)?;
                mapped.collect::<Result<Vec<_>, _>>().map_err(err)?
            };
            let mut revisions = Vec::with_capacity(rev_rows.len());
            for (rev_id, rver, saved_at, mn, md, mrm) in rev_rows {
                let rfiles = read_files(db, "SELECT path, content FROM skill_revision_files WHERE revision_id=?1 ORDER BY sort_order", params![rev_id])?;
                let mut rev = Map::new();
                rev.insert("version".into(), Value::String(rver));
                rev.insert("savedAt".into(), Value::String(saved_at));
                rev.insert("files".into(), Value::Array(rfiles));
                if let (Some(name), Some(description)) = (mn, md) {
                    let rtasks = read_strings(db, "SELECT task FROM skill_revision_tasks WHERE revision_id=?1 ORDER BY sort_order", params![rev_id])?;
                    let mut meta = Map::new();
                    meta.insert("name".into(), Value::String(name));
                    meta.insert("description".into(), Value::String(description));
                    meta.insert("tasks".into(), Value::Array(rtasks));
                    if let Some(m) = mrm { meta.insert("resourceMode".into(), Value::String(m)); }
                    rev.insert("metadata".into(), Value::Object(meta));
                }
                revisions.push(Value::Object(rev));
            }
            let mut sm = Map::new();
            sm.insert("id".into(), Value::String(id));
            sm.insert("name".into(), Value::String(name));
            sm.insert("description".into(), Value::String(desc));
            if let Some(m) = rm { sm.insert("resourceMode".into(), Value::String(m)); }
            if let Some(v) = or_ref { sm.insert("originReferenceId".into(), Value::String(v)); }
            if let Some(v) = ej { sm.insert("extractionJobId".into(), Value::String(v)); }
            sm.insert("tasks".into(), Value::Array(tasks));
            sm.insert("source".into(), Value::String(source));
            sm.insert("version".into(), Value::String(version));
            sm.insert("enabled".into(), Value::Bool(enabled));
            sm.insert("builtin".into(), Value::Bool(builtin));
            sm.insert("files".into(), Value::Array(files));
            sm.insert("revisions".into(), Value::Array(revisions));
            out.push(Value::Object(sm));
        }
        out
    };

    let styles = {
        let mut q = db.prepare("SELECT id, name, content, source, created_at FROM styles ORDER BY sort_order").map_err(err)?;
        let rows = q.query_map([], |r| Ok(json!({ "id": r.get::<_, String>(0)?, "name": r.get::<_, String>(1)?, "content": r.get::<_, String>(2)?, "source": r.get::<_, String>(3)?, "createdAt": r.get::<_, String>(4)? }))).map_err(err)?;
        rows.collect::<Result<Vec<_>, _>>().map_err(err)?
    };

    let references = {
        let rows = {
            let mut q = db.prepare("SELECT id, title, source, kind, content, created_at, book_url FROM book_references ORDER BY sort_order").map_err(err)?;
            let mapped = q.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?, r.get::<_, String>(2)?, r.get::<_, String>(3)?, r.get::<_, String>(4)?, r.get::<_, String>(5)?, r.get::<_, Option<String>>(6)?))).map_err(err)?;
            mapped.collect::<Result<Vec<_>, _>>().map_err(err)?
        };
        let mut out = Vec::with_capacity(rows.len());
        for (id, title, source, kind, content, created_at, book_url) in rows {
            let mut rm = Map::new();
            rm.insert("id".into(), Value::String(id.clone()));
            rm.insert("title".into(), Value::String(title));
            rm.insert("source".into(), Value::String(source));
            rm.insert("kind".into(), Value::String(kind));
            rm.insert("content".into(), Value::String(content));
            rm.insert("createdAt".into(), Value::String(created_at));
            if let Some(u) = book_url { rm.insert("bookUrl".into(), Value::String(u)); }
            if let Some(rk) = db.query_row("SELECT platform, board, channel, category, source_url, collected_at, skipped FROM reference_rankings WHERE reference_id=?1", params![id], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?, r.get::<_, String>(2)?, r.get::<_, String>(3)?, r.get::<_, String>(4)?, r.get::<_, String>(5)?, r.get::<_, i64>(6)?))).optional().map_err(err)? {
                let book_rows = {
                    let mut bq = db.prepare("SELECT id, book_id, rank, title, author, genre, intro, words, status, url, cover_url FROM reference_ranking_books WHERE reference_id=?1 ORDER BY sort_order").map_err(err)?;
                    let mapped = bq.query_map(params![id], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?, r.get::<_, i64>(2)?, r.get::<_, String>(3)?, r.get::<_, String>(4)?, r.get::<_, String>(5)?, r.get::<_, String>(6)?, r.get::<_, String>(7)?, r.get::<_, String>(8)?, r.get::<_, String>(9)?, r.get::<_, Option<String>>(10)?))).map_err(err)?;
                    mapped.collect::<Result<Vec<_>, _>>().map_err(err)?
                };
                let mut books = Vec::with_capacity(book_rows.len());
                for (buid, bid, rank, bt, ba, bg, bi, bw, bs, bu, bc) in book_rows {
                    let metrics = {
                        let mut mq = db.prepare("SELECT label, value FROM reference_ranking_metrics WHERE ranking_book_id=?1 ORDER BY sort_order").map_err(err)?;
                        let mapped = mq.query_map(params![buid], |r| Ok(json!({ "label": r.get::<_, String>(0)?, "value": r.get::<_, String>(1)? }))).map_err(err)?;
                        mapped.collect::<Result<Vec<_>, _>>().map_err(err)?
                    };
                    let mut bm = Map::new();
                    bm.insert("id".into(), Value::String(bid));
                    bm.insert("rank".into(), json!(rank));
                    bm.insert("title".into(), Value::String(bt));
                    bm.insert("author".into(), Value::String(ba));
                    bm.insert("genre".into(), Value::String(bg));
                    bm.insert("intro".into(), Value::String(bi));
                    bm.insert("words".into(), Value::String(bw));
                    bm.insert("status".into(), Value::String(bs));
                    bm.insert("url".into(), Value::String(bu));
                    if let Some(c) = bc { bm.insert("coverUrl".into(), Value::String(c)); }
                    bm.insert("metrics".into(), Value::Array(metrics));
                    books.push(Value::Object(bm));
                }
                rm.insert("ranking".into(), json!({ "platform": rk.0, "board": rk.1, "channel": rk.2, "category": rk.3, "sourceUrl": rk.4, "collectedAt": rk.5, "skipped": rk.6, "books": books }));
            }
            if let Some((cbu, ct)) = db.query_row("SELECT catalog_book_url, catalog_title FROM reference_collections WHERE reference_id=?1", params![id], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))).optional().map_err(err)? {
                let cat_chapters = {
                    let mut cq = db.prepare("SELECT chapter_id, title, url, readable FROM reference_collection_catalog_chapters WHERE reference_id=?1 ORDER BY sort_order").map_err(err)?;
                    let mapped = cq.query_map(params![id], |r| Ok(json!({ "id": r.get::<_, String>(0)?, "title": r.get::<_, String>(1)?, "url": r.get::<_, String>(2)?, "readable": r.get::<_, i64>(3)? != 0 }))).map_err(err)?;
                    mapped.collect::<Result<Vec<_>, _>>().map_err(err)?
                };
                let cached = {
                    let mut cq = db.prepare("SELECT chapter_id, title, url, start_pos, end_pos FROM reference_collection_cached_chapters WHERE reference_id=?1 ORDER BY sort_order").map_err(err)?;
                    let mapped = cq.query_map(params![id], |r| Ok(json!({ "id": r.get::<_, String>(0)?, "title": r.get::<_, String>(1)?, "url": r.get::<_, String>(2)?, "start": r.get::<_, i64>(3)?, "end": r.get::<_, i64>(4)? }))).map_err(err)?;
                    mapped.collect::<Result<Vec<_>, _>>().map_err(err)?
                };
                rm.insert("collection".into(), json!({ "catalog": { "bookUrl": cbu, "title": ct, "chapters": cat_chapters }, "chapters": cached }));
            }
            out.push(Value::Object(rm));
        }
        out
    };

    let project_ids: Vec<String> = {
        let mut q = db.prepare("SELECT id FROM projects WHERE is_deleted=0 ORDER BY sort_order").map_err(err)?;
        let rows = q.query_map([], |r| r.get(0)).map_err(err)?;
        rows.collect::<Result<Vec<_>, _>>().map_err(err)?
    };
    let mut projects = Vec::with_capacity(project_ids.len());
    for pid in project_ids {
        projects.push(read_project(db, &pid)?);
    }

    let deleted_project_rows: Vec<(String, i64, String)> = {
        let mut q = db.prepare("SELECT id, deleted_index, deleted_at FROM projects WHERE is_deleted=1 ORDER BY sort_order").map_err(err)?;
        let rows = q.query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?))).map_err(err)?;
        rows.collect::<Result<Vec<_>, _>>().map_err(err)?
    };
    let mut deleted_projects = Vec::with_capacity(deleted_project_rows.len());
    for (pid, index, deleted_at) in deleted_project_rows {
        let project = read_project(db, &pid)?;
        let j_uids: Vec<i64> = {
            let mut q = db.prepare("SELECT uid FROM jobs WHERE scope='deleted_project' AND scope_project_id=?1 ORDER BY sort_order").map_err(err)?;
            let rows = q.query_map(params![pid], |r| r.get(0)).map_err(err)?;
            rows.collect::<Result<Vec<_>, _>>().map_err(err)?
        };
        let mut pjobs = Vec::with_capacity(j_uids.len());
        for ju in j_uids { pjobs.push(read_job_by_uid(db, ju)?); }
        deleted_projects.push(json!({ "project": project, "jobs": pjobs, "index": index, "deletedAt": deleted_at }));
    }

    let deleted_ch_rows: Vec<(i64, String, i64, Option<String>, Option<String>, String)> = {
        let mut q = db.prepare("SELECT uid, project_id, deleted_index, deleted_next_id, deleted_prev_id, deleted_at FROM chapters WHERE is_deleted=1 ORDER BY sort_order").map_err(err)?;
        let rows = q.query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?))).map_err(err)?;
        rows.collect::<Result<Vec<_>, _>>().map_err(err)?
    };
    let mut deleted_chapters = Vec::with_capacity(deleted_ch_rows.len());
    for (ch_uid, pid, index, next_id, prev_id, deleted_at) in deleted_ch_rows {
        let chapter = read_chapter_by_uid(db, ch_uid)?;
        let notes = read_notes(db, &pid, Some(ch_uid))?;
        let linked = read_strings(db, "SELECT note_id FROM deleted_chapter_linked_notes WHERE chapter_uid=?1 ORDER BY sort_order", params![ch_uid])?;
        let j_uids: Vec<i64> = {
            let mut q = db.prepare("SELECT uid FROM jobs WHERE scope='deleted_chapter' AND scope_chapter_uid=?1 ORDER BY sort_order").map_err(err)?;
            let rows = q.query_map(params![ch_uid], |r| r.get(0)).map_err(err)?;
            rows.collect::<Result<Vec<_>, _>>().map_err(err)?
        };
        let mut cjobs = Vec::with_capacity(j_uids.len());
        for ju in j_uids { cjobs.push(read_job_by_uid(db, ju)?); }
        let mut dc = Map::new();
        dc.insert("projectId".into(), Value::String(pid));
        dc.insert("chapter".into(), chapter);
        dc.insert("index".into(), json!(index));
        if let Some(n) = next_id { dc.insert("nextId".into(), Value::String(n)); }
        if let Some(p) = prev_id { dc.insert("prevId".into(), Value::String(p)); }
        dc.insert("notes".into(), Value::Array(notes));
        dc.insert("linkedNoteIds".into(), Value::Array(linked));
        dc.insert("jobs".into(), Value::Array(cjobs));
        dc.insert("deletedAt".into(), Value::String(deleted_at));
        deleted_chapters.push(Value::Object(dc));
    }

    let creation_draft = if let Some(d) = db.query_row("SELECT id, idea, genre, stage, sel_genre, sel_core, sel_outline, created_at FROM creation_drafts LIMIT 1", [], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?, r.get::<_, Option<String>>(2)?, r.get::<_, String>(3)?, r.get::<_, String>(4)?, r.get::<_, String>(5)?, r.get::<_, String>(6)?, r.get::<_, String>(7)?))).optional().map_err(err)? {
        let round_rows = {
            let mut q = db.prepare("SELECT uid, id, stage, context_key, instruction FROM creation_rounds WHERE draft_id=?1 ORDER BY sort_order").map_err(err)?;
            let rows = q.query_map(params![d.0], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?, r.get::<_, String>(2)?, r.get::<_, String>(3)?, r.get::<_, String>(4)?))).map_err(err)?;
            rows.collect::<Result<Vec<_>, _>>().map_err(err)?
        };
        let mut rounds = Vec::with_capacity(round_rows.len());
        for (ruid, rid, rstage, ckey, instr) in round_rows {
            let opt_rows = {
                let mut q = db.prepare("SELECT uid, id, stage, title, genre, premise, theme, audience, form, target_words, synopsis, setting, summary, outline FROM creation_options WHERE round_uid=?1 ORDER BY sort_order").map_err(err)?;
                let rows = q.query_map(params![ruid], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?, r.get::<_, String>(2)?, r.get::<_, String>(3)?, r.get::<_, Option<String>>(4)?, r.get::<_, Option<String>>(5)?, r.get::<_, Option<String>>(6)?, r.get::<_, Option<String>>(7)?, r.get::<_, Option<String>>(8)?, r.get::<_, Option<i64>>(9)?, r.get::<_, Option<String>>(10)?, r.get::<_, Option<String>>(11)?, r.get::<_, Option<String>>(12)?, r.get::<_, Option<String>>(13)?))).map_err(err)?;
                rows.collect::<Result<Vec<_>, _>>().map_err(err)?
            };
            let mut options = Vec::with_capacity(opt_rows.len());
            for (ouid, oid, ostage, title, genre, premise, theme, audience, form, tw, syn, set, sum, outl) in opt_rows {
                let mut om = Map::new();
                om.insert("id".into(), Value::String(oid));
                om.insert("stage".into(), Value::String(ostage.clone()));
                om.insert("title".into(), Value::String(title));
                if ostage == "genre" {
                    om.insert("genre".into(), Value::String(genre.unwrap_or_default()));
                    om.insert("premise".into(), Value::String(premise.unwrap_or_default()));
                } else if ostage == "core" {
                    om.insert("theme".into(), Value::String(theme.unwrap_or_default()));
                    om.insert("audience".into(), Value::String(audience.unwrap_or_default()));
                    om.insert("form".into(), Value::String(form.unwrap_or_default()));
                    om.insert("targetWords".into(), json!(tw.unwrap_or(0)));
                    om.insert("synopsis".into(), Value::String(syn.unwrap_or_default()));
                    om.insert("setting".into(), Value::String(set.unwrap_or_default()));
                } else {
                    om.insert("summary".into(), Value::String(sum.unwrap_or_default()));
                    om.insert("outline".into(), Value::String(outl.unwrap_or_default()));
                    let chars = {
                        let mut q = db.prepare("SELECT name, role, motivation, arc, relations, body FROM creation_option_characters WHERE option_uid=?1 ORDER BY sort_order").map_err(err)?;
                        let rows = q.query_map(params![ouid], |r| {
                            let mut cm = Map::new();
                            cm.insert("name".into(), Value::String(r.get(0)?));
                            cm.insert("role".into(), Value::String(r.get(1)?));
                            cm.insert("motivation".into(), Value::String(r.get(2)?));
                            cm.insert("arc".into(), Value::String(r.get(3)?));
                            cm.insert("relations".into(), Value::String(r.get(4)?));
                            if let Some(b) = r.get::<_, Option<String>>(5)? { cm.insert("body".into(), Value::String(b)); }
                            Ok(Value::Object(cm))
                        }).map_err(err)?;
                        rows.collect::<Result<Vec<_>, _>>().map_err(err)?
                    };
                    let rels = {
                        let mut q = db.prepare("SELECT source, target, title, body FROM creation_option_relationships WHERE option_uid=?1 ORDER BY sort_order").map_err(err)?;
                        let rows = q.query_map(params![ouid], |r| Ok(json!({ "source": r.get::<_, String>(0)?, "target": r.get::<_, String>(1)?, "title": r.get::<_, String>(2)?, "body": r.get::<_, String>(3)? }))).map_err(err)?;
                        rows.collect::<Result<Vec<_>, _>>().map_err(err)?
                    };
                    let vols = {
                        let mut q = db.prepare("SELECT title, summary, turning_points, ending FROM creation_option_volumes WHERE option_uid=?1 ORDER BY sort_order").map_err(err)?;
                        let rows = q.query_map(params![ouid], |r| Ok(json!({ "title": r.get::<_, String>(0)?, "summary": r.get::<_, String>(1)?, "turningPoints": r.get::<_, String>(2)?, "ending": r.get::<_, String>(3)? }))).map_err(err)?;
                        rows.collect::<Result<Vec<_>, _>>().map_err(err)?
                    };
                    om.insert("characters".into(), Value::Array(chars));
                    if !rels.is_empty() { om.insert("relationships".into(), Value::Array(rels)); }
                    om.insert("volumes".into(), Value::Array(vols));
                }
                options.push(Value::Object(om));
            }
            rounds.push(json!({ "id": rid, "stage": rstage, "contextKey": ckey, "instruction": instr, "options": options }));
        }
        let mut dm = Map::new();
        dm.insert("id".into(), Value::String(d.0));
        dm.insert("idea".into(), Value::String(d.1));
        if let Some(g) = d.2 { dm.insert("genre".into(), Value::String(g)); }
        dm.insert("stage".into(), Value::String(d.3));
        dm.insert("selections".into(), json!({ "genre": d.4, "core": d.5, "outline": d.6 }));
        dm.insert("rounds".into(), Value::Array(rounds));
        dm.insert("createdAt".into(), Value::String(d.7));
        Some(Value::Object(dm))
    } else {
        None
    };

    let active_job_uids: Vec<i64> = {
        let mut q = db.prepare("SELECT uid FROM jobs WHERE scope='active' ORDER BY sort_order").map_err(err)?;
        let rows = q.query_map([], |r| r.get(0)).map_err(err)?;
        rows.collect::<Result<Vec<_>, _>>().map_err(err)?
    };
    let mut jobs = Vec::with_capacity(active_job_uids.len());
    for ju in active_job_uids {
        jobs.push(read_job_by_uid(db, ju)?);
    }

    let mut root = Map::new();
    root.insert("schemaVersion".into(), json!(st.0));
    root.insert("proxy".into(), json!({ "mode": st.1, "url": st.2 }));
    root.insert("aiSelection".into(), json!({ "providerId": st.3, "model": st.4, "effort": st.5 }));
    root.insert("imageSelection".into(), json!({ "providerId": st.6, "model": st.7 }));
    root.insert("coverOptions".into(), json!({ "size": st.8, "quality": st.9 }));
    root.insert("writingPreferences".into(), json!({ "fontSize": st.10, "backgroundColor": st.11, "directoryWidth": st.12, "toolsWidth": st.13 }));
    root.insert("articleRulesRevision".into(), json!(st.14));
    root.insert("activeProjectId".into(), Value::String(st.15));
    root.insert("updatedAt".into(), Value::String(st.16));
    root.insert("bookSearchHistory".into(), Value::Array(history));
    root.insert("providers".into(), Value::Array(providers));
    root.insert("imageProviders".into(), Value::Array(image_providers));
    root.insert("articleRules".into(), Value::Array(article_rules));
    root.insert("skills".into(), Value::Array(skills));
    root.insert("styles".into(), Value::Array(styles));
    root.insert("references".into(), Value::Array(references));
    root.insert("projects".into(), Value::Array(projects));
    if !deleted_projects.is_empty() { root.insert("deletedProjects".into(), Value::Array(deleted_projects)); }
    if !deleted_chapters.is_empty() { root.insert("deletedChapters".into(), Value::Array(deleted_chapters)); }
    if let Some(d) = creation_draft { root.insert("creationDraft".into(), d); }
    root.insert("jobs".into(), Value::Array(jobs));
    Ok(Some(Value::Object(root)))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample_workspace() -> Value {
        serde_json::from_str(r##"{
            "schemaVersion": 2,
            "proxy": { "mode": "manual", "url": "http://127.0.0.1:7890" },
            "aiSelection": { "providerId": "p-cli", "model": "sonnet", "effort": "high" },
            "imageSelection": { "providerId": "img-1", "model": "gpt-image-1" },
            "coverOptions": { "size": "1024x1536", "quality": "auto" },
            "writingPreferences": { "fontSize": 20, "backgroundColor": "#F5EFE0", "directoryWidth": 240, "toolsWidth": 460 },
            "articleRulesRevision": 3,
            "activeProjectId": "proj-1",
            "updatedAt": "2026-12-19T00:00:00Z",
            "bookSearchHistory": ["修仙", "悬疑"],
            "providers": [
                {
                    "id": "p-api", "name": "OpenAI", "protocol": "chat", "baseUrl": "https://api.openai.com/v1",
                    "hasKey": true, "models": ["gpt-5"], "enabled": true, "concurrency": 4, "maxRetries": 5,
                    "advanced": { "temperature": 0.7, "sampling": true, "maxTokens": 4096, "contextChars": 32000, "extra": "{}" }
                },
                {
                    "id": "p-cli", "name": "Claude CLI", "protocol": "cli", "baseUrl": "",
                    "cli": { "preset": "claude", "command": "claude", "args": "--tools \"\" --print --model {{model}}" },
                    "hasKey": false, "models": ["sonnet"], "enabled": true, "maxRetries": 2,
                    "advanced": { "temperature": 0.8, "sampling": false, "maxTokens": 8192, "contextChars": 64000, "extra": "{}" }
                }
            ],
            "imageProviders": [
                { "id": "img-1", "name": "Img", "baseUrl": "https://api.openai.com/v1", "hasKey": true, "models": ["gpt-image-1"], "enabled": true }
            ],
            "articleRules": [{
                "id": "r-1", "name": "测试站点", "siteUrl": "https://example.com/", "encoding": "utf-8",
                "catalogTitleSelector": "h1", "chapterLinkSelector": "a", "chapterTitleSelector": "h2",
                "contentSelector": ".body", "excludeSelector": ".ad", "catalogLinkSelector": "",
                "search": {
                    "url": "/search?q={query}", "method": "GET", "body": "", "encoding": "utf-8",
                    "resultSelector": ".item", "titleSelector": "h3", "linkSelector": "a",
                    "authorSelector": ".author", "introSelector": ".intro", "nextSelector": ".next", "emptySelector": ".empty"
                }
            }],
            "skills": [{
                "id": "sk-1", "name": "文风", "description": "描述", "tasks": ["draft"],
                "source": "自定义", "version": "1.0", "enabled": true, "builtin": false,
                "files": [{ "path": "SKILL.md", "content": "# 规则" }],
                "revisions": [{
                    "version": "0.9", "savedAt": "2026-12-18T00:00:00Z",
                    "files": [{ "path": "SKILL.md", "content": "# 旧规则" }],
                    "metadata": { "name": "文风", "description": "旧描述", "tasks": ["draft"] }
                }]
            }],
            "styles": [{ "id": "st-1", "name": "简洁", "content": "短句", "source": "作者", "createdAt": "2026-12-19T00:00:00Z" }],
            "references": [{
                "id": "ref-1", "title": "榜单", "source": "起点", "kind": "ranking", "content": "内容", "createdAt": "2026-12-19T00:00:00Z",
                "ranking": {
                    "platform": "qidian", "board": "hotsales", "channel": "男频", "category": "玄幻",
                    "sourceUrl": "https://example.com/rank", "collectedAt": "2026-12-19T00:00:00Z", "skipped": 0,
                    "books": [{
                        "id": "b1", "rank": 1, "title": "测试书", "author": "作者", "genre": "玄幻",
                        "intro": "简介", "words": "10万", "status": "连载", "url": "https://example.com/b1",
                        "metrics": [{ "label": "月票", "value": "1000" }]
                    }]
                }
            }],
            "projects": [{
                "id": "proj-1", "title": "测试小说", "form": "long", "genre": "玄幻",
                "theme": "成长", "audience": "大众", "targetWords": 300000, "synopsis": "梗概",
                "outline": "总纲正文", "cover": "", "styleId": "", "referenceIds": ["ref-1"], "skillIds": ["sk-1"],
                "chapters": [{
                    "id": "ch-1", "title": "第一章", "plan": "开篇", "content": "正文内容", "summary": "摘要",
                    "styleId": "", "materialIds": ["n-world"], "editorPosition": { "start": 0, "end": 4, "scrollTop": 12.5 },
                    "versions": [{ "id": "v1", "content": "旧正文", "createdAt": "2026-12-19T00:00:00Z", "label": "改写前" }],
                    "updatedAt": "2026-12-19T00:00:00Z"
                }],
                "notes": [
                    { "id": "n-world", "kind": "world", "title": "灵气规则", "body": "设定", "chapterId": "", "status": "confirmed" },
                    { "id": "n-char", "kind": "character", "title": "林舟", "body": "主角", "chapterId": "", "status": "confirmed", "graphPosition": { "x": 10.0, "y": 20.0 } }
                ],
                "memorySources": [{
                    "id": "ms-1", "chapterId": "ch-1", "kind": "fact", "title": "事实", "body": "发生",
                    "origin": "extraction", "evidence": { "quote": "正文内容", "start": 0 }
                }],
                "memoryLinks": [{
                    "id": "ml-1", "fromId": "ms-1", "toId": "ms-1", "kind": "continuity", "reason": "关联",
                    "origin": "extraction", "review": { "result": "consistent", "fromHash": "a", "toHash": "b" }
                }],
                "createdAt": "2026-12-19T00:00:00Z", "updatedAt": "2026-12-19T00:00:00Z"
            }],
            "jobs": [{
                "id": "job-1", "projectId": "proj-1", "kind": "draft",
                "ai": { "providerId": "p-cli", "model": "sonnet", "effort": "high", "temperature": 0.8, "sampling": false, "maxTokens": 8192, "contextChars": 64000, "extra": "{}" },
                "styleId": "", "instruction": "起草", "sourceId": "", "sourceText": "", "sourceTitle": "",
                "status": "ready", "error": "", "createdAt": "2026-12-19T00:00:00Z",
                "steps": [{
                    "id": "step-1", "chapterId": "ch-1", "title": "第一章", "status": "ready", "output": "生成结果",
                    "baseContent": "", "basePlan": "开篇", "selection": "", "selectionStart": 0, "selectionEnd": 0,
                    "section": "", "aggregate": false, "intermediate": false,
                    "reviewIssues": [{ "id": "iss-1", "category": "expression", "quote": "正文", "reason": "重复", "suggestion": "精简", "start": 0, "status": "open" }]
                }]
            }]
        }"##).unwrap()
    }

    #[test]
    fn round_trips_full_workspace_through_relational_tables() {
        let mut db = Connection::open_in_memory().unwrap();
        init_schema(&mut db).unwrap();
        let expected = sample_workspace();
        save_workspace(&mut db, &expected).unwrap();

        assert!(!table_exists(&db, "workspace").unwrap());
        let loaded = load_workspace(&db).unwrap().expect("workspace should exist");
        assert_eq!(loaded, expected);

        let prov_count: i64 = db.query_row("SELECT count(*) FROM providers", [], |r| r.get(0)).unwrap();
        let ch_count: i64 = db.query_row("SELECT count(*) FROM chapters", [], |r| r.get(0)).unwrap();
        let note_count: i64 = db.query_row("SELECT count(*) FROM notes", [], |r| r.get(0)).unwrap();
        let issue_count: i64 = db.query_row("SELECT count(*) FROM job_step_review_issues", [], |r| r.get(0)).unwrap();
        assert_eq!(prov_count, 2);
        assert_eq!(ch_count, 1);
        assert_eq!(note_count, 2);
        assert_eq!(issue_count, 1);
    }

    #[test]
    fn migrates_legacy_json_table_and_drops_it() {
        let mut db = Connection::open_in_memory().unwrap();
        let expected = sample_workspace();
        db.execute_batch("CREATE TABLE workspace (id INTEGER PRIMARY KEY CHECK(id=1), data TEXT NOT NULL);").unwrap();
        db.execute("INSERT INTO workspace(id, data) VALUES(1, ?1)", params![serde_json::to_string(&expected).unwrap()]).unwrap();

        init_schema(&mut db).unwrap();
        assert!(!table_exists(&db, "workspace").unwrap());
        assert_eq!(load_workspace(&db).unwrap().unwrap(), expected);
    }
}
