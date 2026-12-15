use regex::Regex;
use serde_json::{json, Value};
use std::collections::HashSet;

fn known_cmds() -> HashSet<&'static str> {
    [
        "echo", "printf", "sudo", "docker", "kubectl", "systemctl", "curl", "ssh", "grep",
        "cat", "jq", "awk", "sed", "test", "[", "[[", "git", "bash", "sh", "find",
        "ls", "stat", "ip", "ss", "ping", "ps", "env", "export", "getent", "id", "chage",
        "head", "tail", "cut", "tr", "wc", "which", "command", "source", ".", "if", "for",
        "while", "case", "return", "exit", "true", "false", "python", "python3",
    ]
    .into_iter()
    .collect()
}

pub fn levenshtein_distance(s1: &str, s2: &str) -> usize {
    let a: Vec<char> = s1.chars().collect();
    let b: Vec<char> = s2.chars().collect();
    let mut prev: Vec<usize> = (0..=b.len()).collect();
    for (i, &ca) in a.iter().enumerate() {
        let mut curr = vec![i + 1];
        for (j, &cb) in b.iter().enumerate() {
            let cost = if ca == cb { 0 } else { 1 };
            let val = (prev[j + 1] + 1).min(curr[j] + 1).min(prev[j] + cost);
            curr.push(val);
        }
        prev = curr;
    }
    prev[b.len()]
}

pub fn lint_lab(lab: &Value) -> Vec<Value> {
    let mut issues = Vec::new();
    let cases = lab.get("grade").and_then(|v| v.as_array()).cloned().unwrap_or_default();
    let known = known_cmds();

    for (idx, case) in cases.iter().enumerate() {
        let c_idx = case.get("case_index").and_then(|v| v.as_i64()).unwrap_or((idx + 1) as i64);
        let name = case.get("name").and_then(|v| v.as_str()).unwrap_or("");
        let cmd = case.get("cmd").and_then(|v| v.as_str()).unwrap_or("");
        let expect = case
            .get("expect")
            .map(|v| v.as_str().map(|s| s.to_string()).unwrap_or_else(|| v.to_string()))
            .unwrap_or_default();
        let hint = case.get("hint").and_then(|v| v.as_str()).unwrap_or("");
        let log_cmd = case.get("log_cmd").and_then(|v| v.as_str()).unwrap_or("");
        let lab_desc = lab.get("description").and_then(|v| v.as_str()).unwrap_or("Lab");

        // GL01: log_cmd checks
        let clean_log = log_cmd.trim();
        if !clean_log.is_empty() {
            let first = clean_log.split_whitespace().next().unwrap_or("");
            let first_clean: String = first
                .chars()
                .filter(|c| c.is_ascii_alphanumeric() || *c == '_' || *c == '-')
                .collect();
            if (clean_log.starts_with("Label: $(") || clean_log.starts_with("Status"))
                && !clean_log.starts_with("echo")
                && !clean_log.starts_with("printf")
            {
                issues.push(json!({
                    "rule_id": "GL01",
                    "severity": "block",
                    "message": format!("Case {}: log_cmd starts with '{}' without echo/printf", c_idx, first),
                    "suggestion": "Prefix debug output command with echo or printf.",
                    "suspect": true,
                    "entity_id": case.get("id").and_then(|v| v.as_str()).unwrap_or(""),
                    "lab_desc": lab_desc
                }));
            } else if !first_clean.is_empty() {
                let d = levenshtein_distance(&first_clean, "echo");
                if d == 1 && first_clean != "echo" {
                    issues.push(json!({
                        "rule_id": "GL01",
                        "severity": "block",
                        "message": format!("Case {}: log_cmd begins with typo '{}' (1 distance from echo)", c_idx, first_clean),
                        "suggestion": "Replace with 'echo'.",
                        "suspect": true,
                        "entity_id": case.get("id").and_then(|v| v.as_str()).unwrap_or(""),
                        "lab_desc": lab_desc
                    }));
                } else if !known.contains(first_clean.as_str()) && !first_clean.starts_with("./") {
                    issues.push(json!({
                        "rule_id": "GL01",
                        "severity": "block",
                        "message": format!("Case {}: log_cmd first word '{}' is not a known command", c_idx, first_clean),
                        "suggestion": "Ensure log_cmd starts with a valid shell command like 'echo'.",
                        "suspect": true,
                        "entity_id": case.get("id").and_then(|v| v.as_str()).unwrap_or(""),
                        "lab_desc": lab_desc
                    }));
                }
            }
        }

        // GL04: Case naming
        if !name.is_empty() {
            let re_ase = Regex::new(r"(?i)^\s*ase\s+\d+").unwrap();
            let re_case = Regex::new(r"(?i)^case\s+\d+").unwrap();
            if re_ase.is_match(name) {
                issues.push(json!({
                    "rule_id": "GL04",
                    "severity": "warn",
                    "message": format!("Case {}: malformed prefix '{}' (starts with 'ase ')", c_idx, name),
                    "suggestion": "Rename to 'case <n> - <description>'.",
                    "suspect": true
                }));
            } else if !re_case.is_match(name) {
                issues.push(json!({
                    "rule_id": "GL04",
                    "severity": "warn",
                    "message": format!("Case {}: does not follow 'case <n> - ...' format: '{}'", c_idx, name),
                    "suggestion": "Format name as 'case <n> - <description>'.",
                    "suspect": true
                }));
            }
        }

        // GL07: Timeout guards
        let re_curl = Regex::new(r"\bcurl\b.*(--max-time|-m)\s+\d+").unwrap();
        if cmd.contains("curl") && !re_curl.is_match(cmd) {
            issues.push(json!({
                "rule_id": "GL07",
                "severity": "warn",
                "message": format!("Case {}: curl used without --max-time or -m", c_idx),
                "suggestion": "Add '--max-time 10' to curl.",
                "suspect": true
            }));
        }
        let re_ping = Regex::new(r"ping\s+.*-c\s*\d+").unwrap();
        if cmd.contains("ping") && !re_ping.is_match(cmd) {
            issues.push(json!({
                "rule_id": "GL07",
                "severity": "warn",
                "message": format!("Case {}: ping used without '-c' count argument", c_idx),
                "suggestion": "Add '-c 1' or '-c 3' to ping.",
                "suspect": true
            }));
        }

        // GL08: Mutating verbs in check cmd
        let mutating_pats = [
            r"\bkubectl\s+(run|create|apply|delete|patch|label|taint|scale)\b",
            r"\bdocker\s+(run|rm|stop|start|pull|build)\b",
            r"\bsystemctl\s+(start|stop|restart|enable|disable)\b",
            r"\bhelm\s+(install|uninstall|upgrade)\b",
            r"\bport-forward\b",
        ];
        for pat in mutating_pats {
            if let Ok(re) = Regex::new(pat) {
                if re.is_match(cmd) {
                    issues.push(json!({
                        "rule_id": "GL08",
                        "severity": "block",
                        "message": format!("Case {}: mutating command detected in grader check ('{}')", c_idx, pat),
                        "suggestion": "Use read-only state verification commands in grader checks.",
                        "suspect": true
                    }));
                    break;
                }
            }
        }

        // GL09: Empty expect or missing log_cmd
        if log_cmd.trim().is_empty() && !hint.trim().is_empty() && expect.is_empty() {
            issues.push(json!({
                "rule_id": "GL09",
                "severity": "info",
                "message": format!("Case {}: missing expect/log_cmd", c_idx),
                "suggestion": "Provide expect value and log_cmd.",
                "suspect": false
            }));
        }
    }

    issues
}

pub fn lint_content_markdown(text: &str, language: &str, _is_approved: bool) -> Vec<Value> {
    let mut issues = Vec::new();
    let lower = text.to_lowercase();
    let avoid_id = [
        ("dalam era digital saat ini", "Mulai langsung dengan topik konkrit."),
        ("selamat datang di", "Gunakan register teknis langsung."),
        ("mari kita pelajari", "Gunakan kalimat perintah langsung."),
        ("sangat penting", "Jelaskan dampaknya secara langsung."),
        ("holistik", "Hindari kata marketing."),
        ("seamless", "Hindari kata marketing."),
    ];
    let avoid_en = [
        ("in today's fast-paced digital world", "Start directly with the concrete topic."),
        ("welcome to", "Use neutral technical register."),
        ("let's dive in", "Use imperative instructions."),
        ("leverage", "Use 'use'."),
        ("utilize", "Use 'use'."),
        ("robust", "State specific technical attributes."),
        ("seamless", "Avoid marketing words."),
    ];

    let list: &[(&str, &str)] = if language == "en" { &avoid_en } else { &avoid_id };
    for (phrase, sug) in list {
        if lower.contains(phrase) {
            issues.push(json!({
                "rule_id": "CL01",
                "severity": "warn",
                "message": format!("Filler/marketing phrase detected: '{}'", phrase),
                "suggestion": sug
            }));
        }
    }
    issues
}

pub fn check_content_parity(id_md: &str, en_md: &str) -> Vec<Value> {
    let mut issues = Vec::new();
    let id_headings = id_md.lines().filter(|l| l.trim_start().starts_with('#')).count();
    let en_headings = en_md.lines().filter(|l| l.trim_start().starts_with('#')).count();
    if id_headings != en_headings {
        issues.push(json!({
            "rule_id": "PAR01",
            "severity": "warn",
            "message": format!("Heading count mismatch: ID has {}, EN has {}", id_headings, en_headings)
        }));
    }
    let id_blocks = id_md.matches("```").count() / 2;
    let en_blocks = en_md.matches("```").count() / 2;
    if id_blocks != en_blocks {
        issues.push(json!({
            "rule_id": "PAR02",
            "severity": "warn",
            "message": format!("Code block count mismatch: ID has {}, EN has {}", id_blocks, en_blocks)
        }));
    }
    issues
}

pub fn search_impact(token: &str, labs: &[Value], content_versions: &[Value]) -> Vec<Value> {
    let mut matches = Vec::new();
    let t_low = token.trim().to_lowercase();
    if t_low.is_empty() {
        return matches;
    }

    for l in labs {
        let lid = l.get("id").and_then(|v| v.as_str()).unwrap_or("");
        let ldesc = l.get("description").and_then(|v| v.as_str()).unwrap_or("");
        let lmd = l.get("lab_md").and_then(|v| v.as_str()).unwrap_or("");
        if lmd.to_lowercase().contains(&t_low) || ldesc.to_lowercase().contains(&t_low) {
            matches.push(json!({
                "entity_type": "lab",
                "entity_id": lid,
                "location": ldesc,
                "snippet": format!("Found '{}' in Lab MD / description", token)
            }));
        }
        if let Some(cases) = l.get("grade").and_then(|v| v.as_array()) {
            for c in cases {
                let cmd = c.get("cmd").and_then(|v| v.as_str()).unwrap_or("");
                let cname = c.get("name").and_then(|v| v.as_str()).unwrap_or("");
                if cmd.to_lowercase().contains(&t_low) {
                    matches.push(json!({
                        "entity_type": "grade_case",
                        "entity_id": c.get("id").and_then(|v| v.as_str()).unwrap_or(""),
                        "location": format!("{} -> {}", ldesc, cname),
                        "snippet": cmd
                    }));
                }
            }
        }
    }

    for cv in content_versions {
        let body = cv.get("body_markdown").and_then(|v| v.as_str()).unwrap_or("");
        if body.to_lowercase().contains(&t_low) {
            matches.push(json!({
                "entity_type": "content_version",
                "entity_id": cv.get("id").and_then(|v| v.as_str()).unwrap_or(""),
                "location": format!("Content {} ({})", cv.get("content_id").and_then(|v| v.as_str()).unwrap_or(""), cv.get("language").and_then(|v| v.as_str()).unwrap_or("id")),
                "snippet": format!("Matched '{}' in markdown content", token)
            }));
        }
    }

    matches
}
