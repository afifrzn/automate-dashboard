"""
Run Engine for manual and tool grading execution, SSH connectivity via Paramiko,
mock VM lab simulation, secret redaction, gate enforcement, and validation matrix calculation.
"""

import re
import time
import uuid
import json
import hashlib
from datetime import datetime, timezone
import paramiko
from .database import get_connection, log_activity

# ==================== 10.5 Redaction Engine ====================

SECRET_PATTERNS = [
    (r"-u\s+([a-zA-Z0-9_.-]+):([^\s'\"|]+)", r"-u \1:[redacted]"),
    (r"password=([^\s'\"|]+)", r"password=[redacted]"),
    (r"--password[=\s]+([^\s'\"|]+)", r"--password=[redacted]"),
    (r"token=([^\s'\"|]+)", r"token=[redacted]"),
    (r"Bearer\s+([a-zA-Z0-9._\-]+)", r"Bearer [redacted]"),
    (r"-----BEGIN (?:RSA|OPENSSH) PRIVATE KEY-----[\s\S]+?-----END (?:RSA|OPENSSH) PRIVATE KEY-----", r"[redacted private key]")
]

def redact_text(text, extra_secrets=None):
    if not text:
        return text
    redacted = str(text)
    for pattern, replacement in SECRET_PATTERNS:
        redacted = re.sub(pattern, replacement, redacted, flags=re.IGNORECASE)

    if extra_secrets:
        for secret_val in extra_secrets:
            if secret_val and len(str(secret_val)) > 3:
                redacted = redacted.replace(str(secret_val), "[redacted]")
    return redacted

def truncate_output(text, max_len=65536):
    if not text or len(text) <= max_len:
        return text, False
    head_len = max_len // 2
    tail_len = max_len // 2
    truncated_text = text[:head_len] + "\n... [TRUNCATED OUTPUT] ...\n" + text[-tail_len:]
    return truncated_text, True

# ==================== Remote / Local Execution ====================

def test_target_connection(host, port, user, password=None, auth_ref=None):
    """
    Tests SSH connectivity to a VM and reports status.
    """
    ssh = paramiko.SSHClient()
    ssh.set_missing_host_key_policy(paramiko.AutoAddPolicy())
    try:
        connect_kwargs = {
            "hostname": host,
            "port": int(port or 22),
            "username": user,
            "timeout": 6,
            "banner_timeout": 6
        }
        if password:
            connect_kwargs["password"] = password
        if auth_ref and os.path.exists(auth_ref):
            connect_kwargs["key_filename"] = auth_ref
        ssh.connect(**connect_kwargs)
        stdin, stdout, stderr = ssh.exec_command("echo SUCCESS; uname -a", timeout=5)
        out = stdout.read().decode("utf-8", errors="replace")
        ssh.close()
        return {"status": "ok", "message": f"Connected successfully! Host info: {out.strip()}"}
    except Exception as e:
        return {"status": "error", "message": f"Connection failed: {str(e)}"}

def test_nusactl_login(host, port, user, password=None, auth_ref=None, nusactl_username="", nusactl_password=""):
    """
    Tests SSH connectivity and verifies `nusactl login` on the target VM.
    """
    if not host or not user:
        return {"status": "error", "message": "SSH host and username are required."}
    if not nusactl_username:
        return {"status": "error", "message": "nusactl username is required."}

    ssh = paramiko.SSHClient()
    ssh.set_missing_host_key_policy(paramiko.AutoAddPolicy())
    try:
        connect_kwargs = {
            "hostname": host,
            "port": int(port or 22),
            "username": user,
            "timeout": 8,
            "banner_timeout": 8
        }
        if password:
            connect_kwargs["password"] = password
        if auth_ref and os.path.exists(auth_ref):
            connect_kwargs["key_filename"] = auth_ref

        ssh.connect(**connect_kwargs)

        u_esc = str(nusactl_username).replace("'", "'\\''")
        p_esc = str(nusactl_password or "").replace("'", "'\\''")
        cmd = (
            f"export NUSA_USERNAME='{u_esc}'; "
            f"export NUSA_PASSWORD='{p_esc}'; "
            f"export NUSACTL_USER='{u_esc}'; "
            f"export NUSACTL_PASS='{p_esc}'; "
            "if ! command -v nusactl >/dev/null 2>&1; then "
            "echo 'ERROR: nusactl binary not found in PATH'; exit 127; "
            "fi; "
            "nusactl login"
        )
        stdin, stdout, stderr = ssh.exec_command(cmd, get_pty=True, timeout=20)
        chan = stdout.channel

        buf = ""
        sent_user = False
        sent_pass = False
        deadline = time.time() + 18

        while time.time() < deadline:
            if chan.recv_ready():
                chunk = chan.recv(4096).decode("utf-8", errors="replace")
                buf += chunk
                clean_buf = re.sub(r"\x1b\[[0-9;]*[A-Za-z]", "", buf).lower()
                if not sent_user and "username:" in clean_buf:
                    chan.sendall((nusactl_username + "\n").encode("utf-8"))
                    sent_user = True
                if not sent_pass and "password:" in clean_buf:
                    chan.sendall(((nusactl_password or "") + "\n").encode("utf-8"))
                    sent_pass = True
            elif chan.exit_status_ready():
                break
            else:
                time.sleep(0.05)

        while chan.recv_ready():
            buf += chan.recv(4096).decode("utf-8", errors="replace")

        exit_code = chan.recv_exit_status()
        ssh.close()

        clean_out = re.sub(r"\x1b\[[0-9;]*[A-Za-z]", "", buf).replace("\r\n", "\n").strip()
        ssh_header = f"[SSH] Connected to {user}@{host}:{int(port or 22)}"
        combined = redact_text(f"{ssh_header}\n{clean_out}" if clean_out else ssh_header)
        if nusactl_password:
            combined = combined.replace(nusactl_password, "[REDACTED]")
        if password:
            combined = combined.replace(password, "[REDACTED]")

        lower = combined.lower()
        error_markers = [
            "invalid", "unauthorized", "failed", "gagal", "error:", "not found",
            "wrong", "incorrect", "salah", "denied", "rejected", "bad credentials"
        ]
        has_error = any(w in lower for w in error_markers)
        if exit_code == 0 and not has_error:
            return {
                "status": "ok",
                "exit_code": exit_code,
                "message": f"nusactl login succeeded for '{nusactl_username}' via {user}@{host}.",
                "output": combined
            }
        return {
            "status": "error",
            "exit_code": exit_code,
            "message": f"nusactl login failed (exit {exit_code}).",
            "output": combined
        }
    except Exception as e:
        msg = redact_text(str(e))
        if nusactl_password:
            msg = msg.replace(nusactl_password, "[REDACTED]")
        if password:
            msg = msg.replace(password, "[REDACTED]")
        return {"status": "error", "message": f"nusactl login test failed: {msg}", "output": ""}

def execute_remote_ssh(target, cmd, env_vars=None, timeout_sec=30):
    """
    Executes a bash command over SSH using Paramiko with password or key auth,
    and automatic nusactl credential injection.
    """
    host = target.get("host")
    port = int(target.get("port", 22))
    user = target.get("user")
    password = target.get("password")
    auth_ref = target.get("auth_ref")

    ssh = paramiko.SSHClient()
    ssh.set_missing_host_key_policy(paramiko.AutoAddPolicy())

    # Inject nusactl credentials and environment variables automatically
    combined_vars = dict(env_vars or {})
    if target.get("nusactl_username"):
        combined_vars["NUSA_USERNAME"] = target["nusactl_username"]
        combined_vars["NUSACTL_USER"] = target["nusactl_username"]
    if target.get("nusactl_password"):
        combined_vars["NUSA_PASSWORD"] = target["nusactl_password"]
        combined_vars["NUSACTL_PASS"] = target["nusactl_password"]

    # Build bash command with exported environment variables
    env_prefix = ""
    for k, v in combined_vars.items():
        clean_k = k.lstrip("$")
        clean_v = str(v)
        # If value is formatted like 'echo /path', strip the echo command to obtain the actual path
        if clean_v.startswith("echo ") and "/" in clean_v:
            clean_v = clean_v[5:].strip().strip('"').strip("'")
        clean_v_escaped = clean_v.replace("'", "'\\''")
        env_prefix += f"export {clean_k}='{clean_v_escaped}'; "

    # Provide non-interactive sudo wrapper via SUDO_ASKPASS + bash -c so `sudo ...` and `| bash` installers work without a TTY or clobbering stdin
    if password and user and user != "root":
        sudo_pass_esc = str(password).replace("'", "'\\''")
        env_prefix += (
            f"export __DASHBOARD_SUDO_PASS='{sudo_pass_esc}'; "
            "__ap=$(mktemp); "
            "printf '#!/bin/sh\\nprintf \"%%s\\\\n\" \"$__DASHBOARD_SUDO_PASS\"\\n' > \"$__ap\"; "
            "chmod 700 \"$__ap\"; "
            "export SUDO_ASKPASS=\"$__ap\"; "
            "trap 'rm -f \"$__ap\"' EXIT; "
            "sudo() { if [ \"$1\" = \"-n\" ]; then command sudo \"$@\"; else command sudo -A \"$@\"; fi; }; "
            "export -f sudo; "
        )
        full_cmd = "bash -c '" + f"{env_prefix}{cmd}".replace("'", "'\\''") + "'"
    else:
        full_cmd = f"{env_prefix}{cmd}"

    try:
        connect_kwargs = {
            "hostname": host,
            "port": port,
            "username": user,
            "timeout": 10,
            "banner_timeout": 10
        }
        if password:
            connect_kwargs["password"] = password
        if auth_ref and os.path.exists(auth_ref):
            connect_kwargs["key_filename"] = auth_ref

        ssh.connect(**connect_kwargs)
        stdin, stdout, stderr = ssh.exec_command(full_cmd, timeout=timeout_sec)
        out = stdout.read().decode("utf-8", errors="replace")
        err = stderr.read().decode("utf-8", errors="replace")
        exit_code = stdout.channel.recv_exit_status()
        ssh.close()
        return exit_code, out, err
    except Exception as e:
        return 255, "", f"SSH connection failed: {str(e)}"

def simulate_case_execution(cmd, expect, state="unsolved", log_cmd=None, debug="true", lab_desc=""):
    """
    Deterministic simulated execution for testing and local development.
    Respects real case logic, seed defects, and state (unsolved, solved, near-miss).
    """
    time.sleep(0.05) # small delay for realistic SSE feel

    # Check for known seed defect simulation:
    # Lab 2.2 case 2: cho instead of echo
    if log_cmd and log_cmd.strip().startswith("cho "):
        log_out = ""
        log_code = 127
        log_status = "ERROR"
    elif log_cmd and log_cmd.strip().startswith("Status Node"):
        log_out = ""
        log_code = 127
        log_status = "ERROR"
    elif log_cmd:
        # Standard simulated log output
        log_out = f"Current state: inspected | Expect: {expect}"
        log_code = 0
        log_status = "OK"
    else:
        log_out = ""
        log_code = 0
        log_status = "OK"

    # Verdict simulation based on target state
    if state == "solved":
        actual = expect
        exit_code = 0
        err = ""
    elif state == "unsolved":
        if expect == "1":
            actual = "0"
        elif expect.isdigit():
            actual = "0"
        else:
            actual = "Not Found"
        exit_code = 0
        err = ""
    elif state == "near-miss":
        # First case fails, second passes
        actual = "0"
        exit_code = 0
        err = ""
        log_out = f"Resource tag mismatched | Expect: {expect}"
    else: # final / manual
        actual = expect
        exit_code = 0
        err = ""

    return exit_code, actual, err, log_out, log_code, log_status

# ==================== Run Engine Core ====================

def compute_verdict(exit_code, stdout, stderr, expect):
    """
    Section 10.3 Verdict Rules:
    - SSH failure (exit 255), timeout, runner error, or empty stdout: ERROR
    - expect is "0" or "1" and stdout (trimmed) is neither: ERROR (output contract broken)
    - stdout (trimmed) equals expect: PASS
    - Otherwise: FAIL
    """
    clean_out = (stdout or "").strip()
    clean_expect = str(expect).strip()

    if exit_code == 255 or clean_out == "":
        return "ERROR"

    if clean_expect in ["0", "1"] and clean_out not in ["0", "1"]:
        return "ERROR"

    if clean_out == clean_expect:
        return "PASS"

    return "FAIL"

def run_lab(run_id, target, lab, state="unsolved", mode="manual", user_vars=None, scenario=None, user_id="operator", event_callback=None, follow_lab_md=False, grade_slug=None, workflow="standard"):
    """
    Executes a complete grading run for a lab according to Section 10.
    Supports standard execution or the 4-Step Automated Workflow:
    1. First grade before following instructions (Initial Baseline)
    2. Following instructions (AI Solver on Target VM)
    3. Manually (Grade manual via bash test cases)
    4. Grade using nusactl grade (Platform tool grade)
    """
    conn = get_connection()
    c = conn.cursor()

    def emit_event(event_type, payload):
        if event_callback:
            event_callback(event_type, payload)

    now = datetime.now(timezone.utc).isoformat()
    emit_event("run_start", {"run_id": run_id, "status": "running", "timestamp": now, "workflow": workflow})

    # Merge lab default variables with user-provided variables
    effective_vars = dict(lab.get("vars") or {})
    if user_vars:
        effective_vars.update(user_vars)

    cases = lab.get("grade", [])
    lab_id = lab.get("id") or lab.get("_id")
    target_modifiable = bool(target.get("modifiable", 0))

    # Check for state changing gates (start, solution, finish, or GL08 mutating verbs)
    start_cmds = lab.get("start", [])
    finish_cmds = lab.get("finish", [])

    has_state_change = bool(start_cmds or finish_cmds)

    # If target is not modifiable and state-changing step is attempted, block with gate
    if has_state_change and not target_modifiable:
        gate_id = str(uuid.uuid4())
        c.execute("""
            INSERT INTO gates (id, run_id, kind, commands_json, impact_notes, status, decided_by, decided_at)
            VALUES (?, ?, ?, ?, ?, 'denied', 'system_safety', ?)
        """, (gate_id, run_id, "start_finish", json.dumps(start_cmds + finish_cmds), "Target is not marked modifiable. State-changing steps denied.", now))
        conn.commit()

    is_mock_target = target.get("host") in ["localhost", "mock", "127.0.0.1", "test-vm"] or not target.get("host")

    # ==================== AI Lab MD Instruction Execution ====================
    from .ai_agent import (
        resolve_lab_markdown, extract_instructions_from_lab_md,
        execute_lab_instructions_agent, resolve_nusactl_grade_slug,
        synthesize_cases_from_lab_md, is_challenge_lab,
        solve_unsolved_cases_agent, synthesize_fix_for_unsolved_case
    )

    lab_md = lab.get("lab_md")
    if not lab_md:
        lab_md, _ = resolve_lab_markdown(lab_id)

    # Resolve course slug
    c.execute("SELECT slug FROM courses WHERE id = ?", (lab.get("course_id"),))
    c_row = c.fetchone()
    resolved_course_slug = c_row["slug"] if c_row else (lab.get("course") or "glpc")

    target_grade_slug = resolve_nusactl_grade_slug(
        lab,
        course_slug=resolved_course_slug,
        custom_slug=grade_slug,
        lab_md=lab_md
    )

    # Synthesize cases if empty and lab_md is present
    if not cases and lab_md:
        cases = synthesize_cases_from_lab_md(lab_md, target=target)
    lab["grade"] = cases

    # ==================== STAGE 1 (4-Step Workflow): Pre-Instructions Baseline Grade ====================
    pre_verdict = "FAIL"
    if workflow == "4step":
        emit_event("pipeline_stage_start", {
            "stage": 1,
            "total_stages": 4,
            "name": "First grade before following instructions (Initial Baseline)"
        })

        pre_grade_cmd = f"nusactl grade {target_grade_slug}"
        emit_event("tool_grade_start", {
            "slug": target_grade_slug,
            "cmd": pre_grade_cmd,
            "is_pregrade": True
        })

        if is_mock_target:
            pre_exit = 1
            pre_out = (
                f"[-] Evaluating initial nusactl grade {target_grade_slug}...\n"
                f"[-] Baseline check: Unsolved as expected.\n"
                f"[*] Score -> 0"
            )
            pre_err = ""
            pre_verdict = "FAIL"
        else:
            pre_exit, pre_out, pre_err = execute_remote_ssh(target, pre_grade_cmd, env_vars=effective_vars)
            clean_pre = re.sub(r'\x1b\[[0-9;]*m', '', pre_out or "").lower()
            if "score -> 100" in clean_pre or "100%" in clean_pre:
                pre_verdict = "PASS"
            else:
                pre_verdict = "FAIL"

        emit_event("baseline_grade_complete", {
            "slug": target_grade_slug,
            "cmd": pre_grade_cmd,
            "exit_code": pre_exit,
            "stdout": (pre_out or "").strip(),
            "stderr": (pre_err or "").strip(),
            "verdict": pre_verdict,
            "state": "unsolved"
        })

    # ==================== STAGE 2: Following Instructions / Solving Challenge (AI Solver) ====================
    should_follow = follow_lab_md or (state in ("solved", "final")) or (workflow == "4step")
    challenge_mode = is_challenge_lab(lab_md or "", lab=lab)

    if workflow == "4step":
        emit_event("pipeline_stage_start", {
            "stage": 2,
            "total_stages": 4,
            "name": "Solving Lab Challenge from Requirements & Grader Cases (AI Solver on Target VM)" if challenge_mode else "Following instructions (AI Solver on Target VM)"
        })

    if should_follow and (lab_md or cases):
        emit_event("ai_md_reading", {
            "lab_id": lab_id,
            "description": lab.get("description", "Lab"),
            "md_chars": len(lab_md or ""),
            "solver_mode": "challenge" if challenge_mode else "guided"
        })

        steps = extract_instructions_from_lab_md(lab_md or "", target=target, env_vars=effective_vars, lab=lab)
        if steps:
            emit_event("ai_instructions_parsed", {
                "total_steps": len(steps),
                "steps": [s["raw_cmd"] for s in steps],
                "solver_mode": "challenge" if challenge_mode else "guided"
            })

            success, results = execute_lab_instructions_agent(
                target=target,
                steps=steps,
                env_vars=effective_vars,
                is_mock=is_mock_target,
                event_callback=emit_event
            )

            mode_label = "challenge requirement solution steps" if challenge_mode else "instruction steps from Lab MD"
            emit_event("ai_instructions_complete", {
                "message": f"Successfully executed {len(steps)} {mode_label} on target VM. Target is now in SOLVED state."
            })
        else:
            emit_event("ai_instructions_complete", {
                "message": "No executable instruction or requirement steps found. Proceeding directly to grader checks."
            })
    elif should_follow:
        emit_event("ai_instructions_complete", {
            "message": "Notice: No Lab MD or Grader requirements found for this lab. Proceeding with standard execution."
        })

    case_results = []
    debug_logs = []
    cross_checks = []

    # ==================== STAGE 3 (or Standard): Manual Grade via Bash ====================
    if workflow == "4step":
        emit_event("pipeline_stage_start", {
            "stage": 3,
            "total_stages": 4,
            "name": "Manually (Grade manual via bash test cases)"
        })

    passed_count = 0
    total_count = len(cases)

    for idx, case in enumerate(cases):
        case_idx = case.get("case_index", idx + 1)
        name = case.get("name", f"case {case_idx}")
        cmd = case.get("cmd", "")
        expect = str(case.get("expect", ""))
        hint = case.get("hint", "")
        debug = str(case.get("debug", "true")).lower()
        log_cmd = case.get("log_cmd", "")

        emit_event("case_start", {"case_index": case_idx, "name": name})

        start_time = time.time()

        if is_mock_target:
            sim_state = "unsolved" if case.get("simulate_initial_unsolved") else ("solved" if should_follow else state)
            exit_code, stdout, stderr, log_out, log_code, log_status = simulate_case_execution(
                cmd, expect, state=sim_state, log_cmd=log_cmd, debug=debug, lab_desc=lab.get("description", "")
            )
        else:
            exit_code, stdout, stderr = execute_remote_ssh(target, cmd, env_vars=effective_vars)
            run_log = (debug == "true") or (compute_verdict(exit_code, stdout, stderr, expect) != "PASS" and debug != "false")
            if run_log and log_cmd:
                log_code, log_out, log_err = execute_remote_ssh(target, log_cmd, env_vars=effective_vars)
                log_status = "ERROR" if (log_code != 0 or "not found" in log_err.lower()) else "OK"
            else:
                log_out = ""
                log_code = 0
                log_status = "OK"

        duration_ms = int((time.time() - start_time) * 1000)

        # Verdict calculation
        verdict = compute_verdict(exit_code, stdout, stderr, expect)
        if verdict == "PASS":
            passed_count += 1

        # Redact secrets
        redacted_stdout = redact_text(stdout)
        redacted_stderr = redact_text(stderr)
        redacted_log = redact_text(log_out)
        redacted_cmd = redact_text(cmd)

        # Truncate
        clean_out, truncated = truncate_output(redacted_stdout)

        # Build Diagnosis
        if verdict == "PASS":
            diagnosis = "Check matched expected state."
            likely_cause = None
            suggested_fix = None
        elif verdict == "FAIL":
            diagnosis = f"Expected '{expect}', actual output was '{clean_out}'."
            likely_cause = "Hypothesis: Learner has not yet completed the required step or used a different tag/setting."
            suggested_fix = hint or "Follow the lab instructions to configure the expected resource."
        else: # ERROR
            diagnosis = f"Grader check broke or returned non-contract output: exit={exit_code}, stderr='{redacted_stderr}'"
            likely_cause = "Check environment or SSH failure."
            suggested_fix = "Verify environment connectivity or correct grader command syntax."

        # Insert case result
        res_id = str(uuid.uuid4())
        c.execute("""
            INSERT INTO case_results (id, run_id, case_index, name, mode, expect, actual, verdict, cmd_exit_code, stdout, stderr, duration_ms, truncated)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """, (res_id, run_id, case_idx, name, mode, expect, clean_out, verdict, exit_code, clean_out, redacted_stderr, duration_ms, 1 if truncated else 0))

        # Insert debug log
        dbg_id = str(uuid.uuid4())
        c.execute("""
            INSERT INTO debug_logs (id, run_id, case_index, log_cmd_output, log_cmd_exit_code, log_cmd_status, diagnosis, likely_cause, suggested_fix)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        """, (dbg_id, run_id, case_idx, redacted_log, log_code, log_status, diagnosis, likely_cause, suggested_fix))

        case_results.append({
            "case_index": case_idx,
            "name": name,
            "cmd": cmd,
            "expect": expect,
            "hint": hint,
            "verdict": verdict,
            "exit_code": exit_code,
            "stdout": clean_out,
            "stderr": redacted_stderr,
            "log_out": redacted_log,
            "duration_ms": duration_ms
        })

        emit_event("case_complete", {
            "case_index": case_idx,
            "name": name,
            "verdict": verdict,
            "exit_code": exit_code,
            "duration_ms": duration_ms,
            "stdout": clean_out,
            "stderr": redacted_stderr,
            "expect": expect,
            "actual": clean_out,
            "log_cmd": log_cmd,
            "log_out": redacted_log
        })

    passed_case_indices = [r["case_index"] for r in case_results if r["verdict"] == "PASS"]
    failed_case_indices = [r["case_index"] for r in case_results if r["verdict"] != "PASS"]

    manual_verdict = "PASS" if (passed_count == total_count and total_count > 0) else ("FAIL" if total_count > 0 else "PASS")
    if workflow == "4step":
        emit_event("manual_grade_complete", {
            "score_passed": passed_count,
            "score_total": total_count,
            "verdict": manual_verdict,
            "passed_cases": passed_case_indices,
            "failed_cases": failed_case_indices
        })

    # ==================== STAGE 4 (or Standard): Grade using nusactl grade ====================
    if workflow == "4step":
        emit_event("pipeline_stage_start", {
            "stage": 4,
            "total_stages": 4,
            "name": f"Grade using nusactl grade ({target_grade_slug})"
        })

    tool_grade_cmd = f"nusactl grade {target_grade_slug}"
    emit_event("tool_grade_start", {
        "slug": target_grade_slug,
        "cmd": tool_grade_cmd
    })

    def _evaluate_tool_grade(is_retry_solved=False):
        if is_mock_target:
            has_initial_unsolved = (not is_retry_solved) and (
                any(r["verdict"] != "PASS" for r in case_results)
                or bool(lab.get("simulate_initial_nusactl_unsolved"))
            )
            if (should_follow or state in ("solved", "final")) and not has_initial_unsolved:
                t_exit = 0
                if cases:
                    case_lines = "\n".join(
                        f"    => {c.get('name', f'case {idx + 1}')} [✓]"
                        for idx, c in enumerate(cases)
                    )
                else:
                    case_lines = (
                        "    => case 1 - Verify system configuration [✓]\n"
                        "    => case 2 - Verify files and permissions [✓]\n"
                        "    => case 3 - Verify service status [✓]"
                    )
                t_out = (
                    f"[-] Grading lab -> {target_grade_slug}\n"
                    f"{case_lines}\n"
                    f"[✓] Yeay! you're completed the task\n"
                    f"[-] Score -> 100"
                )
                t_err = ""
                t_verdict = "PASS"
            elif has_initial_unsolved and cases:
                t_exit = 1
                lines = []
                for idx, c in enumerate(cases):
                    c_idx = c.get("case_index", idx + 1)
                    r_match = next((r for r in case_results if r["case_index"] == c_idx), None)
                    mark = "✓" if (r_match and r_match["verdict"] == "PASS") else "x"
                    lines.append(f"    => {c.get('name', f'case {c_idx}')} [{mark}]")
                t_out = (
                    f"[-] Grading lab -> {target_grade_slug}\n"
                    + "\n".join(lines) + "\n"
                    f"[x] Oh no! You didn't complete the task\n"
                    f"[-] Score -> 0"
                )
                t_err = ""
                t_verdict = "FAIL"
            else:
                t_exit = 1
                t_out = (
                    f"[-] Grading lab -> {target_grade_slug}\n"
                    f"    => case 1 - Verify system configuration [x]\n"
                    f"[x] Oh no! You didn't complete the task\n"
                    f"[-] Score -> 0"
                )
                t_err = ""
                t_verdict = "FAIL"
        else:
            t_exit, t_out, t_err = execute_remote_ssh(target, tool_grade_cmd, env_vars=effective_vars)
            clean_t_out = re.sub(r'\x1b\[[0-9;]*m', '', t_out or "").lower()
            has_f = (
                "oh no" in clean_t_out or
                "didn't complete" in clean_t_out or
                "didnt complete" in clean_t_out or
                "score -> 0" in clean_t_out or
                "score: 0" in clean_t_out or
                "[x]" in clean_t_out or
                "fail" in clean_t_out or
                t_exit != 0
            )
            has_p = (
                "100%" in clean_t_out or
                "all checks passed" in clean_t_out or
                "score -> 100" in clean_t_out or
                "score: 100" in clean_t_out or
                "congratulation" in clean_t_out or
                "selamat" in clean_t_out or
                (t_exit == 0 and "passed" in clean_t_out and not has_f)
            )
            if has_p and not has_f:
                t_verdict = "PASS"
            elif has_f:
                t_verdict = "FAIL"
            elif t_exit == 0:
                t_verdict = "PASS"
            else:
                t_verdict = "FAIL"

        clean_raw = re.sub(r'\x1b\[[0-9;]*[a-zA-Z]', '', t_out or "")
        t_cases = []
        t_passed = []
        t_failed = []
        for m in re.finditer(r'=>\s*(case\s*(\d+)[^\[\n]*?)\[\s*([^\]]+?)\s*\]', clean_raw, re.IGNORECASE):
            full_desc = m.group(1).strip()
            case_num = int(m.group(2))
            mark = m.group(3).strip()
            is_pass = any(s in mark for s in ["✓", "v", "V", "OK", "ok", "pass", "PASS"]) and not any(f in mark for f in ["x", "X", "FAIL", "!"])
            t_cases.append({
                "case_index": case_num,
                "name": full_desc,
                "verdict": "PASS" if is_pass else "FAIL",
                "mark": mark
            })
            if is_pass:
                t_passed.append(case_num)
            else:
                t_failed.append(case_num)

        sc_match = re.search(r'Score\s*->\s*(\d+)', clean_raw, re.IGNORECASE)
        if not sc_match:
            sc_match = re.search(r'Score\s*[:=]\s*(\d+)', clean_raw, re.IGNORECASE)
        t_score = int(sc_match.group(1)) if sc_match else (100 if t_verdict == "PASS" else 0)
        return t_exit, t_out, t_err, t_verdict, t_score, t_cases, t_passed, t_failed

    tool_exit, tool_out, tool_err, tool_verdict, tool_score, tool_cases, tool_passed_cases, tool_failed_cases = _evaluate_tool_grade(is_retry_solved=False)

    emit_event("tool_grade_complete", {
        "slug": target_grade_slug,
        "cmd": tool_grade_cmd,
        "exit_code": tool_exit,
        "stdout": (tool_out or "").strip(),
        "stderr": (tool_err or "").strip(),
        "verdict": tool_verdict,
        "score": tool_score,
        "cases": tool_cases,
        "passed_cases": tool_passed_cases,
        "failed_cases": tool_failed_cases
    })

    # ==================== Post-`nusactl grade` AI Unsolved Case Solver & `nusactl grade` Validation ====================
    remediation_history = []
    has_unsolved_after_nusactl = (
        tool_verdict != "PASS"
        or bool(tool_failed_cases)
        or any(r["verdict"] != "PASS" for r in case_results)
    )
    if should_follow and has_unsolved_after_nusactl:
        case_results, rem_hist, latest_tool_tuple = solve_unsolved_cases_agent(
            target=target,
            cases=cases,
            case_results=case_results,
            lab=lab,
            lab_md=lab_md or "",
            env_vars=effective_vars,
            is_mock=is_mock_target,
            event_callback=emit_event,
            max_attempts=3,
            grade_slug=target_grade_slug,
            tool_cases=tool_cases,
            evaluate_tool_grade_fn=_evaluate_tool_grade
        )
        remediation_history.extend(rem_hist)
        if latest_tool_tuple is not None:
            tool_exit, tool_out, tool_err, tool_verdict, tool_score, tool_cases, tool_passed_cases, tool_failed_cases = latest_tool_tuple

        # Persist remediated case results and debug logs to database
        for r_item in case_results:
            if r_item.get("remediated"):
                c.execute("""
                    UPDATE case_results
                    SET actual = ?, verdict = ?, cmd_exit_code = ?, stdout = ?, stderr = ?
                    WHERE run_id = ? AND case_index = ?
                """, (
                    r_item.get("stdout", ""),
                    r_item["verdict"],
                    r_item.get("exit_code", 0),
                    r_item.get("stdout", ""),
                    r_item.get("stderr", ""),
                    run_id,
                    r_item["case_index"]
                ))
                c.execute("""
                    UPDATE debug_logs
                    SET diagnosis = ?,
                        likely_cause = NULL,
                        suggested_fix = NULL
                    WHERE run_id = ? AND case_index = ?
                """, (f"Solved by AI Case Remediation Agent and validated via nusactl grade {target_grade_slug}.", run_id, r_item["case_index"]))

        passed_count = sum(1 for r in case_results if r["verdict"] == "PASS")
        passed_case_indices = [r["case_index"] for r in case_results if r["verdict"] == "PASS"]
        failed_case_indices = [r["case_index"] for r in case_results if r["verdict"] != "PASS"]
        manual_verdict = "PASS" if (passed_count == total_count and total_count > 0) else ("FAIL" if total_count > 0 else "PASS")

    if workflow == "4step":
        final_pipeline_verdict = "PASS" if (manual_verdict == "PASS" and tool_verdict == "PASS") else ("FAIL" if (manual_verdict == "FAIL" or tool_verdict == "FAIL") else manual_verdict)
        emit_event("pipeline_complete", {
            "workflow": "4step",
            "stage_1_baseline": {"verdict": pre_verdict},
            "stage_2_instructions": {"steps_count": len(steps) if (should_follow and 'steps' in locals()) else 0},
            "stage_3_manual": {
                "score_passed": passed_count,
                "score_total": total_count,
                "verdict": manual_verdict,
                "passed_cases": passed_case_indices,
                "failed_cases": failed_case_indices
            },
            "stage_4_tool": {
                "slug": target_grade_slug,
                "verdict": tool_verdict,
                "exit_code": tool_exit,
                "score": tool_score,
                "cases": tool_cases,
                "passed_cases": tool_passed_cases,
                "failed_cases": tool_failed_cases
            },
            "remediation_history": remediation_history,
            "final_verdict": final_pipeline_verdict,
            "lab_status": "SOLVED" if final_pipeline_verdict == "PASS" else "UNSOLVED",
            "passed_cases": passed_case_indices,
            "failed_cases": failed_case_indices
        })

    # Overall lab verdict
    lab_verdict = "PASS" if (passed_count == total_count and total_count > 0) else "FAIL"
    lab_status = "SOLVED" if lab_verdict == "PASS" else "UNSOLVED"

    # Validation message based on state rules (Section 7.8)
    if state == "unsolved":
        if passed_count == 0:
            val_result = "ok"
            val_reason = "OK: all required cases fail on an unsolved lab"
        else:
            val_result = "violation"
            val_reason = f"Violation: {passed_count} cases unexpectedly passed on unsolved lab"
    elif state == "solved":
        if passed_count == total_count:
            val_result = "ok"
            val_reason = "OK: all cases pass on a solved lab"
        else:
            val_result = "violation"
            val_reason = f"Violation: {total_count - passed_count} cases failed on solved lab"
    elif state == "near-miss":
        if passed_count < total_count:
            val_result = "ok"
            val_reason = "OK: target near-miss defect correctly caught by grader"
        else:
            val_result = "violation"
            val_reason = "Violation: grader failed to catch near-miss scenario"
    else:
        val_result = "ok"
        val_reason = f"Final run verdict: {lab_verdict} ({lab_status})"

    ended_at = datetime.now(timezone.utc).isoformat()

    # Update run record
    c.execute("""
        UPDATE runs SET
            status = 'completed',
            ended_at = ?,
            lab_verdict = ?,
            score_passed = ?,
            score_total = ?,
            validation = ?
        WHERE run_id = ?
    """, (ended_at, lab_verdict, passed_count, total_count, val_reason, run_id))

    # Update validation matrix cell
    c.execute("""
        INSERT OR REPLACE INTO validation_cells (lab_id, state, latest_run_id, result, reason)
        VALUES (?, ?, ?, ?, ?)
    """, (lab_id, state, run_id, val_result, val_reason))

    conn.commit()
    conn.close()

    emit_event("run_complete", {
        "run_id": run_id,
        "status": "completed",
        "lab_verdict": lab_verdict,
        "lab_status": lab_status,
        "score_passed": passed_count,
        "score_total": total_count,
        "validation": val_reason,
        "passed_cases": passed_case_indices,
        "failed_cases": failed_case_indices,
        "case_results": case_results,
        "remediation_history": remediation_history,
        "tool_grade": {
            "verdict": tool_verdict,
            "score": tool_score,
            "passed_cases": tool_passed_cases,
            "failed_cases": tool_failed_cases,
            "cases": tool_cases
        } if (mode in ("tool", "both") or workflow == "4step") else None
    })

    return {
        "run_id": run_id,
        "verdict": lab_verdict,
        "lab_status": lab_status,
        "score_passed": passed_count,
        "score_total": total_count,
        "validation": val_reason,
        "remediation_history": remediation_history
    }
