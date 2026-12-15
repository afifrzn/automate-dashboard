/**
 * Dashboard App — Run Console Page Controller.
 */

// ==================== 7.6 Run Console ====================
function prepareRunForLab(labId, caseIndex = null) {
  closeCaseDrawer();
  const currentPageView = document.body && document.body.getAttribute("data-page-view");
  if (currentPageView && currentPageView !== "runs") {
    window.location.href = `runs.html?lab=${encodeURIComponent(labId)}`;
    return;
  }
  switchView("runs");
  setTimeout(() => {
    const select = document.getElementById("runLabSelect");
    if (select) {
      select.value = labId;
      loadLabMdForSelectedLab();
    }
  }, 100);
}

function onRunStateChange() {
  const state = document.getElementById("runStateSelect").value;
  const cb = document.getElementById("runFollowLabMdCheckbox");
  if (cb) {
    cb.checked = (state === "solved" || state === "final");
  }
}

async function renderRuns() {
  const container = document.getElementById("view-runs");
  if (appState.selectedCourse && (!appState.labs || appState.labs.length === 0)) {
    try {
      const res = await fetch(`${API_BASE}/courses/${encodeURIComponent(appState.selectedCourse)}/labs`);
      if (res.ok) {
        const data = await res.json();
        appState.labs = Array.isArray(data) ? data : [];
      }
    } catch (e) {
      console.error("Failed to load labs for Run Console", e);
    }
  }
  const urlLabId = new URLSearchParams(window.location.search).get("lab");
  container.innerHTML = `
    <div class="runs-layout-grid">
      <!-- Left: Run Configuration Console (Metronic Card) -->
      <div class="flex flex-col gap-4">
        <div class="card card-compact">
          <div class="card-header">
            <h3 class="card-title text-sm font-semibold text-gray-900">
              <i class="ki-filled ki-rocket text-primary me-1.5"></i> Launch Grading Run
            </h3>
            <span class="badge badge-xs badge-primary badge-outline">4-Step Pipeline</span>
          </div>
          <div class="card-body flex flex-col gap-3">
            <div class="flex flex-col gap-1">
              <label class="form-label text-xs text-gray-600">Target Lab:</label>
              <select id="runLabSelect" class="select select-sm" onchange="loadLabMdForSelectedLab()">
                ${appState.labs.length > 0 ? appState.labs.map(l => `<option value="${l.id}" ${urlLabId === l.id ? 'selected' : ''}>${escapeHtml(l.description || l.title || l.id)} (${l.chapter}.${l.part})</option>`).join('') : '<option value="">(No labs loaded for this course)</option>'}
              </select>
            </div>

            <div class="flex flex-col gap-1">
              <label class="form-label text-xs text-primary font-semibold">Workflow Mode:</label>
              <select id="runWorkflowSelect" class="select select-sm">
                <option value="4step" selected>4-Step Pipeline: Baseline &rarr; Solve &rarr; Manual &rarr; nusactl</option>
                <option value="standard">Standard Run (Single Mode)</option>
              </select>
            </div>

            <div class="grid grid-cols-2 gap-2.5">
              <div class="flex flex-col gap-1">
                <label class="form-label text-xs text-gray-600">Target VM:</label>
                <select id="runTargetSelect" class="select select-sm">
                  ${appState.targets.map(t => `<option value="${t.id}">${t.name} [${t.modifiable ? 'MOD' : 'IMM'}]</option>`).join('')}
                </select>
              </div>
              <div class="flex flex-col gap-1">
                <label class="form-label text-xs text-gray-600">Validation State:</label>
                <select id="runStateSelect" class="select select-sm" onchange="onRunStateChange()">
                  <option value="unsolved">Unsolved (Must FAIL)</option>
                  <option value="solved" selected>Solved (Must PASS)</option>
                  <option value="near-miss">Near-Miss</option>
                  <option value="final">Final Run (Auto-Solve Unsolved &rarr; SOLVED)</option>
                </select>
              </div>
            </div>

            <!-- AI Solver: Follow Lab MD instructions or Solve Challenge Requirements checkbox -->
            <div class="card p-3 bg-light-active border border-gray-200">
              <label class="checkbox-group cursor-pointer">
                <input type="checkbox" id="runFollowLabMdCheckbox" class="checkbox checkbox-sm" checked>
                <span class="checkbox-label font-semibold text-xs text-gray-900">
                  AI Solver: Follow Instructions, Solve Challenge &amp; Auto-Fix Unsolved Cases
                </span>
              </label>
              <div class="text-xs text-gray-600 mt-1">
                Reads step-by-step Lab MD instructions <em>or</em> synthesizes solution steps from Challenge Requirements &amp; Grader Test Cases. If any case remains unsolved during Final Run, AI iteratively remediates each failed case until its status is <strong>SOLVED</strong>.
              </div>
            </div>

            <div class="grid grid-cols-2 gap-2.5">
              <div class="flex flex-col gap-1">
                <label class="form-label text-xs text-gray-600">Execution Mode:</label>
                <select id="runModeSelect" class="select select-sm">
                  <option value="manual">Manual SSH</option>
                  <option value="tool">Tool (nusactl)</option>
                  <option value="both" selected>Both &amp; Cross-Check</option>
                </select>
              </div>
              <div class="flex flex-col gap-1">
                <label class="form-label text-xs text-gray-600">Variables:</label>
                <input type="text" id="runVarsInput" class="input input-sm" placeholder="$NUSA_USERNAME=nusa">
              </div>
            </div>

            <div class="flex flex-col gap-1">
              <label class="form-label text-xs text-gray-600">Platform Grade Slug (<code>nusactl grade &lt;slug&gt;</code>):</label>
              <div class="flex gap-1.5">
                <input type="text" id="runGradeSlugInput" class="input input-sm font-mono flex-1" placeholder="e.g. glpc-004-1, glpc-009-5">
                <button class="btn btn-sm btn-light shrink-0" onclick="resetToDefaultGradeSlug()" title="Reset to auto-resolved slug">Auto Slug</button>
              </div>
            </div>

            <!-- Git Global Config Credentials Inputs (Optional) -->
            <div id="gitConfigBox" class="card p-3">
              <div class="flex justify-between items-center mb-2">
                <span class="text-xs font-semibold text-primary uppercase">
                  <i class="ki-filled ki-github text-sm me-1"></i> Git Global Config <span class="text-2xs font-normal text-gray-500">(Optional)</span>
                </span>
                <span id="gitConfigStatusNote" class="text-2xs text-gray-500">Auto-detected from lab</span>
              </div>
              <div class="grid grid-cols-2 gap-2">
                <div class="flex flex-col gap-1">
                  <label class="form-label text-2xs text-gray-600">username akun git:</label>
                  <input type="text" id="runGitUserInput" class="input input-sm font-mono" value="${escapeHtml(localStorage.getItem('gitUsername') || '')}" placeholder="e.g. afifr">
                </div>
                <div class="flex flex-col gap-1">
                  <label class="form-label text-2xs text-gray-600">email akun git:</label>
                  <input type="text" id="runGitEmailInput" class="input input-sm font-mono" value="${escapeHtml(localStorage.getItem('gitEmail') || '')}" placeholder="e.g. afifr@aditraining.id">
                </div>
              </div>
            </div>

            <button class="btn btn-primary justify-center w-full font-semibold" onclick="executeGradingRun()">
              <i class="ki-filled ki-rocket"></i> Run 4-Step Automated Flow
            </button>
          </div>
        </div>

        <!-- Lab MD Preview & Custom Editor Card -->
        <div class="card card-compact">
          <div class="card-header">
            <h3 class="card-title text-xs font-semibold text-gray-900"><i class="ki-filled ki-book text-primary me-1.5"></i> Lab MD Instructions</h3>
            <div class="flex gap-1.5">
              <button class="btn btn-xs btn-info" onclick="runDirectFromMd()" title="Run 4-Step Pipeline directly from this Markdown">Run MD</button>
              <button class="btn btn-xs btn-light" onclick="previewParsedLabSteps()" title="Preview executable commands extracted by AI">Steps</button>
              <button class="btn btn-xs btn-light" onclick="toggleEditLabMd()" title="Edit or paste custom Markdown instructions">Edit MD</button>
            </div>
          </div>
          <div class="card-body flex flex-col gap-2">
            <div id="labMdInfo" class="text-xs text-gray-500">Loading Lab MD...</div>
            <div id="labMdPreview" class="kt-terminal p-2.5 overflow-y-auto" style="max-height: 130px; white-space: pre-wrap;"></div>
            <div id="labMdEditorContainer" style="display: none;">
              <textarea id="labMdEditorInput" class="textarea font-mono text-xs w-full" style="height: 160px;" placeholder="Paste or edit Lab Markdown here..."></textarea>
              <div class="flex justify-end gap-2 mt-2">
                <button class="btn btn-xs btn-light" onclick="toggleEditLabMd()">Cancel</button>
                <button class="btn btn-xs btn-primary" onclick="saveCustomLabMd()"><i class="ki-filled ki-check me-1"></i> Save Lab MD</button>
              </div>
            </div>
          </div>
        </div>

        <!-- Dynamic Grader Test Cases Card (Non-hardcoded) -->
        <div class="card card-compact">
          <div class="card-header">
            <div class="flex items-center gap-2">
              <h3 class="card-title text-xs font-semibold text-gray-900"><i class="ki-filled ki-flask text-primary me-1.5"></i> Grader Test Cases</h3>
              <span id="labGradeCountBadge" class="badge badge-xs badge-outline">0 Cases</span>
            </div>
            <button class="btn btn-xs btn-light" onclick="toggleEditLabGrade()" title="Edit or paste dynamic test cases JSON">Edit Grader</button>
          </div>
          <div class="card-body flex flex-col gap-2">
            <div id="labGradeInfo" class="text-xs text-gray-500">Dynamic test cases loaded from lab configuration</div>
            <div id="labGradePreview" class="kt-terminal p-2.5 overflow-y-auto" style="max-height: 140px;"></div>
            <div id="labGradeEditorContainer" style="display: none;">
              <textarea id="labGradeEditorInput" class="textarea font-mono text-xs w-full" style="height: 180px;" placeholder='Paste or edit Grader Test Cases JSON, e.g. [{"name": "case 1...", "cmd": "...", "expect": "..."}]'></textarea>
              <div class="flex justify-end gap-2 mt-2">
                <button class="btn btn-xs btn-light" onclick="toggleEditLabGrade()">Cancel</button>
                <button class="btn btn-xs btn-primary" onclick="saveCustomLabGrade()"><i class="ki-filled ki-check me-1"></i> Save Grader</button>
              </div>
            </div>
          </div>
        </div>
      </div>

      <!-- Right: Live Progress & Output Console (Metronic Card) -->
      <div class="flex flex-col gap-4">
        <div class="card card-compact">
          <div class="card-header">
            <h3 class="card-title text-sm font-semibold text-gray-900">
              <i class="ki-filled ki-technology-2 text-primary me-1.5"></i> Live Execution Stream (SSE)
            </h3>
            <span id="runLiveBadge" class="badge badge-sm badge-outline">Idle</span>
          </div>
          <div class="card-body">
            <div id="runProgressBox" class="kt-terminal p-3.5 overflow-y-auto" style="height: 380px;">
              <div class="text-gray-500">Select options on the left and click "Run 4-Step Automated Flow" to watch live results stream in real-time...</div>
            </div>
          </div>
        </div>

        <!-- Live SSE Case Breakdown (Divided: 1. Manual Bash, 2. Automated nusactl) -->
        <div id="liveResultsPanel" class="flex flex-col gap-4">

          <!-- SECTION 1: MANUAL BASH TEST CASES -->
          <div class="card card-compact">
            <div class="card-header">
              <div class="flex items-center gap-2">
                <h3 class="card-title text-xs font-semibold text-gray-900">
                  <i class="ki-filled ki-setting-4 text-primary me-1.5"></i> 1. Manual Test Cases (Manual Bash)
                </h3>
                <span id="liveCaseStatsSummary" class="badge badge-xs badge-outline">0 / 0 Cases</span>
              </div>
              <div id="liveOverallPill" class="text-xs font-semibold text-gray-500">
                Awaiting manual execution...
              </div>
            </div>

            <div class="card-body flex flex-col gap-3">
              <!-- Manual Pass / Fail Badges Row -->
              <div class="case-badge-grid">
                <!-- Passed Cases Box -->
                <div class="card p-3" style="background: var(--pass-bg); border-color: var(--pass-border);">
                  <div class="flex justify-between items-center mb-1.5">
                    <span class="text-xs font-semibold text-success">
                      <i class="ki-filled ki-check-circle text-success me-1"></i> Manual Cases Passed:
                    </span>
                    <span id="passedCountBadge" class="badge badge-xs badge-success badge-outline">0</span>
                  </div>
                  <div id="passedCasesPills" class="flex flex-wrap gap-1.5 items-center" style="min-height: 22px;">
                    <span class="text-xs text-gray-500">None yet</span>
                  </div>
                </div>

                <!-- Failed Cases Box -->
                <div class="card p-3" style="background: var(--fail-bg); border-color: var(--fail-border);">
                  <div class="flex justify-between items-center mb-1.5">
                    <span class="text-xs font-semibold text-danger">
                      <i class="ki-filled ki-cross-circle text-danger me-1"></i> Manual Cases Failed:
                    </span>
                    <span id="failedCountBadge" class="badge badge-xs badge-danger badge-outline">0</span>
                  </div>
                  <div id="failedCasesPills" class="flex flex-wrap gap-1.5 items-center" style="min-height: 22px;">
                    <span class="text-xs text-gray-500">None yet</span>
                  </div>
                </div>
              </div>

              <!-- Detailed Case Output Inspection Container -->
              <div>
                <div class="flex justify-between items-center mb-1.5">
                  <span class="text-2xs font-semibold text-gray-600 uppercase">Manual Case Outputs &amp; Inspection:</span>
                  <button class="btn btn-xs btn-light" onclick="toggleLiveCaseDetails()" id="liveDetailsToggleBtn">Hide Details</button>
                </div>
                <div id="liveCasesTable" class="kt-terminal overflow-y-auto" style="max-height: 200px;">
                  <div class="p-3 text-gray-500 text-xs text-center">Case outputs and command diagnostics will appear here live...</div>
                </div>
              </div>
            </div>
          </div>

          <!-- SECTION 2: AUTOMATED PLATFORM GRADE (nusactl grade) -->
          <div class="card card-compact">
            <div class="card-header">
              <div class="flex items-center gap-2">
                <h3 class="card-title text-xs font-semibold text-gray-900">
                  <i class="ki-filled ki-rocket text-primary me-1.5"></i> 2. Automated Platform Grade (nusactl grade)
                </h3>
                <span id="toolGradeStatusBadge" class="badge badge-xs badge-outline">Awaiting nusactl...</span>
              </div>
              <div id="toolScoreBadge" class="text-xs font-semibold text-gray-600">
                Score: - / 100
              </div>
            </div>

            <div class="card-body flex flex-col gap-3">
              <!-- nusactl Pass / Fail Badges Row -->
              <div class="case-badge-grid">
                <!-- nusactl Passed Cases Box -->
                <div class="card p-3" style="background: var(--pass-bg); border-color: var(--pass-border);">
                  <div class="flex justify-between items-center mb-1.5">
                    <span class="text-xs font-semibold text-success">
                      <i class="ki-filled ki-check-circle text-success me-1"></i> nusactl Cases Passed:
                    </span>
                    <span id="toolPassedCountBadge" class="badge badge-xs badge-success badge-outline">0</span>
                  </div>
                  <div id="toolPassedCasesPills" class="flex flex-wrap gap-1.5 items-center" style="min-height: 22px;">
                    <span class="text-xs text-gray-500">None yet</span>
                  </div>
                </div>

                <!-- nusactl Failed Cases Box -->
                <div class="card p-3" style="background: var(--fail-bg); border-color: var(--fail-border);">
                  <div class="flex justify-between items-center mb-1.5">
                    <span class="text-xs font-semibold text-danger">
                      <i class="ki-filled ki-cross-circle text-danger me-1"></i> nusactl Cases Failed:
                    </span>
                    <span id="toolFailedCountBadge" class="badge badge-xs badge-danger badge-outline">0</span>
                  </div>
                  <div id="toolFailedCasesPills" class="flex flex-wrap gap-1.5 items-center" style="min-height: 22px;">
                    <span class="text-xs text-gray-500">None yet</span>
                  </div>
                </div>
              </div>

              <!-- nusactl Output Preview -->
              <div id="toolGradeOutputContainer" class="kt-terminal p-3 overflow-y-auto" style="max-height: 150px;">
                nusactl output preview will appear here upon Stage 4 completion...
              </div>
            </div>
          </div>

        </div>
      </div>
    </div>
  `;

  // Auto load Lab MD for the initially selected lab
  loadLabMdForSelectedLab();
}

async function loadLabMdForSelectedLab() {
  const select = document.getElementById("runLabSelect");
  const infoEl = document.getElementById("labMdInfo");
  const previewEl = document.getElementById("labMdPreview");
  const editorInput = document.getElementById("labMdEditorInput");

  if (!select || !select.value) {
    if (infoEl) infoEl.textContent = appState.labs.length === 0 ? "(No labs found in selected course)" : "(Please select a lab above)";
    if (previewEl) previewEl.textContent = "(No lab selected)";
    return;
  }
  const labId = select.value;

  if (infoEl) infoEl.textContent = "Loading Lab MD...";

  try {
    const res = await fetch(`${API_BASE}/labs/${labId}/md`);
    const data = await res.json();
    appState.currentLabMd = data.lab_md || "";
    appState.currentLabGrade = data.grade || [];
    appState.currentLabVars = data.vars || {};
    appState.currentSolverMode = data.solver_mode || "guided";
    appState.customGradeJson = null;

    const modeBadge = appState.currentSolverMode === "challenge"
      ? `<span class="badge badge-info" style="margin-left: 6px; font-size: 10px;">Challenge Requirements Solver</span>`
      : `<span class="badge badge-success badge-outline" style="margin-left: 6px; font-size: 10px;">Guided Instruction Solver</span>`;
    if (infoEl) infoEl.innerHTML = `<span style="color: #4ade80;">Source: ${escapeHtml(data.source)}</span> (${appState.currentLabMd.length} chars) ${modeBadge}`;
    if (previewEl) previewEl.textContent = appState.currentLabMd || "(No Lab Markdown available for this lab yet. Click 'Edit MD' to paste one.)";
    if (editorInput) editorInput.value = appState.currentLabMd;

    const noteEl = document.getElementById("gitConfigStatusNote");
    const mdLower = (appState.currentLabMd || "").toLowerCase();
    const hasGit = Boolean(appState.currentLabMd && (
      mdLower.includes("git config") ||
      mdLower.includes("akun git") ||
      mdLower.includes("user.name") ||
      mdLower.includes("gitlab") ||
      mdLower.includes("git clone") ||
      mdLower.includes("git push")
    ));
    if (noteEl) {
      if (hasGit) {
        noteEl.innerHTML = `<span style="color: #4ade80; font-weight: 600;">Active (Git/GitLab detected in lab)</span>`;
      } else {
        noteEl.innerHTML = `<span style="color: var(--text-muted);">Inactive (no git steps in this lab)</span>`;
      }
    }

    renderLabGradePreview();

    if (data.default_grade_slug) {
      appState.currentDefaultGradeSlug = data.default_grade_slug;
      const slugInput = document.getElementById("runGradeSlugInput");
      if (slugInput) slugInput.value = data.default_grade_slug;
    }
  } catch (e) {
    if (infoEl) infoEl.textContent = "Failed to load Lab MD";
  }
}

function renderLabGradePreview() {
  const countBadge = document.getElementById("labGradeCountBadge");
  const previewEl = document.getElementById("labGradePreview");
  const editorInput = document.getElementById("labGradeEditorInput");
  const cases = appState.currentLabGrade || [];

  if (countBadge) {
    countBadge.textContent = `${cases.length} Cases`;
    countBadge.className = cases.length > 0 ? "badge badge-success badge-outline" : "badge badge-outline";
  }

  if (previewEl) {
    if (cases.length === 0) {
      previewEl.innerHTML = '<span style="color: var(--text-muted);">(No predefined test cases for this lab. Click "Edit Grader" to define or paste custom test cases JSON)</span>';
    } else {
      previewEl.innerHTML = cases.map((c, idx) => `
        <div style="margin-bottom: 6px; padding-bottom: 6px; border-bottom: 1px dashed rgba(255,255,255,0.08);">
          <div style="font-weight: 700; color: #38bdf8;">${escapeHtml(c.name || `case ${c.case_index || idx + 1}`)}</div>
          <div style="color: #a7f3d0; font-size: 10px; margin-top: 2px;">$ ${escapeHtml(c.cmd || '')}</div>
          <div style="color: #fde047; font-size: 10px;">Expect: <code style="color: #fde047;">${escapeHtml(String(c.expect || ''))}</code></div>
        </div>
      `).join('');
    }
  }

  if (editorInput) {
    editorInput.value = JSON.stringify(cases, null, 2);
  }
}

function toggleEditLabGrade() {
  const container = document.getElementById("labGradeEditorContainer");
  const preview = document.getElementById("labGradePreview");
  if (!container) return;
  const isOpen = container.style.display !== "none";
  container.style.display = isOpen ? "none" : "block";
  if (preview) preview.style.display = isOpen ? "block" : "none";
}

async function saveCustomLabGrade() {
  const select = document.getElementById("runLabSelect");
  if (!select) return;
  const labId = select.value;
  const val = document.getElementById("labGradeEditorInput").value.trim();

  let parsedCases = null;
  try {
    parsedCases = JSON.parse(val);
  } catch (err) {
    alert(`Invalid JSON format: ${err.message}`);
    return;
  }

  try {
    const res = await fetch(`${API_BASE}/labs/${labId}/grade`, {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        "X-User-Role": appState.userRole,
        "X-User-Id": appState.userId
      },
      body: JSON.stringify(parsedCases)
    });
    const data = await res.json();
    showToast(`Grader test cases saved (${data.cases_count} cases)`);
    appState.currentLabGrade = Array.isArray(parsedCases) ? parsedCases : (parsedCases.grade || []);
    appState.customGradeJson = parsedCases;
    toggleEditLabGrade();
    renderLabGradePreview();
  } catch (e) {
    alert(`Failed to save grader cases: ${e.message}`);
  }
}

function resetToDefaultGradeSlug() {
  const slugInput = document.getElementById("runGradeSlugInput");
  if (slugInput && appState.currentDefaultGradeSlug) {
    slugInput.value = appState.currentDefaultGradeSlug;
  }
}

function toggleEditLabMd() {
  const container = document.getElementById("labMdEditorContainer");
  const preview = document.getElementById("labMdPreview");
  if (!container) return;
  const isOpen = container.style.display !== "none";
  container.style.display = isOpen ? "none" : "block";
  if (preview) preview.style.display = isOpen ? "block" : "none";
}

async function saveCustomLabMd() {
  const select = document.getElementById("runLabSelect");
  if (!select) return;
  const labId = select.value;
  const val = document.getElementById("labMdEditorInput").value;

  try {
    const res = await fetch(`${API_BASE}/labs/${labId}/md`, {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        "X-User-Role": appState.userRole,
        "X-User-Id": appState.userId
      },
      body: JSON.stringify({ lab_md: val })
    });
    const data = await res.json();
    showToast(`Lab MD saved (${data.chars} chars)`);
    toggleEditLabMd();
    loadLabMdForSelectedLab();
  } catch (e) {
    alert(`Failed to save Lab MD: ${e.message}`);
  }
}

async function previewParsedLabSteps() {
  const select = document.getElementById("runLabSelect");
  if (!select) return;
  const labId = select.value;
  const targetSelect = document.getElementById("runTargetSelect");
  const targetId = targetSelect ? targetSelect.value : null;
  const logBox = document.getElementById("runProgressBox");

  logBox.innerHTML = `[${new Date().toISOString()}] Analyzing Lab MD & Requirements for '${select.options[select.selectedIndex].text}'...\n`;

  const mdLower = (appState.currentLabMd || "").toLowerCase();
  const labUsesGit = Boolean(appState.currentLabMd && (
    mdLower.includes("git config") ||
    mdLower.includes("akun git") ||
    mdLower.includes("user.name") ||
    mdLower.includes("gitlab") ||
    mdLower.includes("git clone") ||
    mdLower.includes("git push")
  ));

  const gitUserInput = document.getElementById("runGitUserInput");
  const gitEmailInput = document.getElementById("runGitEmailInput");
  const gitUsername = labUsesGit && gitUserInput ? gitUserInput.value.trim() : "";
  const gitEmail = labUsesGit && gitEmailInput ? gitEmailInput.value.trim() : "";

  try {
    const res = await fetch(`${API_BASE}/labs/${labId}/parse-md`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        lab_md: appState.currentLabMd,
        custom_grade: appState.customGradeJson || appState.currentLabGrade,
        target_id: targetId,
        git_username: labUsesGit ? (gitUsername || null) : null,
        git_email: labUsesGit ? (gitEmail || null) : null
      })
    });
    const data = await res.json();
    const isChallenge = data.solver_mode === "challenge";
    const headerTitle = isChallenge
      ? "[AI CHALLENGE REQUIREMENTS SOLVER PREVIEW]"
      : "[AI GUIDED INSTRUCTION PARSER PREVIEW]";
    logBox.innerHTML += `\n========================================\n${headerTitle}\nSolver Mode: ${isChallenge ? 'Challenge Mode (Synthesized from Requirements & Grader Cases)' : 'Guided Mode (Step-by-Step Markdown Commands)'}\nTotal Steps Extracted: ${data.total_steps}\n========================================\n`;
    if (data.steps.length === 0) {
      logBox.innerHTML += `No executable commands or requirements found in this Lab.\n`;
    } else {
      data.steps.forEach((s) => {
        logBox.innerHTML += `<span style="color: #60a5fa; font-weight: 700;">Step ${s.step}:</span> <code style="color: #f1f5f9;">${escapeHtml(s.raw_cmd)}</code>\n   <span style="color: #64748b; font-size: 11px;">(Working dir: ${s.working_dir} &rarr; ${escapeHtml(s.cmd)})</span>\n`;
      });
    }
    logBox.innerHTML += `\nThese steps will be executed on the target VM when 'AI Solver' is enabled.\n`;
    logBox.scrollTop = logBox.scrollHeight;
  } catch (e) {
    logBox.innerHTML += `Error: ${e.message}\n`;
  }
}

function toggleLiveCaseDetails() {
  const table = document.getElementById("liveCasesTable");
  const btn = document.getElementById("liveDetailsToggleBtn");
  if (!table) return;
  const isHidden = table.style.display === "none";
  table.style.display = isHidden ? "block" : "none";
  if (btn) btn.textContent = isHidden ? "Hide Details" : "Show Details";
}

async function runDirectFromMd() {
  const editorInput = document.getElementById("labMdEditorInput");
  const content = editorInput && editorInput.value.trim() ? editorInput.value.trim() : appState.currentLabMd;
  if (!content) {
    alert("Please provide or edit the Lab Markdown instructions first!");
    return;
  }
  appState.currentLabMd = content;

  // Auto set 4-step workflow and AI solver checked
  const wf = document.getElementById("runWorkflowSelect");
  if (wf) wf.value = "4step";
  const follow = document.getElementById("runFollowLabMdCheckbox");
  if (follow) follow.checked = true;

  executeGradingRun();
}

async function executeGradingRun() {
  const labSelect = document.getElementById("runLabSelect");
  const labId = (labSelect && labSelect.value) ? labSelect.value : "custom";
  const targetId = document.getElementById("runTargetSelect").value;
  const state = document.getElementById("runStateSelect").value;
  const mode = document.getElementById("runModeSelect").value;
  const rawVars = document.getElementById("runVarsInput").value;
  const followLabMd = document.getElementById("runFollowLabMdCheckbox") ? document.getElementById("runFollowLabMdCheckbox").checked : true;
  const gradeSlug = document.getElementById("runGradeSlugInput") ? document.getElementById("runGradeSlugInput").value.trim() : "";
  const workflow = document.getElementById("runWorkflowSelect") ? document.getElementById("runWorkflowSelect").value : "4step";

  const gitUserInput = document.getElementById("runGitUserInput");
  const gitEmailInput = document.getElementById("runGitEmailInput");
  const gitUsername = gitUserInput ? gitUserInput.value.trim() : "";
  const gitEmail = gitEmailInput ? gitEmailInput.value.trim() : "";

  if (gitUsername) localStorage.setItem("gitUsername", gitUsername);
  if (gitEmail) localStorage.setItem("gitEmail", gitEmail);

  // Check if current lab md contains git/gitlab steps
  const mdLower = (appState.currentLabMd || "").toLowerCase();
  const labUsesGit = Boolean(appState.currentLabMd && (
    mdLower.includes("git config") ||
    mdLower.includes("akun git") ||
    mdLower.includes("user.name") ||
    mdLower.includes("gitlab") ||
    mdLower.includes("git clone") ||
    mdLower.includes("git push")
  ));

  const varsObj = {};
  if (rawVars.includes("=")) {
    const parts = rawVars.split("=");
    varsObj[parts[0].trim()] = parts[1].trim();
  }
  // Only inject git variables if this lab actually contains git config steps
  if (labUsesGit) {
    if (gitUsername) varsObj["GIT_USERNAME"] = gitUsername;
    if (gitEmail) varsObj["GIT_EMAIL"] = gitEmail;
  }

  const logBox = document.getElementById("runProgressBox");
  const liveBadge = document.getElementById("runLiveBadge");

  // Live Case Breakdown UI elements (Manual Bash)
  const passedCases = [];
  const failedCases = [];
  const passedCountEl = document.getElementById("passedCountBadge");
  const failedCountEl = document.getElementById("failedCountBadge");
  const passedPillsEl = document.getElementById("passedCasesPills");
  const failedPillsEl = document.getElementById("failedCasesPills");
  const liveTableEl = document.getElementById("liveCasesTable");
  const statsSummaryEl = document.getElementById("liveCaseStatsSummary");
  const overallPillEl = document.getElementById("liveOverallPill");

  // Live Case Breakdown UI elements (Automated nusactl Grade)
  let toolPassedCases = [];
  let toolFailedCases = [];
  const toolStatusBadge = document.getElementById("toolGradeStatusBadge");
  const toolScoreBadge = document.getElementById("toolScoreBadge");
  const toolPassedCountEl = document.getElementById("toolPassedCountBadge");
  const toolFailedCountEl = document.getElementById("toolFailedCountBadge");
  const toolPassedPillsEl = document.getElementById("toolPassedCasesPills");
  const toolFailedPillsEl = document.getElementById("toolFailedCasesPills");
  const toolOutputEl = document.getElementById("toolGradeOutputContainer");

  if (passedCountEl) passedCountEl.textContent = "0";
  if (failedCountEl) failedCountEl.textContent = "0";
  if (passedPillsEl) passedPillsEl.innerHTML = '<span style="font-size: 11px; color: var(--text-muted);">None yet</span>';
  if (failedPillsEl) failedPillsEl.innerHTML = '<span style="font-size: 11px; color: var(--text-muted);">None yet</span>';
  if (liveTableEl) liveTableEl.innerHTML = '<div style="padding: 12px; color: var(--text-muted); font-size: 11px; text-align: center;">Awaiting test case execution...</div>';
  if (statsSummaryEl) {
    statsSummaryEl.className = "badge badge-outline";
    statsSummaryEl.textContent = "0 / 0 Cases";
  }
  if (overallPillEl) overallPillEl.textContent = "Awaiting manual execution...";

  if (toolStatusBadge) {
    toolStatusBadge.className = "badge badge-outline";
    toolStatusBadge.textContent = "Awaiting nusactl...";
  }
  if (toolScoreBadge) toolScoreBadge.textContent = "Score: - / 100";
  if (toolPassedCountEl) toolPassedCountEl.textContent = "0";
  if (toolFailedCountEl) toolFailedCountEl.textContent = "0";
  if (toolPassedPillsEl) toolPassedPillsEl.innerHTML = '<span style="font-size: 11px; color: var(--text-muted);">None yet</span>';
  if (toolFailedPillsEl) toolFailedPillsEl.innerHTML = '<span style="font-size: 11px; color: var(--text-muted);">None yet</span>';
  if (toolOutputEl) toolOutputEl.innerHTML = '<div style="color: var(--text-muted); font-size: 11px;">nusactl output preview will appear here upon Stage 4 completion...</div>';

  liveBadge.className = "badge badge-info";
  liveBadge.textContent = "Connecting...";
  logBox.innerHTML = `[${new Date().toISOString()}] Initializing ${workflow === '4step' ? '4-Step Automated Workflow' : 'Execution Run'}...\n`;

  try {
    const res = await fetch(`${API_BASE}/runs`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-User-Role": appState.userRole,
        "X-User-Id": appState.userId
      },
      body: JSON.stringify({
        lab_id: labId,
        target_id: targetId,
        state: state,
        mode: mode,
        grade_slug: gradeSlug,
        workflow: workflow,
        git_username: labUsesGit ? (gitUsername || null) : null,
        git_email: labUsesGit ? (gitEmail || null) : null,
        vars: varsObj,
        follow_lab_md: followLabMd,
        custom_lab_md: appState.currentLabMd,
        custom_grade: appState.customGradeJson || appState.currentLabGrade
      })
    });
    const data = await res.json();
    const runId = data.run_id;

    logBox.innerHTML += `[${new Date().toISOString()}] Run registered: ${runId}\n[${new Date().toISOString()}] Subscribing to Server-Sent Events (SSE)...\n`;
    liveBadge.className = "badge badge-info";
    liveBadge.textContent = "RUNNING";
    if (overallPillEl) overallPillEl.textContent = "Running...";

    // Setup SSE
    if (appState.activeRunEventSource) {
      appState.activeRunEventSource.close();
    }

    const sse = new EventSource(`${API_BASE}/runs/${runId}/events`);
    appState.activeRunEventSource = sse;

    // 4-Step Pipeline stage listener
    sse.addEventListener("pipeline_stage_start", (e) => {
      const p = JSON.parse(e.data);
      logBox.innerHTML += `\n<div style="background: rgba(139, 92, 246, 0.16); border-left: 4px solid #a855f7; padding: 8px 12px; margin: 12px 0 8px 0; border-radius: 4px; font-weight: 700; color: #f8fafc; font-size: 13px;">
  <span style="color: #c084fc;">[STAGE ${p.stage}/${p.total_stages}]</span> ${escapeHtml(p.name)}
</div>\n`;
      logBox.scrollTop = logBox.scrollHeight;
    });

    sse.addEventListener("baseline_grade_complete", (e) => {
      const p = JSON.parse(e.data);
      logBox.innerHTML += `  <span style="color: #94a3b8; font-weight: 600;">Initial Baseline Check:</span> <span class="badge ${p.verdict === 'PASS' ? 'badge-success badge-outline' : 'badge-danger badge-outline'}">${p.verdict} (Unsolved)</span>\n`;
      if (p.stdout) {
        const previewOut = p.stdout.trim().split('\n')[0];
        logBox.innerHTML += `  <span style="color: #64748b; font-size: 11px;">| ${escapeHtml(previewOut)}</span>\n`;
      }
      logBox.innerHTML += `\n`;
      logBox.scrollTop = logBox.scrollHeight;
    });

    // AI Lab MD Instruction / Challenge Solver SSE listeners
    sse.addEventListener("ai_md_reading", (e) => {
      const p = JSON.parse(e.data);
      const isChallenge = p.solver_mode === "challenge";
      const tag = isChallenge ? "[CHALLENGE]" : "[GUIDED]";
      const actionLabel = isChallenge
        ? "Analyzing Challenge Requirements & Grader Cases"
        : "Reading Lab MD Instructions";
      logBox.innerHTML += `<span style="color: #c084fc; font-weight: 700;">${tag} [AI AGENT] ${actionLabel}: "${escapeHtml(p.description)}" (${p.md_chars} chars)...</span>\n`;
      logBox.scrollTop = logBox.scrollHeight;
    });

    sse.addEventListener("ai_instructions_parsed", (e) => {
      const p = JSON.parse(e.data);
      appState.totalAiSteps = p.total_steps;
      const isChallenge = p.solver_mode === "challenge";
      const msgLabel = isChallenge
        ? `Synthesized ${p.total_steps} solution steps from Challenge Requirements & Grader Checks`
        : `Extracted ${p.total_steps} instruction steps from Lab MD`;
      logBox.innerHTML += `<span style="color: #38bdf8; font-weight: 700;">[AI AGENT] ${msgLabel}</span>\n<span style="color: #fbbf24; font-weight: 600;">[AI AGENT] Executing solution steps on target lab VM...</span>\n`;
      logBox.scrollTop = logBox.scrollHeight;
    });

    sse.addEventListener("ai_step_start", (e) => {
      const p = JSON.parse(e.data);
      const total = p.total || appState.totalAiSteps || "?";
      const cleanCmd = (p.cmd || "").replace(/\r?\n/g, " ").trim();
      logBox.innerHTML += `<div id="ai-step-${p.step}" style="margin: 2px 0; line-height: 1.5;"><span style="color: #60a5fa; font-weight: 600;">[Step ${p.step}/${total}]</span> <code style="color: #f1f5f9;">${escapeHtml(cleanCmd)}</code> <span style="color: #fbbf24; font-size: 11px;">... running</span></div>`;
      logBox.scrollTop = logBox.scrollHeight;
    });

    sse.addEventListener("ai_step_done", (e) => {
      const p = JSON.parse(e.data);
      const total = p.total || appState.totalAiSteps || "?";
      const ok = p.exit_code === 0;
      const statusColor = ok ? '#4ade80' : '#f87171';
      const cleanCmd = (p.cmd || "").replace(/\r?\n/g, " ").trim();
      let previewOut = "";
      if (p.stdout && p.stdout.trim()) {
        previewOut = p.stdout.trim().split(/\r?\n/)[0].trim();
      } else if (p.stderr && p.stderr.trim()) {
        previewOut = p.stderr.trim().split(/\r?\n/)[0].trim();
      }
      const stepEl = document.getElementById(`ai-step-${p.step}`);
      const stepContent = `<span style="color: #60a5fa; font-weight: 600;">[Step ${p.step}/${total}]</span> <code style="color: #f1f5f9;">${escapeHtml(cleanCmd)}</code> <span style="color: ${statusColor}; font-weight: 700; font-size: 11px;">&rarr; Exit: ${p.exit_code} ${ok ? 'OK' : 'FAIL'}</span>${previewOut ? ` <span style="color: #94a3b8; font-size: 11px;">| ${escapeHtml(previewOut)}</span>` : ''}`;

      if (stepEl) {
        stepEl.innerHTML = stepContent;
      } else {
        logBox.innerHTML += `<div style="margin: 2px 0; line-height: 1.5;">${stepContent}</div>`;
      }
      logBox.scrollTop = logBox.scrollHeight;
    });

    sse.addEventListener("ai_instructions_complete", (e) => {
      const p = JSON.parse(e.data);
      logBox.innerHTML += `<span style="color: #4ade80; font-weight: 700;">[AI AGENT] ${escapeHtml(p.message)}</span>\n\n`;
      logBox.scrollTop = logBox.scrollHeight;
    });

    sse.addEventListener("manual_grade_complete", (e) => {
      const p = JSON.parse(e.data);
      const ok = p.verdict === 'PASS';
      logBox.innerHTML += `  <span style="color: ${ok ? '#4ade80' : '#f87171'}; font-weight: 700;">[MANUAL BASH GRADE RESULT: ${p.verdict}]</span> Score: ${p.score_passed}/${p.score_total}\n\n`;
      logBox.scrollTop = logBox.scrollHeight;
    });

    sse.addEventListener("tool_grade_start", (e) => {
      const p = JSON.parse(e.data);
      logBox.innerHTML += `<span style="color: #38bdf8; font-weight: 700;">[TOOL GRADER] Executing platform tool: <code>${escapeHtml(p.cmd)}</code>...</span>\n`;
      logBox.scrollTop = logBox.scrollHeight;
      if (toolStatusBadge) {
        toolStatusBadge.className = "badge badge-info";
        toolStatusBadge.textContent = "Grading with nusactl...";
      }
      if (toolOutputEl) {
        toolOutputEl.innerHTML = `<span style="color: #38bdf8;">Executing <code>${escapeHtml(p.cmd)}</code> on target VM...</span>`;
      }
    });

    sse.addEventListener("tool_grade_complete", (e) => {
      const p = JSON.parse(e.data);
      const isPass = p.verdict === 'PASS';
      const verdictColor = isPass ? '#4ade80' : (p.verdict === 'ERROR' ? '#fbbf24' : '#f87171');
      logBox.innerHTML += `  <span style="color: ${verdictColor}; font-weight: 700;">[TOOL GRADER VERDICT: ${p.verdict}]</span> (Exit Code: ${p.exit_code})\n`;
      if (p.stdout) {
        logBox.innerHTML += `  <pre style="margin: 4px 0 8px 12px; color: #94a3b8; font-size: 11px; white-space: pre-wrap; font-family: var(--font-mono);">${escapeHtml(p.stdout)}</pre>`;
      }
      if (p.stderr) {
        logBox.innerHTML += `  <pre style="margin: 4px 0 8px 12px; color: #f87171; font-size: 11px; white-space: pre-wrap; font-family: var(--font-mono);">${escapeHtml(p.stderr)}</pre>`;
      }
      logBox.scrollTop = logBox.scrollHeight;

      // Update nusactl section in UI
      if (toolStatusBadge) {
        toolStatusBadge.className = isPass ? "badge badge-success badge-outline" : "badge badge-danger badge-outline";
        toolStatusBadge.textContent = p.verdict;
      }
      const scoreVal = p.score !== undefined ? p.score : (isPass ? 100 : 0);
      if (toolScoreBadge) {
        toolScoreBadge.innerHTML = `Score: <strong style="color: ${scoreVal === 100 ? '#4ade80' : '#f87171'}; font-size: 13px;">${scoreVal} / 100</strong>`;
      }

      toolPassedCases = p.passed_cases || [];
      toolFailedCases = p.failed_cases || [];

      if (toolPassedCountEl) toolPassedCountEl.textContent = toolPassedCases.length;
      if (toolFailedCountEl) toolFailedCountEl.textContent = toolFailedCases.length;

      if (toolPassedPillsEl) {
        if (toolPassedCases.length > 0) {
          toolPassedPillsEl.innerHTML = toolPassedCases.map(c => `<span class="badge badge-success badge-outline" style="font-size: 11px; font-weight: 700;">Case ${c}</span>`).join(' ');
        } else if (isPass) {
          toolPassedPillsEl.innerHTML = `<span class="badge badge-success badge-outline" style="font-size: 11px; font-weight: 700;">All Platform Checks Passed</span>`;
        } else {
          toolPassedPillsEl.innerHTML = `<span style="font-size: 11px; color: var(--text-muted);">None</span>`;
        }
      }

      if (toolFailedPillsEl) {
        if (toolFailedCases.length > 0) {
          toolFailedPillsEl.innerHTML = toolFailedCases.map(c => `<span class="badge badge-danger badge-outline" style="font-size: 11px; font-weight: 700;">Case ${c}</span>`).join(' ');
        } else if (!isPass && toolPassedCases.length === 0) {
          toolFailedPillsEl.innerHTML = `<span class="badge badge-danger badge-outline" style="font-size: 11px; font-weight: 700;">Platform Grade Failed</span>`;
        } else {
          toolFailedPillsEl.innerHTML = `<span style="font-size: 11px; color: var(--text-muted);">None</span>`;
        }
      }

      if (toolOutputEl) {
        const cleanOut = (p.stdout || "").replace(/\x1b\[[0-9;]*[a-zA-Z]/g, '').trim();
        toolOutputEl.innerHTML = cleanOut 
          ? `<pre style="margin: 0; white-space: pre-wrap; font-family: var(--font-mono); font-size: 11px; color: #cbd5e1;">${escapeHtml(cleanOut)}</pre>`
          : `<span style="color: var(--text-muted);">(No stdout from nusactl)</span>`;
        if (p.stderr) {
          toolOutputEl.innerHTML += `<div style="color: #f87171; margin-top: 4px; font-size: 11px;">${escapeHtml(p.stderr)}</div>`;
        }
      }
    });

    sse.addEventListener("case_start", (e) => {
      const p = JSON.parse(e.data);
      logBox.innerHTML += `→ Starting Case ${p.case_index}: ${p.name}...\n`;
      logBox.scrollTop = logBox.scrollHeight;
    });

    sse.addEventListener("case_complete", (e) => {
      const p = JSON.parse(e.data);
      const isPass = p.verdict === 'PASS';
      const verdictColor = isPass ? '#4ade80' : (p.verdict === 'ERROR' ? '#fbbf24' : '#f87171');
      logBox.innerHTML += `  Verdict: <span style="color: ${verdictColor}; font-weight: 700;">[${p.verdict}]</span> (${p.duration_ms}ms)\n`;
      if (p.stdout) {
        logBox.innerHTML += `   <span style="color: #94a3b8; font-size: 11px;">Output: ${escapeHtml(p.stdout)}</span>\n`;
      }
      logBox.scrollTop = logBox.scrollHeight;

      // Update Case Number that Pass / Fail
      if (isPass) {
        passedCases.push(p.case_index);
        if (passedCountEl) passedCountEl.textContent = passedCases.length;
        if (passedPillsEl) {
          if (passedCases.length === 1) passedPillsEl.innerHTML = '';
          passedPillsEl.innerHTML += `<span class="badge badge-success badge-outline" style="font-size: 11px; font-weight: 700;" title="${escapeHtml(p.name)}">Case ${p.case_index}</span>`;
        }
      } else {
        failedCases.push(p.case_index);
        if (failedCountEl) failedCountEl.textContent = failedCases.length;
        if (failedPillsEl) {
          if (failedCases.length === 1) failedPillsEl.innerHTML = '';
          failedPillsEl.innerHTML += `<span class="badge badge-danger badge-outline" style="font-size: 11px; font-weight: 700;" title="${escapeHtml(p.name)}">Case ${p.case_index}</span>`;
        }
      }

      if (statsSummaryEl) {
        const totalDone = passedCases.length + failedCases.length;
        statsSummaryEl.className = failedCases.length === 0 ? "badge badge-success badge-outline" : "badge badge-danger badge-outline";
        statsSummaryEl.textContent = `${passedCases.length} / ${totalDone} Passed`;
      }

      // Add to detailed Case Output Inspection table
      if (liveTableEl) {
        if (passedCases.length + failedCases.length === 1) liveTableEl.innerHTML = '';
        liveTableEl.innerHTML += `
          <div id="live-case-row-${p.case_index}" style="border-bottom: 1px solid var(--border-color); padding: 8px 12px; font-family: var(--font-mono); font-size: 11px;">
            <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 4px;">
              <span style="font-weight: 700; color: #f8fafc;">Case ${p.case_index}: ${escapeHtml(p.name)}</span>
              <span id="live-case-badge-${p.case_index}" class="badge ${isPass ? 'badge-success badge-outline' : 'badge-danger badge-outline'}">${p.verdict} (${p.duration_ms}ms)</span>
            </div>
            <div id="live-case-body-${p.case_index}" style="color: #94a3b8; display: grid; gap: 2px;">
              <div><strong style="color: #cbd5e1;">Exit Code:</strong> ${p.exit_code} | <strong style="color: #cbd5e1;">Expect:</strong> <code style="color: #38bdf8;">${escapeHtml(p.expect || '')}</code></div>
              <div><strong style="color: #cbd5e1;">Actual Output:</strong> <code style="color: ${isPass ? '#4ade80' : '#f87171'};">${escapeHtml(p.stdout || '(empty)')}</code></div>
              ${p.stderr ? `<div style="color: #f87171;"><strong>Stderr:</strong> ${escapeHtml(p.stderr)}</div>` : ''}
              ${p.log_out ? `<div style="color: #60a5fa; font-size: 10px;"><strong>Log Inspection:</strong> ${escapeHtml(p.log_out)}</div>` : ''}
            </div>
          </div>
        `;
        liveTableEl.scrollTop = liveTableEl.scrollHeight;
      }
    });

    // AI Iterative Unsolved Case Solver (Post-`nusactl grade` Self-Healing & `nusactl grade` Validation) SSE listeners
    sse.addEventListener("ai_remediation_round_start", (e) => {
      const p = JSON.parse(e.data);
      const caseList = (p.unsolved_cases || []).map(c => `Case ${c}`).join(", ");
      logBox.innerHTML += `\n<div style="background: rgba(245, 158, 11, 0.16); border-left: 4px solid #f59e0b; padding: 8px 12px; margin: 10px 0 6px 0; border-radius: 4px; font-weight: 700; color: #fef3c7; font-size: 12px;">
  [AI POST-NUSACTL CASE SOLVER — ROUND ${p.attempt}/${p.max_attempts}] Detected ${p.unsolved_count} unsolved case(s) after nusactl grade (${escapeHtml(caseList)}). Solving &amp; re-validating with nusactl grade...
</div>\n`;
      logBox.scrollTop = logBox.scrollHeight;
    });

    sse.addEventListener("ai_case_fix_start", (e) => {
      const p = JSON.parse(e.data);
      logBox.innerHTML += `<span style="color: #fbbf24; font-weight: 700;">[AI SOLVING CASE ${p.case_index}] ${escapeHtml(p.name)} — Executing ${p.fix_count} targeted remediation step(s)...</span>\n`;
      if (Array.isArray(p.fix_commands)) {
        p.fix_commands.forEach((cmdStr, idx) => {
          logBox.innerHTML += `   <span style="color: #93c5fd; font-size: 11px;">[Fix ${idx + 1}]</span> <code style="color: #e2e8f0; font-size: 11px;">${escapeHtml(cmdStr)}</code>\n`;
        });
      }
      logBox.scrollTop = logBox.scrollHeight;
    });

    sse.addEventListener("ai_case_ready_for_validation", (e) => {
      const p = JSON.parse(e.data);
      logBox.innerHTML += `   <span style="color: #a7f3d0; font-size: 11px;">[OK] Case ${p.case_index} fix applied (ready for validation via <code>${escapeHtml(p.validate_cmd || 'nusactl grade')}</code>)</span>\n`;
      logBox.scrollTop = logBox.scrollHeight;
    });

    sse.addEventListener("ai_nusactl_validation_start", (e) => {
      const p = JSON.parse(e.data);
      logBox.innerHTML += `<span style="color: #38bdf8; font-weight: 700;">[AI NUSACTL VALIDATION] Fixes complete! Validating solved state via <code>${escapeHtml(p.cmd)}</code> (Attempt ${p.attempt})...</span>\n`;
      logBox.scrollTop = logBox.scrollHeight;
    });

    sse.addEventListener("ai_nusactl_validation_complete", (e) => {
      const p = JSON.parse(e.data);
      const ok = p.verdict === "PASS";
      logBox.innerHTML += `  <span style="color: ${ok ? '#4ade80' : '#fbbf24'}; font-weight: 700;">[AI NUSACTL VALIDATION RESULT: ${p.verdict}]</span> Score: ${p.score}/100 &rarr; Status: ${p.status}\n`;
      logBox.scrollTop = logBox.scrollHeight;
    });

    sse.addEventListener("ai_case_fix_complete", (e) => {
      const p = JSON.parse(e.data);
      const isSolved = p.verdict === "PASS" || p.status === "SOLVED";
      const color = isSolved ? "#4ade80" : "#f87171";
      logBox.innerHTML += `  <span style="color: ${color}; font-weight: 700;">[CASE ${p.case_index} ${p.status}] ${escapeHtml(p.name)} &rarr; Validated by <code>${escapeHtml(p.validated_by || 'nusactl grade')}</code> (${p.verdict})</span>\n`;
      logBox.scrollTop = logBox.scrollHeight;

      if (isSolved) {
        const fIdx = failedCases.indexOf(p.case_index);
        if (fIdx !== -1) failedCases.splice(fIdx, 1);
        if (!passedCases.includes(p.case_index)) passedCases.push(p.case_index);

        if (passedCountEl) passedCountEl.textContent = passedCases.length;
        if (failedCountEl) failedCountEl.textContent = failedCases.length;

        if (passedPillsEl) {
          passedPillsEl.innerHTML = passedCases.map(c => `<span class="badge badge-success badge-outline" style="font-size: 11px; font-weight: 700;">Case ${c} (SOLVED)</span>`).join(' ');
        }
        if (failedPillsEl) {
          failedPillsEl.innerHTML = failedCases.length > 0
            ? failedCases.map(c => `<span class="badge badge-danger badge-outline" style="font-size: 11px; font-weight: 700;">Case ${c}</span>`).join(' ')
            : '<span style="font-size: 11px; color: var(--text-muted);">None (All Solved)</span>';
        }
        if (statsSummaryEl) {
          const totalDone = passedCases.length + failedCases.length;
          statsSummaryEl.className = failedCases.length === 0 ? "badge badge-success badge-outline" : "badge badge-danger badge-outline";
          statsSummaryEl.textContent = `${passedCases.length} / ${totalDone} Passed (SOLVED)`;
        }

        const badgeEl = document.getElementById(`live-case-badge-${p.case_index}`);
        if (badgeEl) {
          badgeEl.className = "badge badge-success badge-outline";
          badgeEl.textContent = "SOLVED / PASS";
        }
        const bodyEl = document.getElementById(`live-case-body-${p.case_index}`);
        if (bodyEl && p.stdout !== undefined) {
          bodyEl.innerHTML += `<div style="color: #4ade80; font-weight: 600;">[REMEDIATED] AI Solver &amp; Validated via <code>${escapeHtml(p.validated_by || 'nusactl grade')}</code> &rarr; Actual: <code>${escapeHtml(p.stdout)}</code> (Status: SOLVED)</div>`;
        }
      }
    });

    sse.addEventListener("ai_remediation_complete", (e) => {
      const p = JSON.parse(e.data);
      const ok = Boolean(p.all_solved);
      logBox.innerHTML += `<span style="color: ${ok ? '#4ade80' : '#fbbf24'}; font-weight: 700;">[AI CASE SOLVER COMPLETE] ${p.solved_count}/${p.total_count} cases now PASS (Validated via ${escapeHtml(p.validated_by || 'nusactl grade')}) — Status: ${ok ? 'SOLVED' : 'PARTIAL'}</span>\n\n`;
      logBox.scrollTop = logBox.scrollHeight;
    });

    sse.addEventListener("pipeline_complete", (e) => {
      const p = JSON.parse(e.data);
      const isPass = p.final_verdict === 'PASS';
      logBox.innerHTML += `\n<div style="background: rgba(34, 197, 94, 0.12); border: 1px solid #22c55e; border-radius: 6px; padding: 12px; margin-top: 10px;">
  <strong style="color: #4ade80; font-size: 13px;">4-STEP AUTOMATED PIPELINE COMPLETE</strong>
  <div style="display: grid; grid-template-columns: repeat(2, 1fr); gap: 8px; margin-top: 10px; font-size: 12px;">
    <div>1. Baseline Pre-Grade: <span class="badge badge-danger badge-outline">${escapeHtml(p.stage_1_baseline.verdict)}</span></div>
    <div>2. Instructions Executed: <span class="badge badge-success badge-outline">${p.stage_2_instructions.steps_count} steps</span></div>
    <div>3. Manual Bash Grade: <span class="badge ${p.stage_3_manual.verdict === 'PASS' ? 'badge-success badge-outline' : 'badge-danger badge-outline'}">${p.stage_3_manual.score_passed}/${p.stage_3_manual.score_total} (${p.stage_3_manual.verdict})</span></div>
    <div>4. Platform Tool Grade: <span class="badge ${p.stage_4_tool.verdict === 'PASS' ? 'badge-success badge-outline' : 'badge-danger badge-outline'}">${p.stage_4_tool.verdict} (${escapeHtml(p.stage_4_tool.slug)})</span></div>
  </div>
  <div style="margin-top: 10px; font-weight: 700; color: #f8fafc; font-size: 13px;">
    Overall Workflow Verdict: <span class="badge ${isPass ? 'badge-success badge-outline' : 'badge-danger badge-outline'}" style="font-size: 13px;">${p.final_verdict}</span>
  </div>
</div>\n`;
      logBox.scrollTop = logBox.scrollHeight;
    });

    sse.addEventListener("run_complete", (e) => {
      const p = JSON.parse(e.data);
      liveBadge.className = p.lab_verdict === 'PASS' ? 'badge badge-success badge-outline' : 'badge badge-danger badge-outline';
      liveBadge.textContent = p.lab_verdict;

      const pList = (p.passed_cases && p.passed_cases.length > 0) ? p.passed_cases.map(c => `Case ${c}`).join(", ") : (passedCases.length > 0 ? passedCases.map(c => `Case ${c}`).join(", ") : "None");
      const fList = (p.failed_cases && p.failed_cases.length > 0) ? p.failed_cases.map(c => `Case ${c}`).join(", ") : (failedCases.length > 0 ? failedCases.map(c => `Case ${c}`).join(", ") : "None");

      const toolData = p.tool_grade || {};
      const toolVerdict = toolData.verdict || (toolStatusBadge ? toolStatusBadge.textContent : "N/A");
      const toolScore = toolData.score !== undefined ? `${toolData.score}/100` : (toolScoreBadge ? toolScoreBadge.textContent.replace('Score: ', '').trim() : "N/A");
      const toolPList = (toolData.passed_cases && toolData.passed_cases.length > 0) ? toolData.passed_cases.map(c => `Case ${c}`).join(", ") : (toolPassedCases.length > 0 ? toolPassedCases.map(c => `Case ${c}`).join(", ") : (toolVerdict === 'PASS' ? "All platform checks passed" : "None"));
      const toolFList = (toolData.failed_cases && toolData.failed_cases.length > 0) ? toolData.failed_cases.map(c => `Case ${c}`).join(", ") : (toolFailedCases.length > 0 ? toolFailedCases.map(c => `Case ${c}`).join(", ") : "None");

      logBox.innerHTML += `\n========================================\n` +
        `RUN COMPLETE: TEST CASES RESULTS DIVIDED\n` +
        `----------------------------------------\n` +
        `1. MANUAL BASH GRADE:\n` +
        `   - Verdict: ${p.lab_verdict} (Score: ${p.score_passed}/${p.score_total})\n` +
        `   - Passed Cases: ${pList}\n` +
        `   - Failed Cases: ${fList}\n` +
        `----------------------------------------\n` +
        `2. AUTOMATED PLATFORM GRADE (nusactl):\n` +
        `   - Verdict: ${toolVerdict} (Score: ${toolScore})\n` +
        `   - Passed Cases: ${toolPList}\n` +
        `   - Failed Cases: ${toolFList}\n` +
        `----------------------------------------\n` +
        `Overall Validation: ${p.validation}\n` +
        `========================================\n`;
      logBox.scrollTop = logBox.scrollHeight;

      if (overallPillEl) {
        overallPillEl.innerHTML = `<span class="badge ${p.lab_verdict === 'PASS' ? 'badge-success badge-outline' : 'badge-danger badge-outline'}" style="font-size: 12px; font-weight: 700;">Manual: ${p.lab_verdict} (${p.score_passed}/${p.score_total})</span>`;
      }
      sse.close();
    });
  } catch (e) {
    logBox.innerHTML += `Error: ${e.message}\n`;
    liveBadge.className = "badge badge-warning badge-outline";
    liveBadge.textContent = "ERROR";
  }
}


window.renderPage = renderRuns;
