import React, { useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useApp, API_BASE } from "../context/AppContext";

export default function RunsPage() {
  const { courses, selectedCourse, labs, targets, apiFetch, showToast, setShowImportModal } = useApp();
  const [searchParams] = useSearchParams();
  const urlLabId = searchParams.get("lab") || "";

  const [selectedLabId, setSelectedLabId] = useState(urlLabId);
  const [workflow, setWorkflow] = useState("4step");
  const [targetId, setTargetId] = useState("");
  const [runState, setRunState] = useState("solved");
  const [followMd, setFollowMd] = useState(true);
  const [execMode, setExecMode] = useState("both");
  const [varsInput, setVarsInput] = useState("");
  const [gradeSlug, setGradeSlug] = useState("");
  const [defaultGradeSlug, setDefaultGradeSlug] = useState("");
  const [gitUser, setGitUser] = useState(() => localStorage.getItem("gitUsername") || "");
  const [gitEmail, setGitEmail] = useState(() => localStorage.getItem("gitEmail") || "");

  const [labMd, setLabMd] = useState("");
  const [mdSource, setMdSource] = useState("none");
  const [solverMode, setSolverMode] = useState("guided");
  const [editingMd, setEditingMd] = useState(false);
  const [mdDraft, setMdDraft] = useState("");

  const [labGrade, setLabGrade] = useState([]);
  const [editingGrade, setEditingGrade] = useState(false);
  const [gradeDraft, setGradeDraft] = useState("[]");

  const [liveBadge, setLiveBadge] = useState({ text: "Idle", cls: "badge badge-sm badge-outline" });
  const [logs, setLogs] = useState(["Select options on the left and click \"Run 4-Step Automated Flow\" to watch live results stream in real-time..."]);
  const [manualCases, setManualCases] = useState([]);
  const [showCaseDetails, setShowCaseDetails] = useState(true);
  const [toolResult, setToolResult] = useState({
    badge: "Awaiting nusactl...",
    badgeCls: "badge badge-xs badge-outline",
    score: "-",
    output: "nusactl output preview will appear here upon Stage 4 completion...",
    cases: [],
    passed: [],
    failed: [],
  });

  const esRef = useRef(null);
  const logBoxRef = useRef(null);

  useEffect(() => {
    if (targets.length > 0 && !targetId) {
      setTargetId(targets[0].id);
    }
  }, [targets, targetId]);

  useEffect(() => {
    if (urlLabId) {
      setSelectedLabId(urlLabId);
    } else if (labs.length > 0 && (!selectedLabId || !labs.find((l) => l.id === selectedLabId))) {
      setSelectedLabId(labs[0].id);
    }
  }, [labs, urlLabId]);

  useEffect(() => {
    if (!selectedLabId) return;
    let active = true;
    (async () => {
      try {
        const res = await apiFetch(`/labs/${encodeURIComponent(selectedLabId)}/md`);
        if (!res.ok || !active) return;
        const data = await res.json();
        setLabMd(data.lab_md || "");
        setMdDraft(data.lab_md || "");
        setMdSource(data.source || "none");
        setSolverMode(data.solver_mode || "guided");
        setLabGrade(Array.isArray(data.grade) ? data.grade : []);
        setGradeDraft(JSON.stringify(Array.isArray(data.grade) ? data.grade : [], null, 2));
        setDefaultGradeSlug(data.default_grade_slug || "");
        setGradeSlug(data.default_grade_slug || "");
      } catch (e) {
        console.error("Failed loading lab md", e);
      }
    })();
    return () => {
      active = false;
    };
  }, [selectedLabId, apiFetch]);

  useEffect(() => {
    if (logBoxRef.current) {
      logBoxRef.current.scrollTop = logBoxRef.current.scrollHeight;
    }
  }, [logs]);

  useEffect(() => {
    return () => {
      if (esRef.current) esRef.current.close();
    };
  }, []);

  const appendLog = (line) => setLogs((prev) => [...prev, line]);

  const saveLabMd = async () => {
    if (!selectedLabId) return;
    const res = await apiFetch(`/labs/${encodeURIComponent(selectedLabId)}/md`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ lab_md: mdDraft }),
    });
    if (res.ok) {
      setLabMd(mdDraft);
      setEditingMd(false);
      showToast("Lab MD saved.");
    }
  };

  const saveLabGrade = async () => {
    if (!selectedLabId) return;
    let parsed;
    try {
      parsed = JSON.parse(gradeDraft);
    } catch (e) {
      alert(`Invalid JSON: ${e.message}`);
      return;
    }
    const res = await apiFetch(`/labs/${encodeURIComponent(selectedLabId)}/grade`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(parsed),
    });
    if (res.ok) {
      const arr = Array.isArray(parsed) ? parsed : parsed.grade || [];
      setLabGrade(arr);
      setEditingGrade(false);
      showToast(`Grader test cases saved (${arr.length} cases).`);
    }
  };

  const previewSteps = async () => {
    const lid = selectedLabId || "custom";
    setLogs([`Analyzing Lab MD & Requirements for '${lid}'...`]);
    const res = await apiFetch(`/labs/${encodeURIComponent(lid)}/parse-md`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        lab_md: labMd,
        custom_grade: labGrade,
        target_id: targetId,
        git_username: gitUser || null,
        git_email: gitEmail || null,
      }),
    });
    const data = await res.json();
    appendLog(`Solver Mode: ${data.solver_mode} | Total Steps Extracted: ${data.total_steps}`);
    (data.steps || []).forEach((s) => {
      appendLog(`Step ${s.step}: ${s.raw_cmd}`);
    });
  };

  const executeRun = async (overrideWorkflow = null, overrideFollow = null) => {
    const wf = overrideWorkflow || workflow;
    const fl = overrideFollow !== null ? overrideFollow : followMd;
    if (!targetId) {
      alert("Please configure a Target VM first in Test VMs.");
      return;
    }
    localStorage.setItem("gitUsername", gitUser);
    localStorage.setItem("gitEmail", gitEmail);

    const parsedVars = {};
    varsInput.split(",").forEach((pair) => {
      if (pair.includes("=")) {
        const [k, ...rest] = pair.split("=");
        parsedVars[k.trim()] = rest.join("=").trim();
      }
    });

    if (esRef.current) esRef.current.close();
    setManualCases([]);
    setToolResult({
      badge: "Grading...",
      badgeCls: "badge badge-xs badge-info",
      score: "-",
      output: "Awaiting Stage 4 execution...",
      cases: [],
      passed: [],
      failed: [],
    });
    setLiveBadge({ text: "Running...", cls: "badge badge-sm badge-info" });
    setLogs([`Starting ${wf} run on target '${targetId}'...`]);

    try {
      const res = await apiFetch("/runs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          lab_id: selectedLabId || "custom",
          target_id: targetId,
          state: runState,
          mode: execMode,
          vars: parsedVars,
          git_username: gitUser || null,
          git_email: gitEmail || null,
          follow_lab_md: fl,
          custom_lab_md: labMd,
          custom_grade: labGrade,
          grade_slug: gradeSlug.trim() || null,
          workflow: wf,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        appendLog(`Error starting run: ${data.error || "Unknown"}`);
        setLiveBadge({ text: "Error", cls: "badge badge-sm badge-danger" });
        return;
      }

      const runId = data.run_id;
      appendLog(`[RUN ID: ${runId}] Connecting to live SSE stream...`);

      const es = new EventSource(`${API_BASE}/runs/${encodeURIComponent(runId)}/events`);
      esRef.current = es;

      es.addEventListener("pipeline_stage_start", (e) => {
        const p = JSON.parse(e.data);
        appendLog(`[STAGE ${p.stage}/${p.total_stages}] ${p.name}`);
      });
      es.addEventListener("baseline_grade_complete", (e) => {
        const p = JSON.parse(e.data);
        appendLog(`[BASELINE PRE-GRADE: ${p.verdict}] ${p.stdout || ""}`);
      });
      es.addEventListener("ai_md_reading", (e) => {
        const p = JSON.parse(e.data);
        appendLog(`[AI AGENT] (${p.solver_mode}) Analyzing "${p.description}" (${p.md_chars} chars)...`);
      });
      es.addEventListener("ai_instructions_parsed", (e) => {
        const p = JSON.parse(e.data);
        appendLog(`[AI AGENT] Extracted ${p.total_steps} step(s). Executing on target VM...`);
      });
      es.addEventListener("ai_step_start", (e) => {
        const p = JSON.parse(e.data);
        appendLog(`[Step ${p.step}/${p.total}] ${p.cmd} ...`);
      });
      es.addEventListener("ai_step_heartbeat", (e) => {
        const p = JSON.parse(e.data);
        appendLog(`[Step ${p.step}/${p.total}] still running... ${p.elapsed_sec}s elapsed`);
      });
      es.addEventListener("ai_step_done", (e) => {
        const p = JSON.parse(e.data);
        const firstLine = (p.stdout || p.stderr || "").split("\n")[0].trim();
        appendLog(`[Step ${p.step}/${p.total}] Exit: ${p.exit_code} ${p.exit_code === 0 ? "OK" : "FAIL"}${firstLine ? ` | ${firstLine}` : ""}`);
      });
      es.addEventListener("ai_instructions_complete", (e) => {
        const p = JSON.parse(e.data);
        appendLog(`[AI AGENT] ${p.message}`);
      });
      es.addEventListener("case_start", (e) => {
        const p = JSON.parse(e.data);
        appendLog(`-> Case ${p.case_index}: ${p.name}`);
      });
      es.addEventListener("case_complete", (e) => {
        const p = JSON.parse(e.data);
        appendLog(`   Verdict: [${p.verdict}] (${p.duration_ms}ms) Output: ${p.stdout || "(empty)"}`);
        setManualCases((prev) => [...prev, p]);
      });
      es.addEventListener("manual_grade_complete", (e) => {
        const p = JSON.parse(e.data);
        appendLog(`[MANUAL BASH GRADE RESULT: ${p.verdict}] Score: ${p.score_passed}/${p.score_total}`);
      });
      es.addEventListener("tool_grade_start", (e) => {
        const p = JSON.parse(e.data);
        appendLog(`[TOOL GRADER] Running ${p.cmd}...`);
      });
      es.addEventListener("tool_grade_complete", (e) => {
        const p = JSON.parse(e.data);
        const simTag = p.simulated ? " [SIMULATED — configure SSH & nusactl password in Test VMs for live ADINUSA CLI]" : "";
        appendLog(`[TOOL GRADER VERDICT: ${p.verdict}] Score: ${p.score}/100 (Exit: ${p.exit_code})${simTag}`);
        setToolResult({
          badge: `${p.verdict} (${p.slug})${p.simulated ? " [SIM]" : ""}`,
          badgeCls: p.verdict === "PASS" ? "badge badge-xs badge-success badge-outline" : "badge badge-xs badge-danger badge-outline",
          score: `${p.score} / 100`,
          output: p.stdout || p.stderr || "(no output)",
          cases: p.cases || [],
          passed: p.passed_cases || [],
          failed: p.failed_cases || [],
        });
      });
      es.addEventListener("ai_remediation_round_start", (e) => {
        const p = JSON.parse(e.data);
        appendLog(`[AI POST-NUSACTL SOLVER ROUND ${p.attempt}/${p.max_attempts}] Remediating unsolved cases...`);
      });
      es.addEventListener("ai_nusactl_validation_complete", (e) => {
        const p = JSON.parse(e.data);
        appendLog(`[AI NUSACTL VALIDATION: ${p.verdict}] Score: ${p.score}/100 Status: ${p.status}`);
        setToolResult((prev) => ({
          badge: `${p.verdict} (${p.slug || prev.badge})`,
          badgeCls: p.verdict === "PASS" ? "badge badge-xs badge-success badge-outline" : "badge badge-xs badge-danger badge-outline",
          score: `${p.score} / 100`,
          output: p.stdout || prev.output,
          cases: Array.isArray(p.cases) ? p.cases : prev.cases,
          passed: Array.isArray(p.passed_cases) ? p.passed_cases : prev.passed,
          failed: Array.isArray(p.failed_cases) ? p.failed_cases : prev.failed,
        }));
      });
      es.addEventListener("pipeline_complete", (e) => {
        const p = JSON.parse(e.data);
        appendLog(`[4-STEP PIPELINE COMPLETE] Final Verdict: ${p.final_verdict} (${p.lab_status})`);
      });
      es.addEventListener("run_complete", (e) => {
        const p = JSON.parse(e.data);
        if (p.tool_grade) {
          setToolResult((prev) => ({
            ...prev,
            badgeCls: p.tool_grade.verdict === "PASS" ? "badge badge-xs badge-success badge-outline" : "badge badge-xs badge-danger badge-outline",
            score: `${p.tool_grade.score} / 100`,
            cases: Array.isArray(p.tool_grade.cases) && p.tool_grade.cases.length > 0 ? p.tool_grade.cases : prev.cases,
            passed: Array.isArray(p.tool_grade.passed_cases) ? p.tool_grade.passed_cases : prev.passed,
            failed: Array.isArray(p.tool_grade.failed_cases) ? p.tool_grade.failed_cases : prev.failed,
          }));
        }
        setLiveBadge({
          text: p.lab_verdict,
          cls: p.lab_verdict === "PASS" ? "badge badge-sm badge-success badge-outline" : "badge badge-sm badge-danger badge-outline",
        });
        appendLog(`=== RUN COMPLETE: ${p.lab_verdict} (${p.score_passed}/${p.score_total}) | ${p.validation} ===`);
        es.close();
      });
    } catch (e) {
      appendLog(`Error: ${e.message}`);
      setLiveBadge({ text: "Error", cls: "badge badge-sm badge-danger" });
    }
  };

  const passedManual = manualCases.filter((c) => c.verdict === "PASS");
  const failedManual = manualCases.filter((c) => c.verdict !== "PASS");

  return (
    <div className="flex flex-col gap-4">
      {courses.length === 0 && (
        <div className="card p-4 flex flex-wrap items-center justify-between gap-3" style={{ borderLeft: "4px solid var(--tw-primary, #1b84ff)" }}>
          <div className="flex items-center gap-2 text-xs text-gray-700">
            <i className="ki-filled ki-information text-primary text-base"></i>
            <span>No courses imported yet. Upload a Course Archive (.zip) or Grading JSON (.json) to populate labs and test cases.</span>
          </div>
          <button type="button" className="btn btn-xs btn-primary" onClick={() => setShowImportModal(true)}>
            <i className="ki-filled ki-cloud-add me-1"></i> Import Course / Grading
          </button>
        </div>
      )}
      <div className="runs-layout-grid">
      <div className="flex flex-col gap-4">
        <div className="card card-compact">
          <div className="card-header">
            <h3 className="card-title text-sm font-semibold text-gray-900">
              <i className="ki-filled ki-rocket text-primary me-1.5"></i> Launch Grading Run
            </h3>
            <span className="badge badge-xs badge-primary badge-outline">4-Step Pipeline</span>
          </div>
          <div className="card-body flex flex-col gap-3">
            <div className="flex flex-col gap-1">
              <label className="form-label text-xs text-gray-600">Target Lab:</label>
              <select
                className="select select-sm"
                value={selectedLabId}
                onChange={(e) => setSelectedLabId(e.target.value)}
              >
                {labs.length === 0 ? (
                  <option value="">(No labs loaded for this course)</option>
                ) : (
                  labs.map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.description || l.id} ({l.chapter}.{l.part})
                    </option>
                  ))
                )}
              </select>
            </div>

            <div className="flex flex-col gap-1">
              <label className="form-label text-xs text-primary font-semibold">Workflow Mode:</label>
              <select className="select select-sm" value={workflow} onChange={(e) => setWorkflow(e.target.value)}>
                <option value="4step">4-Step Pipeline: Baseline -&gt; Solve -&gt; Manual -&gt; nusactl</option>
                <option value="standard">Standard Run (Single Mode)</option>
              </select>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <div className="flex flex-col gap-1">
                <label className="form-label text-xs text-gray-600">Target VM:</label>
                <select className="select select-sm" value={targetId} onChange={(e) => setTargetId(e.target.value)}>
                  {targets.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name} [{t.modifiable ? "MOD" : "IMM"}]
                    </option>
                  ))}
                </select>
              </div>
              <div className="flex flex-col gap-1">
                <label className="form-label text-xs text-gray-600">Validation State:</label>
                <select
                  className="select select-sm"
                  value={runState}
                  onChange={(e) => {
                    setRunState(e.target.value);
                    setFollowMd(e.target.value === "solved" || e.target.value === "final");
                  }}
                >
                  <option value="unsolved">Unsolved (Must FAIL)</option>
                  <option value="solved">Solved (Must PASS)</option>
                  <option value="near-miss">Near-Miss</option>
                  <option value="final">Final Run (Auto-Solve -&gt; SOLVED)</option>
                </select>
              </div>
            </div>

            <div className="card p-3 bg-light-active border border-gray-200">
              <label className="checkbox-group cursor-pointer">
                <input
                  type="checkbox"
                  className="checkbox checkbox-sm"
                  checked={followMd}
                  onChange={(e) => setFollowMd(e.target.checked)}
                />
                <span className="checkbox-label font-semibold text-xs text-gray-900">
                  AI Solver: Follow Instructions, Solve Challenge &amp; Auto-Fix Unsolved Cases
                </span>
              </label>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <div className="flex flex-col gap-1">
                <label className="form-label text-xs text-gray-600">Execution Mode:</label>
                <select className="select select-sm" value={execMode} onChange={(e) => setExecMode(e.target.value)}>
                  <option value="manual">Manual SSH</option>
                  <option value="tool">Tool (nusactl)</option>
                  <option value="both">Both &amp; Cross-Check</option>
                </select>
              </div>
              <div className="flex flex-col gap-1">
                <label className="form-label text-xs text-gray-600">Variables:</label>
                <input
                  type="text"
                  className="input input-sm"
                  placeholder="$NUSA_USERNAME=nusa"
                  value={varsInput}
                  onChange={(e) => setVarsInput(e.target.value)}
                />
              </div>
            </div>

            <div className="flex flex-col gap-1">
              <label className="form-label text-xs text-gray-600">Platform Grade Slug (<code>nusactl grade &lt;slug&gt;</code>):</label>
              <div className="flex gap-1.5">
                <input
                  type="text"
                  className="input input-sm font-mono flex-1"
                  placeholder="e.g. glpc-004-1"
                  value={gradeSlug}
                  onChange={(e) => setGradeSlug(e.target.value)}
                />
                <button className="btn btn-sm btn-light shrink-0" onClick={() => setGradeSlug(defaultGradeSlug)}>
                  Auto Slug
                </button>
              </div>
            </div>

            <div className="card p-3">
              <div className="flex justify-between items-center mb-2">
                <span className="text-xs font-semibold text-primary uppercase">
                  <i className="ki-filled ki-github text-sm me-1"></i> Git Global Config (Optional)
                </span>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="text"
                  className="input input-sm font-mono"
                  placeholder="git username"
                  value={gitUser}
                  onChange={(e) => setGitUser(e.target.value)}
                />
                <input
                  type="text"
                  className="input input-sm font-mono"
                  placeholder="git email"
                  value={gitEmail}
                  onChange={(e) => setGitEmail(e.target.value)}
                />
              </div>
            </div>

            <button className="btn btn-primary justify-center w-full font-semibold" onClick={() => executeRun()}>
              <i className="ki-filled ki-rocket me-1"></i> Run 4-Step Automated Flow
            </button>
          </div>
        </div>

        <div className="card card-compact">
          <div className="card-header">
            <h3 className="card-title text-xs font-semibold text-gray-900">
              <i className="ki-filled ki-book text-primary me-1.5"></i> Lab MD Instructions
            </h3>
            <div className="flex gap-1.5">
              <button className="btn btn-xs btn-info" onClick={() => executeRun("4step", true)}>
                Run MD
              </button>
              <button className="btn btn-xs btn-light" onClick={previewSteps}>
                Steps
              </button>
              <button className="btn btn-xs btn-light" onClick={() => setEditingMd((v) => !v)}>
                Edit MD
              </button>
            </div>
          </div>
          <div className="card-body flex flex-col gap-2">
            <div className="text-xs text-gray-500">
              Source: <span className="text-success font-medium">{mdSource}</span> ({labMd.length} chars) —{" "}
              <span className="badge badge-xs badge-outline">{solverMode}</span>
            </div>
            {!editingMd ? (
              <div className="kt-terminal p-2.5 overflow-y-auto" style={{ maxHeight: 130, whiteSpace: "pre-wrap" }}>
                {labMd || "(No Lab Markdown available for this lab yet. Click 'Edit MD' to paste one.)"}
              </div>
            ) : (
              <div>
                <textarea
                  className="textarea font-mono text-xs w-full"
                  style={{ height: 160 }}
                  value={mdDraft}
                  onChange={(e) => setMdDraft(e.target.value)}
                />
                <div className="flex justify-end gap-2 mt-2">
                  <button className="btn btn-xs btn-light" onClick={() => setEditingMd(false)}>
                    Cancel
                  </button>
                  <button className="btn btn-xs btn-primary" onClick={saveLabMd}>
                    Save Lab MD
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>

        <div className="card card-compact">
          <div className="card-header">
            <div className="flex items-center gap-2">
              <h3 className="card-title text-xs font-semibold text-gray-900">
                <i className="ki-filled ki-flask text-primary me-1.5"></i> Grader Test Cases
              </h3>
              <span className="badge badge-xs badge-outline">{labGrade.length} Cases</span>
            </div>
            <button className="btn btn-xs btn-light" onClick={() => setEditingGrade((v) => !v)}>
              Edit Grader
            </button>
          </div>
          <div className="card-body flex flex-col gap-2">
            {!editingGrade ? (
              <div className="kt-terminal p-2.5 overflow-y-auto" style={{ maxHeight: 140 }}>
                {labGrade.length === 0 ? (
                  <span className="text-gray-500">(No predefined test cases. Click 'Edit Grader' to define JSON.)</span>
                ) : (
                  labGrade.map((c, idx) => (
                    <div key={idx} style={{ marginBottom: 6, paddingBottom: 6, borderBottom: "1px dashed rgba(255,255,255,0.08)" }}>
                      <div style={{ fontWeight: 700, color: "#38bdf8" }}>{c.name}</div>
                      <div style={{ color: "#a7f3d0", fontSize: 10 }}>$ {c.cmd}</div>
                      <div style={{ color: "#fde047", fontSize: 10 }}>Expect: {String(c.expect || "")}</div>
                    </div>
                  ))
                )}
              </div>
            ) : (
              <div>
                <textarea
                  className="textarea font-mono text-xs w-full"
                  style={{ height: 180 }}
                  value={gradeDraft}
                  onChange={(e) => setGradeDraft(e.target.value)}
                />
                <div className="flex justify-end gap-2 mt-2">
                  <button className="btn btn-xs btn-light" onClick={() => setEditingGrade(false)}>
                    Cancel
                  </button>
                  <button className="btn btn-xs btn-primary" onClick={saveLabGrade}>
                    Save Grader
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      <div className="flex flex-col gap-4">
        <div className="card card-compact">
          <div className="card-header">
            <h3 className="card-title text-sm font-semibold text-gray-900">
              <i className="ki-filled ki-technology-2 text-primary me-1.5"></i> Live Execution Stream (SSE)
            </h3>
            <span className={liveBadge.cls}>{liveBadge.text}</span>
          </div>
          <div className="card-body">
            <div ref={logBoxRef} className="kt-terminal p-3.5 overflow-y-auto" style={{ height: 380, whiteSpace: "pre-wrap" }}>
              {logs.join("\n")}
            </div>
          </div>
        </div>

        <div className="card card-compact">
          <div className="card-header">
            <div className="flex items-center gap-2">
              <h3 className="card-title text-xs font-semibold text-gray-900">
                <i className="ki-filled ki-setting-4 text-primary me-1.5"></i> 1. Manual Test Cases (Manual Bash)
              </h3>
              <span className="badge badge-xs badge-outline">
                {passedManual.length} / {manualCases.length} Passed
              </span>
            </div>
            <button className="btn btn-xs btn-light" onClick={() => setShowCaseDetails((v) => !v)}>
              {showCaseDetails ? "Hide Details" : "Show Details"}
            </button>
          </div>
          <div className="card-body flex flex-col gap-3">
            <div className="case-badge-grid">
              <div className="card p-3" style={{ background: "var(--pass-bg)", borderColor: "var(--pass-border)" }}>
                <div className="flex justify-between items-center mb-1.5">
                  <span className="text-xs font-semibold text-success">Manual Cases Passed:</span>
                  <span className="badge badge-xs badge-success badge-outline">{passedManual.length}</span>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {passedManual.length === 0 ? (
                    <span className="text-xs text-gray-500">
                      {manualCases.length === 0 ? "No manual bash cases (using nusactl grade)" : "None"}
                    </span>
                  ) : (
                    passedManual.map((c) => (
                      <span key={c.case_index} className="badge badge-xs badge-success badge-outline">
                        Case {c.case_index}
                      </span>
                    ))
                  )}
                </div>
              </div>
              <div className="card p-3" style={{ background: "var(--fail-bg)", borderColor: "var(--fail-border)" }}>
                <div className="flex justify-between items-center mb-1.5">
                  <span className="text-xs font-semibold text-danger">Manual Cases Failed:</span>
                  <span className="badge badge-xs badge-danger badge-outline">{failedManual.length}</span>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {failedManual.length === 0 ? (
                    <span className="text-xs text-gray-500">None</span>
                  ) : (
                    failedManual.map((c) => (
                      <span key={c.case_index} className="badge badge-xs badge-danger badge-outline">
                        Case {c.case_index}
                      </span>
                    ))
                  )}
                </div>
              </div>
            </div>

            {showCaseDetails && manualCases.length > 0 && (
              <div className="kt-terminal overflow-y-auto p-2" style={{ maxHeight: 200 }}>
                {manualCases.map((c) => (
                  <div key={c.case_index} className="p-2 border-b border-gray-800 text-xs">
                    <div className="flex justify-between">
                      <strong>
                        Case {c.case_index}: {c.name}
                      </strong>
                      <span className={c.verdict === "PASS" ? "text-success" : "text-danger"}>{c.verdict}</span>
                    </div>
                    <div className="text-2xs text-gray-400">
                      Expect: {c.expect} | Actual: {c.stdout || "(empty)"}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        <div className="card card-compact">
          <div className="card-header">
            <div className="flex items-center gap-2">
              <h3 className="card-title text-xs font-semibold text-gray-900">
                <i className="ki-filled ki-rocket text-primary me-1.5"></i> 2. Automated Platform Grade (nusactl grade)
              </h3>
              <span className={toolResult.badgeCls}>{toolResult.badge}</span>
            </div>
            <div className="text-xs font-semibold text-gray-600">Score: {toolResult.score}</div>
          </div>
          <div className="card-body flex flex-col gap-3">
            <div className="case-badge-grid">
              <div className="card p-3" style={{ background: "var(--pass-bg)", borderColor: "var(--pass-border)" }}>
                <div className="flex justify-between items-center mb-1.5">
                  <span className="text-xs font-semibold text-success">nusactl Cases Passed:</span>
                  <span className="badge badge-xs badge-success badge-outline">{toolResult.passed.length}</span>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {toolResult.passed.length === 0 ? (
                    <span className="text-xs text-gray-500">None yet</span>
                  ) : (
                    toolResult.passed.map((num, i) => (
                      <span key={i} className="badge badge-xs badge-success badge-outline">
                        Case {num}
                      </span>
                    ))
                  )}
                </div>
              </div>
              <div className="card p-3" style={{ background: "var(--fail-bg)", borderColor: "var(--fail-border)" }}>
                <div className="flex justify-between items-center mb-1.5">
                  <span className="text-xs font-semibold text-danger">nusactl Cases Failed:</span>
                  <span className="badge badge-xs badge-danger badge-outline">{toolResult.failed.length}</span>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {toolResult.failed.length === 0 ? (
                    <span className="text-xs text-gray-500">None</span>
                  ) : (
                    toolResult.failed.map((num, i) => (
                      <span key={i} className="badge badge-xs badge-danger badge-outline">
                        Case {num}
                      </span>
                    ))
                  )}
                </div>
              </div>
            </div>
            {toolResult.cases && toolResult.cases.length > 0 && (
              <div className="kt-terminal overflow-y-auto p-2" style={{ maxHeight: 160 }}>
                {toolResult.cases.map((c, idx) => (
                  <div key={idx} className="p-2 border-b border-gray-800 text-xs flex justify-between items-center gap-2">
                    <span>{c.name}</span>
                    <span className={c.verdict === "PASS" ? "text-success font-bold" : "text-danger font-bold"}>
                      [{c.verdict}]
                    </span>
                  </div>
                ))}
              </div>
            )}
            <div className="kt-terminal p-3 overflow-y-auto" style={{ maxHeight: 160, whiteSpace: "pre-wrap" }}>
              {toolResult.output}
            </div>
          </div>
        </div>
      </div>
      </div>
    </div>
  );
}
