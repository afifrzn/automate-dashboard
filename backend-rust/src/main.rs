mod ai_agent;
mod auth;
mod importer;
mod lint_engine;
mod models;
mod reports;
mod routes;
mod run_engine;
mod ssh;

use axum::{
    extract::{DefaultBodyLimit, State},
    http::{header, StatusCode},
    response::{IntoResponse, Response},
    routing::{get, patch, post, put},
    Router,
};
use sqlx::mysql::MySqlPoolOptions;
use std::collections::HashMap;
use std::net::SocketAddr;
use std::sync::Arc;
use tokio::sync::RwLock;
use tower_http::cors::{Any, CorsLayer};
use tower_http::services::ServeDir;

async fn spa_index_handler(State(state): State<AppState>) -> Response {
    let idx = format!("{}/index.html", state.frontend_dist);
    match std::fs::read_to_string(&idx) {
        Ok(html) => (StatusCode::OK, [(header::CONTENT_TYPE, "text/html; charset=utf-8")], html).into_response(),
        Err(_) => (StatusCode::NOT_FOUND, "React build not found").into_response(),
    }
}

use crate::models::AppState;

fn load_env_file() {
    let candidates = [".env", "../.env", "/home/student/automate-dashboard/.env"];
    for p in candidates {
        if let Ok(content) = std::fs::read_to_string(p) {
            for line in content.lines() {
                let t = line.trim();
                if t.is_empty() || t.starts_with('#') {
                    continue;
                }
                if let Some((k, v)) = t.split_once('=') {
                    if std::env::var(k.trim()).is_err() {
                        std::env::set_var(k.trim(), v.trim());
                    }
                }
            }
            break;
        }
    }
}

#[tokio::main]
async fn main() {
    load_env_file();

    let db_url = std::env::var("DATABASE_URL")
        .unwrap_or_else(|_| "mysql://automate:automate_pass@127.0.0.1:3306/automate_dashboard".to_string());
    let host = std::env::var("HOST").unwrap_or_else(|_| "0.0.0.0".to_string());
    let port: u16 = std::env::var("PORT")
        .ok()
        .and_then(|s| s.parse().ok())
        .unwrap_or(8080);
    let frontend_dist = std::env::var("FRONTEND_DIST")
        .unwrap_or_else(|_| "/home/student/automate-dashboard/frontend-react/dist".to_string());
    let assets_fallback = std::env::var("ASSETS_FALLBACK_DIR")
        .unwrap_or_else(|_| "/home/student/automate-dashboard/frontend/assets".to_string());

    let pool = MySqlPoolOptions::new()
        .max_connections(10)
        .connect(&db_url)
        .await
        .expect("Failed to connect to MariaDB");

    auth::init_db(&pool).await.expect("Failed to initialize MariaDB schema");

    let state = AppState {
        pool,
        run_channels: Arc::new(RwLock::new(HashMap::new())),
        frontend_dist: frontend_dist.clone(),
        assets_fallback: assets_fallback.clone(),
    };

    let cors = CorsLayer::new()
        .allow_origin(Any)
        .allow_methods(Any)
        .allow_headers(Any);

    let app_assets_dir = format!("{}/app-assets", frontend_dist);

    let app = Router::new()
        .route("/api/v1/auth/me", get(routes::auth_me))
        .route("/api/v1/auth/login", post(routes::auth_login))
        .route("/api/v1/auth/logout", post(routes::auth_logout))
        .route("/api/v1/overview", get(routes::get_overview))
        .route("/api/v1/courses", get(routes::list_courses))
        .route("/api/v1/courses/:slug", get(routes::get_course).put(routes::update_course).delete(routes::delete_course))
        .route("/api/v1/courses/:slug/labs", get(routes::list_course_labs).post(routes::create_lab))
        .route("/api/v1/courses/:slug/export", get(routes::export_course_handler))
        .route("/api/v1/labs", post(routes::create_lab))
        .route("/api/v1/labs/:id", get(routes::get_lab_detail))
        .route("/api/v1/labs/:id/md", get(routes::get_lab_md).put(routes::update_lab_md))
        .route("/api/v1/labs/:id/grade", put(routes::update_lab_grade))
        .route("/api/v1/labs/:id/parse-md", post(routes::parse_lab_md))
        .route("/api/v1/targets", get(routes::list_targets).post(routes::save_target))
        .route("/api/v1/targets/:id", put(routes::update_target).delete(routes::delete_target))
        .route("/api/v1/targets/test-connection", post(routes::test_target_conn_handler))
        .route("/api/v1/targets/test-nusactl-login", post(routes::test_nusactl_login_handler))
        .route("/api/v1/runs", get(routes::list_runs).post(routes::start_run))
        .route("/api/v1/runs/:run_id", get(routes::get_run_detail))
        .route("/api/v1/runs/:run_id/events", get(routes::run_events_sse))
        .route("/api/v1/imports/course-export", post(routes::import_course_export_handler))
        .route("/api/v1/imports/package", post(routes::import_package_handler))
        .route("/api/v1/agents/remediate-grading", post(routes::agent_remediate))
        .route("/api/v1/agents/update-course", post(routes::agent_update_course))
        .route("/api/v1/lint/run", post(routes::run_lint))
        .route("/api/v1/content/lint", post(routes::content_lint))
        .route("/api/v1/content/parity", post(routes::content_parity))
        .route("/api/v1/validation/matrix", get(routes::validation_matrix))
        .route("/api/v1/findings", get(routes::list_findings).post(routes::create_finding))
        .route("/api/v1/findings/:id", patch(routes::patch_finding))
        .route("/api/v1/manifest", get(routes::list_manifest))
        .route("/api/v1/manifest/impact", post(routes::manifest_impact))
        .route("/api/v1/sources", get(routes::list_sources))
        .route("/api/v1/audit", get(routes::list_audit))
        .route("/api/v1/quizzes", get(routes::list_quizzes))
        .route("/api/v1/activity", get(routes::list_activity))
        .route("/api/v1/settings", get(routes::list_settings))
        .route("/api/v1/revisions", post(routes::create_revision))
        .route("/api/v1/reports/lab/:id", get(routes::report_lab))
        .route("/api/v1/reports/audit/:slug", get(routes::report_audit))
        .nest_service("/app-assets", ServeDir::new(&app_assets_dir))
        .nest_service("/assets", ServeDir::new(&assets_fallback))
        .fallback(get(spa_index_handler))
        .layer(DefaultBodyLimit::max(64 * 1024 * 1024))
        .layer(cors)
        .with_state(state);

    let addr: SocketAddr = format!("{}:{}", host, port)
        .parse()
        .expect("Invalid bind address");
    println!("[*] Automate Dashboard Rust/MariaDB Backend running at http://{}", addr);

    let listener = tokio::net::TcpListener::bind(addr).await.unwrap();
    axum::serve(listener, app).await.unwrap();
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_nusactl_grade_parser_and_verdict() {
        let out = "\x1b[32m[-] Grading lab -> k3d-005-1\x1b[0m\n    => case 1 - Check k3d [ \x1b[32m✓ \x1b[0m]\n[✓] Yeay! you're completed the task\n[-] Score -> 100";
        let (verdict, score, cases, passed, failed) = run_engine::parse_nusactl_output(out, 0);
        assert_eq!(verdict, "PASS");
        assert_eq!(score, 100);
        assert_eq!(cases.len(), 1);
        assert_eq!(passed, vec![1]);
        assert!(failed.is_empty());

        let out_partial = "[-] Grading lab -> k3d-005-1\n    => case 1 - Pod check [✓]\n    => case 2 - Pod must not fail [x]\n[-] Score -> 50";
        let (v2, s2, c2, p2, f2) = run_engine::parse_nusactl_output(out_partial, 1);
        assert_eq!(v2, "FAIL");
        assert_eq!(s2, 50);
        assert_eq!(c2.len(), 2);
        assert_eq!(p2, vec![1]);
        assert_eq!(f2, vec![2]);
    }

    #[test]
    fn test_resolve_slug_from_course_and_md() {
        let s1 = ai_agent::resolve_nusactl_grade_slug(&serde_json::json!({"chapter": "5", "part": "1"}), Some("gitlab-fundamental"), None, None);
        assert_eq!(s1, "glpc-005-1");
        let s2 = ai_agent::resolve_nusactl_grade_slug(&serde_json::json!({}), None, None, Some("Run `nusactl start k3d-005-1`"));
        assert_eq!(s2, "k3d-005-1");
    }

    #[test]
    fn test_secret_redaction_and_lint() {
        let red = ssh::redact_text("curl -u admin:SuperSecret123 https://x.local");
        assert!(!red.contains("SuperSecret123"));
        assert!(red.contains("[redacted]"));

        let lab = serde_json::json!({
            "description": "Test Lab",
            "grade": [{"case_index": 1, "name": "bad name", "cmd": "curl http://a", "expect": "1", "log_cmd": "cho hi"}]
        });
        let issues = lint_engine::lint_lab(&lab);
        assert!(issues.len() >= 3);
    }
}
