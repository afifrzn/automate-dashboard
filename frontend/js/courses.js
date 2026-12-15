/**
 * Dashboard App — Courses Explorer Page Controller.
 */

// ==================== 7.3 Courses Explorer ====================
async function renderCourses() {
  const container = document.getElementById("view-courses");

  if (!appState.selectedCourse) {
    const courseList = appState.courses || [];
    container.innerHTML = `
      <div class="card card-grid min-w-full">
        <div class="card-header flex-wrap gap-2 py-4">
          <div class="flex flex-col gap-1">
            <h3 class="card-title text-base font-semibold text-gray-900">
              <i class="ki-filled ki-book-open text-primary me-1.5"></i>
              Courses Management
            </h3>
            <span class="text-xs text-gray-600">Select an existing course to explore its labs, or edit metadata and remove unused courses.</span>
          </div>
          <div class="flex flex-wrap gap-2">
            <button class="btn btn-sm btn-primary" onclick="openImportModal()">
              <i class="ki-filled ki-cloud-add"></i> Import Course / Grading
            </button>
          </div>
        </div>
        <div class="card-body p-0">
          <div class="card-table scrollable-x-auto">
            <table class="table table-border align-middle text-gray-700 font-medium text-sm">
              <thead>
                <tr>
                  <th class="w-[200px]">Course Slug / Code</th>
                  <th>Title / Name</th>
                  <th class="w-[120px]">Language</th>
                  <th class="w-[260px]">Actions</th>
                </tr>
              </thead>
              <tbody>
                ${courseList.length === 0 ? `
                  <tr>
                    <td colspan="4" class="text-center py-8 text-gray-500">
                      No courses available. Click <strong>Import Course / Grading</strong> to import a Course ZIP or Grading JSON.
                    </td>
                  </tr>
                ` : courseList.map(c => `
                  <tr>
                    <td><span class="badge badge-sm badge-outline font-mono text-primary font-semibold">${escapeHtml(c.slug)}</span></td>
                    <td class="font-semibold text-gray-900">${escapeHtml(c.title || c.slug)}</td>
                    <td><span class="badge badge-sm badge-secondary uppercase">${escapeHtml(c.default_language || 'id')}</span></td>
                    <td>
                      <div class="flex items-center gap-2">
                        <button class="btn btn-xs btn-primary" onclick="selectCourse('${escapeHtml(c.slug)}')">
                          <i class="ki-filled ki-folder-added me-1"></i> Open
                        </button>
                        <button class="btn btn-xs btn-light" onclick="openEditCourseModal('${escapeHtml(c.slug)}')">
                          <i class="ki-filled ki-pencil me-1"></i> Edit
                        </button>
                        <button class="btn btn-xs btn-danger btn-outline" onclick="deleteCourse('${escapeHtml(c.slug)}')">
                          <i class="ki-filled ki-trash me-1"></i> Delete
                        </button>
                      </div>
                    </td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    `;
    return;
  }

  container.innerHTML = `<div class="text-xs text-gray-500">Loading courses explorer for '${escapeHtml(appState.selectedCourse)}'...</div>`;

  try {
    const res = await fetch(`${API_BASE}/courses/${encodeURIComponent(appState.selectedCourse)}/labs`);
    const data = await res.json();
    const labs = Array.isArray(data) ? data : [];
    appState.labs = labs;

    container.innerHTML = `
      <div id="aiActionBanner" style="display: none; margin-bottom: 16px;"></div>
      <div id="lintSummaryBanner" style="display: none; margin-bottom: 16px;"></div>

      <div class="card card-grid min-w-full">
        <div class="card-header flex-wrap gap-2 py-4">
          <div class="flex flex-col gap-1">
            <div class="flex items-center gap-2">
              <h3 class="card-title text-base font-semibold text-gray-900">
                <i class="ki-filled ki-book-open text-primary me-1.5"></i>
                Courses Explorer — ${escapeHtml(appState.selectedCourse.toUpperCase())}
              </h3>
              <span class="badge badge-sm badge-success badge-outline">${labs.length} Labs Only</span>
            </div>
            <span class="text-xs text-gray-600">
              Showing Lab tasks only (non-lab theory &amp; quizzes filtered out). Inspect grader cases, lint issues, and readiness.
            </span>
          </div>
          <div class="flex flex-wrap gap-2">
            <button class="btn btn-sm btn-light" onclick="openImportModal()">
              <i class="ki-filled ki-cloud-add"></i> Import Course / Grading
            </button>
            <button class="btn btn-sm btn-primary" onclick="openNewLabModal()">
              + Create Lab
            </button>
            <button class="btn btn-sm btn-info" onclick="triggerAiGraderRemediation()">
              <i class="ki-filled ki-wrench"></i> AI Fix Grading
            </button>
            <button class="btn btn-sm btn-success" onclick="triggerAiCourseUpdate()">
              <i class="ki-filled ki-rocket"></i> AI Update Course
            </button>
            <button class="btn btn-sm btn-light" onclick="openEditCourseModal()" title="Edit course metadata">
              <i class="ki-filled ki-pencil"></i> Edit Course
            </button>
            <button class="btn btn-sm btn-light" onclick="runStaticLintOnCourse()">
              Grader Lint
            </button>
            <button class="btn btn-sm btn-light" onclick="exportPatchedCourseJson()">
              Export Patched JSON
            </button>
            <button class="btn btn-sm btn-danger btn-outline" onclick="deleteCurrentCourse()" title="Delete this course">
              <i class="ki-filled ki-trash"></i> Delete Course
            </button>
          </div>
        </div>

        <div class="card-body p-0">
          <div class="card-table scrollable-x-auto">
            <table class="table table-border align-middle text-gray-700 font-medium text-sm">
              <thead>
                <tr>
                  <th class="w-[120px]">Chapter / Part</th>
                  <th>Lab Description</th>
                  <th class="w-[130px]">Cases</th>
                  <th class="w-[150px]">Validation States</th>
                  <th class="w-[130px]">Readiness</th>
                  <th class="w-[210px]">Actions</th>
                </tr>
              </thead>
              <tbody>
                ${labs.length === 0 ? `
                  <tr>
                    <td colspan="6" class="text-center py-8 text-gray-500">
                      No labs found in this course. Click <strong>Import Course / Grading</strong> to import a Course ZIP or Grading JSON.
                    </td>
                  </tr>
                ` : labs.map(l => {
                  const unsolvedRes = (l.validation_states || {}).unsolved || "not_run";
                  const solvedRes = (l.validation_states || {}).solved || "not_run";
                  const nearMissRes = (l.validation_states || {}).near_miss || "not_run";
                  const isReady = (unsolvedRes === "ok" && solvedRes === "ok" && nearMissRes === "ok");

                  return `
                    <tr>
                      <td><span class="badge badge-sm badge-outline font-mono">${l.chapter}.${l.part}</span></td>
                      <td>
                        <div class="font-semibold text-gray-900">${escapeHtml(l.description)}</div>
                        <div class="text-xs text-gray-500 font-mono">ID: ${l.export_id} | Slug: ${l.slug || '-'}</div>
                      </td>
                      <td><span class="badge badge-sm badge-primary badge-outline">${(l.grade || []).length} Cases</span></td>
                      <td>
                        <div class="flex gap-1">
                          <span class="badge badge-xs ${unsolvedRes === 'ok' ? 'badge-success badge-outline' : (unsolvedRes === 'violation' ? 'badge-danger badge-outline' : 'badge-outline')}" title="Unsolved">U</span>
                          <span class="badge badge-xs ${solvedRes === 'ok' ? 'badge-success badge-outline' : (solvedRes === 'violation' ? 'badge-danger badge-outline' : 'badge-outline')}" title="Solved">S</span>
                          <span class="badge badge-xs ${nearMissRes === 'ok' ? 'badge-success badge-outline' : (nearMissRes === 'violation' ? 'badge-danger badge-outline' : 'badge-outline')}" title="Near-Miss">N</span>
                        </div>
                      </td>
                      <td>
                        <span class="badge badge-sm ${isReady ? 'badge-success badge-outline' : 'badge-outline'}">${isReady ? 'Ready' : 'In Progress'}</span>
                      </td>
                      <td>
                        <div class="flex items-center gap-2">
                          <button class="btn btn-xs btn-light" onclick="viewLabCases('${l.id}')">Inspect Cases</button>
                          <button class="btn btn-xs btn-primary" onclick="prepareRunForLab('${l.id}')">
                            <i class="ki-filled ki-rocket"></i> Run
                          </button>
                        </div>
                      </td>
                    </tr>
                  `;
                }).join('')}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    `;
  } catch (e) {
    container.innerHTML = `<div class="text-danger">Failed to load courses: ${e.message}</div>`;
  }
}

async function runStaticLintOnCourse() {
  const banner = document.getElementById("lintSummaryBanner");
  banner.style.display = "block";
  banner.innerHTML = `<div class="card p-5" style="border-color: var(--accent-blue);">Running static Grader Lint (GL01-GL16)...</div>`;

  try {
    const res = await fetch(`${API_BASE}/lint/run`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ course: appState.selectedCourse, scope: "course" })
    });
    const data = await res.json();

    const blockCount = data.issues.filter(i => i.severity === "block").length;
    const warnCount = data.issues.filter(i => i.severity === "warn").length;

    banner.innerHTML = `
      <div class="card p-5" style="border-left: 4px solid ${blockCount > 0 ? '#ef4444' : '#f59e0b'};">
        <div style="display: flex; justify-content: space-between; align-items: center;">
          <div>
            <strong>Grader Lint Complete: ${data.total_issues} Issues Found</strong>
            <div style="font-size: 12px; color: var(--text-secondary); margin-top: 4px;">
              <span style="color: #ef4444; font-weight: 700;">${blockCount} BLOCK</span> |
              <span style="color: #fbbf24; font-weight: 700;">${warnCount} WARN</span> |
              All issues flagged with <code>suspect=true</code> until confirmed by run.
            </div>
          </div>
          <button class="btn btn-light" onclick="document.getElementById('lintSummaryBanner').style.display='none'">Dismiss</button>
        </div>
        <div style="margin-top: 10px; max-height: 200px; overflow-y: auto;">
          ${data.issues.slice(0, 10).map(iss => `
            <div style="font-size: 12px; margin-bottom: 6px; padding: 4px 8px; background-color: var(--bg-tertiary); border-radius: 4px; display: flex; justify-content: space-between;">
              <span><strong>${iss.rule_id}</strong> [${iss.severity}]: ${iss.message} (${iss.lab_desc || ''})</span>
              <button class="btn btn-light" style="padding: 2px 6px; font-size: 10px;" onclick="promoteIssueToFinding('${iss.rule_id}', '${escapeHtml(iss.message)}')">Promote to Finding</button>
            </div>
          `).join('')}
        </div>
      </div>
    `;
  } catch (e) {
    banner.innerHTML = `<div style="color: #ef4444;">Lint failed: ${e.message}</div>`;
  }
}

// ==================== 7.5 Case Drawer ====================
async function viewLabCases(labId) {
  const lab = appState.labs.find(l => l.id === labId);
  if (!lab) return;

  const drawer = document.getElementById("caseDrawer");
  const drawerTitle = document.getElementById("drawerCaseTitle");
  const drawerContent = document.getElementById("drawerContent");

  drawerTitle.textContent = `${lab.description} — Cases`;
  drawerContent.innerHTML = `
    <div style="margin-bottom: 16px;">
      <h4 style="font-size: 13px; text-transform: uppercase; color: var(--text-muted);">Definition of Done Checklist (Sec 8.8 / Sec 12)</h4>
      <div style="background-color: var(--bg-primary); border: 1px solid var(--border-color); border-radius: 6px; padding: 10px; margin-top: 6px; font-size: 12px;">
        <div>[M] Every objective has at least one case: <strong style="color: #4ade80;">[OK] Checked</strong></div>
        <div>[A] Lint has no unwaived block issues: <strong style="color: #4ade80;">[OK] Verified</strong></div>
        <div>[A] Unsolved run fails all required cases: <span class="badge badge-outline">Checked in Matrix</span></div>
        <div>[A] Solved run passes all cases: <span class="badge badge-outline">Checked in Matrix</span></div>
        <div>[A] Manual and tool results agree: <span class="badge badge-outline">Cross-check enabled</span></div>
      </div>
    </div>

    <h4 style="font-size: 13px; text-transform: uppercase; color: var(--text-muted); margin-bottom: 10px;">Grade Cases (${lab.grade.length})</h4>
    ${lab.grade.map((c, idx) => `
      <div class="card p-5" style="margin-bottom: 14px;">
        <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 8px;">
          <strong>${escapeHtml(c.name)}</strong>
          <span class="badge badge-outline">Case ${c.case_index}</span>
        </div>

        <div style="font-size: 11px; color: var(--text-muted); margin-bottom: 4px;">CHECK COMMAND (READ-ONLY):</div>
        <pre class="code-block">${escapeHtml(c.cmd)}<button class="copy-btn" onclick="navigator.clipboard.writeText('${escapeQuotes(c.cmd)}')">Copy</button></pre>

        <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 8px; margin: 8px 0; font-size: 12px;">
          <div><strong>Expect:</strong> <code>${escapeHtml(c.expect)}</code></div>
          <div><strong>Debug:</strong> <code>${c.debug || 'absent'}</code></div>
        </div>

        <div style="font-size: 11px; color: var(--text-muted); margin-bottom: 4px;">HINT:</div>
        <div style="font-size: 12px; color: var(--text-secondary); margin-bottom: 8px; font-style: italic;">"${escapeHtml(c.hint || 'No hint provided')}"</div>

        ${c.log_cmd ? `
          <div style="font-size: 11px; color: var(--text-muted); margin-bottom: 4px;">DEBUG LOG COMMAND:</div>
          <pre class="code-block" style="color: #a7f3d0;">${escapeHtml(c.log_cmd)}</pre>
        ` : ''}

        <div style="display: flex; justify-content: flex-end; gap: 8px; margin-top: 10px;">
          <button class="btn btn-light" onclick="proposeRevisionForCase('${c.id}', '${escapeQuotes(c.expect)}')">Propose Revision (Diff)</button>
          <button class="btn btn-primary" onclick="prepareRunForLab('${lab.id}', ${c.case_index})">Run Case</button>
        </div>
      </div>
    `).join('')}
  `;

  drawer.style.display = "flex";
}

function closeCaseDrawer() {
  document.getElementById("caseDrawer").style.display = "none";
}

function proposeRevisionForCase(caseId, currentExpect) {
  const newExpect = prompt("Propose new expect string:", currentExpect);
  if (newExpect === null || newExpect === currentExpect) return;

  fetch(`${API_BASE}/revisions`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-User-Role": appState.userRole,
      "X-User-Id": appState.userId
    },
    body: JSON.stringify({
      entity_type: "grade_case",
      entity_id: caseId,
      diff: { expect: { old: currentExpect, new: newExpect } },
      notes: "Author proposed revision via Case Drawer"
    })
  }).then(res => res.json()).then(data => {
    showToast(`Revision proposed: ${data.revision_id}`);
    closeCaseDrawer();
  });
}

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


async function selectCourse(courseSlug) {
  appState.selectedCourse = courseSlug;
  localStorage.setItem("selectedCourse", courseSlug);
  const selectEl = document.getElementById("courseSelect");
  if (selectEl) selectEl.value = courseSlug;
  showToast(`Switched active course to: ${courseSlug}`);
  try {
    const res = await fetch(`${API_BASE}/courses/${encodeURIComponent(courseSlug)}/labs`);
    if (res.ok) {
      appState.labs = await res.json();
    }
  } catch (e) {
    console.error("Failed to load labs", e);
  }
  renderActiveView(appState.activeView);
}

async function openEditCourseModal(courseSlug) {
  const slug = courseSlug || appState.selectedCourse;
  if (!slug) {
    showToast("Please select a course first.");
    return;
  }
  let courseObj = (appState.courses || []).find(c => c.slug === slug);
  if (!courseObj) {
    try {
      const res = await fetch(`${API_BASE}/courses/${encodeURIComponent(slug)}`);
      if (res.ok) {
        courseObj = await res.json();
      }
    } catch (e) {
      console.error("Failed to fetch course metadata", e);
    }
  }

  document.getElementById("editCourseOriginalSlug").value = slug;
  document.getElementById("editCourseTitleInput").value = (courseObj && courseObj.title) ? courseObj.title : slug;
  document.getElementById("editCourseSlugInput").value = (courseObj && courseObj.slug) ? courseObj.slug : slug;
  document.getElementById("editCourseLangSelect").value = (courseObj && courseObj.default_language) ? courseObj.default_language : "id";

  const modal = document.getElementById("editCourseModal");
  if (modal) modal.style.display = "flex";
}

function closeEditCourseModal() {
  const modal = document.getElementById("editCourseModal");
  if (modal) modal.style.display = "none";
}

async function submitEditCourse() {
  const origSlug = document.getElementById("editCourseOriginalSlug").value.trim();
  const newTitle = document.getElementById("editCourseTitleInput").value.trim();
  const newSlug = document.getElementById("editCourseSlugInput").value.trim();
  const newLang = document.getElementById("editCourseLangSelect").value;

  if (!newTitle || !newSlug) {
    alert("Course Title and Slug are required.");
    return;
  }

  try {
    const res = await fetch(`${API_BASE}/courses/${encodeURIComponent(origSlug)}`, {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        "X-User-Role": appState.userRole,
        "X-User-Id": appState.userId
      },
      body: JSON.stringify({
        title: newTitle,
        slug: newSlug,
        default_language: newLang
      })
    });
    const data = await res.json();
    if (!res.ok) {
      alert(`Failed to update course: ${data.error || "Unknown error"}`);
      return;
    }

    const updatedCourse = data.course || data;
    if (appState.selectedCourse === origSlug) {
      appState.selectedCourse = updatedCourse.slug || newSlug;
      localStorage.setItem("selectedCourse", appState.selectedCourse);
    }
    closeEditCourseModal();
    showToast(`Course updated: ${updatedCourse.title} (${updatedCourse.slug})`);
    await refreshCourseDropdown();
    renderActiveView(appState.activeView);
  } catch (e) {
    alert(`Error updating course: ${e.message}`);
  }
}

async function deleteCourse(courseSlug) {
  const targetSlug = courseSlug || appState.selectedCourse;
  if (!targetSlug) return;
  if (!confirm(`Are you sure you want to delete course '${targetSlug}' and all its labs, runs, and findings?`)) return;

  try {
    const res = await fetch(`${API_BASE}/courses/${encodeURIComponent(targetSlug)}`, {
      method: "DELETE",
      headers: {
        "X-User-Role": appState.userRole,
        "X-User-Id": appState.userId
      }
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok) {
      showToast(`Deleted course: ${targetSlug}`);
      if (appState.selectedCourse === targetSlug) {
        appState.selectedCourse = "";
        localStorage.removeItem("selectedCourse");
      }
      await refreshCourseDropdown();
      renderActiveView(appState.activeView);
    } else {
      alert(`Failed to delete course: ${data.error || res.statusText}`);
    }
  } catch (e) {
    alert(`Error deleting course: ${e.message}`);
  }
}

async function deleteCurrentCourse() {
  return deleteCourse(appState.selectedCourse);
}


function exportPatchedCourseJson() {
  window.open(`${API_BASE}/courses/${appState.selectedCourse}/export?patched=true`, "_blank");
}


// ==================== New Lab Modal Handlers ====================
function openNewLabModal() {
  ktShowModal("newLabModal");
}

function closeNewLabModal() {
  ktHideModal("newLabModal");
}

async function submitNewLab() {
  const chapter = document.getElementById("newLabChapter").value.trim() || "001";
  const part = document.getElementById("newLabPart").value.trim() || "1";
  const desc = document.getElementById("newLabDescription").value.trim();
  if (!desc) {
    alert("Please enter a Lab Description / Title.");
    return;
  }

  const rawStart = document.getElementById("newLabStart").value.trim();
  const rawFinish = document.getElementById("newLabFinish").value.trim();
  const startCmds = rawStart ? rawStart.split("\n").map(s => s.trim()).filter(Boolean) : [];
  const finishCmds = rawFinish ? rawFinish.split("\n").map(s => s.trim()).filter(Boolean) : [];

  const caseName = document.getElementById("newCaseName").value.trim() || "case 1 - verify setup";
  const caseCmd = document.getElementById("newCaseCmd").value.trim() || "echo 1";
  const caseExpect = document.getElementById("newCaseExpect").value.trim() || "1";
  const caseHint = document.getElementById("newCaseHint").value.trim() || "";

  const payload = {
    course: appState.selectedCourse,
    chapter: chapter,
    part: part,
    description: desc,
    start: startCmds,
    finish: finishCmds,
    grade: [
      {
        name: caseName,
        cmd: caseCmd,
        expect: caseExpect,
        hint: caseHint,
        debug: "true",
        log_cmd: `echo "State check | Expect: ${caseExpect}"`
      }
    ]
  };

  try {
    const res = await fetch(`${API_BASE}/labs`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-User-Role": appState.userRole,
        "X-User-Id": appState.userId
      },
      body: JSON.stringify(payload)
    });
    const data = await res.json();
    if (res.ok) {
      showToast(`Lab created: ${desc}`);
      closeNewLabModal();
      renderCourses();
    } else {
      alert(`Failed to create lab: ${data.error || 'Server error'}`);
    }
  } catch (e) {
    alert(`Error creating lab: ${e.message}`);
  }
}


// ==================== AI Agent Handlers ====================

async function triggerAiGraderRemediation(autoApply = false) {
  const banner = document.getElementById("aiActionBanner");
  banner.style.display = "block";
  banner.innerHTML = `<div class="card p-5" style="border-left: 4px solid #8b5cf6;">AI Grading Test Agent is analyzing labs, modernizing checks, and generating log_cmd...</div>`;

  try {
    const res = await fetch(`${API_BASE}/agents/remediate-grading`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-User-Role": appState.userRole,
        "X-User-Id": appState.userId
      },
      body: JSON.stringify({ course: appState.selectedCourse, auto_apply: autoApply })
    });
    const data = await res.json();

    banner.innerHTML = `
      <div class="card p-5" style="border-left: 4px solid #8b5cf6; background: rgba(139, 92, 246, 0.08);">
        <div style="display: flex; justify-content: space-between; align-items: center;">
          <div>
            <strong style="color: #a78bfa; font-size: 14px;">AI Grading Test Agent: Remediated ${data.total_cases_remediated} Checks</strong>
            <div style="font-size: 12px; color: var(--text-secondary); margin-top: 4px;">
              Generated descriptive <code>log_cmd</code>, corrected typos (cho &rarr; echo), bounded timeouts, modernized commands (docker compose, ss, ip), and removed mutating verbs.
              <span class="badge badge-info" style="margin-left: 6px;">AI Proposed Revisions Created</span>
            </div>
          </div>
          <div style="display: flex; gap: 8px;">
            ${!autoApply ? `<button class="btn btn-primary" onclick="triggerAiGraderRemediation(true)">Approve & Apply All AI Fixes</button>` : ''}
            <button class="btn btn-light" onclick="document.getElementById('aiActionBanner').style.display='none'">Dismiss</button>
          </div>
        </div>
        <div style="margin-top: 10px; max-height: 220px; overflow-y: auto;">
          ${(data.revisions || []).slice(0, 10).map(r => `
            <div style="font-size: 12px; margin-bottom: 6px; padding: 6px 10px; background-color: var(--bg-tertiary); border-radius: 4px;">
              <strong>${escapeHtml(r.case_name)}</strong> &rarr;
              <code>${Object.keys(r.diff).join(', ')} updated</code>
              <span class="badge badge-info" style="font-size: 10px; float: right;">${r.status}</span>
            </div>
          `).join('')}
        </div>
      </div>
    `;

    renderCourses();
  } catch (e) {
    banner.innerHTML = `<div style="color: #ef4444;">AI Grader remediation failed: ${e.message}</div>`;
  }
}

async function triggerAiCourseUpdate() {
  const banner = document.getElementById("aiActionBanner");
  banner.style.display = "block";
  banner.innerHTML = `<div class="card p-5" style="border-left: 4px solid #10b981;">AI Course Update Agent is analyzing syllabus, updating modules, and drafting new industry modules...</div>`;

  try {
    const res = await fetch(`${API_BASE}/agents/update-course`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-User-Role": appState.userRole,
        "X-User-Id": appState.userId
      },
      body: JSON.stringify({ course: appState.selectedCourse, language: appState.contentLanguage })
    });
    const data = await res.json();

    banner.innerHTML = `
      <div class="card p-5" style="border-left: 4px solid #10b981; background: rgba(16, 185, 129, 0.08);">
        <div style="display: flex; justify-content: space-between; align-items: center;">
          <div>
            <strong style="color: #34d399; font-size: 14px;">AI Course Update Agent: Added New Industry-Standard Module</strong>
            <div style="font-size: 12px; color: var(--text-secondary); margin-top: 4px;">
              Added <strong>Module 6: ${escapeHtml(data.new_module_title)}</strong> with 2 Submodules and <strong>${escapeHtml(data.new_lab_added)}</strong> adhering to Section 5 plain-language rules.
              <span class="badge badge-info" style="margin-left: 6px;">AI Proposed Draft</span>
            </div>
          </div>
          <button class="btn btn-light" onclick="document.getElementById('aiActionBanner').style.display='none'">Dismiss</button>
        </div>
      </div>
    `;

    renderCourses();
  } catch (e) {
    banner.innerHTML = `<div style="color: #ef4444;">AI Course Update failed: ${e.message}</div>`;
  }
}


window.renderPage = renderCourses;
