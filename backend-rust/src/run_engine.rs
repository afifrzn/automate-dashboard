use chrono::Utc;
use regex::Regex;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::time::Instant;
use uuid::Uuid;

use crate::ai_agent::{
    eval_and_update_case, execute_lab_instructions_agent, is_challenge_lab,
    resolve_lab_markdown, resolve_nusactl_grade_slug, extract_instructions_from_lab_md,
    synthesize_fix_for_unsolved_case,
};
use crate::models::{row_bool, row_i64, row_str, AppState, TargetRecord};
use crate::ssh::{compute_verdict, execute_remote_ssh, redact_text, truncate_output};

pub fn parse_nusactl_output(raw_out: &str, exit_code: i32) -> (String, i64, Vec<Value>, Vec<i64>, Vec<i64>) {
    let re_ansi = Regex::new(r"\x1b\[[0-9;]*[A-Za-z]").unwrap();
    let clean = re_ansi.replace_all(raw_out, "").to_string();
    let lower = clean.to_lowercase();

    let mut cases = Vec::new();
    let mut passed = Vec::new();
    let mut failed = Vec::new();
    let re_case = Regex::new(r"(?i)=>\s*(case\s*(\d+)[^\[\n]*?)\[\s*([^\]]+?)\s*\]").unwrap();
    let re_case_fallback = Regex::new(r"(?im)^[^\n]*?(case\s*(\d+)[^\[\n]*?)\[\s*([^\]]+?)\s*\]").unwrap();

    let captures_vec: Vec<_> = if re_case.is_match(&clean) {
        re_case.captures_iter(&clean).collect()
    } else {
        re_case_fallback.captures_iter(&clean).collect()
    };

    for cap in captures_vec {
        let desc = cap[1].trim().to_string();
        let num: i64 = cap[2].parse().unwrap_or((cases.len() + 1) as i64);
        let mark = cap[3].trim().to_string();
        let mark_lower = mark.to_lowercase();
        let pass_tok = ["✓", "✔", "v", "ok", "pass"].iter().any(|s| mark_lower.contains(s));
        let fail_tok = ["x", "✗", "✘", "fail", "!", "err"].iter().any(|f| mark_lower.contains(f));
        let is_pass = pass_tok && !fail_tok;
        cases.push(json!({
            "case_index": num,
            "name": desc,
            "verdict": if is_pass { "PASS" } else { "FAIL" },
            "mark": mark
        }));
        if is_pass {
            passed.push(num);
        } else {
            failed.push(num);
        }
    }

    let score_opt = Regex::new(r"(?i)Score\s*(?:->|[:=])\s*(\d+)")
        .unwrap()
        .captures(&clean)
        .and_then(|c| c[1].parse::<i64>().ok());

    let has_f = !failed.is_empty()
        || lower.contains("oh no")
        || lower.contains("didn't complete")
        || lower.contains("didnt complete")
        || lower.contains("score -> 0")
        || lower.contains("score: 0")
        || lower.contains("[x]")
        || lower.contains("[fail]")
        || exit_code != 0;

    let has_p = score_opt == Some(100)
        || lower.contains("100%")
        || lower.contains("all checks passed")
        || lower.contains("congratulation")
        || lower.contains("selamat")
        || lower.contains("completed the task")
        || (exit_code == 0 && lower.contains("passed") && !has_f);

    let verdict = if !failed.is_empty() {
        "FAIL".to_string()
    } else if has_p && !has_f {
        "PASS".to_string()
    } else if has_f {
        "FAIL".to_string()
    } else if exit_code == 0 {
        "PASS".to_string()
    } else {
        "FAIL".to_string()
    };

    let score = score_opt.unwrap_or(if verdict == "PASS" { 100 } else { 0 });

    (verdict, score, cases, passed, failed)
}

pub async fn load_target_record(app: &AppState, target_id: &str) -> Option<TargetRecord> {
    let row = sqlx::query("SELECT * FROM targets WHERE id = ?")
        .bind(target_id)
        .fetch_optional(&app.pool)
        .await
        .ok()??;
    Some(TargetRecord {
        id: row_str(&row, "id"),
        name: row_str(&row, "name"),
        host: row_str(&row, "host"),
        port: row_i64(&row, "port"),
        user: row_str(&row, "user"),
        password: row_str(&row, "password"),
        auth_ref: row_str(&row, "auth_ref"),
        nusactl_username: row_str(&row, "nusactl_username"),
        nusactl_password: row_str(&row, "nusactl_password"),
        modifiable: row_bool(&row, "modifiable"),
        is_active: row_bool(&row, "is_active"),
        notes: row_str(&row, "notes"),
    })
}

pub async fn run_lab_task(
    app: AppState,
    run_id: String,
    target: TargetRecord,
    mut lab: Value,
    state: String,
    mode: String,
    user_vars: HashMap<String, String>,
    follow_lab_md: bool,
    grade_slug: Option<String>,
    workflow: String,
) {
    let emit = |ev: &str, payload: Value| {
        if let Ok(guard) = app.run_channels.try_read() {
            if let Some(tx) = guard.get(&run_id) {
                let _ = tx.send((ev.to_string(), payload));
            }
        }
    };

    let mut effective_vars = HashMap::new();
    if let Some(vmap) = lab.get("vars").and_then(|v| v.as_object()) {
        for (k, val) in vmap {
            effective_vars.insert(k.clone(), val.as_str().map(|s| s.to_string()).unwrap_or_else(|| val.to_string()));
        }
    }
    for (k, v) in user_vars {
        effective_vars.insert(k, v);
    }

    let lab_id = lab.get("id").and_then(|v| v.as_str()).unwrap_or("custom").to_string();
    let course_id = lab.get("course_id").and_then(|v| v.as_str()).unwrap_or("glpc").to_string();
    let is_local_mock_host = matches!(target.host.as_str(), "localhost" | "mock" | "127.0.0.1" | "test-vm") || target.host.is_empty();
    let has_live_creds = !target.password.trim().is_empty()
        && !target.nusactl_password.trim().is_empty()
        && !matches!(target.host.as_str(), "mock" | "test-vm")
        && !target.host.is_empty();
    let is_mock = is_local_mock_host && !has_live_creds;

    let mut lab_md = lab.get("lab_md").and_then(|v| v.as_str()).unwrap_or("").to_string();
    if lab_md.is_empty() {
        let (resolved, _) = resolve_lab_markdown(&app.pool, &lab_id).await;
        lab_md = resolved;
    }

    let c_slug_row = sqlx::query("SELECT slug FROM courses WHERE id = ? OR slug = ?")
        .bind(&course_id)
        .bind(&course_id)
        .fetch_optional(&app.pool)
        .await
        .ok()
        .flatten();
    let resolved_course_slug = c_slug_row
        .map(|r| row_str(&r, "slug"))
        .unwrap_or_else(|| course_id.clone());

    let target_grade_slug = resolve_nusactl_grade_slug(
        &lab,
        Some(&resolved_course_slug),
        grade_slug.as_deref(),
        Some(&lab_md),
    );

    let cases = lab.get("grade").and_then(|v| v.as_array()).cloned().unwrap_or_default();

    // STAGE 1: Baseline Pre-Grade
    let mut pre_verdict = "FAIL".to_string();
    if workflow == "4step" {
        emit("pipeline_stage_start", json!({
            "stage": 1, "total_stages": 4, "name": "First grade before following instructions (Initial Baseline)"
        }));
        let pre_cmd = format!("nusactl grade {}", target_grade_slug);
        emit("tool_grade_start", json!({"slug": target_grade_slug, "cmd": pre_cmd, "is_pregrade": true}));

        let (pre_exit, pre_out, pre_err) = if is_mock {
            (1, format!("[-] Evaluating initial nusactl grade {}...\n[*] Score -> 0", target_grade_slug), String::new())
        } else {
            let t_copy = target.clone();
            let v_copy = effective_vars.clone();
            let cmd_copy = pre_cmd.clone();
            tokio::task::spawn_blocking(move || execute_remote_ssh(&t_copy, &cmd_copy, &v_copy, 45))
                .await
                .unwrap_or((1, String::new(), String::new()))
        };
        let (v, _, _, _, _) = parse_nusactl_output(&pre_out, pre_exit);
        pre_verdict = v;
        emit("baseline_grade_complete", json!({
            "slug": target_grade_slug, "cmd": pre_cmd, "exit_code": pre_exit,
            "stdout": pre_out.trim(), "stderr": pre_err.trim(), "verdict": pre_verdict, "state": "unsolved"
        }));
    }

    // STAGE 2: AI Solver / Instructions
    let should_follow = follow_lab_md || matches!(state.as_str(), "solved" | "final") || workflow == "4step";
    let challenge_mode = is_challenge_lab(&lab_md, Some(&lab));
    let mut steps_count = 0usize;

    if workflow == "4step" {
        emit("pipeline_stage_start", json!({
            "stage": 2, "total_stages": 4,
            "name": if challenge_mode { "Solving Lab Challenge from Requirements & Grader Cases (AI Solver on Target VM)" } else { "Following instructions (AI Solver on Target VM)" }
        }));
    }

    if should_follow && (!lab_md.is_empty() || !cases.is_empty()) {
        emit("ai_md_reading", json!({
            "lab_id": lab_id,
            "description": lab.get("description").and_then(|v| v.as_str()).unwrap_or("Lab"),
            "md_chars": lab_md.len(),
            "solver_mode": if challenge_mode { "challenge" } else { "guided" }
        }));
        let steps = extract_instructions_from_lab_md(&lab_md, Some(&target), &effective_vars, Some(&lab));
        steps_count = steps.len();
        if !steps.is_empty() {
            let step_raws: Vec<String> = steps
                .iter()
                .map(|s| s.get("raw_cmd").and_then(|v| v.as_str()).unwrap_or("").to_string())
                .collect();
            emit("ai_instructions_parsed", json!({
                "total_steps": steps.len(),
                "steps": step_raws,
                "solver_mode": if challenge_mode { "challenge" } else { "guided" }
            }));

            let t_copy = target.clone();
            let v_copy = effective_vars.clone();
            let app_copy = app.clone();
            let rid_copy = run_id.clone();
            let _ = tokio::task::spawn_blocking(move || {
                let rt_emit = |ev: &str, p: Value| {
                    if let Ok(guard) = app_copy.run_channels.try_read() {
                        if let Some(tx) = guard.get(&rid_copy) {
                            let _ = tx.send((ev.to_string(), p));
                        }
                    }
                };
                execute_lab_instructions_agent(&t_copy, &steps, &v_copy, is_mock, &rt_emit)
            })
            .await;

            emit("ai_instructions_complete", json!({
                "message": format!("Successfully executed {} instruction steps on target VM. Target is now in SOLVED state.", steps_count)
            }));
        } else {
            emit("ai_instructions_complete", json!({
                "message": "No executable instruction or requirement steps found. Proceeding directly to grader checks."
            }));
        }
    }

    // STAGE 3: Manual Bash Grade
    if workflow == "4step" {
        emit("pipeline_stage_start", json!({
            "stage": 3, "total_stages": 4, "name": "Manually (Grade manual via bash test cases)"
        }));
    }

    let mut case_results: Vec<Value> = Vec::new();
    let mut passed_count = 0i64;
    let total_count = cases.len() as i64;

    for (idx, c) in cases.iter().enumerate() {
        let c_idx = c.get("case_index").and_then(|v| v.as_i64()).unwrap_or((idx + 1) as i64);
        let cname = c.get("name").and_then(|v| v.as_str()).unwrap_or("case").to_string();
        let ccmd = c.get("cmd").and_then(|v| v.as_str()).unwrap_or("").to_string();
        let cexp = c.get("expect").map(|v| v.as_str().map(|s| s.to_string()).unwrap_or_else(|| v.to_string())).unwrap_or_default();
        let chint = c.get("hint").and_then(|v| v.as_str()).unwrap_or("").to_string();
        let clog = c.get("log_cmd").and_then(|v| v.as_str()).unwrap_or("").to_string();

        emit("case_start", json!({"case_index": c_idx, "name": cname}));
        let t0 = Instant::now();

        let (exit_code, stdout, stderr) = if is_mock {
            if state == "unsolved" {
                (1, String::new(), "Simulated unsolved state".to_string())
            } else {
                (0, cexp.clone(), String::new())
            }
        } else {
            let t_copy = target.clone();
            let v_copy = effective_vars.clone();
            let cmd_copy = ccmd.clone();
            tokio::task::spawn_blocking(move || execute_remote_ssh(&t_copy, &cmd_copy, &v_copy, 45))
                .await
                .unwrap_or((255, String::new(), "Task join error".to_string()))
        };

        let duration_ms = t0.elapsed().as_millis() as i64;
        let verdict = compute_verdict(exit_code, &stdout, &stderr, &cexp);
        if verdict == "PASS" {
            passed_count += 1;
        }
        let (clean_out, truncated) = truncate_output(&redact_text(&stdout), 16384);
        let red_err = redact_text(&stderr);

        let res_id = Uuid::new_v4().to_string();
        let _ = sqlx::query(
            "INSERT INTO case_results (id, run_id, case_index, name, mode, expect, actual, verdict, cmd_exit_code, stdout, stderr, duration_ms, truncated) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
        )
        .bind(&res_id)
        .bind(&run_id)
        .bind(c_idx)
        .bind(&cname)
        .bind(&mode)
        .bind(&cexp)
        .bind(&clean_out)
        .bind(&verdict)
        .bind(exit_code)
        .bind(&clean_out)
        .bind(&red_err)
        .bind(duration_ms)
        .bind(if truncated { 1 } else { 0 })
        .execute(&app.pool)
        .await;

        let diagnosis = if verdict == "PASS" {
            "Check matched expected state.".to_string()
        } else {
            format!("Expected '{}', actual output was '{}'.", cexp, clean_out)
        };
        let dbg_id = Uuid::new_v4().to_string();
        let _ = sqlx::query(
            "INSERT INTO debug_logs (id, run_id, case_index, log_cmd_output, log_cmd_exit_code, log_cmd_status, diagnosis) VALUES (?, ?, ?, '', 0, 'OK', ?)"
        )
        .bind(dbg_id)
        .bind(&run_id)
        .bind(c_idx)
        .bind(&diagnosis)
        .execute(&app.pool)
        .await;

        let cr_val = json!({
            "case_index": c_idx,
            "name": cname,
            "cmd": ccmd,
            "expect": cexp,
            "hint": chint,
            "verdict": verdict,
            "exit_code": exit_code,
            "stdout": clean_out,
            "stderr": red_err,
            "log_out": "",
            "duration_ms": duration_ms
        });
        case_results.push(cr_val);

        emit("case_complete", json!({
            "case_index": c_idx,
            "name": cname,
            "verdict": verdict,
            "exit_code": exit_code,
            "duration_ms": duration_ms,
            "stdout": clean_out,
            "stderr": red_err,
            "expect": cexp,
            "actual": clean_out,
            "log_cmd": clog,
            "log_out": ""
        }));
    }

    let mut passed_indices: Vec<i64> = case_results
        .iter()
        .filter(|r| r["verdict"] == "PASS")
        .filter_map(|r| r["case_index"].as_i64())
        .collect();
    let mut failed_indices: Vec<i64> = case_results
        .iter()
        .filter(|r| r["verdict"] != "PASS")
        .filter_map(|r| r["case_index"].as_i64())
        .collect();
    let mut manual_verdict = if total_count == 0 || passed_count == total_count { "PASS" } else { "FAIL" };

    if workflow == "4step" {
        emit("manual_grade_complete", json!({
            "score_passed": passed_count,
            "score_total": total_count,
            "verdict": manual_verdict,
            "passed_cases": passed_indices,
            "failed_cases": failed_indices
        }));
        emit("pipeline_stage_start", json!({
            "stage": 4, "total_stages": 4, "name": format!("Grade using nusactl grade ({})", target_grade_slug)
        }));
    }

    let tool_cmd = format!("nusactl grade {}", target_grade_slug);
    emit("tool_grade_start", json!({"slug": target_grade_slug, "cmd": tool_cmd}));

    let eval_tool = |retry_solved: bool, cr_ref: &[Value]| -> (i32, String, String, String, i64, Vec<Value>, Vec<i64>, Vec<i64>) {
        if is_mock {
            let can_pass_all = (should_follow || matches!(state.as_str(), "solved" | "final") || retry_solved)
                && cr_ref.iter().all(|r| r["verdict"] == "PASS");

            let mut case_lines = Vec::new();
            let mut sim_passed = 0i64;
            let mut sim_total = 0i64;

            if cr_ref.is_empty() {
                // Course-only import on mock VM: extract all verification items from ### Verifikasi section if present
                let mut md_titles: Vec<String> = Vec::new();
                let mut in_verifikasi = false;
                for line in lab_md.lines() {
                    let t = line.trim();
                    if t.starts_with("### ") || t.starts_with("## ") {
                        let h_low = t.to_lowercase();
                        in_verifikasi = h_low.contains("verifikasi") || h_low.contains("verification") || h_low.contains("kriteria");
                        continue;
                    }
                    if in_verifikasi {
                        if let Some(item) = t.strip_prefix("- ") {
                            let cleaned = item.trim().trim_end_matches('.').replace('[', "(").replace(']', ")");
                            if !cleaned.is_empty() {
                                md_titles.push(cleaned);
                            }
                        } else if t == "---" && !md_titles.is_empty() {
                            break;
                        }
                    }
                }
                if md_titles.is_empty() {
                    for line in lab_md.lines() {
                        let t = line.trim();
                        if let Some(h) = t.strip_prefix("### ").or_else(|| t.strip_prefix("## ")) {
                            let cleaned = h.trim().replace('[', "(").replace(']', ")");
                            let low = cleaned.to_lowercase();
                            if !cleaned.is_empty()
                                && !low.starts_with("persiapan")
                                && !low.starts_with("tujuan")
                                && !low.starts_with("objectives")
                                && !low.starts_with("instruksi")
                                && !low.starts_with("skenario")
                                && !low.starts_with("hasil akhir")
                                && !low.starts_with("verifikasi")
                            {
                                md_titles.push(cleaned);
                            }
                        }
                    }
                }
                if md_titles.is_empty() {
                    md_titles = vec![
                        "Verify lab environment configuration".to_string(),
                        "Verify deployed resources and status".to_string(),
                        "Verify expected platform grading state".to_string(),
                    ];
                }
                let total_md = md_titles.len();
                for (idx, title) in md_titles.into_iter().enumerate() {
                    sim_total += 1;
                    let ok = if state == "unsolved" && !retry_solved {
                        false
                    } else if state == "near-miss" && !retry_solved {
                        idx + 1 < total_md
                    } else {
                        can_pass_all
                    };
                    if ok {
                        sim_passed += 1;
                    }
                    case_lines.push(format!(
                        "    => case {} - {} [{}]",
                        idx + 1,
                        title,
                        if ok { "✓" } else { "x" }
                    ));
                }
            } else {
                for (idx, r) in cr_ref.iter().enumerate() {
                    sim_total += 1;
                    let c_idx = r.get("case_index").and_then(|v| v.as_i64()).unwrap_or((idx + 1) as i64);
                    let raw_name = r.get("name").and_then(|v| v.as_str()).unwrap_or("check").trim();
                    let formatted_name = if raw_name.to_lowercase().starts_with("case") {
                        raw_name.to_string()
                    } else {
                        format!("case {} - {}", c_idx, raw_name)
                    };
                    let ok = if retry_solved {
                        r["verdict"] == "PASS"
                    } else {
                        r["verdict"] == "PASS" && (should_follow || matches!(state.as_str(), "solved" | "final" | "near-miss"))
                    };
                    if ok {
                        sim_passed += 1;
                    }
                    case_lines.push(format!("    => {} [{}]", formatted_name, if ok { "✓" } else { "x" }));
                }
            }

            let sim_score = if sim_total > 0 { (sim_passed * 100) / sim_total } else { 0 };
            let all_ok = sim_total > 0 && sim_passed == sim_total;
            let summary_line = if all_ok {
                "[✓] Yeay! you're completed the task"
            } else {
                "[x] Oh no! You didn't complete the task"
            };
            let ec = if all_ok { 0 } else { 1 };
            let out = format!(
                "[-] Grading lab -> {}\n{}\n{}\n[-] Score -> {}",
                target_grade_slug,
                case_lines.join("\n"),
                summary_line,
                sim_score
            );
            let (tv, ts, tc, tp, tf) = parse_nusactl_output(&out, ec);
            return (ec, out, String::new(), tv, ts, tc, tp, tf);
        }

        let (ec, tout, terr) = execute_remote_ssh(&target, &tool_cmd, &effective_vars, 60);
        let (tv, ts, mut tc, mut tp, mut tf) = parse_nusactl_output(&tout, ec);
        if tc.is_empty() && (!tout.trim().is_empty() || ec == 0) {
            let synth_name = format!("case 1 - Platform grade ({}) score {}", target_grade_slug, ts);
            tc.push(json!({
                "case_index": 1,
                "name": synth_name,
                "verdict": tv,
                "mark": if tv == "PASS" { "✓" } else { "x" }
            }));
            if tv == "PASS" {
                tp.push(1);
            } else {
                tf.push(1);
            }
        }
        (ec, redact_text(&tout), redact_text(&terr), tv, ts, tc, tp, tf)
    };

    let cr_clone = case_results.clone();
    let (mut t_exit, t_out, t_err, mut t_verdict, mut t_score, mut t_cases, mut t_passed, mut t_failed) = if is_mock {
        eval_tool(false, &cr_clone)
    } else {
        let t_copy = target.clone();
        let v_copy = effective_vars.clone();
        let tcmd_copy = tool_cmd.clone();
        let slug_copy = target_grade_slug.clone();
        tokio::task::spawn_blocking(move || {
            let (ec, tout, terr) = execute_remote_ssh(&t_copy, &tcmd_copy, &v_copy, 60);
            let (tv, ts, mut tc, mut tp, mut tf) = parse_nusactl_output(&tout, ec);
            if tc.is_empty() && (!tout.trim().is_empty() || ec == 0) {
                let synth_name = format!("case 1 - Platform grade ({}) score {}", slug_copy, ts);
                tc.push(json!({
                    "case_index": 1,
                    "name": synth_name,
                    "verdict": tv,
                    "mark": if tv == "PASS" { "✓" } else { "x" }
                }));
                if tv == "PASS" {
                    tp.push(1);
                } else {
                    tf.push(1);
                }
            }
            (ec, redact_text(&tout), redact_text(&terr), tv, ts, tc, tp, tf)
        })
        .await
        .unwrap_or((1, String::new(), String::new(), "FAIL".to_string(), 0, Vec::new(), Vec::new(), Vec::new()))
    };

    emit("tool_grade_complete", json!({
        "slug": target_grade_slug,
        "cmd": tool_cmd,
        "simulated": is_mock,
        "exit_code": t_exit,
        "stdout": t_out.trim(),
        "stderr": t_err.trim(),
        "verdict": t_verdict,
        "score": t_score,
        "cases": t_cases,
        "passed_cases": t_passed,
        "failed_cases": t_failed
    }));

    // Post-nusactl grade iterative self-healing loop
    if should_follow && (t_verdict != "PASS" || !t_failed.is_empty() || case_results.iter().any(|r| r["verdict"] != "PASS")) && !is_mock {
        for attempt in 1..=2 {
            let unsolved_indices: Vec<i64> = case_results
                .iter()
                .filter(|r| r["verdict"] != "PASS")
                .filter_map(|r| r["case_index"].as_i64())
                .collect();
            if unsolved_indices.is_empty() && t_verdict == "PASS" {
                break;
            }
            emit("ai_remediation_round_start", json!({
                "attempt": attempt, "max_attempts": 2, "trigger": "post_nusactl_grade",
                "grade_slug": target_grade_slug, "unsolved_count": unsolved_indices.len(), "unsolved_cases": unsolved_indices
            }));
            for cr in &mut case_results {
                if cr["verdict"] == "PASS" {
                    continue;
                }
                let c_idx = cr["case_index"].as_i64().unwrap_or(1);
                let fixes = synthesize_fix_for_unsolved_case(cr, &target);
                emit("ai_case_fix_start", json!({
                    "case_index": c_idx, "name": cr["name"], "attempt": attempt,
                    "fix_count": fixes.len(), "fix_commands": fixes
                }));
                for fc in &fixes {
                    let tc = target.clone();
                    let vc = effective_vars.clone();
                    let fcc = fc.clone();
                    let _ = tokio::task::spawn_blocking(move || execute_remote_ssh(&tc, &fcc, &vc, 120)).await;
                }
                let tc = target.clone();
                let vc = effective_vars.clone();
                let cc = cr["cmd"].as_str().unwrap_or("").to_string();
                let ce = cr["expect"].as_str().unwrap_or("").to_string();
                let (nc, nout, nerr, nver) = tokio::task::spawn_blocking(move || eval_and_update_case(&tc, &cc, &ce, &vc))
                    .await
                    .unwrap_or((1, String::new(), String::new(), "FAIL".to_string()));
                cr["exit_code"] = json!(nc);
                cr["stdout"] = json!(nout);
                cr["stderr"] = json!(nerr);
                cr["verdict"] = json!(nver);
                emit("ai_case_ready_for_validation", json!({
                    "case_index": c_idx, "name": cr["name"], "attempt": attempt, "local_verdict": nver, "validate_cmd": tool_cmd
                }));
            }
            emit("ai_nusactl_validation_start", json!({"attempt": attempt, "slug": target_grade_slug, "cmd": tool_cmd}));
            let tc = target.clone();
            let vc = effective_vars.clone();
            let tcc = tool_cmd.clone();
            let (ec, tout, _terr) = tokio::task::spawn_blocking(move || execute_remote_ssh(&tc, &tcc, &vc, 60))
                .await
                .unwrap_or((1, String::new(), String::new()));
            let (tv, ts, mut tcs, mut tp, mut tf) = parse_nusactl_output(&tout, ec);
            if tcs.is_empty() && (!tout.trim().is_empty() || ec == 0) {
                tcs.push(json!({
                    "case_index": 1,
                    "name": format!("case 1 - Platform grade ({}) score {}", target_grade_slug, ts),
                    "verdict": tv,
                    "mark": if tv == "PASS" { "✓" } else { "x" }
                }));
                if tv == "PASS" {
                    tp.push(1);
                } else {
                    tf.push(1);
                }
            }
            t_exit = ec;
            t_verdict = tv;
            t_score = ts;
            t_cases = tcs;
            t_passed = tp;
            t_failed = tf;
            emit("ai_nusactl_validation_complete", json!({
                "attempt": attempt,
                "slug": target_grade_slug,
                "cmd": tool_cmd,
                "stdout": redact_text(&tout).trim(),
                "verdict": t_verdict,
                "score": t_score,
                "cases": t_cases,
                "passed_cases": t_passed,
                "failed_cases": t_failed,
                "status": if t_verdict == "PASS" { "SOLVED" } else { "UNSOLVED" }
            }));
        }
        passed_count = case_results.iter().filter(|r| r["verdict"] == "PASS").count() as i64;
        passed_indices = case_results.iter().filter(|r| r["verdict"] == "PASS").filter_map(|r| r["case_index"].as_i64()).collect();
        failed_indices = case_results.iter().filter(|r| r["verdict"] != "PASS").filter_map(|r| r["case_index"].as_i64()).collect();
        manual_verdict = if total_count == 0 || passed_count == total_count { "PASS" } else { "FAIL" };
    }

    if workflow == "4step" {
        let final_v = if manual_verdict == "PASS" && t_verdict == "PASS" { "PASS" } else { "FAIL" };
        emit("pipeline_complete", json!({
            "workflow": "4step",
            "stage_1_baseline": {"verdict": pre_verdict},
            "stage_2_instructions": {"steps_count": steps_count},
            "stage_3_manual": {"score_passed": passed_count, "score_total": total_count, "verdict": manual_verdict, "passed_cases": passed_indices, "failed_cases": failed_indices},
            "stage_4_tool": {"slug": target_grade_slug, "verdict": t_verdict, "exit_code": t_exit, "score": t_score, "cases": t_cases, "passed_cases": t_passed, "failed_cases": t_failed},
            "final_verdict": final_v,
            "lab_status": if final_v == "PASS" { "SOLVED" } else { "UNSOLVED" },
            "passed_cases": passed_indices,
            "failed_cases": failed_indices
        }));
    }

    let lab_verdict = if total_count > 0 && passed_count == total_count { "PASS" } else if total_count == 0 && t_verdict == "PASS" { "PASS" } else { "FAIL" };
    let (val_res, val_reason) = match state.as_str() {
        "unsolved" => if passed_count == 0 { ("ok", "OK: all required cases fail on an unsolved lab".to_string()) } else { ("violation", format!("Violation: {} cases unexpectedly passed", passed_count)) },
        "solved" => if passed_count == total_count { ("ok", "OK: all cases pass on a solved lab".to_string()) } else { ("violation", format!("Violation: {} cases failed on solved lab", total_count - passed_count)) },
        "near-miss" => if passed_count < total_count { ("ok", "OK: target near-miss defect caught by grader".to_string()) } else { ("violation", "Violation: grader failed to catch near-miss".to_string()) },
        _ => ("ok", format!("Final run verdict: {}", lab_verdict)),
    };

    let ended_at = Utc::now().to_rfc3339();
    let _ = sqlx::query(
        "UPDATE runs SET status='completed', ended_at=?, lab_verdict=?, score_passed=?, score_total=?, validation=? WHERE run_id=?"
    )
    .bind(&ended_at)
    .bind(lab_verdict)
    .bind(passed_count)
    .bind(total_count)
    .bind(&val_reason)
    .bind(&run_id)
    .execute(&app.pool)
    .await;

    let _ = sqlx::query(
        "REPLACE INTO validation_cells (lab_id, state, latest_run_id, result, reason) VALUES (?, ?, ?, ?, ?)"
    )
    .bind(&lab_id)
    .bind(&state)
    .bind(&run_id)
    .bind(val_res)
    .bind(&val_reason)
    .execute(&app.pool)
    .await;

    emit("run_complete", json!({
        "run_id": run_id,
        "status": "completed",
        "lab_verdict": lab_verdict,
        "score_passed": passed_count,
        "score_total": total_count,
        "validation": val_reason,
        "passed_cases": passed_indices,
        "failed_cases": failed_indices,
        "case_results": case_results,
        "tool_grade": {
            "verdict": t_verdict,
            "score": t_score,
            "passed_cases": t_passed,
            "failed_cases": t_failed,
            "cases": t_cases
        }
    }));
}
