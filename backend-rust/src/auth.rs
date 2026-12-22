use axum::http::HeaderMap;
use chrono::{Duration, Utc};
use rand::RngCore;
use serde_json::Value;
use sha2::{Digest, Sha256};
use sqlx::MySqlPool;
use uuid::Uuid;

use crate::models::{row_str, AuthContext, AuthUser};

pub fn hash_password(password: &str) -> String {
    let mut hasher = Sha256::new();
    hasher.update(password.as_bytes());
    hex::encode(hasher.finalize())
}

pub async fn init_db(pool: &MySqlPool) -> Result<(), sqlx::Error> {
    let ddl = include_str!("../migrations/001_init.sql");
    for stmt in ddl.split(';') {
        let trimmed = stmt.trim();
        if !trimmed.is_empty() {
            sqlx::query(trimmed).execute(pool).await?;
        }
    }

    let user_cnt: (i64,) = sqlx::query_as("SELECT COUNT(*) FROM users")
        .fetch_one(pool)
        .await?;
    if user_cnt.0 == 0 {
        let defaults = [
            ("u_admin", "admin", "Admin", "System Administrator", "admin123"),
            ("u_operator", "operator", "Operator", "Lab Operator", "operator123"),
            ("u_author", "author", "Author", "Course Author", "author123"),
            ("u_viewer", "viewer", "Viewer", "Read-only Reviewer", "viewer123"),
        ];
        for (id, uname, role, name, pwd) in defaults {
            sqlx::query(
                "INSERT IGNORE INTO users (id, username, role, name, password) VALUES (?, ?, ?, ?, ?)"
            )
            .bind(id)
            .bind(uname)
            .bind(role)
            .bind(name)
            .bind(pwd)
            .execute(pool)
            .await?;
        }
    }

    let settings_cnt: (i64,) = sqlx::query_as("SELECT COUNT(*) FROM settings")
        .fetch_one(pool)
        .await?;
    if settings_cnt.0 == 0 {
        let defaults = [
            ("default_ui_language", "en"),
            ("default_content_language", "id"),
            ("staleness_days", "90"),
            ("log_retention_days", "90"),
            ("sentence_length_limit", "30"),
            ("allowed_address_words", "false"),
        ];
        for (k, v) in defaults {
            sqlx::query("INSERT IGNORE INTO settings (`key`, `value`) VALUES (?, ?)")
                .bind(k)
                .bind(v)
                .execute(pool)
                .await?;
        }
    }

    // Remove any legacy synthesized placeholder cases so course-only imports use nusactl grade directly
    let _ = sqlx::query(
        "DELETE FROM grade_cases WHERE cmd = 'cd ~ && echo \"READY\"' OR name = 'case 1 - Memeriksa kesiapan lingkungan lab'"
    )
    .execute(pool)
    .await;

    Ok(())
}

pub async fn verify_user_credentials(
    pool: &MySqlPool,
    username: &str,
    password: &str,
) -> Option<AuthUser> {
    let uname = username.trim();
    if uname.is_empty() {
        return None;
    }
    let row = sqlx::query(
        "SELECT id, username, role, name, password FROM users WHERE username = ?"
    )
    .bind(uname)
    .fetch_optional(pool)
    .await
    .ok()??;

    let stored = row_str(&row, "password");
    if stored == password || stored == hash_password(password) {
        Some(AuthUser {
            id: row_str(&row, "id"),
            username: row_str(&row, "username"),
            role: row_str(&row, "role"),
            name: row_str(&row, "name"),
        })
    } else {
        None
    }
}

pub async fn create_session(pool: &MySqlPool, user: &AuthUser) -> Result<String, sqlx::Error> {
    let mut bytes = [0u8; 24];
    rand::thread_rng().fill_bytes(&mut bytes);
    let token = hex::encode(bytes);
    let now = Utc::now();
    let expires = now + Duration::days(7);

    sqlx::query(
        "INSERT INTO sessions (token, user_id, username, role, name, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?)"
    )
    .bind(&token)
    .bind(&user.id)
    .bind(&user.username)
    .bind(&user.role)
    .bind(&user.name)
    .bind(now.to_rfc3339())
    .bind(expires.to_rfc3339())
    .execute(pool)
    .await?;

    Ok(token)
}

pub async fn get_session(pool: &MySqlPool, token: &str) -> Option<AuthUser> {
    let clean = token.trim();
    if clean.is_empty() {
        return None;
    }
    let row = sqlx::query(
        "SELECT user_id, username, role, name, expires_at FROM sessions WHERE token = ?"
    )
    .bind(clean)
    .fetch_optional(pool)
    .await
    .ok()??;

    let expires_at = row_str(&row, "expires_at");
    if expires_at < Utc::now().to_rfc3339() {
        let _ = delete_session(pool, clean).await;
        return None;
    }

    Some(AuthUser {
        id: row_str(&row, "user_id"),
        username: row_str(&row, "username"),
        role: row_str(&row, "role"),
        name: row_str(&row, "name"),
    })
}

pub async fn delete_session(pool: &MySqlPool, token: &str) -> Result<(), sqlx::Error> {
    if token.trim().is_empty() {
        return Ok(());
    }
    sqlx::query("DELETE FROM sessions WHERE token = ?")
        .bind(token.trim())
        .execute(pool)
        .await?;
    Ok(())
}

pub async fn extract_auth(pool: &MySqlPool, headers: &HeaderMap) -> AuthContext {
    let mut token: Option<String> = None;

    if let Some(auth) = headers.get("authorization").and_then(|v| v.to_str().ok()) {
        if let Some(rest) = auth.strip_prefix("Bearer ") {
            if !rest.trim().is_empty() {
                token = Some(rest.trim().to_string());
            }
        }
    }
    if token.is_none() {
        if let Some(t) = headers.get("x-session-token").and_then(|v| v.to_str().ok()) {
            if !t.trim().is_empty() {
                token = Some(t.trim().to_string());
            }
        }
    }
    if token.is_none() {
        if let Some(cookie) = headers.get("cookie").and_then(|v| v.to_str().ok()) {
            for part in cookie.split(';') {
                let p = part.trim();
                if let Some(val) = p.strip_prefix("dashboard_session=") {
                    if !val.trim().is_empty() {
                        token = Some(val.trim().to_string());
                        break;
                    }
                }
            }
        }
    }

    if let Some(ref t) = token {
        if let Some(u) = get_session(pool, t).await {
            return AuthContext {
                user_id: u.id,
                user_role: u.role,
                user_name: u.name,
                username: u.username,
                token,
            };
        }
    }

    let hdr_uid = headers.get("x-user-id").and_then(|v| v.to_str().ok());
    let hdr_role = headers.get("x-user-role").and_then(|v| v.to_str().ok());
    if hdr_uid.is_some() || hdr_role.is_some() {
        let uid = hdr_uid.unwrap_or("operator").to_string();
        let role = hdr_role.unwrap_or("Operator").to_string();
        return AuthContext {
            user_id: uid.clone(),
            user_role: role,
            user_name: uid.clone(),
            username: uid,
            token: None,
        };
    }

    AuthContext {
        user_id: "anonymous".to_string(),
        user_role: "Viewer".to_string(),
        user_name: "Guest".to_string(),
        username: "anonymous".to_string(),
        token: None,
    }
}

pub async fn log_activity(
    pool: &MySqlPool,
    user_id: &str,
    action: &str,
    entity_type: &str,
    entity_id: &str,
    before_val: Option<Value>,
    after_val: Option<Value>,
) {
    let id = Uuid::new_v4().to_string();
    let now = Utc::now().to_rfc3339();
    let before_str = before_val.map(|v| if v.is_string() { v.as_str().unwrap_or("").to_string() } else { v.to_string() });
    let after_str = after_val.map(|v| if v.is_string() { v.as_str().unwrap_or("").to_string() } else { v.to_string() });

    let _ = sqlx::query(
        "INSERT INTO activity_logs (id, user_id, created_at, action, entity_type, entity_id, before_value, after_value) VALUES (?, ?, ?, ?, ?, ?, ?, ?)"
    )
    .bind(id)
    .bind(if user_id.is_empty() { "system" } else { user_id })
    .bind(now)
    .bind(action)
    .bind(entity_type)
    .bind(entity_id)
    .bind(before_str)
    .bind(after_str)
    .execute(pool)
    .await;
}
