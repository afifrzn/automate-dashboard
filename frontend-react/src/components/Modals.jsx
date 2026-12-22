import React, { useState } from "react";
import { useApp, API_BASE } from "../context/AppContext";

export function LoginModal() {
  const { showLoginModal, setShowLoginModal, setSessionToken, checkAuth, showToast } = useApp();

  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [errorMsg, setErrorMsg] = useState("");
  const [loading, setLoading] = useState(false);

  if (!showLoginModal) return null;

  const submit = async () => {
    if (!username.trim() || !password) {
      setErrorMsg("Please enter both username and password.");
      return;
    }
    setLoading(true);
    try {
      const res = await fetch(`${API_BASE}/auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({ username: username.trim(), password }),
      });
      const data = await res.json();
      if (res.ok && data.status === "ok") {
        setSessionToken(data.token);
        localStorage.setItem("dashboard_token", data.token);
        setErrorMsg("");
        await checkAuth();
        showToast(`Signed in as ${data.user.name || data.user.username} (${data.user.role})`);
        setShowLoginModal(false);
      } else {
        setErrorMsg(data.error || "Authentication failed. Please verify credentials.");
      }
    } catch (e) {
      setErrorMsg(`Login error: ${e.message}`);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div
      className="modal open"
      onClick={(e) => {
        if (e.target === e.currentTarget) setShowLoginModal(false);
      }}
    >
      <div className="modal-content max-w-[460px] top-[10%]">
        <div className="modal-header">
          <h3 className="modal-title flex items-center gap-2">
            <i className="ki-filled ki-entrance-left text-primary"></i> Sign In to Dashboard App
          </h3>
          <button type="button" className="btn btn-xs btn-icon btn-light" onClick={() => setShowLoginModal(false)}>
            <i className="ki-filled ki-cross"></i>
          </button>
        </div>
        <div className="modal-body flex flex-col gap-3.5">
          {errorMsg && <div className="card p-3 border border-danger text-danger text-xs">{errorMsg}</div>}
          <div className="flex flex-col gap-1">
            <label className="form-label text-xs text-gray-600 uppercase font-semibold">Username</label>
            <input
              type="text"
              className="input input-sm"
              placeholder="e.g. admin or operator"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
            />
          </div>
          <div className="flex flex-col gap-1">
            <label className="form-label text-xs text-gray-600 uppercase font-semibold">Password</label>
            <input
              type="password"
              className="input input-sm"
              placeholder="Enter password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") submit();
              }}
            />
          </div>
          <div className="card p-3 bg-light-active flex flex-col gap-2">
            <span className="text-2xs font-semibold text-gray-600 uppercase">Quick Select Account:</span>
            <div className="grid grid-cols-2 gap-2">
              {[
                ["admin", "admin123", "Admin"],
                ["operator", "operator123", "Operator"],
                ["author", "author123", "Author"],
                ["viewer", "viewer123", "Viewer"],
              ].map(([u, p, lbl]) => (
                <button
                  key={u}
                  type="button"
                  className="btn btn-xs btn-light justify-center"
                  onClick={() => {
                    setUsername(u);
                    setPassword(p);
                  }}
                >
                  {lbl} ({u})
                </button>
              ))}
            </div>
          </div>
        </div>
        <div className="modal-footer flex justify-end gap-2 px-5 py-3 border-t border-t-gray-200 dark:border-t-coal-100">
          <button type="button" className="btn btn-sm btn-light" onClick={() => setShowLoginModal(false)}>
            Cancel
          </button>
          <button type="button" className="btn btn-sm btn-primary" disabled={loading} onClick={submit}>
            <i className="ki-filled ki-check me-1"></i> {loading ? "Signing In..." : "Sign In"}
          </button>
        </div>
      </div>
    </div>
  );
}

export function ImportModal() {
  const { showImportModal, setShowImportModal, apiFetch, refreshCourses, showToast } = useApp();
  const [zipBase64, setZipBase64] = useState("");
  const [zipLabel, setZipLabel] = useState("");
  const [gradeJsonText, setGradeJsonText] = useState("");
  const [loading, setLoading] = useState(false);

  if (!showImportModal) return null;

  const onZipChange = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (ev) => {
      const dataUrl = String(ev.target?.result || "");
      setZipBase64(dataUrl.includes(",") ? dataUrl.split(",", 2)[1] : dataUrl);
      setZipLabel(`Selected: ${file.name} (${Math.round(file.size / 1024)} KB) — Only Lab sections will be imported`);
    };
    reader.readAsDataURL(file);
  };

  const onJsonChange = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (ev) => setGradeJsonText(String(ev.target?.result || ""));
    reader.readAsText(file);
  };

  const submit = async () => {
    const trimmed = gradeJsonText.trim();
    if (!zipBase64 && !trimmed) {
      alert("Please select a Course Archive (.zip) and/or Grading Export (.json).");
      return;
    }
    setLoading(true);
    try {
      let body;
      let endpoint;
      if (zipBase64) {
        endpoint = "/imports/package";
        let gParsed = null;
        if (trimmed) {
          try {
            gParsed = JSON.parse(trimmed);
          } catch {
            gParsed = trimmed;
          }
        }
        body = JSON.stringify({ zip_base64: zipBase64, grade_json: gParsed });
      } else {
        endpoint = "/imports/course-export";
        body = trimmed;
      }

      const res = await apiFetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body,
      });
      const rawText = await res.text();
      let data = {};
      try {
        data = rawText ? JSON.parse(rawText) : {};
      } catch {
        data = { status: "error", message: rawText || `HTTP ${res.status}` };
      }

      if (res.ok && data.status === "success") {
        const label = data.course_title || data.course_slug || data.course || "Course Package";
        const count = data.labs_imported ?? data.grade_labs_imported ?? data.total ?? 0;
        showToast(`Imported ${label}: ${count} Labs loaded`);
        setZipBase64("");
        setZipLabel("");
        setGradeJsonText("");
        setShowImportModal(false);
        await refreshCourses(data.course_slug || data.course || "");
      } else {
        alert(`Import error: ${data.message || data.error || `HTTP ${res.status}`}`);
      }
    } catch (e) {
      alert(`Import failed: ${e.message}`);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div
      className="modal open"
      onClick={(e) => {
        if (e.target === e.currentTarget) setShowImportModal(false);
      }}
    >
      <div className="modal-content max-w-[680px] top-[5%]">
        <div className="modal-header">
          <h3 className="modal-title flex items-center gap-2">
            <i className="ki-filled ki-cloud-add text-primary"></i> Import Course &amp; Grading Package
          </h3>
          <button type="button" className="btn btn-xs btn-icon btn-light" onClick={() => setShowImportModal(false)}>
            <i className="ki-filled ki-cross"></i>
          </button>
        </div>
        <div className="modal-body flex flex-col gap-3.5" style={{ maxHeight: "75vh", overflowY: "auto" }}>
          <div className="card p-3.5 bg-light-active flex flex-col gap-2">
            <label className="form-label text-xs text-primary uppercase font-semibold">
              1. Course Archive (.zip) — Optional
            </label>
            <input type="file" accept=".zip" className="text-xs text-gray-700" onChange={onZipChange} />
            {zipLabel && <div className="text-xs text-success font-medium">{zipLabel}</div>}
          </div>

          <div className="card p-3.5 bg-light-active flex flex-col gap-2">
            <label className="form-label text-xs text-primary uppercase font-semibold">
              2. Grading JSON Export (.json)
            </label>
            <input type="file" accept=".json" className="text-xs text-gray-700" onChange={onJsonChange} />
            <textarea
              rows="5"
              className="textarea font-mono text-xs"
              placeholder="Or paste course/grade JSON array here..."
              value={gradeJsonText}
              onChange={(e) => setGradeJsonText(e.target.value)}
            />
          </div>
        </div>
        <div className="modal-footer flex justify-end gap-2.5 px-5 py-4 border-t border-t-gray-200 dark:border-t-coal-100">
          <button type="button" className="btn btn-light" onClick={() => setShowImportModal(false)}>
            Cancel
          </button>
          <button type="button" className="btn btn-primary" disabled={loading} onClick={submit}>
            {loading ? "Importing..." : "Import & Parse Package"}
          </button>
        </div>
      </div>
    </div>
  );
}
