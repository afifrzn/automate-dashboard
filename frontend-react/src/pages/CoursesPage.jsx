import React, { useState } from "react";
import { useNavigate } from "react-router-dom";
import { useApp } from "../context/AppContext";

export default function CoursesPage() {
  const navigate = useNavigate();
  const {
    courses,
    selectedCourse,
    selectCourse,
    refreshCourses,
    labs,
    refreshLabs,
    contentLanguage,
    apiFetch,
    showToast,
    setShowImportModal,
  } = useApp();

  const [showCoursesList, setShowCoursesList] = useState(false);
  const [drawerLab, setDrawerLab] = useState(null);
  const [lintBanner, setLintBanner] = useState(null);
  const [aiBanner, setAiBanner] = useState(null);
  const [editModalCourse, setEditModalCourse] = useState(null);
  const [editTitle, setEditTitle] = useState("");
  const [editSlug, setEditSlug] = useState("");
  const [editLang, setEditLang] = useState("id");
  const [showNewLabModal, setShowNewLabModal] = useState(false);
  const [newLabForm, setNewLabForm] = useState({
    chapter: "004",
    part: "1",
    description: "",
    start: "",
    finish: "",
    caseName: "case 1 - verify",
    caseCmd: "echo 1",
    caseExpect: "1",
    caseHint: "",
  });

  const openEditCourse = (courseObjOrSlug) => {
    const slug = typeof courseObjOrSlug === "string" ? courseObjOrSlug : selectedCourse;
    const found = courses.find((c) => c.slug === slug) || { slug, title: slug, default_language: "id" };
    setEditModalCourse(found.slug);
    setEditTitle(found.title || found.slug);
    setEditSlug(found.slug);
    setEditLang(found.default_language || "id");
  };

  const submitEditCourse = async () => {
    if (!editTitle.trim() || !editSlug.trim()) {
      alert("Course Title and Slug are required.");
      return;
    }
    const res = await apiFetch(`/courses/${encodeURIComponent(editModalCourse)}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title: editTitle.trim(), slug: editSlug.trim(), default_language: editLang }),
    });
    const data = await res.json();
    if (!res.ok) {
      alert(data.error || "Failed to update course");
      return;
    }
    const updated = data.course || data;
    showToast(`Course updated: ${updated.title} (${updated.slug})`);
    setEditModalCourse(null);
    await refreshCourses(selectedCourse === editModalCourse ? updated.slug : selectedCourse);
  };

  const deleteCourse = async (slug) => {
    const target = slug || selectedCourse;
    if (!target) return;
    if (!confirm(`Delete course  and all its labs, runs, and findings?`)) return;
    const res = await apiFetch(`/courses/${encodeURIComponent(target)}`, { method: "DELETE" });
    if (res.ok) {
      showToast(`Deleted course: ${target}`);
      await refreshCourses(selectedCourse === target ? "" : selectedCourse);
    }
  };

  const runLint = async () => {
    const res = await apiFetch("/lint/run", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ course: selectedCourse }),
    });
    const data = await res.json();
    setLintBanner(data);
  };

  const runAiFix = async (autoApply = false) => {
    const res = await apiFetch("/agents/remediate-grading", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ course: selectedCourse, auto_apply: autoApply }),
    });
    const data = await res.json();
    setAiBanner({ kind: "remediate", data });
    if (autoApply) await refreshLabs(selectedCourse);
  };

  const runAiCourseUpdate = async () => {
    const res = await apiFetch("/agents/update-course", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ course: selectedCourse, language: contentLanguage }),
    });
    const data = await res.json();
    setAiBanner({ kind: "update", data });
  };

  const exportPatchedJson = async () => {
    const res = await apiFetch(`/courses/${encodeURIComponent(selectedCourse)}/export`);
    const data = await res.json();
    const blob = new Blob([JSON.stringify(data.labs || [], null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${selectedCourse}_patched.json`;
    a.click();
  };

  const submitNewLab = async () => {
    if (!newLabForm.description.trim()) {
      alert("Lab description is required.");
      return;
    }
    const res = await apiFetch("/labs", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        course: selectedCourse || "dok8s",
        chapter: newLabForm.chapter,
        part: newLabForm.part,
        description: newLabForm.description,
        start: newLabForm.start.split("\n").filter(Boolean),
        finish: newLabForm.finish.split("\n").filter(Boolean),
        grade: [
          {
            case_index: 1,
            name: newLabForm.caseName || "case 1",
            cmd: newLabForm.caseCmd || "echo 1",
            expect: newLabForm.caseExpect || "1",
            hint: newLabForm.caseHint || "",
          },
        ],
      }),
    });
    if (res.ok) {
      showToast("Created new lab.");
      setShowNewLabModal(false);
      await refreshLabs(selectedCourse);
    } else {
      const err = await res.json();
      alert(err.error || "Failed to create lab");
    }
  };

  const showingCourseManager = !selectedCourse || showCoursesList;

  return (
    <div className="flex flex-col gap-4">
      {showingCourseManager ? (
        <div className="card card-grid min-w-full">
          <div className="card-header flex-wrap gap-2 py-4">
            <div>
              <h3 className="card-title text-base font-semibold text-gray-900">
                <i className="ki-filled ki-book-open text-primary me-1.5"></i> Courses Management
              </h3>
              <span className="text-xs text-gray-600">Select an existing course, edit metadata, or remove unused courses.</span>
            </div>
            <div className="flex gap-2">
              {selectedCourse && (
                <button type="button" className="btn btn-sm btn-light" onClick={() => setShowCoursesList(false)}>
                  Back to {selectedCourse} Labs
                </button>
              )}
              <button type="button" className="btn btn-sm btn-primary" onClick={() => setShowImportModal(true)}>
                <i className="ki-filled ki-cloud-add"></i> Import Course / Grading
              </button>
            </div>
          </div>
          <div className="card-body p-0">
            <div className="card-table scrollable-x-auto">
              <table className="table table-border align-middle text-gray-700 font-medium text-sm">
                <thead>
                  <tr>
                    <th>Course Slug</th>
                    <th>Title</th>
                    <th>Language</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {courses.length === 0 ? (
                    <tr>
                      <td colSpan="4" className="text-center py-8 text-gray-500">
                        No courses available. Click "Import Course / Grading" above to upload a Course ZIP or JSON.
                      </td>
                    </tr>
                  ) : (
                    courses.map((c) => (
                      <tr key={c.slug}>
                        <td>
                          <span className="badge badge-sm badge-outline font-mono text-primary">{c.slug}</span>
                        </td>
                        <td className="font-semibold text-gray-900">{c.title || c.slug}</td>
                        <td>
                          <span className="badge badge-sm badge-secondary uppercase">{c.default_language || "id"}</span>
                        </td>
                        <td>
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              className="btn btn-xs btn-primary"
                              onClick={() => {
                                selectCourse(c.slug);
                                setShowCoursesList(false);
                              }}
                            >
                              Open Labs
                            </button>
                            <button type="button" className="btn btn-xs btn-light" onClick={() => openEditCourse(c.slug)}>
                              Edit
                            </button>
                            <button type="button" className="btn btn-xs btn-danger btn-outline" onClick={() => deleteCourse(c.slug)}>
                              Delete
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      ) : (
        <>
          {aiBanner && (
            <div className="card p-4" style={{ borderLeft: "4px solid #8b5cf6" }}>
              <div className="flex justify-between items-center gap-2 flex-wrap">
                <strong className="text-sm text-gray-900">
                  {aiBanner.kind === "remediate"
                    ? `AI Grading Agent: Remediated ${aiBanner.data.total_cases_remediated} checks`
                    : `AI Course Update: Added ${aiBanner.data.new_lab_added}`}
                </strong>
                <div className="flex gap-2">
                  {aiBanner.kind === "remediate" && !aiBanner.data.auto_applied && (
                    <button type="button" className="btn btn-xs btn-primary" onClick={() => runAiFix(true)}>
                      Approve &amp; Apply All
                    </button>
                  )}
                  <button type="button" className="btn btn-xs btn-light" onClick={() => setAiBanner(null)}>
                    Dismiss
                  </button>
                </div>
              </div>
            </div>
          )}

          {lintBanner && (
            <div className="card p-4" style={{ borderLeft: "4px solid #f59e0b" }}>
              <div className="flex justify-between items-center mb-2">
                <strong className="text-sm">Grader Lint Results: {lintBanner.total_issues} issue(s) found</strong>
                <button type="button" className="btn btn-xs btn-light" onClick={() => setLintBanner(null)}>
                  Dismiss
                </button>
              </div>
              <div className="flex flex-col gap-1 text-xs">
                {(lintBanner.issues || []).length === 0 ? (
                  <div className="text-success">All grader checks passed without lint issues.</div>
                ) : (
                  (lintBanner.issues || []).slice(0, 12).map((iss, idx) => (
                    <div key={idx}>
                      <span className="badge badge-xs badge-danger me-1">{iss.rule_id}</span>
                      {iss.lab_desc}: {iss.message}
                    </div>
                  ))
                )}
              </div>
            </div>
          )}

          <div className="card card-grid min-w-full">
            <div className="card-header flex-wrap gap-2 py-4">
              <div className="flex flex-col gap-1">
                <div className="flex items-center gap-2">
                  <button type="button" className="btn btn-xs btn-light" onClick={() => setShowCoursesList(true)}>
                    <i className="ki-filled ki-arrow-left me-1"></i> All Courses ({courses.length})
                  </button>
                  <h3 className="card-title text-base font-semibold text-gray-900">
                    <i className="ki-filled ki-book-open text-primary me-1.5"></i>
                    {selectedCourse.toUpperCase()}
                  </h3>
                  <span className="badge badge-sm badge-success badge-outline">{labs.length} Labs</span>
                </div>
                <span className="text-xs text-gray-600">Inspect grader cases, run lint, and manage course metadata.</span>
              </div>
              <div className="flex flex-wrap gap-2">
                <button type="button" className="btn btn-sm btn-light" onClick={() => setShowImportModal(true)}>
                  <i className="ki-filled ki-cloud-add"></i> Import
                </button>
                <button type="button" className="btn btn-sm btn-primary" onClick={() => setShowNewLabModal(true)}>
                  + Create Lab
                </button>
                <button type="button" className="btn btn-sm btn-info" onClick={() => runAiFix(false)}>
                  <i className="ki-filled ki-wrench"></i> AI Fix Grading
                </button>
                <button type="button" className="btn btn-sm btn-success" onClick={runAiCourseUpdate}>
                  <i className="ki-filled ki-rocket"></i> AI Update Course
                </button>
                <button type="button" className="btn btn-sm btn-light" onClick={() => openEditCourse(selectedCourse)}>
                  <i className="ki-filled ki-pencil"></i> Edit Course
                </button>
                <button type="button" className="btn btn-sm btn-light" onClick={runLint}>
                  Grader Lint
                </button>
                <button type="button" className="btn btn-sm btn-light" onClick={exportPatchedJson}>
                  Export JSON
                </button>
                <button type="button" className="btn btn-sm btn-danger btn-outline" onClick={() => deleteCourse(selectedCourse)}>
                  <i className="ki-filled ki-trash"></i> Delete Course
                </button>
              </div>
            </div>

            <div className="card-body p-0">
              <div className="card-table scrollable-x-auto">
                <table className="table table-border align-middle text-gray-700 font-medium text-sm">
                  <thead>
                    <tr>
                      <th className="w-[120px]">Chapter / Part</th>
                      <th>Lab Description</th>
                      <th className="w-[130px]">Cases</th>
                      <th className="w-[150px]">Validation States</th>
                      <th className="w-[210px]">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {labs.length === 0 ? (
                      <tr>
                        <td colSpan="5" className="text-center py-8 text-gray-500">
                          No labs found in this course. Click "+ Create Lab" or import a Grading Package.
                        </td>
                      </tr>
                    ) : (
                      labs.map((l) => (
                        <tr key={l.id}>
                          <td>
                            <span className="badge badge-sm badge-outline font-mono">
                              {l.chapter}.{l.part}
                            </span>
                          </td>
                          <td>
                            <div className="font-semibold text-gray-900">{l.description}</div>
                            <div className="text-xs text-gray-500 font-mono">
                              ID: {l.export_id} | Slug: {l.slug || "-"}
                            </div>
                          </td>
                          <td>
                            <span className="badge badge-sm badge-primary badge-outline">{(l.grade || []).length} Cases</span>
                          </td>
                          <td className="text-xs">
                            <span className="badge badge-xs badge-outline me-1">
                              U: {l.validation_states?.unsolved || "not_run"}
                            </span>
                            <span className="badge badge-xs badge-outline">
                              S: {l.validation_states?.solved || "not_run"}
                            </span>
                          </td>
                          <td>
                            <div className="flex gap-2">
                              <button type="button" className="btn btn-xs btn-light" onClick={() => setDrawerLab(l)}>
                                Inspect Cases
                              </button>
                              <button
                                type="button"
                                className="btn btn-xs btn-primary"
                                onClick={() => navigate(`/runs?lab=${encodeURIComponent(l.id)}`)}
                              >
                                Run
                              </button>
                            </div>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </>
      )}

      {drawerLab && (
        <>
          <div className="case-drawer-backdrop" onClick={() => setDrawerLab(null)} />
          <div className="case-drawer">
            <div className="flex items-center justify-between px-5 py-4 border-b border-b-gray-200 dark:border-b-coal-100 shrink-0">
              <h3 className="text-base font-semibold text-gray-900">{drawerLab.description} — Cases</h3>
              <button type="button" className="btn btn-sm btn-icon btn-light" onClick={() => setDrawerLab(null)}>
                <i className="ki-filled ki-cross"></i>
              </button>
            </div>
            <div className="p-5 grow overflow-y-auto flex flex-col gap-3">
              {(drawerLab.grade || []).length === 0 ? (
                <div className="text-center py-8 text-gray-500 text-xs">No test cases defined for this lab yet.</div>
              ) : (
                (drawerLab.grade || []).map((c, idx) => (
                  <div key={idx} className="card p-4">
                    <div className="flex justify-between items-center mb-1.5">
                      <strong className="text-xs">{c.name}</strong>
                      <span className="badge badge-xs badge-outline">Case {c.case_index}</span>
                    </div>
                    <pre className="kt-terminal p-2 text-2xs">{c.cmd}</pre>
                    <div className="text-2xs text-gray-500 mt-1">Expect: {c.expect}</div>
                    {c.hint && <div className="text-2xs text-gray-400 mt-1">Hint: {c.hint}</div>}
                  </div>
                ))
              )}
            </div>
          </div>
        </>
      )}

      {editModalCourse && (
        <div
          className="modal open"
          onClick={(e) => {
            if (e.target === e.currentTarget) setEditModalCourse(null);
          }}
        >
          <div className="modal-content max-w-[500px] top-[10%]">
            <div className="modal-header">
              <h3 className="modal-title flex items-center gap-2">
                <i className="ki-filled ki-pencil text-primary"></i> Edit Course Metadata
              </h3>
              <button type="button" className="btn btn-xs btn-icon btn-light" onClick={() => setEditModalCourse(null)}>
                <i className="ki-filled ki-cross"></i>
              </button>
            </div>
            <div className="modal-body flex flex-col gap-3.5">
              <div className="flex flex-col gap-1">
                <label className="form-label text-xs text-gray-600 uppercase font-semibold">Course Title</label>
                <input type="text" className="input input-sm" value={editTitle} onChange={(e) => setEditTitle(e.target.value)} />
              </div>
              <div className="flex flex-col gap-1">
                <label className="form-label text-xs text-gray-600 uppercase font-semibold">Course Slug</label>
                <input type="text" className="input input-sm font-mono" value={editSlug} onChange={(e) => setEditSlug(e.target.value)} />
              </div>
              <div className="flex flex-col gap-1">
                <label className="form-label text-xs text-gray-600 uppercase font-semibold">Default Language</label>
                <select className="select select-sm" value={editLang} onChange={(e) => setEditLang(e.target.value)}>
                  <option value="id">Indonesian (id)</option>
                  <option value="en">English (en)</option>
                </select>
              </div>
            </div>
            <div className="modal-footer flex justify-end gap-2 px-5 py-3 border-t border-t-gray-200 dark:border-t-coal-100">
              <button type="button" className="btn btn-sm btn-light" onClick={() => setEditModalCourse(null)}>
                Cancel
              </button>
              <button type="button" className="btn btn-sm btn-primary" onClick={submitEditCourse}>
                <i className="ki-filled ki-check me-1"></i> Save Changes
              </button>
            </div>
          </div>
        </div>
      )}

      {showNewLabModal && (
        <div
          className="modal open"
          onClick={(e) => {
            if (e.target === e.currentTarget) setShowNewLabModal(false);
          }}
        >
          <div className="modal-content max-w-[600px] top-[5%]">
            <div className="modal-header">
              <h3 className="modal-title">Create New Lab</h3>
              <button type="button" className="btn btn-xs btn-icon btn-light" onClick={() => setShowNewLabModal(false)}>
                <i className="ki-filled ki-cross"></i>
              </button>
            </div>
            <div className="modal-body flex flex-col gap-3">
              <div className="grid grid-cols-2 gap-2.5">
                <div className="flex flex-col gap-1">
                  <label className="form-label text-xs text-gray-600 uppercase font-semibold">Chapter</label>
                  <input
                    type="text"
                    className="input input-sm"
                    value={newLabForm.chapter}
                    onChange={(e) => setNewLabForm({ ...newLabForm, chapter: e.target.value })}
                  />
                </div>
                <div className="flex flex-col gap-1">
                  <label className="form-label text-xs text-gray-600 uppercase font-semibold">Part</label>
                  <input
                    type="text"
                    className="input input-sm"
                    value={newLabForm.part}
                    onChange={(e) => setNewLabForm({ ...newLabForm, part: e.target.value })}
                  />
                </div>
              </div>
              <div className="flex flex-col gap-1">
                <label className="form-label text-xs text-gray-600 uppercase font-semibold">Lab Description</label>
                <input
                  type="text"
                  className="input input-sm"
                  placeholder="e.g. Lab 4.1 - Configure Nginx Reverse Proxy"
                  value={newLabForm.description}
                  onChange={(e) => setNewLabForm({ ...newLabForm, description: e.target.value })}
                />
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                <textarea
                  rows="2"
                  className="textarea font-mono text-xs"
                  placeholder="Start commands (1 per line)"
                  value={newLabForm.start}
                  onChange={(e) => setNewLabForm({ ...newLabForm, start: e.target.value })}
                />
                <textarea
                  rows="2"
                  className="textarea font-mono text-xs"
                  placeholder="Finish commands (1 per line)"
                  value={newLabForm.finish}
                  onChange={(e) => setNewLabForm({ ...newLabForm, finish: e.target.value })}
                />
              </div>
              <input
                type="text"
                className="input input-sm"
                placeholder="First case name"
                value={newLabForm.caseName}
                onChange={(e) => setNewLabForm({ ...newLabForm, caseName: e.target.value })}
              />
              <input
                type="text"
                className="input input-sm font-mono"
                placeholder="First case bash command"
                value={newLabForm.caseCmd}
                onChange={(e) => setNewLabForm({ ...newLabForm, caseCmd: e.target.value })}
              />
              <input
                type="text"
                className="input input-sm"
                placeholder="Expect"
                value={newLabForm.caseExpect}
                onChange={(e) => setNewLabForm({ ...newLabForm, caseExpect: e.target.value })}
              />
            </div>
            <div className="modal-footer flex justify-end gap-2 px-5 py-3 border-t border-t-gray-200 dark:border-t-coal-100">
              <button type="button" className="btn btn-sm btn-light" onClick={() => setShowNewLabModal(false)}>
                Cancel
              </button>
              <button type="button" className="btn btn-sm btn-primary" onClick={submitNewLab}>
                Create Lab
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
