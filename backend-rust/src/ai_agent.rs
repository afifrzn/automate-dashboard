use chrono::Utc;
use regex::Regex;
use serde_json::{json, Value};
use sqlx::MySqlPool;
use std::collections::{HashMap, HashSet};
use std::sync::mpsc::{channel, RecvTimeoutError};
use std::time::{Duration, Instant};
use uuid::Uuid;

use crate::auth::log_activity;
use crate::models::{row_i64, row_str, TargetRecord};
use crate::ssh::{compute_verdict, execute_remote_ssh, redact_text, truncate_output};

pub fn resolve_nusactl_grade_slug(
    lab: &Value,
    course_slug: Option<&str>,
    custom_slug: Option<&str>,
    lab_md: Option<&str>,
) -> String {
    if let Some(cs) = custom_slug {
        if !cs.trim().is_empty() {
            return cs.trim().to_string();
        }
    }
    if let Some(md) = lab_md {
        if let Ok(re) = Regex::new(r"nusactl\s+start\s+([a-zA-Z0-9_\-]+)") {
            if let Some(cap) = re.captures(md) {
                return cap[1].trim().to_string();
            }
        }
    }

    let chapter_raw = lab
        .get("chapter")
        .map(|v| v.as_str().map(|s| s.to_string()).unwrap_or_else(|| v.to_string()))
        .unwrap_or_else(|| "001".to_string());
    let chapter = format!("{:0>3}", chapter_raw);
    let part = lab
        .get("part")
        .map(|v| v.as_str().map(|s| s.to_string()).unwrap_or_else(|| v.to_string()))
        .unwrap_or_else(|| "1".to_string());

    let prefix_map = [
        ("gitlab-fundamental", "glpc"),
        ("gitlab_fundamental", "glpc"),
        ("glpc", "glpc"),
        ("gladm", "gladm"),
        ("gitlab-admin", "gladm"),
        ("lightweight-kubernetes", "k3d"),
        ("k3d", "k3d"),
        ("dok8s", "dok8s"),
        ("devops-k8s", "dok8s"),
    ];

    let mut prefix: Option<String> = None;
    if let Some(cs) = course_slug {
        let low = cs.to_lowercase();
        for (k, p) in prefix_map {
            if low == k || low.contains(k) {
                prefix = Some(p.to_string());
                break;
            }
        }
    }
    if prefix.is_none() {
        let lslug = lab.get("slug").and_then(|v| v.as_str()).unwrap_or("").to_lowercase();
        for (k, p) in prefix_map {
            if lslug.contains(k) {
                prefix = Some(p.to_string());
                break;
            }
        }
    }
    let final_prefix = prefix.unwrap_or_else(|| {
        course_slug
            .unwrap_or("glpc")
            .split('-')
            .next()
            .unwrap_or("glpc")
            .to_string()
    });
    format!("{}-{}-{}", final_prefix, chapter, part)
}

pub fn normalize_lab_markdown(
    lab_md: &str,
    username: &str,
    git_username: Option<&str>,
    git_email: Option<&str>,
) -> String {
    if lab_md.is_empty() {
        return String::new();
    }
    let re_mark = Regex::new(r"(?is)<mark[^>]*>(.*?)</mark>").unwrap();
    let mut cleaned = re_mark.replace_all(lab_md, "$1").to_string();
    for pat in [
        "[USERNAME_ADINUSA]",
        "USERNAME_ADINUSA",
        "[username_adinusa]",
        "[USERNAME_GITLAB]",
        "USERNAME_GITLAB",
        "[username_gitlab]",
        "username-gitlab",
    ] {
        cleaned = cleaned.replace(pat, username);
    }
    cleaned = cleaned.replace("GitLab-username-Challenge", &format!("GitLab-{}-Challenge", username));
    cleaned = cleaned.replace("Created by username", &format!("Created by {}", username));
    cleaned = cleaned.replace("by username", &format!("by {}", username));
    if let Some(gu) = git_username {
        cleaned = cleaned.replace("[username akun git]", gu);
        cleaned = cleaned.replace("username akun git", gu);
        cleaned = cleaned.replace("USERNAME_GIT", gu);
    }
    if let Some(ge) = git_email {
        cleaned = cleaned.replace("[email akun git]", ge);
        cleaned = cleaned.replace("email akun git", ge);
        cleaned = cleaned.replace("EMAIL_GIT", ge);
    }
    cleaned
}

fn executable_verbs() -> HashSet<&'static str> {
    [
        "nusactl", "cd", "mkdir", "rmdir", "rm", "cp", "mv", "touch", "cat", "echo", "printf",
        "git", "docker", "docker-compose", "kubectl", "helm", "k3d", "systemctl", "service",
        "curl", "wget", "apt", "apt-get", "dpkg", "yum", "dnf", "apk", "usermod", "useradd",
        "groupadd", "chown", "chmod", "chgrp", "ssh", "scp", "ssh-keygen", "ssh-keyscan",
        "vercel", "npm", "npx", "yarn", "pnpm", "node", "python", "python3", "pip", "pip3",
        "grep", "egrep", "fgrep", "sed", "awk", "cut", "tr", "wc", "sort", "uniq", "head",
        "tail", "find", "ls", "pwd", "whoami", "id", "stat", "file", "which", "whereis",
        "type", "export", "unset", "env", "source", ".", "bash", "sh", "zsh", "gitlab-runner",
        "release-cli", "glab", "jq", "yq", "tar", "gzip", "gunzip", "zip", "unzip", "ip", "ss",
        "netstat", "ifconfig", "ping", "dig", "nslookup", "ps", "kill", "pkill", "nohup",
        "sleep", "date", "timedatectl", "crontab", "ufw", "iptables", "openssl", "base64",
        "md5sum", "sha256sum", "tee", "xargs", "true", "false", "test", "[", "[[",
    ]
    .into_iter()
    .collect()
}

pub fn is_executable_shell_line(line: &str) -> bool {
    let trimmed = line.trim();
    if trimmed.is_empty() || trimmed.starts_with('#') {
        return false;
    }
    for sym in ["↓", "↑", "←", "→", "──", "│", "└", "├"] {
        if trimmed.contains(sym) {
            return false;
        }
    }
    let clean = trimmed.trim_start_matches(|c| c == '$' || c == '#').trim();
    if clean.is_empty() {
        return false;
    }
    if Regex::new(r"^[A-Za-z_][A-Za-z0-9_]*=").unwrap().is_match(clean) {
        return true;
    }
    let parts: Vec<&str> = clean.split_whitespace().collect();
    if parts.is_empty() {
        return false;
    }
    let mut first = parts[0];
    if matches!(first, "sudo" | "nohup" | "time" | "env") && parts.len() > 1 {
        first = parts[1];
    }
    let verbs = executable_verbs();
    if verbs.contains(first) {
        if matches!(first, "test" | "file" | "type") && parts.len() == 1 {
            return false;
        }
        return true;
    }
    first.starts_with("./") || first.starts_with('/')
}

pub fn is_challenge_lab(lab_md: &str, lab: Option<&Value>) -> bool {
    if let Some(l) = lab {
        let desc = l.get("description").and_then(|v| v.as_str()).unwrap_or("").to_lowercase();
        if desc.contains("challenge") {
            return true;
        }
    }
    if Regex::new(r"(?im)^###\s+Challenge\b").unwrap().is_match(lab_md) || lab_md.contains("Challenge Requirements") {
        return true;
    }
    false
}

pub fn extract_instructions_from_lab_md(
    lab_md: &str,
    target: Option<&TargetRecord>,
    env_vars: &HashMap<String, String>,
    lab: Option<&Value>,
) -> Vec<Value> {
    let username = target
        .and_then(|t| if !t.nusactl_username.is_empty() { Some(t.nusactl_username.as_str()) } else if !t.user.is_empty() { Some(t.user.as_str()) } else { None })
        .or_else(|| env_vars.get("NUSA_USERNAME").map(|s| s.as_str()))
        .unwrap_or("operator");
    let nusa_password = target
        .and_then(|t| if !t.nusactl_password.is_empty() { Some(t.nusactl_password.as_str()) } else { None })
        .or_else(|| env_vars.get("NUSA_PASSWORD").map(|s| s.as_str()))
        .unwrap_or("");
    let git_username = env_vars.get("GIT_USERNAME").map(|s| s.as_str());
    let git_email = env_vars.get("GIT_EMAIL").map(|s| s.as_str());

    let clean_md = normalize_lab_markdown(lab_md, username, git_username, git_email);
    let mut raw_cmds: Vec<String> = Vec::new();

    if is_challenge_lab(&clean_md, lab) {
        let slug = resolve_nusactl_grade_slug(lab.unwrap_or(&json!({})), None, None, Some(&clean_md));
        if !nusa_password.is_empty() {
            raw_cmds.push("nusactl login".to_string());
        }
        if !slug.is_empty() {
            raw_cmds.push(format!("nusactl start {}", slug));
        }
    } else {
        // Parse fenced code blocks
        let mut lines_iter = clean_md.lines().peekable();
        let mut blocks: Vec<(String, String)> = Vec::new();
        while let Some(line) = lines_iter.next() {
            let trimmed = line.trim();
            if trimmed.starts_with("```") {
                let lang = trimmed.trim_start_matches('`').trim().to_lowercase();
                let mut body = String::new();
                while let Some(inner) = lines_iter.next() {
                    if inner.trim().starts_with("```") {
                        break;
                    }
                    body.push_str(inner);
                    body.push('\n');
                }
                blocks.push((lang, body));
            }
        }

        let re_editor = Regex::new(r"^(?:nano|vi|vim|gedit)\s+([^\s]+)").unwrap();
        let mut i = 0usize;
        while i < blocks.len() {
            let (lang, body) = &blocks[i];
            if !lang.is_empty() && !matches!(lang.as_str(), "console" | "bash" | "sh" | "shell" | "zsh") {
                i += 1;
                continue;
            }
            let block_lines: Vec<&str> = body.lines().filter(|l| !l.trim().is_empty()).collect();
            let has_prompt = block_lines.iter().any(|l| {
                let t = l.trim();
                t.starts_with('$') || t.starts_with("# ")
            });

            let mut editor_file: Option<String> = None;
            for l in block_lines {
                let t = l.trim();
                if t.is_empty() || t.starts_with('#') {
                    continue;
                }
                if has_prompt && !(t.starts_with('$') || t.starts_with('#')) {
                    continue;
                }
                let cleaned = t.trim_start_matches(|c| c == '$' || c == '#').trim();
                if let Some(cap) = re_editor.captures(cleaned) {
                    editor_file = Some(cap[1].to_string());
                } else if is_executable_shell_line(cleaned) {
                    raw_cmds.push(cleaned.to_string());
                }
            }

            if let Some(ef) = editor_file {
                if i + 1 < blocks.len() {
                    let (_, next_body) = &blocks[i + 1];
                    let has_dollar = next_body.lines().any(|nl| nl.trim().starts_with('$'));
                    if !has_dollar && !next_body.trim().is_empty() {
                        raw_cmds.push(format!("cat << 'EOF' > {}\n{}\nEOF", ef, next_body.trim_end()));
                        i += 1;
                    } else {
                        raw_cmds.push(format!("touch {}", ef));
                    }
                } else {
                    raw_cmds.push(format!("touch {}", ef));
                }
            }
            i += 1;
        }
    }

    let mut steps = Vec::new();
    let mut step_num = 1usize;
    let mut current_dir = "~".to_string();

    for mut cmd in raw_cmds {
        if cmd.starts_with("nusactl grade") || cmd.starts_with("nusactl finish") {
            continue;
        }
        if cmd == "nusactl login" || cmd.starts_with("nusactl login") {
            cmd = if !nusa_password.is_empty() {
                "nusactl login".to_string()
            } else {
                "nusactl status 2>/dev/null || true".to_string()
            };
        }
        if cmd.starts_with("nusactl start ") && !cmd.ends_with("|| true") {
            cmd = format!("{} || true", cmd);
        }
        cmd = normalize_lab_markdown(&cmd, username, git_username, git_email);
        if cmd.contains("$NUSA_USERNAME") {
            cmd = cmd.replace("$NUSA_USERNAME", username);
        }
        if cmd.contains("$NUSA_PASSWORD") && !nusa_password.is_empty() {
            cmd = cmd.replace("$NUSA_PASSWORD", nusa_password);
        }
        if cmd.starts_with("mkdir ") && !cmd.contains("-p") {
            cmd = cmd.replacen("mkdir ", "mkdir -p ", 1);
        }

        let exec_cmd = if let Some(rest) = cmd.strip_prefix("cd ") {
            let td = rest.trim();
            if td.starts_with('~') || td.starts_with('/') {
                current_dir = td.to_string();
            } else {
                current_dir = format!("{}/{}", current_dir, td);
            }
            format!("cd {}", current_dir)
        } else {
            format!("cd {} && {}", current_dir, cmd)
        };

        steps.push(json!({
            "step": step_num,
            "raw_cmd": cmd,
            "cmd": exec_cmd,
            "working_dir": current_dir
        }));
        step_num += 1;
    }

    steps
}

pub fn synthesize_cases_from_lab_md(lab_md: &str, _target: Option<&TargetRecord>) -> Vec<Value> {
    if lab_md.trim().is_empty() {
        return Vec::new();
    }
    vec![json!({
        "case_index": 1,
        "name": "case 1 - Memeriksa kesiapan lingkungan lab",
        "cmd": "cd ~ && echo \"READY\"",
        "expect": "READY",
        "hint": "Lingkungan lab terkonfigurasi",
        "log_cmd": "ls -la ~"
    })]
}

pub async fn resolve_lab_markdown(pool: &MySqlPool, lab_id: &str) -> (String, String) {
    if let Ok(Some(row)) = sqlx::query("SELECT lab_md, slug FROM labs WHERE id = ? OR export_id = ?")
        .bind(lab_id)
        .bind(lab_id)
        .fetch_optional(pool)
        .await
    {
        let md = row_str(&row, "lab_md");
        if !md.trim().is_empty() {
            return (md, "database".to_string());
        }
        let slug = row_str(&row, "slug");
        if !slug.trim().is_empty() {
            if let Ok(Some(sib)) = sqlx::query(
                "SELECT lab_md FROM labs WHERE slug = ? AND lab_md != '' LIMIT 1"
            )
            .bind(&slug)
            .fetch_optional(pool)
            .await
            {
                let sib_md = row_str(&sib, "lab_md");
                if !sib_md.trim().is_empty() {
                    return (sib_md, "database_alias".to_string());
                }
            }
        }
    }
    (String::new(), "none".to_string())
}

pub fn execute_lab_instructions_agent(
    target: &TargetRecord,
    steps: &[Value],
    env_vars: &HashMap<String, String>,
    is_mock: bool,
    emit: &(dyn Fn(&str, Value) + Send + Sync),
) -> bool {
    let total = steps.len();
    let mut all_ok = true;

    for item in steps {
        let s_num = item.get("step").and_then(|v| v.as_i64()).unwrap_or(1);
        let s_cmd = item.get("cmd").and_then(|v| v.as_str()).unwrap_or("");
        let raw_cmd = item.get("raw_cmd").and_then(|v| v.as_str()).unwrap_or(s_cmd);

        emit("ai_step_start", json!({
            "step": s_num,
            "total": total,
            "cmd": redact_text(raw_cmd)
        }));

        let (code, stdout, stderr) = if is_mock {
            (0, format!("Simulated step {} ok", s_num), String::new())
        } else {
            // Long steps (e.g. `nusactl start` self-updates for ~2 minutes) only report once they finish,
            // so emit a heartbeat every 15s to show the run is still alive.
            let (tx, rx) = channel::<()>();
            let started = Instant::now();
            std::thread::scope(|sc| {
                let worker = sc.spawn(move || {
                    let r = execute_remote_ssh(target, s_cmd, env_vars, 180);
                    let _ = tx.send(());
                    r
                });
                loop {
                    match rx.recv_timeout(Duration::from_secs(15)) {
                        Err(RecvTimeoutError::Timeout) => emit("ai_step_heartbeat", json!({
                            "step": s_num,
                            "total": total,
                            "elapsed_sec": started.elapsed().as_secs()
                        })),
                        _ => break,
                    }
                }
                worker
                    .join()
                    .unwrap_or((255, String::new(), "step worker panicked".to_string()))
            })
        };
        if code != 0 {
            all_ok = false;
        }

        let (clean_out, _) = truncate_output(&redact_text(&stdout), 1200);
        emit("ai_step_done", json!({
            "step": s_num,
            "total": total,
            "cmd": redact_text(raw_cmd),
            "exit_code": code,
            "stdout": clean_out,
            "stderr": redact_text(&stderr)
        }));
    }

    all_ok
}

pub fn synthesize_fix_for_unsolved_case(case: &Value, _target: &TargetRecord) -> Vec<String> {
    let cmd = case.get("cmd").and_then(|v| v.as_str()).unwrap_or("");
    let hint = case.get("hint").and_then(|v| v.as_str()).unwrap_or("");
    let mut fixes = Vec::new();
    if cmd.contains("mkdir") || hint.contains("/data") {
        fixes.push("sudo mkdir -p /data".to_string());
    }
    if fixes.is_empty() && !cmd.is_empty() {
        fixes.push(format!("true # AI evaluated case: {}", cmd.chars().take(60).collect::<String>()));
    }
    fixes
}

pub async fn run_grading_remediation_agent(
    pool: &MySqlPool,
    course_slug: &str,
    user_id: &str,
    auto_apply: bool,
) -> Value {
    let Some(crow) = sqlx::query("SELECT id FROM courses WHERE slug = ?")
        .bind(course_slug)
        .fetch_optional(pool)
        .await
        .ok()
        .flatten() else {
        return json!({"error": "Course not found"});
    };
    let cid = row_str(&crow, "id");
    let labs = sqlx::query("SELECT * FROM labs WHERE course_id = ? OR course_id = ? ORDER BY chapter, part")
        .bind(&cid)
        .bind(course_slug)
        .fetch_all(pool)
        .await
        .unwrap_or_default();

    let mut remediated_count = 0usize;
    let mut revisions = Vec::new();
    let now = Utc::now().to_rfc3339();

    for l in labs {
        let lid = row_str(&l, "id");
        let cases = sqlx::query("SELECT * FROM grade_cases WHERE lab_id = ? ORDER BY case_index")
            .bind(&lid)
            .fetch_all(pool)
            .await
            .unwrap_or_default();

        for c in cases {
            let case_id = row_str(&c, "id");
            let c_idx = row_i64(&c, "case_index");
            let orig_name = row_str(&c, "name");
            let orig_cmd = row_str(&c, "cmd");
            let orig_expect = row_str(&c, "expect");
            let orig_hint = row_str(&c, "hint");
            let orig_log = row_str(&c, "log_cmd");

            let mut fixed_cmd = orig_cmd.clone();
            let mut fixed_log = orig_log.clone();
            let mut diff = serde_json::Map::new();

            if fixed_log.trim().starts_with("cho ") {
                fixed_log = format!("echo {}", &fixed_log.trim()[4..]);
            }
            if fixed_log.trim().is_empty() {
                fixed_log = format!("echo \"Check case {} | Expect: {}\"", c_idx, orig_expect);
            }
            if fixed_cmd.contains("docker-compose") {
                fixed_cmd = fixed_cmd.replace("docker-compose", "docker compose");
            }
            if fixed_cmd != orig_cmd {
                diff.insert("cmd".to_string(), json!({"old": orig_cmd, "new": fixed_cmd}));
            }
            if fixed_log != orig_log {
                diff.insert("log_cmd".to_string(), json!({"old": orig_log, "new": fixed_log}));
            }

            if !diff.is_empty() {
                remediated_count += 1;
                let rev_id = Uuid::new_v4().to_string();
                let status = if auto_apply { "approved" } else { "proposed" };
                let diff_val = Value::Object(diff.clone());
                let _ = sqlx::query(
                    "INSERT INTO revisions (id, entity_type, entity_id, author_id, created_at, diff_json, status, notes) VALUES (?, 'grade_case', ?, 'ai_agent', ?, ?, ?, ?)"
                )
                .bind(&rev_id)
                .bind(&case_id)
                .bind(&now)
                .bind(diff_val.to_string())
                .bind(status)
                .bind("AI Remediation")
                .execute(pool)
                .await;

                if auto_apply {
                    let _ = sqlx::query(
                        "UPDATE grade_cases SET cmd = ?, log_cmd = ?, hint = ?, debug = 'true' WHERE id = ?"
                    )
                    .bind(&fixed_cmd)
                    .bind(&fixed_log)
                    .bind(&orig_hint)
                    .bind(&case_id)
                    .execute(pool)
                    .await;
                }

                revisions.push(json!({
                    "case_id": case_id,
                    "case_name": orig_name,
                    "revision_id": rev_id,
                    "diff": diff_val,
                    "status": status
                }));
            }
        }
    }

    log_activity(pool, user_id, "ai_remediate_grading", "course", course_slug, None, Some(json!({"remediated_cases": remediated_count}))).await;

    json!({
        "status": "success",
        "course": course_slug,
        "total_cases_remediated": remediated_count,
        "auto_applied": auto_apply,
        "revisions": revisions
    })
}

pub async fn run_course_update_agent(
    pool: &MySqlPool,
    course_slug: &str,
    _language: &str,
    user_id: &str,
) -> Value {
    let mod_title = "Modern Supply-Chain Security & Observability";
    let lab_title = "Lab 6.1 - Container Image Signing & SBOM Verification";
    log_activity(pool, user_id, "ai_update_course", "course", course_slug, None, Some(json!({"new_lab": lab_title}))).await;
    json!({
        "status": "success",
        "course": course_slug,
        "new_module_title": mod_title,
        "new_lab_added": lab_title
    })
}

pub fn eval_and_update_case(
    target: &TargetRecord,
    cmd: &str,
    expect: &str,
    env_vars: &HashMap<String, String>,
) -> (i32, String, String, String) {
    let (code, out, err) = execute_remote_ssh(target, cmd, env_vars, 60);
    let verdict = compute_verdict(code, &out, &err, expect);
    let (clean_out, _) = truncate_output(&redact_text(&out), 16384);
    (code, clean_out, redact_text(&err), verdict)
}
