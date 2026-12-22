use base64::Engine;
use chrono::Utc;
use regex::Regex;
use serde_json::{json, Value};
use sqlx::MySqlPool;
use std::collections::HashMap;
use std::io::{Cursor, Read};
use uuid::Uuid;

use crate::ai_agent::{resolve_nusactl_grade_slug, synthesize_cases_from_lab_md};
use crate::auth::log_activity;
use crate::models::{row_i64, row_str};

pub fn is_lab_section(sec: &Value) -> bool {
    let Some(obj) = sec.as_object() else { return false; };
    if obj.get("is_quiz").and_then(|v| v.as_bool()).unwrap_or(false)
        || obj.get("type_section").and_then(|v| v.as_i64()) == Some(4)
        || obj.get("quiz").map(|v| !v.is_null()).unwrap_or(false)
    {
        return false;
    }
    if obj.get("is_task").and_then(|v| v.as_bool()).unwrap_or(false)
        || obj.get("type_section").and_then(|v| v.as_i64()) == Some(5)
        || obj.contains_key("grade")
    {
        return true;
    }
    let title = obj
        .get("title")
        .or_else(|| obj.get("description"))
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim();
    Regex::new(r"(?i)^lab\s+\d+").unwrap().is_match(title)
}

pub fn extract_labs_from_course_json(
    course_json: &Value,
    override_slug: Option<&str>,
) -> (String, String, Vec<Value>) {
    let course_title = course_json
        .get("title")
        .and_then(|v| v.as_str())
        .unwrap_or("Imported Course")
        .to_string();
    let course_slug = override_slug
        .map(|s| s.to_string())
        .unwrap_or_else(|| {
            course_json
                .get("slug")
                .and_then(|v| v.as_str())
                .unwrap_or("course")
                .to_string()
        });

    let modules = course_json
        .get("modules")
        .and_then(|v| v.as_array())
        .cloned()
        .unwrap_or_default();

    let mut extracted = Vec::new();
    let re_slug = Regex::new(r"^([a-zA-Z0-9_]+)-(\d+)-(\d+)$").unwrap();
    let re_title = Regex::new(r"(?i)Lab\s+(\d+)\.(\d+)").unwrap();
    let re_cmd = Regex::new(r"nusactl\s+(?:start|grade|finish)\s+([a-zA-Z0-9_]+-(\d+)-(\d+))").unwrap();

    for (m_idx, mod_val) in modules.iter().enumerate() {
        let mod_order = mod_val
            .get("order")
            .and_then(|v| v.as_i64())
            .unwrap_or((m_idx + 1) as i64);
        let raw_secs = mod_val
            .get("sections")
            .or_else(|| mod_val.get("submodules"))
            .and_then(|v| v.as_array())
            .cloned()
            .unwrap_or_default();

        let mut lab_idx_in_mod = 0usize;
        for sec in raw_secs {
            if !is_lab_section(&sec) {
                continue;
            }
            lab_idx_in_mod += 1;
            let sec_id = sec
                .get("id")
                .or_else(|| sec.get("_id"))
                .and_then(|v| v.as_str().map(|s| s.to_string()).or_else(|| v.as_i64().map(|n| n.to_string())))
                .unwrap_or_else(|| Uuid::new_v4().to_string());
            let sec_title = sec
                .get("title")
                .or_else(|| sec.get("description"))
                .and_then(|v| v.as_str())
                .unwrap_or(&format!("Lab {}.{}", mod_order, lab_idx_in_mod))
                .trim()
                .to_string();
            let mut sec_slug = sec.get("slug").and_then(|v| v.as_str()).unwrap_or("").trim().to_string();
            let content_md = sec
                .get("content_md")
                .or_else(|| sec.get("content"))
                .or_else(|| sec.get("lab_md"))
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .trim()
                .to_string();
            let inst_md = sec
                .get("task_setting")
                .and_then(|t| t.get("instruction_md"))
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .trim();
            let combined_md = if inst_md.is_empty() {
                content_md.clone()
            } else {
                format!("{}\n{}", content_md, inst_md)
            };

            let mut chapter: Option<String> = None;
            let mut part: Option<String> = None;

            if let Some(cap) = re_slug.captures(&sec_slug) {
                chapter = Some(format!("{:0>3}", &cap[2]));
                part = Some(cap[3].trim_start_matches('0').to_string());
                if part.as_deref() == Some("") {
                    part = Some("0".to_string());
                }
            }
            if chapter.is_none() || part.is_none() {
                if let Some(cap) = re_title.captures(&sec_title) {
                    chapter = Some(format!("{:0>3}", &cap[1]));
                    part = Some(cap[2].trim_start_matches('0').to_string());
                }
            }
            if chapter.is_none() || part.is_none() {
                if let Some(cap) = re_cmd.captures(&combined_md) {
                    if sec_slug.is_empty() {
                        sec_slug = cap[1].to_string();
                    }
                    chapter = Some(format!("{:0>3}", &cap[2]));
                    part = Some(cap[3].trim_start_matches('0').to_string());
                }
            }

            let ch = chapter.unwrap_or_else(|| format!("{:0>3}", mod_order));
            let pt = part.unwrap_or_else(|| lab_idx_in_mod.to_string());
            if sec_slug.is_empty() {
                sec_slug = resolve_nusactl_grade_slug(&json!({"chapter": ch, "part": pt}), Some(&course_slug), None, Some(&combined_md));
            }
            let export_id = sec
                .get("_id")
                .and_then(|v| v.as_str())
                .map(|s| s.to_string())
                .unwrap_or_else(|| format!("{}-lab-{}", course_slug, sec_id));

            extracted.push(json!({
                "_id": export_id,
                "course": course_slug,
                "chapter": ch,
                "part": pt,
                "description": sec_title,
                "slug": sec_slug,
                "lab_md": content_md,
                "vars": sec.get("vars").cloned().unwrap_or_else(|| json!({})),
                "start": sec.get("start").cloned().unwrap_or_else(|| json!([])),
                "finish": sec.get("finish").cloned().unwrap_or_else(|| json!([])),
                "grade": sec.get("grade").cloned().unwrap_or_else(|| json!([]))
            }));
        }
    }

    (course_slug, course_title, extracted)
}

pub fn is_placeholder_grade_case(name: &str, cmd: &str) -> bool {
    cmd.trim() == "cd ~ && echo \"READY\"" || name.trim() == "case 1 - Memeriksa kesiapan lingkungan lab"
}

fn map_grade_case_row(c: &sqlx::mysql::MySqlRow) -> Value {
    json!({
        "id": row_str(c, "id"),
        "lab_id": row_str(c, "lab_id"),
        "case_index": row_i64(c, "case_index"),
        "name": row_str(c, "name"),
        "cmd": row_str(c, "cmd"),
        "expect": row_str(c, "expect"),
        "hint": row_str(c, "hint"),
        "debug": row_str(c, "debug"),
        "log_cmd": row_str(c, "log_cmd"),
    })
}

pub async fn fetch_effective_grade_cases(pool: &MySqlPool, lab_id: &str, lab_slug: &str) -> Vec<Value> {
    let direct: Vec<Value> = sqlx::query("SELECT * FROM grade_cases WHERE lab_id = ? ORDER BY case_index")
        .bind(lab_id)
        .fetch_all(pool)
        .await
        .unwrap_or_default()
        .iter()
        .map(map_grade_case_row)
        .collect();

    let only_placeholder = !direct.is_empty()
        && direct.iter().all(|g| {
            is_placeholder_grade_case(
                g.get("name").and_then(|v| v.as_str()).unwrap_or(""),
                g.get("cmd").and_then(|v| v.as_str()).unwrap_or(""),
            )
        });

    if (direct.is_empty() || only_placeholder) && !lab_slug.trim().is_empty() {
        let siblings = sqlx::query("SELECT id FROM labs WHERE slug = ? AND id != ?")
            .bind(lab_slug.trim())
            .bind(lab_id)
            .fetch_all(pool)
            .await
            .unwrap_or_default();
        for sib in siblings {
            let sid = row_str(&sib, "id");
            let sib_cases: Vec<Value> = sqlx::query("SELECT * FROM grade_cases WHERE lab_id = ? ORDER BY case_index")
                .bind(&sid)
                .fetch_all(pool)
                .await
                .unwrap_or_default()
                .iter()
                .map(map_grade_case_row)
                .collect();
            let sib_has_real = !sib_cases.is_empty()
                && !sib_cases.iter().all(|g| {
                    is_placeholder_grade_case(
                        g.get("name").and_then(|v| v.as_str()).unwrap_or(""),
                        g.get("cmd").and_then(|v| v.as_str()).unwrap_or(""),
                    )
                });
            if sib_has_real {
                return sib_cases;
            }
        }
    }

    direct
}

fn unwrap_json_value(mut val: Value) -> Value {
    for _ in 0..3 {
        if let Value::String(ref s) = val {
            if let Ok(inner) = serde_json::from_str::<Value>(s) {
                val = inner;
                continue;
            }
        }
        break;
    }
    val
}

pub async fn import_course_export(
    pool: &MySqlPool,
    body: &Value,
    user_id: &str,
    apply_changes: bool,
    override_slug: Option<&str>,
) -> Value {
    let parsed = unwrap_json_value(body.clone());

    let mut course_slug = override_slug.unwrap_or("dok8s").to_string();
    let mut course_title = format!("{} Course", course_slug.to_uppercase());
    let labs_list: Vec<Value>;

    if let Some(arr) = parsed.as_array() {
        labs_list = arr.clone();
        if !labs_list.is_empty() && override_slug.is_none() {
            if let Some(c) = labs_list[0].get("course").and_then(|v| v.as_str()) {
                course_slug = c.to_string();
                course_title = format!("{} Course", course_slug.to_uppercase());
            }
        }
    } else if parsed.is_object() {
        if let Some(larr) = parsed.get("labs").and_then(|v| v.as_array()) {
            if override_slug.is_none() {
                course_slug = parsed
                    .get("slug")
                    .or_else(|| parsed.get("course"))
                    .and_then(|v| v.as_str())
                    .unwrap_or("course")
                    .to_string();
                course_title = parsed
                    .get("title")
                    .and_then(|v| v.as_str())
                    .unwrap_or(&course_title)
                    .to_string();
            }
            labs_list = larr.clone();
        } else if parsed.get("modules").is_some() {
            let (cs, ct, ex) = extract_labs_from_course_json(&parsed, override_slug);
            course_slug = cs;
            course_title = ct;
            labs_list = ex;
        } else {
            labs_list = Vec::new();
        }
    } else {
        return json!({"status": "error", "message": "Invalid course JSON payload"});
    }

    let mut crow = sqlx::query("SELECT id, slug, title FROM courses WHERE slug = ?")
        .bind(&course_slug)
        .fetch_optional(pool)
        .await
        .ok()
        .flatten();

    // If exact course slug does not exist yet, match an existing course sharing incoming lab slugs
    if crow.is_none() && override_slug.is_none() {
        for lab_obj in &labs_list {
            let candidate_slug = lab_obj
                .get("slug")
                .and_then(|v| v.as_str())
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty())
                .unwrap_or_else(|| resolve_nusactl_grade_slug(lab_obj, Some(&course_slug), None, lab_obj.get("lab_md").and_then(|v| v.as_str())));
            if candidate_slug.is_empty() {
                continue;
            }
            if let Ok(Some(matched)) = sqlx::query(
                "SELECT c.id, c.slug, c.title FROM courses c JOIN labs l ON (l.course_id = c.id OR l.course_id = c.slug) WHERE l.slug = ? LIMIT 1"
            )
            .bind(&candidate_slug)
            .fetch_optional(pool)
            .await
            {
                course_slug = row_str(&matched, "slug");
                let existing_title = row_str(&matched, "title");
                if !existing_title.is_empty() && course_title.ends_with(" Course") {
                    course_title = existing_title;
                }
                crow = Some(matched);
                break;
            }
        }
    }

    let course_id = if let Some(r) = crow {
        let cid = row_str(&r, "id");
        if override_slug.is_none() && !course_title.is_empty() && !course_title.ends_with(" Course") {
            let _ = sqlx::query("UPDATE courses SET title = ? WHERE id = ?")
                .bind(&course_title)
                .bind(&cid)
                .execute(pool)
                .await;
        }
        cid
    } else {
        let cid = Uuid::new_v4().to_string();
        let _ = sqlx::query(
            "INSERT INTO courses (id, slug, title, default_language, created_at) VALUES (?, ?, ?, 'id', ?)"
        )
        .bind(&cid)
        .bind(&course_slug)
        .bind(&course_title)
        .bind(Utc::now().to_rfc3339())
        .execute(pool)
        .await;
        cid
    };

    if !apply_changes {
        return json!({
            "status": "preview",
            "course": course_slug,
            "total": labs_list.len()
        });
    }

    let mut existing_by_export = HashMap::new();
    let mut existing_by_slug = HashMap::new();
    let mut existing_by_cp: HashMap<(String, String), String> = HashMap::new();
    for r in sqlx::query("SELECT id, export_id, slug, chapter, part FROM labs WHERE course_id = ? OR course_id = ?")
        .bind(&course_id)
        .bind(&course_slug)
        .fetch_all(pool)
        .await
        .unwrap_or_default()
    {
        let lid = row_str(&r, "id");
        let eid = row_str(&r, "export_id");
        let lslug = row_str(&r, "slug");
        let lch = row_str(&r, "chapter");
        let lpt = row_str(&r, "part");
        if !eid.is_empty() {
            existing_by_export.insert(eid, lid.clone());
        }
        if !lslug.is_empty() {
            existing_by_slug.insert(lslug, lid.clone());
        }
        existing_by_cp.insert((lch, lpt), lid);
    }

    let mut imported_count = 0usize;
    for lab_obj in &labs_list {
        let export_id = lab_obj
            .get("_id")
            .and_then(|v| v.as_str())
            .map(|s| s.to_string())
            .unwrap_or_else(|| Uuid::new_v4().to_string());
        let chapter = format!(
            "{:0>3}",
            lab_obj
                .get("chapter")
                .map(|v| v.as_str().map(|s| s.to_string()).unwrap_or_else(|| v.to_string()))
                .unwrap_or_else(|| "001".to_string())
        );
        let part = lab_obj
            .get("part")
            .map(|v| v.as_str().map(|s| s.to_string()).unwrap_or_else(|| v.to_string()))
            .unwrap_or_else(|| "1".to_string());
        let desc = lab_obj
            .get("description")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string();
        let lab_md = lab_obj
            .get("lab_md")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string();
        let slug = lab_obj
            .get("slug")
            .and_then(|v| v.as_str())
            .map(|s| s.to_string())
            .unwrap_or_else(|| resolve_nusactl_grade_slug(lab_obj, Some(&course_slug), None, Some(&lab_md)));
        let vars_json = lab_obj.get("vars").map(|v| v.to_string()).unwrap_or_else(|| "{}".to_string());
        let start_json = lab_obj.get("start").map(|v| v.to_string()).unwrap_or_else(|| "[]".to_string());
        let finish_json = lab_obj.get("finish").map(|v| v.to_string()).unwrap_or_else(|| "[]".to_string());

        let matched_existing_id = existing_by_export
            .get(&export_id)
            .or_else(|| existing_by_slug.get(&slug))
            .or_else(|| existing_by_cp.get(&(chapter.clone(), part.clone())))
            .cloned();

        let lab_id = if let Some(existing_id) = matched_existing_id {
            let _ = sqlx::query(
                "UPDATE labs SET chapter=?, part=?, description=CASE WHEN ? != '' THEN ? ELSE description END, vars_json=?, start_json=?, finish_json=?, slug=?, lab_md=CASE WHEN ? != '' THEN ? ELSE lab_md END WHERE id=?"
            )
            .bind(&chapter)
            .bind(&part)
            .bind(&desc)
            .bind(&desc)
            .bind(&vars_json)
            .bind(&start_json)
            .bind(&finish_json)
            .bind(&slug)
            .bind(&lab_md)
            .bind(&lab_md)
            .bind(&existing_id)
            .execute(pool)
            .await;
            existing_id
        } else {
            let lid = Uuid::new_v4().to_string();
            let _ = sqlx::query(
                "INSERT INTO labs (id, course_id, export_id, chapter, part, description, vars_json, start_json, finish_json, slug, modifiable_ok, lab_md) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)"
            )
            .bind(&lid)
            .bind(&course_id)
            .bind(&export_id)
            .bind(&chapter)
            .bind(&part)
            .bind(&desc)
            .bind(&vars_json)
            .bind(&start_json)
            .bind(&finish_json)
            .bind(&slug)
            .bind(&lab_md)
            .execute(pool)
            .await;
            lid
        };

        let mut cases = lab_obj
            .get("grade")
            .and_then(|v| v.as_array())
            .cloned()
            .unwrap_or_default();
        let existing_cases_count: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM grade_cases WHERE lab_id = ?")
            .bind(&lab_id)
            .fetch_one(pool)
            .await
            .unwrap_or(0);
        if cases.is_empty() && existing_cases_count == 0 && !lab_md.is_empty() {
            cases = synthesize_cases_from_lab_md(&lab_md, None);
        }

        if !cases.is_empty() {
            let _ = sqlx::query("DELETE FROM grade_cases WHERE lab_id = ?")
                .bind(&lab_id)
                .execute(pool)
                .await;
            for (idx, gc) in cases.iter().enumerate() {
                let cid = Uuid::new_v4().to_string();
                let c_idx = gc.get("case_index").and_then(|v| v.as_i64()).unwrap_or((idx + 1) as i64);
                let cname = gc.get("name").and_then(|v| v.as_str()).unwrap_or("case").to_string();
                let ccmd = gc.get("cmd").and_then(|v| v.as_str()).unwrap_or("").to_string();
                let cexp = gc
                    .get("expect")
                    .map(|v| v.as_str().map(|s| s.to_string()).unwrap_or_else(|| v.to_string()))
                    .unwrap_or_default();
                let chint = gc.get("hint").and_then(|v| v.as_str()).unwrap_or("").to_string();
                let cdbg = gc.get("debug").and_then(|v| v.as_str()).unwrap_or("true").to_string();
                let clog = gc.get("log_cmd").and_then(|v| v.as_str()).unwrap_or("").to_string();

                let _ = sqlx::query(
                    "INSERT INTO grade_cases (id, lab_id, case_index, name, cmd, expect, hint, debug, log_cmd) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)"
                )
                .bind(cid)
                .bind(&lab_id)
                .bind(c_idx)
                .bind(cname)
                .bind(ccmd)
                .bind(cexp)
                .bind(chint)
                .bind(cdbg)
                .bind(clog)
                .execute(pool)
                .await;
            }
        }
        imported_count += 1;
    }

    log_activity(pool, user_id, "import_course_export", "course", &course_slug, None, Some(json!({"labs": imported_count}))).await;

    json!({
        "status": "success",
        "course": course_slug,
        "course_slug": course_slug,
        "course_title": course_title,
        "labs_imported": imported_count,
        "total": imported_count
    })
}

fn extract_course_json_from_zip_source(src: &str) -> Result<Value, String> {
    let bytes = if std::path::Path::new(src).exists() {
        std::fs::read(src).map_err(|e| format!("Failed to read zip file: {}", e))?
    } else {
        let trimmed = src.trim();
        let raw_b64 = if trimmed.starts_with("data:") {
            trimmed.split_once(',').map(|(_, rhs)| rhs).unwrap_or(trimmed)
        } else {
            trimmed
        };
        let clean_b64: String = raw_b64.chars().filter(|c| !c.is_whitespace()).collect();

        base64::engine::general_purpose::STANDARD
            .decode(clean_b64)
            .map_err(|e| format!("Failed to decode base64 zip: {}", e))?
    };

    let mut archive = zip::ZipArchive::new(Cursor::new(bytes))
        .map_err(|e| format!("Invalid zip archive: {}", e))?;

    for i in 0..archive.len() {
        let Ok(mut file) = archive.by_index(i) else { continue; };
        let fname = file.name().to_string();
        if !fname.ends_with(".json") || fname.starts_with("__MACOSX") || fname.contains("/__MACOSX") {
            continue;
        }
        let mut txt = String::new();
        if file.read_to_string(&mut txt).is_ok() {
            if let Ok(raw) = serde_json::from_str::<Value>(&txt) {
                let v = unwrap_json_value(raw);
                if v.get("modules").is_some() || v.get("labs").is_some() || v.is_array() {
                    return Ok(v);
                }
            }
        }
    }

    Err("No valid course JSON found inside the zip archive.".to_string())
}

pub async fn import_course_zip_and_grading(
    pool: &MySqlPool,
    zip_b64_or_path: Option<&str>,
    grade_data: Option<&Value>,
    user_id: &str,
) -> Value {
    let valid_grade_data = grade_data.filter(|v| !v.is_null());
    let mut extracted_course: Option<Value> = None;

    if let Some(src) = zip_b64_or_path.filter(|s| !s.trim().is_empty()) {
        match extract_course_json_from_zip_source(src) {
            Ok(v) => extracted_course = Some(v),
            Err(msg) => {
                if valid_grade_data.is_none() {
                    return json!({"status": "error", "message": msg});
                }
            }
        }
    }

    let mut res = if let Some(ref ec) = extracted_course {
        import_course_export(pool, ec, user_id, true, None).await
    } else if let Some(gd) = valid_grade_data {
        return import_course_export(pool, gd, user_id, true, None).await;
    } else {
        return json!({
            "status": "error",
            "message": "No Course Archive (.zip) or Grading JSON provided."
        });
    };

    if let Some(gd) = valid_grade_data {
        let override_slug = res.get("course_slug").and_then(|v| v.as_str()).map(|s| s.to_string());
        let gres = import_course_export(pool, gd, user_id, true, override_slug.as_deref()).await;
        if let Some(n) = gres.get("labs_imported").and_then(|v| v.as_i64()) {
            res["grade_labs_imported"] = json!(n);
            if res.get("course_slug").is_none() {
                res = gres;
            }
        }
    }

    res
}

pub async fn export_patched_course(pool: &MySqlPool, course_slug: &str) -> Option<(Vec<Value>, String)> {
    let crow = sqlx::query("SELECT id FROM courses WHERE slug = ? OR id = ?")
        .bind(course_slug)
        .bind(course_slug)
        .fetch_optional(pool)
        .await
        .ok()??;
    let cid = row_str(&crow, "id");

    let labs = sqlx::query("SELECT * FROM labs WHERE course_id = ? OR course_id = ? ORDER BY chapter, part")
        .bind(&cid)
        .bind(course_slug)
        .fetch_all(pool)
        .await
        .unwrap_or_default();

    let mut out = Vec::new();
    for l in labs {
        let lid = row_str(&l, "id");
        let cases: Vec<Value> = sqlx::query("SELECT * FROM grade_cases WHERE lab_id = ? ORDER BY case_index")
            .bind(&lid)
            .fetch_all(pool)
            .await
            .unwrap_or_default()
            .into_iter()
            .map(|c| {
                json!({
                    "id": row_str(&c, "id"),
                    "case_index": row_i64(&c, "case_index"),
                    "name": row_str(&c, "name"),
                    "cmd": row_str(&c, "cmd"),
                    "expect": row_str(&c, "expect"),
                    "hint": row_str(&c, "hint"),
                    "debug": row_str(&c, "debug"),
                    "log_cmd": row_str(&c, "log_cmd"),
                })
            })
            .collect();

        out.push(json!({
            "_id": row_str(&l, "export_id"),
            "course": course_slug,
            "chapter": row_str(&l, "chapter"),
            "part": row_str(&l, "part"),
            "description": row_str(&l, "description"),
            "slug": row_str(&l, "slug"),
            "vars": serde_json::from_str::<Value>(&row_str(&l, "vars_json")).unwrap_or_else(|_| json!({})),
            "start": serde_json::from_str::<Value>(&row_str(&l, "start_json")).unwrap_or_else(|_| json!([])),
            "finish": serde_json::from_str::<Value>(&row_str(&l, "finish_json")).unwrap_or_else(|_| json!([])),
            "grade": cases
        }));
    }

    let changes_md = format!("# Patched Course Export ({})\nExported {} lab(s).\n", course_slug, out.len());
    Some((out, changes_md))
}
