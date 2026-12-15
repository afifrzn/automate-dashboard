/**
 * Dashboard App — Reports, Exports & Analytics Page Controller.
 */

// ==================== 7.2 Overview View ====================
async function renderOverview() {
  const container = document.getElementById("view-overview");
  container.innerHTML = `<div style="color: var(--text-muted);">Loading overview metrics...</div>`;

  try {
    const res = await fetch(`${API_BASE}/overview`);
    const data = await res.json();

    container.innerHTML = `
      <div class="grid-cards">
        <div class="card p-5">
          <h3>Total Labs in Course</h3>
          <div class="metric-val">${data.total_labs}</div>
          <div class="metric-sub">${appState.selectedCourse ? appState.selectedCourse.toUpperCase() : 'NO COURSE SELECTED'}</div>
        </div>
        <div class="card p-5">
          <h3>Open Findings</h3>
          <div class="metric-val" style="color: #ef4444;">${data.open_findings}</div>
          <div class="metric-sub">Critical & High Grader/Course Defects</div>
        </div>
        <div class="card p-5">
          <h3>Validation Coverage</h3>
          <div class="metric-val" style="color: #4ade80;">3 States</div>
          <div class="metric-sub">Unsolved, Solved, Near-Miss Matrix</div>
        </div>
        <div class="card p-5">
          <h3>Manifest Freshness</h3>
          <div class="metric-val">${data.manifest_needs_verification == 0 ? "Clean" : data.manifest_needs_verification}</div>
          <div class="metric-sub">${data.manifest_needs_verification} components need source verification</div>
        </div>
      </div>

      <div style="display: flex; justify-content: space-between; align-items: center; margin-top: 25px; margin-bottom: 12px;">
        <h2 style="font-size: 16px;">Latest Grading Runs</h2>
        <button class="btn btn-primary" onclick="switchView('runs')">+ Launch New Run</button>
      </div>

      <table class="data-table table align-middle text-gray-700 font-medium text-sm">
        <thead>
          <tr>
            <th>Run ID</th>
            <th>Lab Target</th>
            <th>State</th>
            <th>Mode</th>
            <th>Verdict</th>
            <th>Score</th>
            <th>Executed At</th>
            <th>Action</th>
          </tr>
        </thead>
        <tbody>
          ${(data.latest_runs || []).map(r => `
            <tr>
              <td><code>${r.run_id}</code></td>
              <td>${r.lab_id}</td>
              <td><span class="badge badge-outline">${r.state}</span></td>
              <td>${r.mode}</td>
              <td>
                <span class="badge ${r.lab_verdict === 'PASS' ? 'badge-success badge-outline' : (r.lab_verdict === 'ERROR' ? 'badge-warning badge-outline' : 'badge-danger badge-outline')}">
                  ${r.lab_verdict || 'RUNNING'}
                </span>
              </td>
              <td><strong>${r.score_passed} / ${r.score_total}</strong></td>
              <td>${r.started_at ? r.started_at.substring(0, 19).replace('T', ' ') : '-'}</td>
              <td><button class="btn btn-light" onclick="viewRunDetail('${r.run_id}')">View Details</button></td>
            </tr>
          `).join('')}
        </tbody>
      </table>
    `;
  } catch (e) {
    container.innerHTML = `<div style="color: #ef4444;">Failed to load overview: ${e.message}</div>`;
  }
}


// ==================== 7.7 Run Detail Modal ====================
async function viewRunDetail(runId) {
  try {
    const res = await fetch(`${API_BASE}/runs/${runId}`);
    const run = await res.json();

    const drawer = document.getElementById("caseDrawer");
    const drawerTitle = document.getElementById("drawerCaseTitle");
    const drawerContent = document.getElementById("drawerContent");

    drawerTitle.textContent = `Run Detail: ${run.run_id}`;
    drawerContent.innerHTML = `
      <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 10px; margin-bottom: 16px; font-size: 13px;">
        <div><strong>State:</strong> <span class="badge badge-outline">${run.state}</span></div>
        <div><strong>Verdict:</strong> <span class="badge ${run.lab_verdict === 'PASS' ? 'badge-success badge-outline' : 'badge-danger badge-outline'}">${run.lab_verdict}</span></div>
        <div><strong>Score:</strong> ${run.score_passed} / ${run.score_total}</div>
        <div><strong>Validation:</strong> ${run.validation}</div>
      </div>

      <h4 style="font-size: 13px; text-transform: uppercase; color: var(--text-muted); margin-bottom: 8px;">Case Results (${(run.results || []).length})</h4>
      ${(run.results || []).map(r => `
        <div class="card p-5" style="margin-bottom: 12px;">
          <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 6px;">
            <strong>Case ${r.case_index}: ${escapeHtml(r.name)}</strong>
            <span class="badge ${r.verdict === 'PASS' ? 'badge-success badge-outline' : (r.verdict === 'ERROR' ? 'badge-warning badge-outline' : 'badge-danger badge-outline')}">${r.verdict}</span>
          </div>
          <div style="font-size: 12px; margin-bottom: 4px;">Expect: <code>${escapeHtml(r.expect)}</code> | Actual: <code>${escapeHtml(r.actual)}</code></div>
          <pre class="code-block" style="margin-top: 6px;">${escapeHtml(r.stdout || '(no stdout)')}</pre>
        </div>
      `).join('')}
    `;
    drawer.style.display = "flex";
  } catch (e) {
    showToast(`Failed to load run details: ${e.message}`);
  }
}

// ==================== 7.8 Validation Matrix ====================
async function renderValidationMatrix() {
  const container = document.getElementById("view-validation");
  container.innerHTML = `<div style="color: var(--text-muted);">Loading Validation Matrix...</div>`;

  try {
    const res = await fetch(`${API_BASE}/validation/matrix?course=${appState.selectedCourse}`);
    const matrix = await res.json();

    container.innerHTML = `
      <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 16px;">
        <div>
          <h2 style="font-size: 18px; font-weight: 700;">Three-State Validation Matrix (Section 7.8)</h2>
          <p style="color: var(--text-secondary); font-size: 12px;">
            Proves grader correctness: Unsolved (all required cases FAIL), Solved (all cases PASS), Near-Miss (target scenario FAILS).
          </p>
        </div>
      </div>

      <table class="data-table table align-middle text-gray-700 font-medium text-sm">
        <thead>
          <tr>
            <th>Lab</th>
            <th>Description</th>
            <th style="text-align: center;">Unsolved (Must Fail)</th>
            <th style="text-align: center;">Solved (Must Pass)</th>
            <th style="text-align: center;">Near-Miss (Defect Caught)</th>
          </tr>
        </thead>
        <tbody>
          ${matrix.map(m => {
            const u = m.states.unsolved;
            const s = m.states.solved;
            const n = m.states["near-miss"];

            return `
              <tr>
                <td><code>${m.chapter}.${m.part}</code></td>
                <td><strong>${escapeHtml(m.description)}</strong></td>
                <td style="text-align: center;">
                  ${renderMatrixBadge(u)}
                </td>
                <td style="text-align: center;">
                  ${renderMatrixBadge(s)}
                </td>
                <td style="text-align: center;">
                  ${renderMatrixBadge(n)}
                </td>
              </tr>
            `;
          }).join('')}
        </tbody>
      </table>
    `;
  } catch (e) {
    container.innerHTML = `<div style="color: #ef4444;">Failed to load matrix: ${e.message}</div>`;
  }
}

function renderMatrixBadge(cell) {
  if (!cell) return `<span class="badge badge-outline">NOT RUN</span>`;
  if (cell.result === "ok") {
    return `<span class="badge badge-success badge-outline" title="${escapeHtml(cell.reason)}">OK</span>`;
  } else {
    return `<span class="badge badge-danger badge-outline" title="${escapeHtml(cell.reason)}">VIOLATION</span>`;
  }
}

// ==================== 7.9 Cross-Check ====================
async function renderCrossCheck() {
  const container = document.getElementById("view-crosscheck");
  container.innerHTML = `
    <div style="margin-bottom: 16px;">
      <h2 style="font-size: 18px; font-weight: 700;">Manual SSH vs Tool (nusactl) Cross-Check (Section 7.9)</h2>
      <p style="color: var(--text-secondary); font-size: 12px;">Compares manual system checks against tool output. Disagreements are surfaced immediately.</p>
    </div>

    <div class="card p-5" style="border-left: 4px solid #4ade80; margin-bottom: 16px;">
      <div style="font-weight: 700;">Cross-Check Engine Active</div>
      <div style="font-size: 12px; color: var(--text-secondary); margin-top: 4px;">
        When runs are executed in 'both' mode, verdicts are matched per-case by index and name. Any discrepancy automatically offers 1-click promotion to Finding.
      </div>
    </div>
  `;
}

// ==================== 7.10 Findings Board ====================
async function renderFindings() {
  const container = document.getElementById("view-findings");
  container.innerHTML = `<div style="color: var(--text-muted);">Loading Findings Board...</div>`;

  try {
    const res = await fetch(`${API_BASE}/findings`);
    const findings = await res.json();

    const openList = findings.filter(f => f.status === "open");
    const confirmedList = findings.filter(f => f.status === "confirmed");
    const fixedList = findings.filter(f => f.status === "fixed");

    container.innerHTML = `
      <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 16px;">
        <div>
          <h2 style="font-size: 18px; font-weight: 700;">Findings & Defects Board (Section 7.10)</h2>
          <p style="color: var(--text-secondary); font-size: 12px;">Evidence-based tracking of grader, lab, and course defects.</p>
        </div>
        <button class="btn btn-primary" onclick="createNewFindingModal()">+ Add New Finding</button>
      </div>

      <div class="kanban-board">
        <div class="kanban-col">
          <h4>Open (${openList.length})</h4>
          ${openList.map(f => renderFindingCard(f)).join('')}
        </div>
        <div class="kanban-col">
          <h4>Confirmed by Run (${confirmedList.length})</h4>
          ${confirmedList.map(f => renderFindingCard(f)).join('')}
        </div>
        <div class="kanban-col">
          <h4>Fixed / Remediated (${fixedList.length})</h4>
          ${fixedList.map(f => renderFindingCard(f)).join('')}
        </div>
      </div>
    `;
  } catch (e) {
    container.innerHTML = `<div style="color: #ef4444;">Failed to load findings: ${e.message}</div>`;
  }
}

function renderFindingCard(f) {
  const isConfirmed = Boolean(f.confirmed);
  return `
    <div class="kanban-card">
      <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 6px;">
        <span class="badge ${f.priority === 'critical' ? 'badge-danger badge-outline' : (f.priority === 'high' ? 'badge-warning badge-outline' : 'badge-outline')}">
          ${f.priority}
        </span>
        <span class="badge ${isConfirmed ? 'badge-success badge-outline' : 'badge-outline'}">
          ${isConfirmed ? 'Confirmed' : 'Unconfirmed'}
        </span>
      </div>
      <div style="font-weight: 600; font-size: 13px; margin-bottom: 4px;">${escapeHtml(f.title)}</div>
      <div style="font-size: 11px; color: var(--text-muted); margin-bottom: 6px;">Loc: ${escapeHtml(f.location)}</div>
      <div style="font-size: 12px; color: var(--text-secondary);">${escapeHtml(f.evidence || '')}</div>
      <div style="display: flex; justify-content: flex-end; gap: 6px; margin-top: 10px;">
        ${!isConfirmed ? `<button class="btn btn-light" style="font-size: 10px; padding: 2px 6px;" onclick="confirmFinding('${f.id}')">Confirm</button>` : ''}
        ${f.status !== 'fixed' ? `<button class="btn btn-primary" style="font-size: 10px; padding: 2px 6px;" onclick="markFindingFixed('${f.id}')">Mark Fixed</button>` : ''}
      </div>
    </div>
  `;
}

function confirmFinding(id) {
  fetch(`${API_BASE}/findings/${id}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ confirmed: 1, status: "confirmed" })
  }).then(() => renderFindings());
}

function markFindingFixed(id) {
  fetch(`${API_BASE}/findings/${id}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ status: "fixed" })
  }).then(() => renderFindings());
}

function promoteIssueToFinding(ruleId, message) {
  fetch(`${API_BASE}/findings`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      type: "grader_defect",
      priority: ruleId === "GL01" || ruleId === "GL08" || ruleId === "GL12" ? "critical" : "high",
      title: `${ruleId}: ${message}`,
      location: "dok8s course export",
      evidence: `Static lint detection: ${ruleId}`,
      confirmed: 0
    })
  }).then(() => showToast(`Promoted ${ruleId} to Finding!`));
}

// ==================== 7.11 Course Audit Workspace ====================
async function renderAuditWorkspace() {
  const container = document.getElementById("view-audit");
  container.innerHTML = `<div style="color: var(--text-muted);">Loading Course Audit Workspace...</div>`;

  try {
    const res = await fetch(`${API_BASE}/audit`);
    const audits = await res.json();

    container.innerHTML = `
      <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 16px;">
        <div>
          <h2 style="font-size: 18px; font-weight: 700;">Course Audit Workspace (Section 7.11 / Course Baseline)</h2>
          <p style="color: var(--text-secondary); font-size: 12px;">Review modules against industry practice using closed status vocabulary and registered sources.</p>
        </div>
        <button class="btn btn-light" onclick="exportAuditMarkdown()">Export Audit Document (Markdown)</button>
      </div>

      <div style="display: flex; flex-direction: column; gap: 16px;">
        ${audits.map(a => `
          <div class="card p-5">
            <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 10px;">
              <div>
                <strong style="font-size: 15px;">Module Audit: ${a.ref} (${a.language.toUpperCase()})</strong>
                <span class="badge badge-info" style="margin-left: 8px;">${a.review_state}</span>
              </div>
              <span class="badge badge-success badge-outline">${a.status_key}</span>
            </div>

            <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 16px; margin-top: 10px; font-size: 13px;">
              <div style="background-color: var(--bg-primary); border: 1px solid var(--border-color); border-radius: 6px; padding: 12px;">
                <h4 style="color: #4ade80; font-size: 12px; margin-bottom: 6px; text-transform: uppercase;">Tetap Dipertahankan (Keep)</h4>
                <div style="white-space: pre-wrap; font-size: 12px;">${escapeHtml(a.keep_text || '')}</div>
              </div>

              <div style="background-color: var(--bg-primary); border: 1px solid var(--border-color); border-radius: 6px; padding: 12px;">
                <h4 style="color: #fbbf24; font-size: 12px; margin-bottom: 6px; text-transform: uppercase;">Perlu Diperbarui (Update)</h4>
                <div style="white-space: pre-wrap; font-size: 12px;">${escapeHtml(a.update_text || '')}</div>
              </div>
            </div>

            ${a.findings_text ? `
              <div style="margin-top: 10px; font-size: 12px;">
                <strong>Temuan pada materi existing:</strong> ${escapeHtml(a.findings_text)}
              </div>
            ` : ''}

            ${a.suggested_grading ? `
              <div style="margin-top: 6px; font-size: 12px;">
                <strong>Grading yang disarankan:</strong> ${escapeHtml(a.suggested_grading)}
              </div>
            ` : ''}
          </div>
        `).join('')}
      </div>
    `;
  } catch (e) {
    container.innerHTML = `<div style="color: #ef4444;">Failed to load audit: ${e.message}</div>`;
  }
}

function exportAuditMarkdown() {
  window.open(`${API_BASE}/reports/audit/${appState.selectedCourse}?lang=${appState.contentLanguage}`, "_blank");
}


// ==================== 7.14 Version Manifest ====================
async function renderManifest() {
  const container = document.getElementById("view-manifest");
  container.innerHTML = `<div style="color: var(--text-muted);">Loading Version Manifest...</div>`;

  try {
    const res = await fetch(`${API_BASE}/manifest`);
    const rows = await res.json();

    container.innerHTML = `
      <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 16px;">
        <div>
          <h2 style="font-size: 18px; font-weight: 700;">Version Manifest — Single Source of Truth (Section 7.14 / Sec 4.4)</h2>
          <p style="color: var(--text-secondary); font-size: 12px;">Official verified versions for all labs and graders. Graders compare against the manifest.</p>
        </div>
      </div>

      <div class="card p-5" style="margin-bottom: 16px;">
        <h4 style="font-size: 12px; text-transform: uppercase; color: var(--text-muted); margin-bottom: 8px;">Impact Search (FR-AUD-05 / Sec 9.5)</h4>
        <div style="display: flex; gap: 10px;">
          <input type="text" id="impactSearchInput" placeholder="Enter component or version (e.g. v1.28.2 or nginx)..." style="flex: 1;">
          <button class="btn btn-primary" onclick="executeImpactSearch()">Search Course Impact</button>
        </div>
        <div id="impactResultsBox" style="margin-top: 10px; display: none;"></div>
      </div>

      <table class="data-table table align-middle text-gray-700 font-medium text-sm">
        <thead>
          <tr>
            <th>Component</th>
            <th>Course Baseline</th>
            <th>Verified Stable</th>
            <th>Channel / Arch</th>
            <th>Source Code</th>
            <th>Decision</th>
            <th>Check Date</th>
            <th>Status</th>
          </tr>
        </thead>
        <tbody>
          ${rows.map(r => `
            <tr>
              <td><strong>${escapeHtml(r.component)}</strong></td>
              <td><code>${escapeHtml(r.course_baseline)}</code></td>
              <td><strong style="color: #4ade80;">${escapeHtml(r.verified_stable)}</strong></td>
              <td>${r.channel} / ${r.arch || 'amd64'}</td>
              <td><span class="badge badge-outline">${r.source_code || 'none'}</span></td>
              <td>${escapeHtml(r.decision || '')}</td>
              <td>${r.check_date}</td>
              <td>
                <span class="badge ${r.status === 'verified' ? 'badge-success badge-outline' : 'badge-warning badge-outline'}">${r.status}</span>
              </td>
            </tr>
          `).join('')}
        </tbody>
      </table>
    `;
  } catch (e) {
    container.innerHTML = `<div style="color: #ef4444;">Failed to load manifest: ${e.message}</div>`;
  }
}

async function executeImpactSearch() {
  const token = document.getElementById("impactSearchInput").value.trim();
  if (!token) return;

  const box = document.getElementById("impactResultsBox");
  box.style.display = "block";
  box.innerHTML = `<div style="color: var(--text-muted);">Searching impact across all labs, cases, hints, and content...</div>`;

  try {
    const res = await fetch(`${API_BASE}/manifest/impact`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token: token })
    });
    const data = await res.json();

    if (data.matches.length === 0) {
      box.innerHTML = `<div style="color: #4ade80;">No impact references found for '${escapeHtml(token)}'. Clean propagation.</div>`;
    } else {
      box.innerHTML = `
        <div style="font-weight: 700; color: #fbbf24; margin-bottom: 6px;">
          Found ${data.total_matches} affected locations that reference '${escapeHtml(token)}' (KL07 blocks approval until resolved):
        </div>
        <div style="max-height: 200px; overflow-y: auto;">
          ${data.matches.map(m => `
            <div style="padding: 6px; background-color: var(--bg-tertiary); border-radius: 4px; font-size: 11px; margin-bottom: 4px;">
              <strong>[${m.type}]</strong> ${escapeHtml(m.location)}: <code>${escapeHtml(m.text)}</code>
            </div>
          `).join('')}
        </div>
      `;
    }
  } catch (e) {
    box.innerHTML = `<div style="color: #ef4444;">Search failed: ${e.message}</div>`;
  }
}

// ==================== 7.15 Quizzes ====================
async function renderQuizzes() {
  const container = document.getElementById("view-quizzes");
  container.innerHTML = `<div style="color: var(--text-muted);">Loading Quiz Review...</div>`;

  try {
    const res = await fetch(`${API_BASE}/quizzes`);
    const quizzes = await res.json();

    container.innerHTML = `
      <div style="margin-bottom: 16px;">
        <h2 style="font-size: 18px; font-weight: 700;">Quiz Review & Flag Assistant (Section 7.15 / Sec 11)</h2>
        <p style="color: var(--text-secondary); font-size: 12px;">Flags questions with absolute statements, default ports, and outdated vendor behaviors.</p>
      </div>

      <table class="data-table table align-middle text-gray-700 font-medium text-sm">
        <thead>
          <tr>
            <th>Quiz / Question ID</th>
            <th>Problem (Identified Defect)</th>
            <th>Update (Correct Concept)</th>
          </tr>
        </thead>
        <tbody>
          ${quizzes.map(q => `
            <tr>
              <td><code>${q.question_id}</code></td>
              <td style="color: #f87171;">${escapeHtml(q.problem)}</td>
              <td style="color: #4ade80;">${escapeHtml(q.update_text)}</td>
            </tr>
          `).join('')}
        </tbody>
      </table>
    `;
  } catch (e) {
    container.innerHTML = `<div style="color: #ef4444;">Failed to load quizzes: ${e.message}</div>`;
  }
}

// ==================== 7.17 Reports ====================
function renderReports() {
  const container = document.getElementById("view-reports");
  container.innerHTML = `
    <div class="flex flex-col gap-5">
      <div class="card card-compact">
        <div class="card-header flex-wrap gap-2">
          <div class="flex flex-col gap-0.5">
            <h3 class="card-title text-base font-semibold text-gray-900">
              <i class="ki-filled ki-chart-line text-primary me-1.5"></i> Reports &amp; Exports (Section 7.17 / Sec 13)
            </h3>
            <span class="text-xs text-gray-600">Export Lab Reports, Course Audit Documents, JUnit XML for CI, and Patched Course Export.</span>
          </div>
          <div class="flex items-center gap-2">
            <label class="form-label text-xs text-gray-600" style="width: auto;">Select Lab:</label>
            <select id="reportLabSelect" class="select select-sm" style="min-width: 240px;">
              ${(appState.labs || []).map(l => `<option value="${l.id}">${escapeHtml(l.description)} (${l.chapter}.${l.part})</option>`).join('') || '<option value="">(No labs loaded)</option>'}
            </select>
          </div>
        </div>
      </div>

      <div class="grid-cards">
        <div class="card card-compact">
          <div class="card-header">
            <h3 class="card-title text-sm font-semibold text-gray-900">Lab Test Report</h3>
            <span class="badge badge-xs badge-primary badge-outline">Markdown</span>
          </div>
          <div class="card-body text-xs text-gray-600">
            Summary, case results, 3-state validation matrix, cross-check status, findings, and redacted debug logs.
          </div>
          <div class="card-footer">
            <button class="btn btn-sm btn-primary w-full justify-center" onclick="exportLabReport()">
              Download Markdown Report
            </button>
          </div>
        </div>

        <div class="card card-compact">
          <div class="card-header">
            <h3 class="card-title text-sm font-semibold text-gray-900">JUnit XML Export</h3>
            <span class="badge badge-xs badge-info badge-outline">CI / XML</span>
          </div>
          <div class="card-body text-xs text-gray-600">
            Standard JUnit XML test suite per lab and test case per grade check. ERROR mapped to error, FAIL to failure.
          </div>
          <div class="card-footer">
            <button class="btn btn-sm btn-light w-full justify-center" onclick="exportJUnitXml()">
              Download JUnit XML
            </button>
          </div>
        </div>

        <div class="card card-compact">
          <div class="card-header">
            <h3 class="card-title text-sm font-semibold text-gray-900">Course Audit Document</h3>
            <span class="badge badge-xs badge-success badge-outline">Markdown</span>
          </div>
          <div class="card-body text-xs text-gray-600">
            Full course audit document following Course Baseline Section 6 structure in the active content language.
          </div>
          <div class="card-footer">
            <button class="btn btn-sm btn-primary w-full justify-center" onclick="exportAuditMarkdown()">
              Download Audit Markdown
            </button>
          </div>
        </div>

        <div class="card card-compact">
          <div class="card-header">
            <h3 class="card-title text-sm font-semibold text-gray-900">Patched Course Export</h3>
            <span class="badge badge-xs badge-warning badge-outline">JSON</span>
          </div>
          <div class="card-body text-xs text-gray-600">
            Applies approved grader revisions only and generates a deterministic patched course export JSON package.
          </div>
          <div class="card-footer">
            <button class="btn btn-sm btn-light w-full justify-center" onclick="exportPatchedCourseJson()">
              Download Patched Export
            </button>
          </div>
        </div>
      </div>

      <!-- Secondary Audit & Verification Workspaces -->
      <div class="card card-compact">
        <div class="card-header">
          <h3 class="card-title text-sm font-semibold text-gray-900">
            <i class="ki-filled ki-element-11 text-primary me-1.5"></i> Audit &amp; Verification Sub-Views
          </h3>
          <span class="badge badge-xs badge-outline">Secondary Modules</span>
        </div>
        <div class="card-body flex flex-wrap gap-2">
          <button class="btn btn-sm btn-light" onclick="switchView('overview')">Overview Metrics</button>
          <button class="btn btn-sm btn-light" onclick="switchView('validation')">3-State Validation Matrix</button>
          <button class="btn btn-sm btn-light" onclick="switchView('findings')">Findings &amp; Defects Board</button>
          <button class="btn btn-sm btn-light" onclick="switchView('audit')">Course Audit Workspace</button>
          <button class="btn btn-sm btn-light" onclick="switchView('manifest')">Version Manifest</button>
          <button class="btn btn-sm btn-light" onclick="switchView('settings')">Activity Log &amp; Settings</button>
        </div>
      </div>
    </div>
  `;
}

function exportLabReport() {
  const sel = document.getElementById("reportLabSelect");
  const labId = (sel && sel.value) ? sel.value : (appState.labs[0] && appState.labs[0].id);
  if (labId) {
    window.open(`${API_BASE}/reports/lab/${labId}?format=md`, "_blank");
  } else {
    showToast("No lab available to export.");
  }
}

function exportJUnitXml() {
  const sel = document.getElementById("reportLabSelect");
  const labId = (sel && sel.value) ? sel.value : (appState.labs[0] && appState.labs[0].id);
  if (labId) {
    window.open(`${API_BASE}/reports/lab/${labId}?format=junit`, "_blank");
  } else {
    showToast("No lab available to export.");
  }
}

function exportPatchedCourseJson() {
  window.open(`${API_BASE}/courses/${appState.selectedCourse}/export?patched=true`, "_blank");
}

// ==================== 7.18 Settings ====================
async function renderSettings() {
  const container = document.getElementById("view-settings");
  container.innerHTML = `<div style="color: var(--text-muted);">Loading Settings...</div>`;

  try {
    const res = await fetch(`${API_BASE}/activity`);
    const logs = await res.json();

    container.innerHTML = `
      <div style="margin-bottom: 16px;">
        <h2 style="font-size: 18px; font-weight: 700;">Settings & RBAC (Section 7.18 / Sec 3)</h2>
        <p style="color: var(--text-secondary); font-size: 12px;">System settings, SSH targets, secret references, and immutable activity logs.</p>
      </div>

      <div class="card p-5" style="margin-bottom: 20px;">
        <h4 style="font-size: 13px; text-transform: uppercase; color: var(--text-muted); margin-bottom: 10px;">Targets & SSH Configuration</h4>
        <div style="font-size: 12px; color: var(--text-secondary);">
          Targets configured: ${appState.targets.map(t => `<strong>${t.name}</strong> (${t.host}) [${t.modifiable ? 'MODIFIABLE' : 'IMMUTABLE'}]`).join(', ')}
        </div>
      </div>

      <div class="card p-5">
        <h4 style="font-size: 13px; text-transform: uppercase; color: var(--text-muted); margin-bottom: 10px;">Activity Log (Immutable)</h4>
        <table class="data-table table align-middle text-gray-700 font-medium text-sm">
          <thead>
            <tr>
              <th>Timestamp</th>
              <th>User</th>
              <th>Action</th>
              <th>Entity</th>
              <th>Details</th>
            </tr>
          </thead>
          <tbody>
            ${logs.map(l => `
              <tr>
                <td><code>${l.created_at.substring(0, 19).replace('T', ' ')}</code></td>
                <td><span class="badge badge-outline">${l.user_id}</span></td>
                <td><strong>${l.action}</strong></td>
                <td>${l.entity_type} (${l.entity_id})</td>
                <td><pre style="font-size: 10px; margin: 0;">${escapeHtml(l.after_value || '-')}</pre></td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      </div>
    `;
  } catch (e) {
    container.innerHTML = `<div style="color: #ef4444;">Failed to load settings: ${e.message}</div>`;
  }
}



function renderReportsPage() {
  const params = new URLSearchParams(window.location.search);
  const tab = params.get('tab') || 'reports';
  const map = {
    reports: renderReports,
    overview: renderOverview,
    validation: renderValidationMatrix,
    crosscheck: renderCrossCheck,
    findings: renderFindings,
    audit: renderAuditWorkspace,
    manifest: renderManifest,
    quizzes: renderQuizzes,
    settings: renderSettings
  };
  const mainSection = document.getElementById('view-reports');
  if (tab !== 'reports' && mainSection) {
    mainSection.innerHTML = `<div class="mb-4 flex items-center justify-between"><button class="btn btn-xs btn-light" onclick="window.location.href='reports.html'"><i class="ki-filled ki-arrow-left me-1"></i> Back to Reports &amp; Exports</button></div><div id="view-${tab}"></div>`;
  }
  const fn = map[tab] || renderReports;
  fn();
}
window.renderPage = renderReportsPage;
