use serde::{Deserialize, Serialize};
use serde_json::Value;
use sqlx::{mysql::MySqlRow, MySqlPool, Row};
use std::collections::HashMap;
use std::sync::Arc;
use tokio::sync::{broadcast, RwLock};

pub type RunChannels = Arc<RwLock<HashMap<String, broadcast::Sender<(String, Value)>>>>;

#[derive(Clone)]
pub struct AppState {
    pub pool: MySqlPool,
    pub run_channels: RunChannels,
    pub frontend_dist: String,
    pub assets_fallback: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AuthUser {
    pub id: String,
    pub username: String,
    pub role: String,
    pub name: String,
}

#[derive(Debug, Clone)]
pub struct AuthContext {
    pub user_id: String,
    pub user_role: String,
    pub user_name: String,
    pub username: String,
    pub token: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TargetRecord {
    pub id: String,
    pub name: String,
    pub host: String,
    pub port: i64,
    pub user: String,
    pub password: String,
    pub auth_ref: String,
    pub nusactl_username: String,
    pub nusactl_password: String,
    pub modifiable: bool,
    pub is_active: bool,
    pub notes: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GradeCaseRecord {
    pub id: String,
    pub lab_id: String,
    pub case_index: i64,
    pub name: String,
    pub cmd: String,
    pub expect: String,
    pub hint: String,
    pub debug: String,
    pub log_cmd: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LabRecord {
    pub id: String,
    pub course_id: String,
    pub export_id: String,
    pub chapter: String,
    pub part: String,
    pub description: String,
    pub vars_json: String,
    pub start_json: String,
    pub finish_json: String,
    pub slug: String,
    pub modifiable_ok: bool,
    pub lab_md: String,
}

pub fn row_str(row: &MySqlRow, col: &str) -> String {
    row.try_get::<Option<String>, _>(col)
        .ok()
        .flatten()
        .unwrap_or_default()
}

pub fn row_opt_str(row: &MySqlRow, col: &str) -> Option<String> {
    row.try_get::<Option<String>, _>(col).ok().flatten()
}

pub fn row_i64(row: &MySqlRow, col: &str) -> i64 {
    if let Ok(Some(v)) = row.try_get::<Option<i64>, _>(col) {
        return v;
    }
    if let Ok(Some(v)) = row.try_get::<Option<i32>, _>(col) {
        return v as i64;
    }
    if let Ok(Some(v)) = row.try_get::<Option<i8>, _>(col) {
        return v as i64;
    }
    if let Ok(Some(v)) = row.try_get::<Option<bool>, _>(col) {
        return if v { 1 } else { 0 };
    }
    0
}

pub fn row_bool(row: &MySqlRow, col: &str) -> bool {
    if let Ok(Some(v)) = row.try_get::<Option<bool>, _>(col) {
        return v;
    }
    row_i64(row, col) != 0
}
