use regex::Regex;
use serde_json::{json, Value};
use ssh2::Session;
use std::collections::HashMap;
use std::io::{Read, Write};
use std::net::TcpStream;
use std::path::Path;
use std::time::{Duration, Instant};

use crate::models::TargetRecord;

pub fn redact_text(text: &str) -> String {
    if text.is_empty() {
        return String::new();
    }
    let mut s = text.to_string();
    let patterns = [
        (r"-u\s+([a-zA-Z0-9_.-]+):([^\s'\x22|]+)", "-u $1:[redacted]"),
        (r"password=([^\s'\x22|]+)", "password=[redacted]"),
        (r"--password[=\s]+([^\s'\x22|]+)", "--password=[redacted]"),
        (r"token=([^\s'\x22|]+)", "token=[redacted]"),
        (r"Bearer\s+([a-zA-Z0-9._\-]+)", "Bearer [redacted]"),
    ];
    for (pat, rep) in patterns {
        if let Ok(re) = Regex::new(pat) {
            s = re.replace_all(&s, rep).to_string();
        }
    }
    if let Ok(re) = Regex::new(r"-----BEGIN (?:RSA|OPENSSH) PRIVATE KEY-----[\s\S]+?-----END (?:RSA|OPENSSH) PRIVATE KEY-----") {
        s = re.replace_all(&s, "[redacted private key]").to_string();
    }
    s
}

pub fn truncate_output(text: &str, max_bytes: usize) -> (String, bool) {
    let bytes = text.as_bytes();
    if bytes.len() <= max_bytes {
        return (text.to_string(), false);
    }
    let mut end = max_bytes;
    while !text.is_char_boundary(end) && end > 0 {
        end -= 1;
    }
    (format!("{}\n[truncated]", &text[..end]), true)
}

pub fn compute_verdict(exit_code: i32, stdout: &str, _stderr: &str, expect: &str) -> String {
    if exit_code == 127 || exit_code == 255 {
        return "ERROR".to_string();
    }
    let clean_out = stdout.trim();
    let clean_exp = expect.trim();
    if clean_exp.is_empty() {
        return if exit_code == 0 { "PASS".to_string() } else { "FAIL".to_string() };
    }
    if clean_out == clean_exp || clean_out.contains(clean_exp) {
        "PASS".to_string()
    } else {
        "FAIL".to_string()
    }
}

fn strip_ansi(input: &str) -> String {
    let re = Regex::new(r"\x1b\[[0-9;]*[A-Za-z]").unwrap();
    re.replace_all(input, "").replace("\r\n", "\n")
}

fn connect_ssh_session(
    host: &str,
    port: i64,
    user: &str,
    password: Option<&str>,
    auth_ref: Option<&str>,
    timeout_sec: u64,
) -> Result<Session, String> {
    let addr = format!("{}:{}", host.trim(), if port > 0 { port } else { 22 });
    let tcp = TcpStream::connect_timeout(
        &addr.parse().map_err(|_| {
            // Fall back to blocking resolve if hostname rather than IP
            "".to_string()
        }).unwrap_or_else(|_| {
            use std::net::ToSocketAddrs;
            addr.to_socket_addrs().ok().and_then(|mut it| it.next()).unwrap_or_else(|| "127.0.0.1:22".parse().unwrap())
        }),
        Duration::from_secs(timeout_sec.min(10)),
    )
    .or_else(|_| TcpStream::connect(&addr))
    .map_err(|e| format!("TCP connect failed: {}", e))?;

    let _ = tcp.set_read_timeout(Some(Duration::from_secs(timeout_sec)));
    let _ = tcp.set_write_timeout(Some(Duration::from_secs(timeout_sec)));

    let mut sess = Session::new().map_err(|e| format!("SSH session init failed: {}", e))?;
    sess.set_tcp_stream(tcp);
    sess.set_timeout((timeout_sec * 1000) as u32);
    sess.handshake().map_err(|e| format!("SSH handshake failed: {}", e))?;

    let mut authed = false;
    if let Some(key_path) = auth_ref {
        if !key_path.trim().is_empty() && Path::new(key_path).exists() {
            if sess.userauth_pubkey_file(user, None, Path::new(key_path), None).is_ok() {
                authed = sess.authenticated();
            }
        }
    }
    if !authed {
        if let Some(pwd) = password {
            if !pwd.is_empty() {
                sess.userauth_password(user, pwd)
                    .map_err(|e| format!("SSH password auth failed: {}", e))?;
                authed = sess.authenticated();
            }
        }
    }
    if !authed {
        let _ = sess.userauth_agent(user);
        authed = sess.authenticated();
    }
    if !authed {
        return Err("SSH authentication failed".to_string());
    }
    Ok(sess)
}

pub fn test_target_connection(
    host: &str,
    port: i64,
    user: &str,
    password: Option<&str>,
    auth_ref: Option<&str>,
) -> Value {
    match connect_ssh_session(host, port, user, password, auth_ref, 8) {
        Ok(sess) => {
            let mut ch = match sess.channel_session() {
                Ok(c) => c,
                Err(e) => return json!({"status": "error", "message": format!("Channel error: {}", e)}),
            };
            if let Err(e) = ch.exec("echo SUCCESS; uname -a") {
                return json!({"status": "error", "message": format!("Exec error: {}", e)});
            }
            let mut out = String::new();
            let _ = ch.read_to_string(&mut out);
            let _ = ch.wait_close();
            json!({
                "status": "ok",
                "message": format!("Connected successfully! Host info: {}", out.trim())
            })
        }
        Err(e) => json!({"status": "error", "message": format!("Connection failed: {}", e)}),
    }
}

pub fn test_nusactl_login(
    host: &str,
    port: i64,
    user: &str,
    password: Option<&str>,
    auth_ref: Option<&str>,
    nusactl_username: &str,
    nusactl_password: &str,
) -> Value {
    if host.trim().is_empty() || user.trim().is_empty() {
        return json!({"status": "error", "message": "SSH host and username are required.", "output": ""});
    }
    if nusactl_username.trim().is_empty() {
        return json!({"status": "error", "message": "nusactl username is required.", "output": ""});
    }

    let sess = match connect_ssh_session(host, port, user, password, auth_ref, 12) {
        Ok(s) => s,
        Err(e) => return json!({"status": "error", "message": format!("nusactl login test failed: {}", e), "output": ""}),
    };

    let mut ch = match sess.channel_session() {
        Ok(c) => c,
        Err(e) => return json!({"status": "error", "message": format!("SSH channel error: {}", e), "output": ""}),
    };
    if let Err(e) = ch.request_pty("xterm", None, Some((120, 40, 0, 0))) {
        return json!({"status": "error", "message": format!("PTY request error: {}", e), "output": ""});
    }

    let u_esc = nusactl_username.replace('\'', "'\\''");
    let p_esc = nusactl_password.replace('\'', "'\\''");
    let cmd = format!(
        "export NUSA_USERNAME='{}'; export NUSA_PASSWORD='{}'; export NUSACTL_USER='{}'; export NUSACTL_PASS='{}'; if ! command -v nusactl >/dev/null 2>&1; then echo 'ERROR: nusactl binary not found in PATH'; exit 127; fi; nusactl login",
        u_esc, p_esc, u_esc, p_esc
    );
    if let Err(e) = ch.exec(&cmd) {
        return json!({"status": "error", "message": format!("Exec error: {}", e), "output": ""});
    }

    sess.set_blocking(false);
    let mut buf = String::new();
    let mut sent_user = false;
    let mut sent_pass = false;
    let start = Instant::now();
    let mut tmp = [0u8; 4096];

    while start.elapsed() < Duration::from_secs(18) {
        match ch.read(&mut tmp) {
            Ok(0) => {
                if ch.eof() {
                    break;
                }
                std::thread::sleep(Duration::from_millis(50));
            }
            Ok(n) => {
                let chunk = String::from_utf8_lossy(&tmp[..n]);
                buf.push_str(&chunk);
                let clean = strip_ansi(&buf).to_lowercase();
                if !sent_user && clean.contains("username:") {
                    let _ = ch.write_all(format!("{}\n", nusactl_username).as_bytes());
                    let _ = ch.flush();
                    sent_user = true;
                }
                if !sent_pass && clean.contains("password:") {
                    let _ = ch.write_all(format!("{}\n", nusactl_password).as_bytes());
                    let _ = ch.flush();
                    sent_pass = true;
                }
            }
            Err(ref e) if e.kind() == std::io::ErrorKind::WouldBlock => {
                if ch.eof() {
                    break;
                }
                std::thread::sleep(Duration::from_millis(50));
            }
            Err(_) => break,
        }
    }

    sess.set_blocking(true);
    let _ = ch.wait_close();
    let exit_code = ch.exit_status().unwrap_or(1);

    let clean_out = strip_ansi(&buf).trim().to_string();
    let ssh_header = format!("[SSH] Connected to {}@{}:{}", user, host, if port > 0 { port } else { 22 });
    let mut combined = if clean_out.is_empty() {
        ssh_header
    } else {
        format!("{}\n{}", ssh_header, clean_out)
    };
    combined = redact_text(&combined);
    if !nusactl_password.is_empty() {
        combined = combined.replace(nusactl_password, "[REDACTED]");
    }
    if let Some(sp) = password {
        if !sp.is_empty() {
            combined = combined.replace(sp, "[REDACTED]");
        }
    }

    let lower = combined.to_lowercase();
    let error_markers = [
        "invalid", "unauthorized", "failed", "gagal", "error:", "not found",
        "wrong", "incorrect", "salah", "denied", "rejected", "bad credentials",
    ];
    let has_error = error_markers.iter().any(|m| lower.contains(m));

    if exit_code == 0 && !has_error {
        json!({
            "status": "ok",
            "exit_code": exit_code,
            "message": format!("nusactl login succeeded for '{}' via {}@{}.", nusactl_username, user, host),
            "output": combined
        })
    } else {
        json!({
            "status": "error",
            "exit_code": exit_code,
            "message": format!("nusactl login failed (exit {}).", exit_code),
            "output": combined
        })
    }
}

pub fn execute_remote_ssh(
    target: &TargetRecord,
    cmd: &str,
    env_vars: &HashMap<String, String>,
    timeout_sec: u64,
) -> (i32, String, String) {
    let mut combined_vars = env_vars.clone();
    if !target.nusactl_username.is_empty() {
        combined_vars.insert("NUSA_USERNAME".to_string(), target.nusactl_username.clone());
        combined_vars.insert("NUSACTL_USER".to_string(), target.nusactl_username.clone());
    }
    if !target.nusactl_password.is_empty() {
        combined_vars.insert("NUSA_PASSWORD".to_string(), target.nusactl_password.clone());
        combined_vars.insert("NUSACTL_PASS".to_string(), target.nusactl_password.clone());
    }

    if cmd.contains("nusactl login") {
        let n_user = combined_vars
            .get("NUSA_USERNAME")
            .cloned()
            .unwrap_or_else(|| target.nusactl_username.clone());
        let n_pass = combined_vars
            .get("NUSA_PASSWORD")
            .cloned()
            .unwrap_or_else(|| target.nusactl_password.clone());
        if !n_user.is_empty() {
            let res = test_nusactl_login(
                &target.host,
                target.port,
                &target.user,
                if target.password.is_empty() { None } else { Some(&target.password) },
                if target.auth_ref.is_empty() { None } else { Some(&target.auth_ref) },
                &n_user,
                &n_pass,
            );
            let ok = res["status"] == "ok";
            let code = if ok { 0 } else { res["exit_code"].as_i64().unwrap_or(1) as i32 };
            let out = res["output"].as_str().unwrap_or("").to_string();
            let err = if ok { String::new() } else { res["message"].as_str().unwrap_or("").to_string() };
            return (code, out, err);
        }
    }

    let mut env_prefix = String::new();
    for (k, v) in &combined_vars {
        let clean_k = k.trim_start_matches('$');
        let mut clean_v = v.clone();
        if clean_v.starts_with("echo ") && clean_v.contains('/') {
            clean_v = clean_v[5..].trim().trim_matches('"').trim_matches('\'').to_string();
        }
        let esc = clean_v.replace('\'', "'\\''");
        env_prefix.push_str(&format!("export {}='{}'; ", clean_k, esc));
    }

    let full_cmd = if !target.password.is_empty() && !target.user.is_empty() && target.user != "root" {
        let sudo_esc = target.password.replace('\'', "'\\''");
        env_prefix.push_str(&format!(
            "export __DASHBOARD_SUDO_PASS='{}'; __ap=$(mktemp); printf '#!/bin/sh\\nprintf \"%%s\\\\n\" \"$__DASHBOARD_SUDO_PASS\"\\n' > \"$__ap\"; chmod 700 \"$__ap\"; export SUDO_ASKPASS=\"$__ap\"; trap 'rm -f \"$__ap\"' EXIT; sudo() {{ if [ \"$1\" = \"-n\" ]; then command sudo \"$@\"; else command sudo -A \"$@\"; fi; }}; export -f sudo; ",
            sudo_esc
        ));
        let inner = format!("{}{}", env_prefix, cmd).replace('\'', "'\\''");
        format!("bash -c '{}'", inner)
    } else {
        format!("{}{}", env_prefix, cmd)
    };

    let sess = match connect_ssh_session(
        &target.host,
        target.port,
        &target.user,
        if target.password.is_empty() { None } else { Some(&target.password) },
        if target.auth_ref.is_empty() { None } else { Some(&target.auth_ref) },
        timeout_sec,
    ) {
        Ok(s) => s,
        Err(e) => return (255, String::new(), format!("SSH connection failed: {}", e)),
    };

    let mut ch = match sess.channel_session() {
        Ok(c) => c,
        Err(e) => return (255, String::new(), format!("SSH channel failed: {}", e)),
    };
    if let Err(e) = ch.exec(&full_cmd) {
        return (255, String::new(), format!("SSH exec failed: {}", e));
    }

    let mut out = String::new();
    let mut err = String::new();
    let _ = ch.read_to_string(&mut out);
    let _ = ch.stderr().read_to_string(&mut err);
    let _ = ch.wait_close();
    let code = ch.exit_status().unwrap_or(1);
    (code, out, err)
}
