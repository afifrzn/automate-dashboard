use chrono::Utc;
use serde_json::{json, Value};
use sqlx::MySqlPool;

use crate::models::{row_bool, row_i64, row_opt_str, row_str};

fn xml_escape(s: &str) -> String {
    s.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
        .replace('\'', "&apos;")
}

pub async fn generate_lab_report_markdown(pool: &MySqlPool, lab_id: &str) -> String {
    let lab = sqlx::query("SELECT * FROM labs WHERE id = ? OR export_id = ?")
        .bind(lab_id)
        .bind(lab_id)
        .fetch_optional(pool)
        .await
        .ok()
        .flatten();

    let Some(lab) = lab else {
        return "# Error: Lab not found\n".to_string();
    };

    let real_lab_id = row_str(&lab, "id");
    let desc = row_str(&lab, "description");
    let course_id = row_str(&lab, "course_id");
    let chapter = row_str(&lab, "chapter");
    let part = row_str(&lab, "part");
    let export_id = row_str(&lab, "export_id");

    let run = sqlx::query("SELECT * FROM runs WHERE lab_id = ? ORDER BY started_at DESC LIMIT 1")
        .bind(&real_lab_id)
        .fetch_optional(pool)
        .await
        .ok()
        .flatten();

    let cases = sqlx::query("SELECT * FROM grade_cases WHERE lab_id = ? ORDER BY case_index")
        .bind(&real_lab_id)
        .fetch_all(pool)
        .await
        .unwrap_or_default();

    let mut case_results = Vec::new();
    let mut debug_logs = std::collections::HashMap::new();
    let mut cross_checks = Vec::new();

    if let Some(ref r) = run {
        let rid = row_str(r, "run_id");
        case_results = sqlx::query("SELECT * FROM case_results WHERE run_id = ? ORDER BY case_index")
            .bind(&rid)
            .fetch_all(pool)
            .await
            .unwrap_or_default();
        for dl in sqlx::query("SELECT * FROM debug_logs WHERE run_id = ? ORDER BY case_index")
            .bind(&rid)
            .fetch_all(pool)
            .await
            .unwrap_or_default()
        {
            debug_logs.insert(row_i64(&dl, "case_index"), dl);
        }
        cross_checks = sqlx::query("SELECT * FROM cross_checks WHERE run_id = ? ORDER BY case_index")
            .bind(&rid)
            .fetch_all(pool)
            .await
            .unwrap_or_default();
    }

    let mut val_cells = std::collections::HashMap::new();
    for vc in sqlx::query("SELECT * FROM validation_cells WHERE lab_id = ?")
        .bind(&real_lab_id)
        .fetch_all(pool)
        .await
        .unwrap_or_default()
    {
        val_cells.insert(row_str(&vc, "state"), vc);
    }

    let findings = sqlx::query("SELECT * FROM findings WHERE location LIKE ? ORDER BY priority")
        .bind(format!("%{}%", desc))
        .fetch_all(pool)
        .await
        .unwrap_or_default();

    let mut md = format!("# Grading Test Report: {}\n\n", desc);
    md.push_str("## 1. Summary\n");
    md.push_str(&format!("- **Course:** `{}`\n", course_id));
    md.push_str(&format!("- **Chapter / Part:** `{}.{}`\n", chapter, part));
    md.push_str(&format!("- **Lab ID:** `{}`\n", export_id));
    if let Some(ref r) = run {
        let rid = row_str(r, "run_id");
        let ended = row_opt_str(r, "ended_at").unwrap_or_else(|| row_str(r, "started_at"));
        md.push_str(&format!("- **Run ID:** `{}`\n", rid));
        md.push_str(&format!("- **Execution Mode:** `{}`\n", row_str(r, "mode")));
        md.push_str(&format!("- **Overall Verdict:** `{}`\n", row_str(r, "lab_verdict")));
        md.push_str(&format!("- **Score:** `{} / {}`\n", row_i64(r, "score_passed"), row_i64(r, "score_total")));
        md.push_str(&format!("- **Executed At:** `{}`\n", ended));
    } else {
        md.push_str("- **Status:** No execution recorded yet.\n");
    }
    md.push('\n');

    md.push_str("## 2. Table of Cases\n| Case # | Name | Expect | Actual | Verdict | Duration |\n|---|---|---|---|---|---|\n");
    if !case_results.is_empty() {
        for cr in &case_results {
            md.push_str(&format!(
                "| {} | {} | `{}` | `{}` | **{}** | {}ms |\n",
                row_i64(cr, "case_index"),
                row_str(cr, "name"),
                row_str(cr, "expect"),
                row_str(cr, "actual"),
                row_str(cr, "verdict"),
                row_i64(cr, "duration_ms"),
            ));
        }
    } else {
        for case in &cases {
            md.push_str(&format!(
                "| {} | {} | `{}` | - | UNTESTED | - |\n",
                row_i64(case, "case_index"),
                row_str(case, "name"),
                row_str(case, "expect"),
            ));
        }
    }
    md.push('\n');

    md.push_str("## 3. Grader Validation Result (Three-State Matrix)\n| State | Result | Details |\n|---|---|---|\n");
    for st in ["unsolved", "solved", "near-miss"] {
        if let Some(cell) = val_cells.get(st) {
            let icon = if row_str(cell, "result") == "ok" { "PASS" } else { "VIOLATION" };
            md.push_str(&format!("| `{}` | **{}** | {} |\n", st, icon, row_str(cell, "reason")));
        } else {
            md.push_str(&format!("| `{}` | NOT RUN | State has not been tested yet. |\n", st));
        }
    }
    md.push('\n');

    md.push_str("## 4. Cross-Check Findings (Manual vs Tool)\n");
    if !cross_checks.is_empty() {
        let disagreements: Vec<_> = cross_checks.iter().filter(|x| !row_bool(x, "agree")).collect();
        if disagreements.is_empty() {
            md.push_str("All cases demonstrated 100% agreement between manual check and nusactl grade.\n");
        } else {
            md.push_str(&format!("**Warning:** {} case disagreement(s) between manual SSH check and nusactl!\n\n", disagreements.len()));
            for d in disagreements {
                md.push_str(&format!(
                    "- **Case {}**: Manual `{}` vs Tool `{}` — {}\n",
                    row_i64(d, "case_index"),
                    row_str(d, "manual_verdict"),
                    row_str(d, "tool_verdict"),
                    row_str(d, "note"),
                ));
            }
        }
    } else {
        md.push_str("No cross-check data available for this run.\n");
    }
    md.push('\n');

    md.push_str("## 5. Findings and Defects\n");
    if findings.is_empty() {
        md.push_str("No open findings recorded for this lab.\n");
    } else {
        for f in &findings {
            let tag = if row_bool(f, "confirmed") { "[CONFIRMED]" } else { "[UNCONFIRMED]" };
            md.push_str(&format!(
                "- **[{}]** {} **{}**\n  - Location: `{}`\n  - Evidence: {}\n  - Status: `{}`\n",
                row_str(f, "priority").to_uppercase(),
                tag,
                row_str(f, "title"),
                row_str(f, "location"),
                row_str(f, "evidence"),
                row_str(f, "status"),
            ));
        }
    }
    md.push('\n');

    let mut debug_export: Vec<Value> = Vec::new();
    for cr in &case_results {
        let c_idx = row_i64(cr, "case_index");
        let dbg = debug_logs.get(&c_idx);
        let hint = cases
            .iter()
            .find(|c| row_i64(c, "case_index") == c_idx)
            .map(|c| row_str(c, "hint"))
            .unwrap_or_default();
        debug_export.push(json!({
            "case": c_idx,
            "name": row_str(cr, "name"),
            "verdict": row_str(cr, "verdict"),
            "expect": row_str(cr, "expect"),
            "actual": row_str(cr, "actual"),
            "cmd_exit_code": row_i64(cr, "cmd_exit_code"),
            "log_cmd_output": dbg.map(|d| row_str(d, "log_cmd_output")).unwrap_or_default(),
            "log_cmd_status": dbg.map(|d| row_str(d, "log_cmd_status")).unwrap_or_default(),
            "diagnosis": dbg.map(|d| row_str(d, "diagnosis")).unwrap_or_default(),
            "likely_cause": dbg.map(|d| row_str(d, "likely_cause")).unwrap_or_default(),
            "suggested_fix": dbg.map(|d| row_str(d, "suggested_fix")).unwrap_or_default(),
            "hint": hint
        }));
    }
    md.push_str("## 6. Debug Log (JSON)\n```json\n");
    md.push_str(&serde_json::to_string_pretty(&debug_export).unwrap_or_else(|_| "[]".to_string()));
    md.push_str("\n```\n");
    md
}

pub async fn generate_audit_document_markdown(
    pool: &MySqlPool,
    course_slug: &str,
    language: &str,
) -> String {
    let is_id = language == "id";
    let title_doc = if is_id { "Dokumen Audit Pembaruan Course" } else { "Course Update Audit Document" };
    let mut doc = format!(
        "# {} ({})\nTanggal Audit: {}\n\n",
        title_doc,
        course_slug.to_uppercase(),
        Utc::now().format("%Y-%m-%d")
    );

    doc.push_str(&format!("## {}\n\n", if is_id { "1. Audit Per Modul" } else { "1. Module Audits" }));
    let modules = sqlx::query("SELECT * FROM modules ORDER BY number")
        .fetch_all(pool)
        .await
        .unwrap_or_default();

    for m in modules {
        let mid = row_str(&m, "id");
        let num = row_i64(&m, "number");
        let mtitle = row_str(&m, "title");
        doc.push_str(&format!("## Module {} — {}\n\n", num, mtitle));
        let ae = sqlx::query("SELECT * FROM audit_entries WHERE ref = ? AND (language = ? OR language = 'id') LIMIT 1")
            .bind(&mid)
            .bind(language)
            .fetch_optional(pool)
            .await
            .ok()
            .flatten();
        if let Some(ae) = ae {
            doc.push_str(&format!("**Status: {}**\n\n", row_str(&ae, "status_key")));
            doc.push_str(&format!("### {}\n{}\n\n", if is_id { "Tetap dipertahankan" } else { "Keep" }, row_str(&ae, "keep_text")));
            doc.push_str(&format!("### {}\n{}\n\n", if is_id { "Perlu diperbarui" } else { "Update" }, row_str(&ae, "update_text")));
        }
        doc.push_str("---\n\n");
    }

    doc.push_str("## 2. Version Manifest (Single Source of Truth)\n\n| Component | Course baseline | Latest verified stable | Decision |\n|---|---|---|---|\n");
    for mr in sqlx::query("SELECT * FROM manifest_rows ORDER BY component")
        .fetch_all(pool)
        .await
        .unwrap_or_default()
    {
        doc.push_str(&format!(
            "| {} | {} | {} ({}) | {} |\n",
            row_str(&mr, "component"),
            row_str(&mr, "course_baseline"),
            row_str(&mr, "verified_stable"),
            row_str(&mr, "check_date"),
            row_str(&mr, "decision"),
        ));
    }
    doc.push('\n');
    doc
}

pub async fn generate_junit_xml(pool: &MySqlPool, lab_id: &str) -> String {
    let lab = sqlx::query("SELECT * FROM labs WHERE id = ? OR export_id = ?")
        .bind(lab_id)
        .bind(lab_id)
        .fetch_optional(pool)
        .await
        .ok()
        .flatten();
    let lab_name = lab.as_ref().map(|r| row_str(r, "description")).unwrap_or_else(|| "Lab".to_string());
    let real_id = lab.as_ref().map(|r| row_str(r, "id")).unwrap_or_else(|| lab_id.to_string());

    let run = sqlx::query("SELECT * FROM runs WHERE lab_id = ? ORDER BY started_at DESC LIMIT 1")
        .bind(&real_id)
        .fetch_optional(pool)
        .await
        .ok()
        .flatten();

    let case_results = if let Some(ref r) = run {
        sqlx::query("SELECT * FROM case_results WHERE run_id = ? ORDER BY case_index")
            .bind(row_str(r, "run_id"))
            .fetch_all(pool)
            .await
            .unwrap_or_default()
    } else {
        Vec::new()
    };

    let failures = case_results.iter().filter(|cr| row_str(cr, "verdict") == "FAIL").count();
    let errors = case_results.iter().filter(|cr| row_str(cr, "verdict") == "ERROR").count();
    let skipped = case_results.iter().filter(|cr| row_str(cr, "verdict") == "SKIP").count();

    let mut xml = String::from("<?xml version=\"1.0\" encoding=\"utf-8\"?>\n");
    xml.push_str(&format!(
        "<testsuite name=\"{}\" tests=\"{}\" failures=\"{}\" errors=\"{}\" skipped=\"{}\">\n",
        xml_escape(&lab_name),
        case_results.len(),
        failures,
        errors,
        skipped
    ));
    for cr in &case_results {
        let idx = row_i64(cr, "case_index");
        let name = row_str(cr, "name");
        let verdict = row_str(cr, "verdict");
        let dur = (row_i64(cr, "duration_ms") as f64) / 1000.0;
        xml.push_str(&format!(
            "  <testcase name=\"case_{}_{}\" time=\"{:.3}\"",
            idx,
            xml_escape(&name),
            dur
        ));
        if verdict == "FAIL" {
            xml.push_str(&format!(
                ">\n    <failure message=\"Expected '{}', got '{}'\">Stdout: {}</failure>\n  </testcase>\n",
                xml_escape(&row_str(cr, "expect")),
                xml_escape(&row_str(cr, "actual")),
                xml_escape(&row_str(cr, "stdout"))
            ));
        } else if verdict == "ERROR" {
            xml.push_str(&format!(
                ">\n    <error message=\"Grader check broke with exit code {}\">Stderr: {}</error>\n  </testcase>\n",
                row_i64(cr, "cmd_exit_code"),
                xml_escape(&row_str(cr, "stderr"))
            ));
        } else if verdict == "SKIP" {
            xml.push_str(">\n    <skipped/>\n  </testcase>\n");
        } else {
            xml.push_str("/>\n");
        }
    }
    xml.push_str("</testsuite>\n");
    xml
}
