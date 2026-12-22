use axum::{
    extract::{Path, Query, State},
    http::{header, HeaderMap, HeaderValue, StatusCode},
    response::{
        sse::{Event, KeepAlive, Sse},
        IntoResponse, Response,
    },
    Json,
};
use chrono::Utc;
use futures_util::stream::Stream;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::convert::Infallible;
use std::time::Duration;
use tokio::sync::broadcast;
use tokio_stream::wrappers::BroadcastStream;
use tokio_stream::StreamExt;
use uuid::Uuid;

use crate::ai_agent::{
    extract_instructions_from_lab_md, is_challenge_lab, resolve_lab_markdown,
    resolve_nusactl_grade_slug, run_course_update_agent, run_grading_remediation_agent,
    synthesize_cases_from_lab_md,
};
use crate::auth::{
    create_session, delete_session, extract_auth, log_activity, verify_user_credentials,
};
use crate::importer::{export_patched_course, import_course_export, import_course_zip_and_grading};
use crate::lint_engine::{check_content_parity, lint_content_markdown, lint_lab, search_impact};
use crate::models::{row_bool, row_i64, row_opt_str, row_str, AppState};
use crate::reports::{
    generate_audit_document_markdown, generate_junit_xml, generate_lab_report_markdown,
};
use crate::run_engine::{load_target_record, run_lab_task};
use crate::ssh::{test_nusactl_login, test_target_connection};

fn json_res(status: StatusCode, body: Value) -> Response {
    (status, Json(body)).into_response()
}

pub async fn auth_me(State(state): State<AppState>, headers: HeaderMap) -> Response {
    let ctx = extract_auth(&state.pool, &headers).await;
    if ctx.user_id != "anonymous" {
        json_res(
            StatusCode::OK,
            json!({
                "authenticated": true,
                "user": {
                    "id": ctx.user_id,
                    "username": ctx.username,
                    "role": ctx.user_role,
                    "name": ctx.user_name
                }
            }),
        )
    } else {
        json_res(
            StatusCode::UNAUTHORIZED,
            json!({"authenticated": false, "error": "Not authenticated"}),
        )
    }
}

pub async fn auth_login(State(state): State<AppState>, Json(body): Json<Value>) -> Response {
    let uname = body.get("username").and_then(|v| v.as_str()).unwrap_or("");
    let pwd = body.get("password").and_then(|v| v.as_str()).unwrap_or("");
    let Some(user) = verify_user_credentials(&state.pool, uname, pwd).await else {
        return json_res(
            StatusCode::UNAUTHORIZED,
            json!({"error": "Invalid username or password"}),
        );
    };
    let Ok(token) = create_session(&state.pool, &user).await else {
        return json_res(StatusCode::INTERNAL_SERVER_ERROR, json!({"error": "Session creation failed"}));
    };
    log_activity(&state.pool, &user.id, "login", "user", &user.id, None, None).await;
    let cookie = format!(
        "dashboard_session={}; Path=/; SameSite=Lax; Max-Age=604800; HttpOnly",
        token
    );
    let mut resp = Json(json!({
        "status": "ok",
        "token": token,
        "user": user
    }))
    .into_response();
    if let Ok(hv) = HeaderValue::from_str(&cookie) {
        resp.headers_mut().insert(header::SET_COOKIE, hv);
    }
    resp
}

pub async fn auth_logout(State(state): State<AppState>, headers: HeaderMap) -> Response {
    let ctx = extract_auth(&state.pool, &headers).await;
    if let Some(tok) = ctx.token {
        let _ = delete_session(&state.pool, &tok).await;
        log_activity(&state.pool, &ctx.user_id, "logout", "user", &ctx.user_id, None, None).await;
    }
    let mut resp = Json(json!({"status": "logged_out"})).into_response();
    if let Ok(hv) = HeaderValue::from_str("dashboard_session=; Path=/; Expires=Thu, 01 Jan 1970 00:00:00 GMT; SameSite=Lax; HttpOnly") {
        resp.headers_mut().insert(header::SET_COOKIE, hv);
    }
    resp
}

pub async fn get_overview(State(state): State<AppState>) -> Response {
    let total_labs: (i64,) = sqlx::query_as("SELECT COUNT(*) FROM labs")
        .fetch_one(&state.pool)
        .await
        .unwrap_or((0,));
    let open_findings: (i64,) = sqlx::query_as("SELECT COUNT(*) FROM findings WHERE status = 'open'")
        .fetch_one(&state.pool)
        .await
        .unwrap_or((0,));
    let needs_verif: (i64,) = sqlx::query_as("SELECT COUNT(*) FROM manifest_rows WHERE status = 'needs_verification'")
        .fetch_one(&state.pool)
        .await
        .unwrap_or((0,));

    let mut by_pri = serde_json::Map::new();
    for r in sqlx::query("SELECT priority, COUNT(*) as cnt FROM findings WHERE status = 'open' GROUP BY priority")
        .fetch_all(&state.pool)
        .await
        .unwrap_or_default()
    {
        by_pri.insert(row_str(&r, "priority"), json!(row_i64(&r, "cnt")));
    }

    let val_stats: Vec<Value> = sqlx::query("SELECT state, result, COUNT(*) as cnt FROM validation_cells GROUP BY state, result")
        .fetch_all(&state.pool)
        .await
        .unwrap_or_default()
        .into_iter()
        .map(|r| json!({"state": row_str(&r, "state"), "result": row_str(&r, "result"), "count": row_i64(&r, "cnt")}))
        .collect();

    let latest_runs: Vec<Value> = sqlx::query("SELECT * FROM runs ORDER BY started_at DESC LIMIT 5")
        .fetch_all(&state.pool)
        .await
        .unwrap_or_default()
        .into_iter()
        .map(|r| {
            json!({
                "run_id": row_str(&r, "run_id"),
                "course": row_str(&r, "course"),
                "chapter": row_str(&r, "chapter"),
                "part": row_str(&r, "part"),
                "state": row_str(&r, "state"),
                "lab_verdict": row_opt_str(&r, "lab_verdict"),
                "started_at": row_str(&r, "started_at"),
                "score_passed": row_i64(&r, "score_passed"),
                "score_total": row_i64(&r, "score_total"),
            })
        })
        .collect();

    json_res(
        StatusCode::OK,
        json!({
            "total_labs": total_labs.0,
            "open_findings": open_findings.0,
            "findings_by_priority": by_pri,
            "validation_stats": val_stats,
            "manifest_needs_verification": needs_verif.0,
            "latest_runs": latest_runs
        }),
    )
}

pub async fn list_courses(State(state): State<AppState>) -> Response {
    let rows = sqlx::query("SELECT * FROM courses ORDER BY slug")
        .fetch_all(&state.pool)
        .await
        .unwrap_or_default();
    let list: Vec<Value> = rows
        .into_iter()
        .map(|r| {
            json!({
                "id": row_str(&r, "id"),
                "slug": row_str(&r, "slug"),
                "title": row_str(&r, "title"),
                "default_language": row_str(&r, "default_language"),
                "created_at": row_str(&r, "created_at"),
            })
        })
        .collect();
    json_res(StatusCode::OK, json!(list))
}

pub async fn get_course(State(state): State<AppState>, Path(ident): Path<String>) -> Response {
    let Some(r) = sqlx::query("SELECT * FROM courses WHERE slug = ? OR id = ?")
        .bind(&ident)
        .bind(&ident)
        .fetch_optional(&state.pool)
        .await
        .ok()
        .flatten() else {
        return json_res(StatusCode::NOT_FOUND, json!({"error": "Course not found"}));
    };
    let cid = row_str(&r, "id");
    let slug = row_str(&r, "slug");
    let cnt: (i64,) = sqlx::query_as("SELECT COUNT(*) FROM labs WHERE course_id = ? OR course_id = ?")
        .bind(&cid)
        .bind(&slug)
        .fetch_one(&state.pool)
        .await
        .unwrap_or((0,));
    json_res(
        StatusCode::OK,
        json!({
            "id": cid,
            "slug": slug,
            "title": row_str(&r, "title"),
            "default_language": row_str(&r, "default_language"),
            "created_at": row_str(&r, "created_at"),
            "labs_count": cnt.0
        }),
    )
}

pub async fn update_course(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(ident): Path<String>,
    Json(body): Json<Value>,
) -> Response {
    let ctx = extract_auth(&state.pool, &headers).await;
    let Some(crow) = sqlx::query("SELECT * FROM courses WHERE slug = ? OR id = ?")
        .bind(&ident)
        .bind(&ident)
        .fetch_optional(&state.pool)
        .await
        .ok()
        .flatten() else {
        return json_res(StatusCode::NOT_FOUND, json!({"error": "Course not found"}));
    };
    let cid = row_str(&crow, "id");
    let old_slug = row_str(&crow, "slug");
    let new_title = body
        .get("title")
        .and_then(|v| v.as_str())
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| row_str(&crow, "title"));
    let new_slug = body
        .get("slug")
        .and_then(|v| v.as_str())
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| old_slug.clone());
    let new_lang = body
        .get("default_language")
        .and_then(|v| v.as_str())
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| row_str(&crow, "default_language"));

    if let Err(e) = sqlx::query("UPDATE courses SET title = ?, slug = ?, default_language = ? WHERE id = ?")
        .bind(&new_title)
        .bind(&new_slug)
        .bind(&new_lang)
        .bind(&cid)
        .execute(&state.pool)
        .await
    {
        return json_res(StatusCode::BAD_REQUEST, json!({"error": format!("Update failed: {}", e)}));
    }

    if new_slug != old_slug {
        let _ = sqlx::query("UPDATE runs SET course = ? WHERE course = ?")
            .bind(&new_slug)
            .bind(&old_slug)
            .execute(&state.pool)
            .await;
        let _ = sqlx::query("UPDATE labs SET course_id = ? WHERE course_id = ?")
            .bind(&cid)
            .bind(&old_slug)
            .execute(&state.pool)
            .await;
    }

    let updated = json!({
        "id": cid,
        "slug": new_slug,
        "title": new_title,
        "default_language": new_lang,
        "created_at": row_str(&crow, "created_at"),
    });
    log_activity(&state.pool, &ctx.user_id, "update_course", "course", &cid, None, Some(updated.clone())).await;
    json_res(StatusCode::OK, json!({"status": "updated", "course": updated}))
}

pub async fn delete_course(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(ident): Path<String>,
) -> Response {
    let ctx = extract_auth(&state.pool, &headers).await;
    let Some(row) = sqlx::query("SELECT id, slug, title FROM courses WHERE slug = ? OR id = ?")
        .bind(&ident)
        .bind(&ident)
        .fetch_optional(&state.pool)
        .await
        .ok()
        .flatten() else {
        return json_res(StatusCode::NOT_FOUND, json!({"error": "Course not found"}));
    };
    let cid = row_str(&row, "id");
    let c_slug = row_str(&row, "slug");

    // Collect lab_ids and run_ids to cascade cleanly in MariaDB
    let lab_ids: Vec<String> = sqlx::query("SELECT id FROM labs WHERE course_id = ? OR course_id = ?")
        .bind(&cid)
        .bind(&c_slug)
        .fetch_all(&state.pool)
        .await
        .unwrap_or_default()
        .into_iter()
        .map(|r| row_str(&r, "id"))
        .collect();

    for lid in &lab_ids {
        let _ = sqlx::query("DELETE FROM validation_cells WHERE lab_id = ?").bind(lid).execute(&state.pool).await;
        let case_ids: Vec<String> = sqlx::query("SELECT id FROM grade_cases WHERE lab_id = ?")
            .bind(lid)
            .fetch_all(&state.pool)
            .await
            .unwrap_or_default()
            .into_iter()
            .map(|r| row_str(&r, "id"))
            .collect();
        for case_id in case_ids {
            let _ = sqlx::query("DELETE FROM case_overlays WHERE case_id = ?").bind(&case_id).execute(&state.pool).await;
        }
        let _ = sqlx::query("DELETE FROM grade_cases WHERE lab_id = ?").bind(lid).execute(&state.pool).await;
    }

    let run_ids: Vec<String> = sqlx::query("SELECT run_id FROM runs WHERE course = ? OR course = ?")
        .bind(&c_slug)
        .bind(&cid)
        .fetch_all(&state.pool)
        .await
        .unwrap_or_default()
        .into_iter()
        .map(|r| row_str(&r, "run_id"))
        .collect();
    for rid in &run_ids {
        let _ = sqlx::query("DELETE FROM run_steps WHERE run_id = ?").bind(rid).execute(&state.pool).await;
        let _ = sqlx::query("DELETE FROM case_results WHERE run_id = ?").bind(rid).execute(&state.pool).await;
        let _ = sqlx::query("DELETE FROM debug_logs WHERE run_id = ?").bind(rid).execute(&state.pool).await;
        let _ = sqlx::query("DELETE FROM cross_checks WHERE run_id = ?").bind(rid).execute(&state.pool).await;
        let _ = sqlx::query("DELETE FROM gates WHERE run_id = ?").bind(rid).execute(&state.pool).await;
        let _ = sqlx::query("DELETE FROM runs WHERE run_id = ?").bind(rid).execute(&state.pool).await;
    }

    let _ = sqlx::query("DELETE FROM labs WHERE course_id = ? OR course_id = ?").bind(&cid).bind(&c_slug).execute(&state.pool).await;
    let mod_ids: Vec<String> = sqlx::query("SELECT id FROM modules WHERE course_id = ?")
        .bind(&cid)
        .fetch_all(&state.pool)
        .await
        .unwrap_or_default()
        .into_iter()
        .map(|r| row_str(&r, "id"))
        .collect();
    for mid in mod_ids {
        let _ = sqlx::query("DELETE FROM submodules WHERE module_id = ?").bind(&mid).execute(&state.pool).await;
    }
    let _ = sqlx::query("DELETE FROM modules WHERE course_id = ?").bind(&cid).execute(&state.pool).await;
    let _ = sqlx::query("DELETE FROM courses WHERE id = ?").bind(&cid).execute(&state.pool).await;

    log_activity(&state.pool, &ctx.user_id, "delete_course", "course", &cid, Some(json!({"slug": c_slug})), None).await;
    json_res(StatusCode::OK, json!({"status": "deleted", "id": cid, "slug": c_slug}))
}

pub async fn list_course_labs(State(state): State<AppState>, Path(course_slug): Path<String>) -> Response {
    let Some(crow) = sqlx::query("SELECT id FROM courses WHERE slug = ?")
        .bind(&course_slug)
        .fetch_optional(&state.pool)
        .await
        .ok()
        .flatten() else {
        return json_res(StatusCode::NOT_FOUND, json!([]));
    };
    let cid = row_str(&crow, "id");
    let rows = sqlx::query("SELECT * FROM labs WHERE course_id = ? OR course_id = ? ORDER BY chapter, part")
        .bind(&cid)
        .bind(&course_slug)
        .fetch_all(&state.pool)
        .await
        .unwrap_or_default();

    let mut out = Vec::new();
    for l in rows {
        let lid = row_str(&l, "id");
        let vars: Value = serde_json::from_str(&row_str(&l, "vars_json")).unwrap_or_else(|_| json!({}));
        let start: Value = serde_json::from_str(&row_str(&l, "start_json")).unwrap_or_else(|_| json!([]));
        let finish: Value = serde_json::from_str(&row_str(&l, "finish_json")).unwrap_or_else(|_| json!([]));
        let lmd = row_str(&l, "lab_md");
        let mut lobj = json!({
            "id": lid,
            "course_id": row_str(&l, "course_id"),
            "export_id": row_str(&l, "export_id"),
            "chapter": row_str(&l, "chapter"),
            "part": row_str(&l, "part"),
            "description": row_str(&l, "description"),
            "slug": row_str(&l, "slug"),
            "vars": vars,
            "start": start,
            "finish": finish,
            "lab_md": lmd,
        });
        let def_slug = resolve_nusactl_grade_slug(&lobj, Some(&course_slug), None, Some(&lmd));
        lobj["default_grade_slug"] = json!(def_slug);

        let grade_rows: Vec<Value> = sqlx::query("SELECT * FROM grade_cases WHERE lab_id = ? ORDER BY case_index")
            .bind(&lid)
            .fetch_all(&state.pool)
            .await
            .unwrap_or_default()
            .into_iter()
            .map(|c| {
                json!({
                    "id": row_str(&c, "id"),
                    "lab_id": row_str(&c, "lab_id"),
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
        lobj["grade"] = json!(grade_rows);

        let mut val_map = serde_json::Map::new();
        for vc in sqlx::query("SELECT state, result FROM validation_cells WHERE lab_id = ?")
            .bind(&lid)
            .fetch_all(&state.pool)
            .await
            .unwrap_or_default()
        {
            val_map.insert(row_str(&vc, "state"), json!(row_str(&vc, "result")));
        }
        lobj["validation_states"] = Value::Object(val_map);
        out.push(lobj);
    }

    json_res(StatusCode::OK, json!(out))
}

pub async fn create_lab(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(body): Json<Value>,
) -> Response {
    let ctx = extract_auth(&state.pool, &headers).await;
    if !matches!(ctx.user_role.as_str(), "Author" | "Operator" | "Admin") {
        return json_res(StatusCode::FORBIDDEN, json!({"error": "Author or higher role required"}));
    }

    let course_slug = body.get("course").and_then(|v| v.as_str()).unwrap_or("dok8s").to_string();
    let crow = sqlx::query("SELECT id FROM courses WHERE slug = ?")
        .bind(&course_slug)
        .fetch_optional(&state.pool)
        .await
        .ok()
        .flatten();
    let course_id = if let Some(r) = crow {
        row_str(&r, "id")
    } else {
        let cid = Uuid::new_v4().to_string();
        let _ = sqlx::query("INSERT INTO courses (id, slug, title, default_language, created_at) VALUES (?, ?, ?, 'id', ?)")
            .bind(&cid)
            .bind(&course_slug)
            .bind(format!("{} Course", course_slug.to_uppercase()))
            .bind(Utc::now().to_rfc3339())
            .execute(&state.pool)
            .await;
        cid
    };

    let lab_id = Uuid::new_v4().to_string();
    let export_id = body
        .get("export_id")
        .and_then(|v| v.as_str())
        .map(|s| s.to_string())
        .unwrap_or_else(|| format!("lab_{}", &Uuid::new_v4().simple().to_string()[..12]));
    let chapter = format!("{:0>3}", body.get("chapter").and_then(|v| v.as_str()).unwrap_or("001"));
    let part = body.get("part").and_then(|v| v.as_str()).unwrap_or("1").to_string();
    let desc = body
        .get("description")
        .and_then(|v| v.as_str())
        .map(|s| s.to_string())
        .unwrap_or_else(|| format!("Lab {}.{}", chapter, part));
    let slug = body
        .get("slug")
        .and_then(|v| v.as_str())
        .map(|s| s.to_string())
        .unwrap_or_else(|| format!("{}-{}-{}", course_slug, chapter, part));
    let vars_json = body.get("vars").map(|v| v.to_string()).unwrap_or_else(|| "{}".to_string());
    let start_json = body.get("start").map(|v| v.to_string()).unwrap_or_else(|| "[]".to_string());
    let finish_json = body.get("finish").map(|v| v.to_string()).unwrap_or_else(|| "[]".to_string());

    let _ = sqlx::query(
        "INSERT INTO labs (id, course_id, export_id, chapter, part, description, vars_json, start_json, finish_json, slug, modifiable_ok, lab_md) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, '')"
    )
    .bind(&lab_id)
    .bind(&course_id)
    .bind(&export_id)
    .bind(&chapter)
    .bind(&part)
    .bind(&desc)
    .bind(&vars_json)
    .bind(&start_json)
    .bind(&finish_json)
    .bind(&slug)
    .execute(&state.pool)
    .await;

    if let Some(cases) = body.get("grade").and_then(|v| v.as_array()) {
        for (idx, case) in cases.iter().enumerate() {
            let cid = Uuid::new_v4().to_string();
            let _ = sqlx::query(
                "INSERT INTO grade_cases (id, lab_id, case_index, name, cmd, expect, hint, debug, log_cmd) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)"
            )
            .bind(cid)
            .bind(&lab_id)
            .bind((idx + 1) as i64)
            .bind(case.get("name").and_then(|v| v.as_str()).unwrap_or("case"))
            .bind(case.get("cmd").and_then(|v| v.as_str()).unwrap_or("echo 1"))
            .bind(case.get("expect").map(|v| v.as_str().map(|s| s.to_string()).unwrap_or_else(|| v.to_string())).unwrap_or_else(|| "1".to_string()))
            .bind(case.get("hint").and_then(|v| v.as_str()).unwrap_or(""))
            .bind(case.get("debug").and_then(|v| v.as_str()).unwrap_or("true"))
            .bind(case.get("log_cmd").and_then(|v| v.as_str()).unwrap_or(""))
            .execute(&state.pool)
            .await;
        }
    }

    log_activity(&state.pool, &ctx.user_id, "create_lab", "lab", &lab_id, None, Some(json!({"description": desc}))).await;
    json_res(StatusCode::OK, json!({"status": "created", "id": lab_id, "export_id": export_id, "description": desc}))
}

pub async fn get_lab_detail(State(state): State<AppState>, Path(lab_id): Path<String>) -> Response {
    let Some(r) = sqlx::query("SELECT * FROM labs WHERE id = ? OR export_id = ?")
        .bind(&lab_id)
        .bind(&lab_id)
        .fetch_optional(&state.pool)
        .await
        .ok()
        .flatten() else {
        return json_res(StatusCode::NOT_FOUND, json!({"error": "Lab not found"}));
    };
    let lid = row_str(&r, "id");
    let cases: Vec<Value> = sqlx::query("SELECT * FROM grade_cases WHERE lab_id = ? ORDER BY case_index")
        .bind(&lid)
        .fetch_all(&state.pool)
        .await
        .unwrap_or_default()
        .into_iter()
        .map(|c| {
            json!({
                "id": row_str(&c, "id"),
                "lab_id": row_str(&c, "lab_id"),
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
    json_res(
        StatusCode::OK,
        json!({
            "id": lid,
            "course_id": row_str(&r, "course_id"),
            "export_id": row_str(&r, "export_id"),
            "chapter": row_str(&r, "chapter"),
            "part": row_str(&r, "part"),
            "description": row_str(&r, "description"),
            "slug": row_str(&r, "slug"),
            "lab_md": row_str(&r, "lab_md"),
            "vars": serde_json::from_str::<Value>(&row_str(&r, "vars_json")).unwrap_or_else(|_| json!({})),
            "start": serde_json::from_str::<Value>(&row_str(&r, "start_json")).unwrap_or_else(|_| json!([])),
            "finish": serde_json::from_str::<Value>(&row_str(&r, "finish_json")).unwrap_or_else(|_| json!([])),
            "grade": cases
        }),
    )
}

pub async fn get_lab_md(State(state): State<AppState>, Path(lab_id): Path<String>) -> Response {
    let (md, source) = resolve_lab_markdown(&state.pool, &lab_id).await;
    let lrow = sqlx::query("SELECT * FROM labs WHERE id = ? OR export_id = ?")
        .bind(&lab_id)
        .bind(&lab_id)
        .fetch_optional(&state.pool)
        .await
        .ok()
        .flatten();

    let mut default_slug: Option<String> = None;
    let mut lab_vars = json!({});
    let mut grade_cases: Vec<Value> = Vec::new();
    let mut lab_val = json!({});

    if let Some(l) = lrow {
        let lid = row_str(&l, "id");
        let cid = row_str(&l, "course_id");
        let c_slug = sqlx::query("SELECT slug FROM courses WHERE id = ? OR slug = ?")
            .bind(&cid)
            .bind(&cid)
            .fetch_optional(&state.pool)
            .await
            .ok()
            .flatten()
            .map(|r| row_str(&r, "slug"))
            .unwrap_or(cid);
        lab_vars = serde_json::from_str(&row_str(&l, "vars_json")).unwrap_or_else(|_| json!({}));
        grade_cases = sqlx::query("SELECT * FROM grade_cases WHERE lab_id = ? ORDER BY case_index")
            .bind(&lid)
            .fetch_all(&state.pool)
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
        lab_val = json!({
            "id": lid,
            "chapter": row_str(&l, "chapter"),
            "part": row_str(&l, "part"),
            "slug": row_str(&l, "slug"),
            "description": row_str(&l, "description"),
            "vars": lab_vars,
            "grade": grade_cases
        });
        default_slug = Some(resolve_nusactl_grade_slug(&lab_val, Some(&c_slug), None, Some(&md)));
    }

    let solver_mode = if is_challenge_lab(&md, Some(&lab_val)) { "challenge" } else { "guided" };
    json_res(
        StatusCode::OK,
        json!({
            "lab_id": lab_id,
            "lab_md": md,
            "source": source,
            "default_grade_slug": default_slug,
            "vars": lab_vars,
            "grade": grade_cases,
            "solver_mode": solver_mode
        }),
    )
}

pub async fn update_lab_md(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(lab_id): Path<String>,
    Json(body): Json<Value>,
) -> Response {
    let ctx = extract_auth(&state.pool, &headers).await;
    let new_md = body.get("lab_md").and_then(|v| v.as_str()).unwrap_or("");
    let _ = sqlx::query("UPDATE labs SET lab_md = ? WHERE id = ? OR export_id = ?")
        .bind(new_md)
        .bind(&lab_id)
        .bind(&lab_id)
        .execute(&state.pool)
        .await;
    log_activity(&state.pool, &ctx.user_id, "update_lab_md", "lab", &lab_id, None, Some(json!({"chars": new_md.len()}))).await;
    json_res(StatusCode::OK, json!({"status": "updated", "lab_id": lab_id, "chars": new_md.len()}))
}

pub async fn update_lab_grade(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(lab_id): Path<String>,
    Json(body): Json<Value>,
) -> Response {
    let ctx = extract_auth(&state.pool, &headers).await;
    let Some(lrow) = sqlx::query("SELECT id FROM labs WHERE id = ? OR export_id = ?")
        .bind(&lab_id)
        .bind(&lab_id)
        .fetch_optional(&state.pool)
        .await
        .ok()
        .flatten() else {
        return json_res(StatusCode::NOT_FOUND, json!({"error": "Lab not found"}));
    };
    let real_id = row_str(&lrow, "id");
    let cases = if let Some(arr) = body.as_array() {
        arr.clone()
    } else {
        body.get("grade")
            .or_else(|| body.get("cases"))
            .and_then(|v| v.as_array())
            .cloned()
            .unwrap_or_default()
    };

    if !cases.is_empty() {
        let _ = sqlx::query("DELETE FROM grade_cases WHERE lab_id = ?").bind(&real_id).execute(&state.pool).await;
        for (idx, item) in cases.iter().enumerate() {
            let cid = item.get("id").and_then(|v| v.as_str()).map(|s| s.to_string()).unwrap_or_else(|| Uuid::new_v4().to_string());
            let c_idx = item.get("case_index").and_then(|v| v.as_i64()).unwrap_or((idx + 1) as i64);
            let _ = sqlx::query(
                "INSERT INTO grade_cases (id, lab_id, case_index, name, cmd, expect, hint, debug, log_cmd) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)"
            )
            .bind(cid)
            .bind(&real_id)
            .bind(c_idx)
            .bind(item.get("name").and_then(|v| v.as_str()).unwrap_or("case"))
            .bind(item.get("cmd").and_then(|v| v.as_str()).unwrap_or(""))
            .bind(item.get("expect").map(|v| v.as_str().map(|s| s.to_string()).unwrap_or_else(|| v.to_string())).unwrap_or_default())
            .bind(item.get("hint").and_then(|v| v.as_str()).unwrap_or(""))
            .bind(item.get("debug").and_then(|v| v.as_str()).unwrap_or("true"))
            .bind(item.get("log_cmd").and_then(|v| v.as_str()).unwrap_or(""))
            .execute(&state.pool)
            .await;
        }
    }
    log_activity(&state.pool, &ctx.user_id, "update_lab_grade", "lab", &real_id, None, Some(json!({"cases_count": cases.len()}))).await;
    json_res(StatusCode::OK, json!({"status": "updated", "lab_id": real_id, "cases_count": cases.len()}))
}

pub async fn parse_lab_md(
    State(state): State<AppState>,
    Path(lab_id): Path<String>,
    Json(body): Json<Value>,
) -> Response {
    let mut env_vars = HashMap::new();
    if let Some(gu) = body.get("git_username").and_then(|v| v.as_str()) {
        if !gu.is_empty() {
            env_vars.insert("GIT_USERNAME".to_string(), gu.to_string());
        }
    }
    if let Some(ge) = body.get("git_email").and_then(|v| v.as_str()) {
        if !ge.is_empty() {
            env_vars.insert("GIT_EMAIL".to_string(), ge.to_string());
        }
    }
    let target = if let Some(tid) = body.get("target_id").and_then(|v| v.as_str()) {
        load_target_record(&state, tid).await
    } else {
        None
    };

    let md = if let Some(cmd_str) = body.get("lab_md").and_then(|v| v.as_str()) {
        if !cmd_str.trim().is_empty() {
            cmd_str.to_string()
        } else {
            resolve_lab_markdown(&state.pool, &lab_id).await.0
        }
    } else {
        resolve_lab_markdown(&state.pool, &lab_id).await.0
    };

    let lab_val = sqlx::query("SELECT * FROM labs WHERE id = ? OR export_id = ?")
        .bind(&lab_id)
        .bind(&lab_id)
        .fetch_optional(&state.pool)
        .await
        .ok()
        .flatten()
        .map(|r| {
            json!({
                "id": row_str(&r, "id"),
                "chapter": row_str(&r, "chapter"),
                "part": row_str(&r, "part"),
                "slug": row_str(&r, "slug"),
                "description": row_str(&r, "description"),
            })
        })
        .unwrap_or_else(|| json!({"id": lab_id}));

    let solver_mode = if is_challenge_lab(&md, Some(&lab_val)) { "challenge" } else { "guided" };
    let steps = extract_instructions_from_lab_md(&md, target.as_ref(), &env_vars, Some(&lab_val));
    json_res(
        StatusCode::OK,
        json!({
            "lab_id": lab_id,
            "solver_mode": solver_mode,
            "total_steps": steps.len(),
            "steps": steps
        }),
    )
}

pub async fn list_targets(State(state): State<AppState>) -> Response {
    let rows = sqlx::query("SELECT id, name, host, port, user, password, nusactl_username, nusactl_password, modifiable, is_active, notes FROM targets")
        .fetch_all(&state.pool)
        .await
        .unwrap_or_default();
    let list: Vec<Value> = rows
        .into_iter()
        .map(|r| {
            let pwd = row_str(&r, "password");
            let npwd = row_str(&r, "nusactl_password");
            json!({
                "id": row_str(&r, "id"),
                "name": row_str(&r, "name"),
                "host": row_str(&r, "host"),
                "port": row_i64(&r, "port"),
                "user": row_str(&r, "user"),
                "has_password": !pwd.is_empty(),
                "password": if pwd.is_empty() { "" } else { "[configured]" },
                "nusactl_username": row_str(&r, "nusactl_username"),
                "has_nusactl_password": !npwd.is_empty(),
                "nusactl_password": if npwd.is_empty() { "" } else { "[configured]" },
                "modifiable": row_bool(&r, "modifiable"),
                "is_active": row_bool(&r, "is_active"),
                "notes": row_str(&r, "notes"),
            })
        })
        .collect();
    json_res(StatusCode::OK, json!(list))
}

pub async fn save_target(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(body): Json<Value>,
) -> Response {
    let ctx = extract_auth(&state.pool, &headers).await;
    let given_id = body.get("id").and_then(|v| v.as_str()).map(|s| s.to_string()).filter(|s| !s.is_empty());
    let existing = if let Some(ref id) = given_id {
        load_target_record(&state, id).await
    } else {
        None
    };
    let tid = given_id.unwrap_or_else(|| format!("vm_{}", &Uuid::new_v4().simple().to_string()[..8]));
    let name = body.get("name").and_then(|v| v.as_str()).unwrap_or("Testing VM");
    let host = body.get("host").and_then(|v| v.as_str()).unwrap_or("127.0.0.1");
    let port = body.get("port").and_then(|v| v.as_i64()).unwrap_or(22);
    let user = body.get("user").and_then(|v| v.as_str()).unwrap_or("student");
    let raw_pwd = body.get("password").and_then(|v| v.as_str()).unwrap_or("");
    let password = if raw_pwd.is_empty() {
        existing.as_ref().map(|e| e.password.clone()).unwrap_or_default()
    } else {
        raw_pwd.to_string()
    };
    let nusa_user = body.get("nusactl_username").and_then(|v| v.as_str()).unwrap_or("");
    let raw_npwd = body.get("nusactl_password").and_then(|v| v.as_str()).unwrap_or("");
    let nusa_pass = if raw_npwd.is_empty() {
        existing.as_ref().map(|e| e.nusactl_password.clone()).unwrap_or_default()
    } else {
        raw_npwd.to_string()
    };
    let modifiable = if body.get("modifiable").and_then(|v| v.as_bool()).unwrap_or(true) { 1 } else { 0 };
    let notes = body.get("notes").and_then(|v| v.as_str()).unwrap_or("");

    let _ = sqlx::query(
        "REPLACE INTO targets (id, name, host, port, user, password, auth_ref, nusactl_username, nusactl_password, modifiable, is_active, notes) VALUES (?, ?, ?, ?, ?, ?, '', ?, ?, ?, 1, ?)"
    )
    .bind(&tid)
    .bind(name)
    .bind(host)
    .bind(port)
    .bind(user)
    .bind(&password)
    .bind(nusa_user)
    .bind(&nusa_pass)
    .bind(modifiable)
    .bind(notes)
    .execute(&state.pool)
    .await;

    let action = if existing.is_some() { "update_test_vm" } else { "add_test_vm" };
    log_activity(&state.pool, &ctx.user_id, action, "target", &tid, None, Some(json!({"name": name, "host": host}))).await;
    json_res(StatusCode::OK, json!({"status": "saved", "id": tid, "name": name, "action": action}))
}

pub async fn update_target(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(tid): Path<String>,
    Json(body): Json<Value>,
) -> Response {
    let ctx = extract_auth(&state.pool, &headers).await;
    let Some(old) = load_target_record(&state, &tid).await else {
        return json_res(StatusCode::NOT_FOUND, json!({"error": "Target VM not found"}));
    };

    let name = body.get("name").and_then(|v| v.as_str()).unwrap_or(&old.name);
    let host = body.get("host").and_then(|v| v.as_str()).unwrap_or(&old.host);
    let port = body.get("port").and_then(|v| v.as_i64()).unwrap_or(old.port);
    let user = body.get("user").and_then(|v| v.as_str()).unwrap_or(&old.user);
    let raw_pwd = body.get("password").and_then(|v| v.as_str()).unwrap_or("");
    let password = if raw_pwd.is_empty() { old.password.clone() } else { raw_pwd.to_string() };
    let nusa_user = body.get("nusactl_username").and_then(|v| v.as_str()).unwrap_or(&old.nusactl_username);
    let raw_npwd = body.get("nusactl_password").and_then(|v| v.as_str()).unwrap_or("");
    let nusa_pass = if raw_npwd.is_empty() { old.nusactl_password.clone() } else { raw_npwd.to_string() };
    let modifiable = body.get("modifiable").and_then(|v| v.as_bool()).unwrap_or(old.modifiable);
    let notes = body.get("notes").and_then(|v| v.as_str()).unwrap_or(&old.notes);

    let _ = sqlx::query(
        "UPDATE targets SET name=?, host=?, port=?, user=?, password=?, nusactl_username=?, nusactl_password=?, modifiable=?, notes=? WHERE id=?"
    )
    .bind(name)
    .bind(host)
    .bind(port)
    .bind(user)
    .bind(&password)
    .bind(nusa_user)
    .bind(&nusa_pass)
    .bind(if modifiable { 1 } else { 0 })
    .bind(notes)
    .bind(&tid)
    .execute(&state.pool)
    .await;

    let updated = json!({
        "id": tid,
        "name": name,
        "host": host,
        "port": port,
        "user": user,
        "nusactl_username": nusa_user,
        "modifiable": modifiable,
        "notes": notes
    });
    log_activity(&state.pool, &ctx.user_id, "update_test_vm", "target", &tid, None, Some(updated.clone())).await;
    json_res(StatusCode::OK, json!({"status": "updated", "target": updated}))
}

pub async fn delete_target(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(tid): Path<String>,
) -> Response {
    let ctx = extract_auth(&state.pool, &headers).await;
    let _ = sqlx::query("DELETE FROM targets WHERE id = ?").bind(&tid).execute(&state.pool).await;
    log_activity(&state.pool, &ctx.user_id, "delete_target", "target", &tid, None, None).await;
    json_res(StatusCode::OK, json!({"status": "deleted", "id": tid}))
}

pub async fn test_target_conn_handler(
    State(state): State<AppState>,
    Json(body): Json<Value>,
) -> Response {
    let tid = body.get("target_id").and_then(|v| v.as_str()).unwrap_or("").to_string();
    let mut host = body.get("host").and_then(|v| v.as_str()).unwrap_or("").to_string();
    let mut port = body.get("port").and_then(|v| v.as_i64()).unwrap_or(22);
    let mut user = body.get("user").and_then(|v| v.as_str()).unwrap_or("").to_string();
    let mut password = body.get("password").and_then(|v| v.as_str()).unwrap_or("").to_string();
    let mut auth_ref = String::new();

    if !tid.is_empty() {
        if let Some(t) = load_target_record(&state, &tid).await {
            if host.is_empty() { host = t.host; }
            if port == 22 && t.port > 0 { port = t.port; }
            if user.is_empty() { user = t.user; }
            if password.is_empty() { password = t.password; }
            auth_ref = t.auth_ref;
        }
    }

    let res = tokio::task::spawn_blocking(move || {
        test_target_connection(
            &host,
            port,
            &user,
            if password.is_empty() { None } else { Some(&password) },
            if auth_ref.is_empty() { None } else { Some(&auth_ref) },
        )
    })
    .await
    .unwrap_or_else(|e| json!({"status": "error", "message": e.to_string()}));

    json_res(StatusCode::OK, res)
}

pub async fn test_nusactl_login_handler(
    State(state): State<AppState>,
    Json(body): Json<Value>,
) -> Response {
    let tid = body.get("target_id").and_then(|v| v.as_str()).unwrap_or("").to_string();
    let mut host = body.get("host").and_then(|v| v.as_str()).unwrap_or("").to_string();
    let mut port = body.get("port").and_then(|v| v.as_i64()).unwrap_or(22);
    let mut user = body.get("user").and_then(|v| v.as_str()).unwrap_or("").to_string();
    let mut password = body.get("password").and_then(|v| v.as_str()).unwrap_or("").to_string();
    let mut nusa_user = body.get("nusactl_username").and_then(|v| v.as_str()).unwrap_or("").to_string();
    let mut nusa_pass = body.get("nusactl_password").and_then(|v| v.as_str()).unwrap_or("").to_string();
    let mut auth_ref = String::new();

    if !tid.is_empty() {
        if let Some(t) = load_target_record(&state, &tid).await {
            if host.is_empty() { host = t.host; }
            if port == 22 && t.port > 0 { port = t.port; }
            if user.is_empty() { user = t.user; }
            if password.is_empty() { password = t.password; }
            if nusa_user.is_empty() { nusa_user = t.nusactl_username; }
            if nusa_pass.is_empty() { nusa_pass = t.nusactl_password; }
            auth_ref = t.auth_ref;
        }
    }

    let res = tokio::task::spawn_blocking(move || {
        test_nusactl_login(
            &host,
            port,
            &user,
            if password.is_empty() { None } else { Some(&password) },
            if auth_ref.is_empty() { None } else { Some(&auth_ref) },
            &nusa_user,
            &nusa_pass,
        )
    })
    .await
    .unwrap_or_else(|e| json!({"status": "error", "message": e.to_string(), "output": ""}));

    json_res(StatusCode::OK, res)
}

pub async fn list_runs(State(state): State<AppState>) -> Response {
    let rows = sqlx::query("SELECT * FROM runs ORDER BY started_at DESC LIMIT 50")
        .fetch_all(&state.pool)
        .await
        .unwrap_or_default();
    let list: Vec<Value> = rows
        .into_iter()
        .map(|r| {
            json!({
                "run_id": row_str(&r, "run_id"),
                "course": row_str(&r, "course"),
                "chapter": row_str(&r, "chapter"),
                "part": row_str(&r, "part"),
                "lab_id": row_str(&r, "lab_id"),
                "target_id": row_str(&r, "target_id"),
                "state": row_str(&r, "state"),
                "mode": row_str(&r, "mode"),
                "status": row_str(&r, "status"),
                "started_by": row_str(&r, "started_by"),
                "started_at": row_str(&r, "started_at"),
                "ended_at": row_opt_str(&r, "ended_at"),
                "lab_verdict": row_opt_str(&r, "lab_verdict"),
                "score_passed": row_i64(&r, "score_passed"),
                "score_total": row_i64(&r, "score_total"),
                "validation": row_opt_str(&r, "validation"),
            })
        })
        .collect();
    json_res(StatusCode::OK, json!(list))
}

pub async fn get_run_detail(State(state): State<AppState>, Path(run_id): Path<String>) -> Response {
    let Some(r) = sqlx::query("SELECT * FROM runs WHERE run_id = ?")
        .bind(&run_id)
        .fetch_optional(&state.pool)
        .await
        .ok()
        .flatten() else {
        return json_res(StatusCode::NOT_FOUND, json!({"error": "Run not found"}));
    };

    let results: Vec<Value> = sqlx::query("SELECT * FROM case_results WHERE run_id = ? ORDER BY case_index")
        .bind(&run_id)
        .fetch_all(&state.pool)
        .await
        .unwrap_or_default()
        .into_iter()
        .map(|cr| {
            json!({
                "id": row_str(&cr, "id"),
                "case_index": row_i64(&cr, "case_index"),
                "name": row_str(&cr, "name"),
                "verdict": row_str(&cr, "verdict"),
                "expect": row_str(&cr, "expect"),
                "actual": row_str(&cr, "actual"),
                "stdout": row_str(&cr, "stdout"),
                "stderr": row_str(&cr, "stderr"),
                "duration_ms": row_i64(&cr, "duration_ms"),
            })
        })
        .collect();

    let debug_logs: Vec<Value> = sqlx::query("SELECT * FROM debug_logs WHERE run_id = ? ORDER BY case_index")
        .bind(&run_id)
        .fetch_all(&state.pool)
        .await
        .unwrap_or_default()
        .into_iter()
        .map(|d| {
            json!({
                "case_index": row_i64(&d, "case_index"),
                "diagnosis": row_str(&d, "diagnosis"),
                "log_cmd_output": row_str(&d, "log_cmd_output"),
                "log_cmd_status": row_str(&d, "log_cmd_status"),
            })
        })
        .collect();

    json_res(
        StatusCode::OK,
        json!({
            "run_id": row_str(&r, "run_id"),
            "course": row_str(&r, "course"),
            "chapter": row_str(&r, "chapter"),
            "part": row_str(&r, "part"),
            "lab_id": row_str(&r, "lab_id"),
            "target_id": row_str(&r, "target_id"),
            "state": row_str(&r, "state"),
            "mode": row_str(&r, "mode"),
            "status": row_str(&r, "status"),
            "started_at": row_str(&r, "started_at"),
            "ended_at": row_opt_str(&r, "ended_at"),
            "lab_verdict": row_opt_str(&r, "lab_verdict"),
            "score_passed": row_i64(&r, "score_passed"),
            "score_total": row_i64(&r, "score_total"),
            "validation": row_opt_str(&r, "validation"),
            "results": results,
            "debug_logs": debug_logs
        }),
    )
}

pub async fn start_run(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(body): Json<Value>,
) -> Response {
    let ctx = extract_auth(&state.pool, &headers).await;
    let lab_id = body.get("lab_id").and_then(|v| v.as_str()).unwrap_or("").to_string();
    let target_id = body.get("target_id").and_then(|v| v.as_str()).unwrap_or("").to_string();
    let run_state = body.get("state").and_then(|v| v.as_str()).unwrap_or("unsolved").to_string();
    let mode = body.get("mode").and_then(|v| v.as_str()).unwrap_or("manual").to_string();
    let follow_lab_md = body.get("follow_lab_md").and_then(|v| v.as_bool()).unwrap_or(run_state == "solved");
    let custom_lab_md = body.get("custom_lab_md").and_then(|v| v.as_str()).map(|s| s.to_string());
    let grade_slug = body.get("grade_slug").and_then(|v| v.as_str()).map(|s| s.to_string()).filter(|s| !s.trim().is_empty());
    let workflow = body.get("workflow").and_then(|v| v.as_str()).unwrap_or("standard").to_string();

    let Some(target) = load_target_record(&state, &target_id).await else {
        return json_res(StatusCode::NOT_FOUND, json!({"error": "Target not found"}));
    };

    let mut user_vars = HashMap::new();
    if let Some(obj) = body.get("vars").and_then(|v| v.as_object()) {
        for (k, v) in obj {
            user_vars.insert(k.clone(), v.as_str().map(|s| s.to_string()).unwrap_or_else(|| v.to_string()));
        }
    }
    if let Some(gu) = body.get("git_username").and_then(|v| v.as_str()) {
        if !gu.trim().is_empty() {
            user_vars.insert("GIT_USERNAME".to_string(), gu.trim().to_string());
        }
    }
    if let Some(ge) = body.get("git_email").and_then(|v| v.as_str()) {
        if !ge.trim().is_empty() {
            user_vars.insert("GIT_EMAIL".to_string(), ge.trim().to_string());
        }
    }

    let custom_cases: Option<Vec<Value>> = body
        .get("custom_grade")
        .or_else(|| body.get("custom_grade_json"))
        .and_then(|v| {
            if let Some(arr) = v.as_array() {
                Some(arr.clone())
            } else if let Some(s) = v.as_str() {
                serde_json::from_str::<Vec<Value>>(s).ok()
            } else {
                None
            }
        });

    let lab_val = if (lab_id.is_empty() || matches!(lab_id.as_str(), "custom" | "adhoc" | "ad-hoc")) && custom_lab_md.is_some() {
        let md = custom_lab_md.clone().unwrap_or_default();
        let r_slug = resolve_nusactl_grade_slug(&json!({}), None, grade_slug.as_deref(), Some(&md));
        let cases = custom_cases.unwrap_or_else(|| synthesize_cases_from_lab_md(&md, Some(&target)));
        json!({
            "id": format!("adhoc-{}", &Uuid::new_v4().simple().to_string()[..8]),
            "export_id": format!("adhoc-{}", r_slug),
            "course_id": "adhoc",
            "chapter": r_slug.split('-').nth(1).unwrap_or("001"),
            "part": r_slug.split('-').nth(2).unwrap_or("1"),
            "description": format!("Ad-hoc Lab ({})", r_slug),
            "slug": r_slug,
            "vars": user_vars,
            "grade": cases,
            "lab_md": md
        })
    } else {
        let Some(lrow) = sqlx::query("SELECT * FROM labs WHERE id = ? OR export_id = ?")
            .bind(&lab_id)
            .bind(&lab_id)
            .fetch_optional(&state.pool)
            .await
            .ok()
            .flatten() else {
            return json_res(StatusCode::NOT_FOUND, json!({"error": "Lab not found"}));
        };
        let lid = row_str(&lrow, "id");
        let db_cases: Vec<Value> = sqlx::query("SELECT * FROM grade_cases WHERE lab_id = ? ORDER BY case_index")
            .bind(&lid)
            .fetch_all(&state.pool)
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
        json!({
            "id": lid,
            "export_id": row_str(&lrow, "export_id"),
            "course_id": row_str(&lrow, "course_id"),
            "chapter": row_str(&lrow, "chapter"),
            "part": row_str(&lrow, "part"),
            "description": row_str(&lrow, "description"),
            "slug": row_str(&lrow, "slug"),
            "vars": serde_json::from_str::<Value>(&row_str(&lrow, "vars_json")).unwrap_or_else(|_| json!({})),
            "grade": custom_cases.unwrap_or(db_cases),
            "lab_md": custom_lab_md.unwrap_or_else(|| row_str(&lrow, "lab_md"))
        })
    };

    let exp_id = lab_val["export_id"].as_str().unwrap_or("lab");
    let run_id = format!("{}-{}-{}", Utc::now().format("%Y%m%dT%H%M%SZ"), exp_id, run_state);
    let now = Utc::now().to_rfc3339();

    let _ = sqlx::query(
        "INSERT INTO runs (run_id, course, chapter, part, lab_id, target_id, state, mode, status, started_by, started_at, vars_used_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'running', ?, ?, '[]')"
    )
    .bind(&run_id)
    .bind(lab_val["course_id"].as_str().unwrap_or(""))
    .bind(lab_val["chapter"].as_str().unwrap_or("001"))
    .bind(lab_val["part"].as_str().unwrap_or("1"))
    .bind(lab_val["id"].as_str().unwrap_or(&lab_id))
    .bind(&target_id)
    .bind(&run_state)
    .bind(&mode)
    .bind(&ctx.user_id)
    .bind(&now)
    .execute(&state.pool)
    .await;

    let (tx, _) = broadcast::channel::<(String, Value)>(256);
    {
        let mut guard = state.run_channels.write().await;
        guard.insert(run_id.clone(), tx);
    }

    let app_clone = state.clone();
    let rid_clone = run_id.clone();
    tokio::spawn(async move {
        // Brief pause so EventSource client connects before first events fire
        tokio::time::sleep(Duration::from_millis(250)).await;
        run_lab_task(
            app_clone,
            rid_clone,
            target,
            lab_val,
            run_state,
            mode,
            user_vars,
            follow_lab_md,
            grade_slug,
            workflow,
        )
        .await;
    });

    json_res(StatusCode::OK, json!({"status": "started", "run_id": run_id}))
}

pub async fn run_events_sse(
    State(state): State<AppState>,
    Path(run_id): Path<String>,
) -> Sse<impl Stream<Item = Result<Event, Infallible>>> {
    let rx = {
        let mut guard = state.run_channels.write().await;
        let tx = guard
            .entry(run_id.clone())
            .or_insert_with(|| broadcast::channel::<(String, Value)>(256).0);
        tx.subscribe()
    };

    let initial = tokio_stream::once(Ok(
        Event::default()
            .event("connected")
            .data("{\"status\":\"connected\"}"),
    ));

    let broadcast_stream = BroadcastStream::new(rx).filter_map(|msg| match msg {
        Ok((ev, payload)) => Some(Ok(Event::default()
            .event(ev)
            .data(payload.to_string()))),
        Err(_) => None,
    });

    Sse::new(initial.chain(broadcast_stream)).keep_alive(KeepAlive::default())
}

pub async fn import_course_export_handler(
    State(state): State<AppState>,
    headers: HeaderMap,
    Query(q): Query<HashMap<String, String>>,
    Json(body): Json<Value>,
) -> Response {
    let ctx = extract_auth(&state.pool, &headers).await;
    let preview = q.get("preview").map(|s| s == "true").unwrap_or(false);
    let res = import_course_export(&state.pool, &body, &ctx.user_id, !preview, None).await;
    let status = if res.get("status").and_then(|v| v.as_str()) == Some("error") {
        StatusCode::BAD_REQUEST
    } else {
        StatusCode::OK
    };
    json_res(status, res)
}

pub async fn import_package_handler(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(body): Json<Value>,
) -> Response {
    let ctx = extract_auth(&state.pool, &headers).await;
    let zip_src = body
        .get("zip_path")
        .or_else(|| body.get("zip_base64"))
        .and_then(|v| v.as_str())
        .filter(|s| !s.trim().is_empty());
    let grade_json = body.get("grade_json").filter(|v| !v.is_null());
    let res = import_course_zip_and_grading(&state.pool, zip_src, grade_json, &ctx.user_id).await;
    let status = if res.get("status").and_then(|v| v.as_str()) == Some("error") {
        StatusCode::BAD_REQUEST
    } else {
        StatusCode::OK
    };
    json_res(status, res)
}

pub async fn export_course_handler(
    State(state): State<AppState>,
    Path(course_slug): Path<String>,
) -> Response {
    let Some((labs, changes_md)) = export_patched_course(&state.pool, &course_slug).await else {
        return json_res(StatusCode::NOT_FOUND, json!({"error": "Course not found"}));
    };
    json_res(
        StatusCode::OK,
        json!({"course": course_slug, "labs": labs, "changes_md": changes_md}),
    )
}

pub async fn agent_remediate(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(body): Json<Value>,
) -> Response {
    let ctx = extract_auth(&state.pool, &headers).await;
    let course = body.get("course").and_then(|v| v.as_str()).unwrap_or("dok8s");
    let auto_apply = body.get("auto_apply").and_then(|v| v.as_bool()).unwrap_or(false);
    let res = run_grading_remediation_agent(&state.pool, course, &ctx.user_id, auto_apply).await;
    json_res(StatusCode::OK, res)
}

pub async fn agent_update_course(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(body): Json<Value>,
) -> Response {
    let ctx = extract_auth(&state.pool, &headers).await;
    let course = body.get("course").and_then(|v| v.as_str()).unwrap_or("dok8s");
    let lang = body.get("language").and_then(|v| v.as_str()).unwrap_or("id");
    let res = run_course_update_agent(&state.pool, course, lang, &ctx.user_id).await;
    json_res(StatusCode::OK, res)
}

pub async fn run_lint(State(state): State<AppState>, Json(body): Json<Value>) -> Response {
    let course_slug = body.get("course").and_then(|v| v.as_str()).unwrap_or("dok8s");
    let Some(crow) = sqlx::query("SELECT id FROM courses WHERE slug = ? OR id = ?")
        .bind(course_slug)
        .bind(course_slug)
        .fetch_optional(&state.pool)
        .await
        .ok()
        .flatten() else {
        return json_res(StatusCode::NOT_FOUND, json!({"error": "Course not found"}));
    };
    let cid = row_str(&crow, "id");
    let labs = sqlx::query("SELECT * FROM labs WHERE course_id = ? OR course_id = ?")
        .bind(&cid)
        .bind(course_slug)
        .fetch_all(&state.pool)
        .await
        .unwrap_or_default();

    let mut all_issues = Vec::new();
    for l in labs {
        let lid = row_str(&l, "id");
        let cases: Vec<Value> = sqlx::query("SELECT * FROM grade_cases WHERE lab_id = ? ORDER BY case_index")
            .bind(&lid)
            .fetch_all(&state.pool)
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
                    "log_cmd": row_str(&c, "log_cmd"),
                })
            })
            .collect();
        let lval = json!({"id": lid, "description": row_str(&l, "description"), "grade": cases});
        all_issues.extend(lint_lab(&lval));
    }

    json_res(StatusCode::OK, json!({"total_issues": all_issues.len(), "issues": all_issues}))
}

pub async fn content_lint(Json(body): Json<Value>) -> Response {
    let md = body.get("markdown").and_then(|v| v.as_str()).unwrap_or("");
    let lang = body.get("language").and_then(|v| v.as_str()).unwrap_or("id");
    let approved = body.get("is_approved").and_then(|v| v.as_bool()).unwrap_or(false);
    let issues = lint_content_markdown(md, lang, approved);
    json_res(StatusCode::OK, json!({"total_issues": issues.len(), "issues": issues}))
}

pub async fn content_parity(Json(body): Json<Value>) -> Response {
    let id_md = body.get("id_markdown").and_then(|v| v.as_str()).unwrap_or("");
    let en_md = body.get("en_markdown").and_then(|v| v.as_str()).unwrap_or("");
    let issues = check_content_parity(id_md, en_md);
    json_res(StatusCode::OK, json!({"parity_ok": issues.is_empty(), "issues": issues}))
}

pub async fn validation_matrix(State(state): State<AppState>) -> Response {
    let rows = sqlx::query(
        "SELECT l.id as lab_id, l.chapter, l.part, l.description, v.state, v.result, v.reason, v.latest_run_id FROM labs l LEFT JOIN validation_cells v ON l.id = v.lab_id ORDER BY l.chapter, l.part"
    )
    .fetch_all(&state.pool)
    .await
    .unwrap_or_default();

    let mut map: HashMap<String, Value> = HashMap::new();
    let mut order: Vec<String> = Vec::new();
    for r in rows {
        let lid = row_str(&r, "lab_id");
        if !map.contains_key(&lid) {
            order.push(lid.clone());
            map.insert(
                lid.clone(),
                json!({
                    "lab_id": lid,
                    "description": row_str(&r, "description"),
                    "chapter": row_str(&r, "chapter"),
                    "part": row_str(&r, "part"),
                    "states": {}
                }),
            );
        }
        if let Some(st) = row_opt_str(&r, "state") {
            if let Some(entry) = map.get_mut(&lid) {
                entry["states"][st] = json!({
                    "result": row_str(&r, "result"),
                    "reason": row_str(&r, "reason"),
                    "latest_run_id": row_opt_str(&r, "latest_run_id")
                });
            }
        }
    }
    let res: Vec<Value> = order.into_iter().filter_map(|k| map.remove(&k)).collect();
    json_res(StatusCode::OK, json!(res))
}

pub async fn list_findings(State(state): State<AppState>) -> Response {
    let rows = sqlx::query("SELECT * FROM findings ORDER BY CASE priority WHEN 'critical' THEN 1 WHEN 'high' THEN 2 WHEN 'medium' THEN 3 ELSE 4 END")
        .fetch_all(&state.pool)
        .await
        .unwrap_or_default();
    let list: Vec<Value> = rows
        .into_iter()
        .map(|r| {
            json!({
                "id": row_str(&r, "id"),
                "type": row_str(&r, "type"),
                "priority": row_str(&r, "priority"),
                "title": row_str(&r, "title"),
                "location": row_str(&r, "location"),
                "evidence": row_str(&r, "evidence"),
                "confirmed": row_bool(&r, "confirmed"),
                "status": row_str(&r, "status"),
                "owner_id": row_opt_str(&r, "owner_id"),
            })
        })
        .collect();
    json_res(StatusCode::OK, json!(list))
}

pub async fn create_finding(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(body): Json<Value>,
) -> Response {
    let ctx = extract_auth(&state.pool, &headers).await;
    let fid = Uuid::new_v4().to_string();
    let _ = sqlx::query(
        "INSERT INTO findings (id, type, priority, title, location, evidence, confirmed, status, owner_id) VALUES (?, ?, ?, ?, ?, ?, ?, 'open', ?)"
    )
    .bind(&fid)
    .bind(body.get("type").and_then(|v| v.as_str()).unwrap_or("grader_defect"))
    .bind(body.get("priority").and_then(|v| v.as_str()).unwrap_or("high"))
    .bind(body.get("title").and_then(|v| v.as_str()).unwrap_or("Defect"))
    .bind(body.get("location").and_then(|v| v.as_str()).unwrap_or(""))
    .bind(body.get("evidence").and_then(|v| v.as_str()).unwrap_or(""))
    .bind(if body.get("confirmed").and_then(|v| v.as_bool()).unwrap_or(false) { 1 } else { 0 })
    .bind(&ctx.user_id)
    .execute(&state.pool)
    .await;
    log_activity(&state.pool, &ctx.user_id, "create_finding", "finding", &fid, None, Some(body)).await;
    json_res(StatusCode::OK, json!({"status": "created", "id": fid}))
}

pub async fn patch_finding(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(fid): Path<String>,
    Json(body): Json<Value>,
) -> Response {
    let ctx = extract_auth(&state.pool, &headers).await;
    if let Some(st) = body.get("status").and_then(|v| v.as_str()) {
        let _ = sqlx::query("UPDATE findings SET status = ? WHERE id = ?").bind(st).bind(&fid).execute(&state.pool).await;
    }
    if let Some(conf) = body.get("confirmed").and_then(|v| v.as_bool()) {
        let _ = sqlx::query("UPDATE findings SET confirmed = ? WHERE id = ?").bind(if conf { 1 } else { 0 }).bind(&fid).execute(&state.pool).await;
    }
    log_activity(&state.pool, &ctx.user_id, "patch_finding", "finding", &fid, None, Some(body)).await;
    json_res(StatusCode::OK, json!({"status": "updated"}))
}

pub async fn list_manifest(State(state): State<AppState>) -> Response {
    let rows = sqlx::query("SELECT * FROM manifest_rows ORDER BY component")
        .fetch_all(&state.pool)
        .await
        .unwrap_or_default();
    let list: Vec<Value> = rows
        .into_iter()
        .map(|r| {
            json!({
                "id": row_str(&r, "id"),
                "component": row_str(&r, "component"),
                "course_baseline": row_str(&r, "course_baseline"),
                "verified_stable": row_str(&r, "verified_stable"),
                "channel": row_str(&r, "channel"),
                "decision": row_str(&r, "decision"),
                "check_date": row_str(&r, "check_date"),
                "source_code": row_str(&r, "source_code"),
                "status": row_str(&r, "status"),
            })
        })
        .collect();
    json_res(StatusCode::OK, json!(list))
}

pub async fn manifest_impact(State(state): State<AppState>, Json(body): Json<Value>) -> Response {
    let token = body.get("token").and_then(|v| v.as_str()).unwrap_or("");
    let labs: Vec<Value> = sqlx::query("SELECT * FROM labs")
        .fetch_all(&state.pool)
        .await
        .unwrap_or_default()
        .into_iter()
        .map(|r| {
            json!({
                "id": row_str(&r, "id"),
                "description": row_str(&r, "description"),
                "lab_md": row_str(&r, "lab_md"),
            })
        })
        .collect();
    let cvers: Vec<Value> = sqlx::query("SELECT * FROM content_versions")
        .fetch_all(&state.pool)
        .await
        .unwrap_or_default()
        .into_iter()
        .map(|cv| {
            json!({
                "id": row_str(&cv, "id"),
                "content_id": row_str(&cv, "content_id"),
                "language": row_str(&cv, "language"),
                "body_markdown": row_str(&cv, "body_markdown"),
            })
        })
        .collect();
    let matches = search_impact(token, &labs, &cvers);
    json_res(StatusCode::OK, json!({"search_token": token, "total_matches": matches.len(), "matches": matches}))
}

pub async fn list_sources(State(state): State<AppState>) -> Response {
    let rows = sqlx::query("SELECT * FROM sources ORDER BY code").fetch_all(&state.pool).await.unwrap_or_default();
    let list: Vec<Value> = rows.into_iter().map(|r| json!({"code": row_str(&r, "code"), "title": row_str(&r, "title"), "url": row_str(&r, "url"), "accessed_on": row_str(&r, "accessed_on"), "link_status": row_str(&r, "link_status")})).collect();
    json_res(StatusCode::OK, json!(list))
}

pub async fn list_audit(State(state): State<AppState>) -> Response {
    let rows = sqlx::query("SELECT * FROM audit_entries").fetch_all(&state.pool).await.unwrap_or_default();
    let list: Vec<Value> = rows.into_iter().map(|r| json!({"id": row_str(&r, "id"), "kind": row_str(&r, "kind"), "ref": row_str(&r, "ref"), "language": row_str(&r, "language"), "status_key": row_str(&r, "status_key"), "keep_text": row_str(&r, "keep_text"), "update_text": row_str(&r, "update_text"), "review_state": row_str(&r, "review_state")})).collect();
    json_res(StatusCode::OK, json!(list))
}

pub async fn list_quizzes(State(state): State<AppState>) -> Response {
    let rows = sqlx::query("SELECT * FROM quiz_corrections ORDER BY question_id").fetch_all(&state.pool).await.unwrap_or_default();
    let list: Vec<Value> = rows.into_iter().map(|r| json!({"id": row_str(&r, "id"), "quiz_ref": row_str(&r, "quiz_ref"), "question_id": row_str(&r, "question_id"), "problem": row_str(&r, "problem"), "update_text": row_str(&r, "update_text")})).collect();
    json_res(StatusCode::OK, json!(list))
}

pub async fn list_activity(State(state): State<AppState>) -> Response {
    let rows = sqlx::query("SELECT * FROM activity_logs ORDER BY created_at DESC LIMIT 100").fetch_all(&state.pool).await.unwrap_or_default();
    let list: Vec<Value> = rows.into_iter().map(|r| json!({"id": row_str(&r, "id"), "user_id": row_str(&r, "user_id"), "created_at": row_str(&r, "created_at"), "action": row_str(&r, "action"), "entity_type": row_str(&r, "entity_type"), "entity_id": row_str(&r, "entity_id")})).collect();
    json_res(StatusCode::OK, json!(list))
}

pub async fn list_settings(State(state): State<AppState>) -> Response {
    let rows = sqlx::query("SELECT `key`, `value` FROM settings").fetch_all(&state.pool).await.unwrap_or_default();
    let mut map = serde_json::Map::new();
    for r in rows {
        map.insert(row_str(&r, "key"), json!(row_str(&r, "value")));
    }
    json_res(StatusCode::OK, Value::Object(map))
}

pub async fn create_revision(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(body): Json<Value>,
) -> Response {
    let ctx = extract_auth(&state.pool, &headers).await;
    let rev_id = Uuid::new_v4().to_string();
    let etype = body.get("entity_type").and_then(|v| v.as_str()).unwrap_or("grade_case");
    let eid = body.get("entity_id").and_then(|v| v.as_str()).unwrap_or("");
    let diff = body.get("diff").cloned().unwrap_or_else(|| json!({}));
    let notes = body.get("notes").and_then(|v| v.as_str()).unwrap_or("");
    let _ = sqlx::query(
        "INSERT INTO revisions (id, entity_type, entity_id, author_id, created_at, diff_json, status, notes) VALUES (?, ?, ?, ?, ?, ?, 'proposed', ?)"
    )
    .bind(&rev_id)
    .bind(etype)
    .bind(eid)
    .bind(&ctx.user_id)
    .bind(Utc::now().to_rfc3339())
    .bind(diff.to_string())
    .bind(notes)
    .execute(&state.pool)
    .await;
    json_res(StatusCode::OK, json!({"status": "proposed", "revision_id": rev_id}))
}

pub async fn report_lab(
    State(state): State<AppState>,
    Path(lab_id): Path<String>,
    Query(q): Query<HashMap<String, String>>,
) -> Response {
    let fmt = q.get("format").map(|s| s.as_str()).unwrap_or("md");
    if fmt == "junit" {
        let xml = generate_junit_xml(&state.pool, &lab_id).await;
        ([(header::CONTENT_TYPE, "application/xml; charset=utf-8")], xml).into_response()
    } else if fmt == "json" {
        json_res(StatusCode::OK, json!({"lab_id": lab_id, "report": generate_lab_report_markdown(&state.pool, &lab_id).await}))
    } else {
        let md = generate_lab_report_markdown(&state.pool, &lab_id).await;
        ([(header::CONTENT_TYPE, "text/plain; charset=utf-8")], md).into_response()
    }
}

pub async fn report_audit(
    State(state): State<AppState>,
    Path(course_slug): Path<String>,
    Query(q): Query<HashMap<String, String>>,
) -> Response {
    let lang = q.get("lang").map(|s| s.as_str()).unwrap_or("id");
    let md = generate_audit_document_markdown(&state.pool, &course_slug, lang).await;
    ([(header::CONTENT_TYPE, "text/plain; charset=utf-8")], md).into_response()
}
