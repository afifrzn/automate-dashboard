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
                if let Some(cap) = re_cmd.captures(&content_md) {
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
                sec_slug = resolve_nusactl_grade_slug(&json!({"chapter": ch, "part": pt}), Some(&course_slug), None, Some(&content_md));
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

pub async fn import_course_export(
    pool: &MySqlPool,
    body: &Value,
    user_id: &str,
    apply_changes: bool,
    override_slug: Option<&str>,
) -> Value {
    let mut parsed = body.clone();
    if let Some(s) = parsed.as_str() {
        if let Ok(v) = serde_json::from_str::<Value>(s) {
            parsed = v;
        }
    }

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

    let crow = sqlx::query("SELECT id FROM courses WHERE slug = ?")
        .bind(&course_slug)
        .fetch_optional(pool)
        .await
        .ok()
        .flatten();

    let course_id = if let Some(r) = crow {
        row_str(&r, "id")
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

    let mut existing_rows = HashMap::new();
    for r in sqlx::query("SELECT id, export_id FROM labs WHERE course_id = ? OR course_id = ?")
        .bind(&course_id)
        .bind(&course_slug)
        .fetch_all(pool)
        .await
        .unwrap_or_default()
    {
        existing_rows.insert(row_str(&r, "export_id"), row_str(&r, "id"));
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

        let lab_id = if let Some(existing_id) = existing_rows.get(&export_id) {
            let _ = sqlx::query(
                "UPDATE labs SET chapter=?, part=?, description=?, vars_json=?, start_json=?, finish_json=?, slug=?, lab_md=CASE WHEN ? != '' THEN ? ELSE lab_md END WHERE id=?"
            )
            .bind(&chapter)
            .bind(&part)
            .bind(&desc)
            .bind(&vars_json)
            .bind(&start_json)
            .bind(&finish_json)
            .bind(&slug)
            .bind(&lab_md)
            .bind(&lab_md)
            .bind(existing_id)
            .execute(pool)
            .await;
            existing_id.clone()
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
        if cases.is_empty() && !lab_md.is_empty() {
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

pub async fn import_course_zip_and_grading(
    pool: &MySqlPool,
    zip_b64_or_path: Option<&str>,
    grade_data: Option<&Value>,
    user_id: &str,
) -> Value {
    let mut extracted_course: Option<Value> = None;

    if let Some(src) = zip_b64_or_path {
        let bytes_opt = if std::path::Path::new(src).exists() {
            std::fs::read(src).ok()
        } else {
            let clean_b64 = src.split(',').last().unwrap_or(src);
            base64::engine::general_purpose::STANDARD.decode(clean_b64).ok()
        };

        if let Some(bytes) = bytes_opt {
            if let Ok(mut archive) = zip::ZipArchive::new(Cursor::new(bytes)) {
                for i in 0..archive.len() {
                    if let Ok(mut file) = archive.by_index(i) {
                        if file.name().ends_with(".json") {
                            let mut txt = String::new();
                            if file.read_to_string(&mut txt).is_ok() {
                                if let Ok(v) = serde_json::from_str::<Value>(&txt) {
                                    if v.get("modules").is_some() || v.get("labs").is_some() || v.is_array() {
                                        extracted_course = Some(v);
                                        break;
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    let mut res = if let Some(ref ec) = extracted_course {
        import_course_export(pool, ec, user_id, true, None).await
    } else {
        json!({"status": "success", "labs_imported": 0})
    };

    if let Some(gd) = grade_data {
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
