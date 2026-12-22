import React, { useEffect, useState } from "react";
import { useApp, API_BASE } from "../context/AppContext";

export default function ReportsPage() {
  const { selectedCourse, labs, contentLanguage, apiFetch } = useApp();
  const [tab, setTab] = useState("reports");
  const [selectedLab, setSelectedLab] = useState("");
  const [overview, setOverview] = useState(null);
  const [overviewLoading, setOverviewLoading] = useState(false);
  const [matrix, setMatrix] = useState([]);
  const [findings, setFindings] = useState([]);
  const [manifest, setManifest] = useState([]);
  const [activity, setActivity] = useState([]);

  useEffect(() => {
    if (labs.length > 0 && (!selectedLab || !labs.find((l) => l.id === selectedLab))) {
      setSelectedLab(labs[0].id);
    } else if (labs.length === 0) {
      setSelectedLab("");
    }
  }, [labs, selectedLab]);

  useEffect(() => {
    (async () => {
      if (tab === "overview") {
        setOverviewLoading(true);
        try {
          const res = await apiFetch("/overview");
          if (res.ok) setOverview(await res.json());
        } finally {
          setOverviewLoading(false);
        }
      } else if (tab === "validation") {
        const res = await apiFetch("/validation/matrix");
        if (res.ok) setMatrix(await res.json());
      } else if (tab === "findings") {
        const res = await apiFetch("/findings");
        if (res.ok) setFindings(await res.json());
      } else if (tab === "manifest") {
        const res = await apiFetch("/manifest");
        if (res.ok) setManifest(await res.json());
      } else if (tab === "activity") {
        const res = await apiFetch("/activity");
        if (res.ok) setActivity(await res.json());
      }
    })();
  }, [tab, apiFetch]);

  return (
    <div className="flex flex-col gap-4">
      <div className="card p-4 flex flex-wrap gap-2 items-center">
        {[
          ["reports", "Reports & Exports"],
          ["overview", "Overview Metrics"],
          ["validation", "3-State Validation Matrix"],
          ["findings", "Findings Board"],
          ["manifest", "Version Manifest"],
          ["activity", "Activity Log"],
        ].map(([k, label]) => (
          <button
            key={k}
            type="button"
            className={`btn btn-xs ${tab === k ? "btn-primary" : "btn-light"}`}
            onClick={() => setTab(k)}
          >
            {label}
          </button>
        ))}
      </div>

      {tab === "reports" && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="card p-5 flex flex-col gap-3">
            <h3 className="text-sm font-semibold text-gray-900">1. Lab Report Export</h3>
            <select className="select select-sm" value={selectedLab} onChange={(e) => setSelectedLab(e.target.value)}>
              {labs.length === 0 ? (
                <option value="">(No labs available for selected course)</option>
              ) : (
                labs.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.description}
                  </option>
                ))
              )}
            </select>
            <div className="flex gap-2">
              {selectedLab ? (
                <>
                  <a
                    className="btn btn-xs btn-primary"
                    href={`${API_BASE}/reports/lab/${encodeURIComponent(selectedLab)}?format=md`}
                    target="_blank"
                    rel="noreferrer"
                  >
                    Download Markdown
                  </a>
                  <a
                    className="btn btn-xs btn-light"
                    href={`${API_BASE}/reports/lab/${encodeURIComponent(selectedLab)}?format=junit`}
                    target="_blank"
                    rel="noreferrer"
                  >
                    Download JUnit XML
                  </a>
                </>
              ) : (
                <span className="text-xs text-gray-500">Import or select a course with labs to export lab reports.</span>
              )}
            </div>
          </div>

          <div className="card p-5 flex flex-col gap-3">
            <h3 className="text-sm font-semibold text-gray-900">2. Course Audit &amp; Patched Course JSON</h3>
            {selectedCourse ? (
              <div className="flex gap-2 flex-wrap">
                <a
                  className="btn btn-xs btn-primary"
                  href={`${API_BASE}/reports/audit/${encodeURIComponent(selectedCourse)}?lang=${contentLanguage}`}
                  target="_blank"
                  rel="noreferrer"
                >
                  Course Audit Markdown
                </a>
                <a
                  className="btn btn-xs btn-light"
                  href={`${API_BASE}/courses/${encodeURIComponent(selectedCourse)}/export`}
                  target="_blank"
                  rel="noreferrer"
                >
                  Patched Course JSON
                </a>
              </div>
            ) : (
              <span className="text-xs text-gray-500">Select or import a course to download course audit or patched JSON.</span>
            )}
          </div>
        </div>
      )}

      {tab === "overview" && (
        <div className="flex flex-col gap-4">
          {overviewLoading && !overview ? (
            <div className="card p-6 text-center text-gray-500 text-xs">Loading overview metrics...</div>
          ) : (
            <>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div className="card p-4">
                  <div className="text-xs text-gray-500">Total Labs</div>
                  <div className="text-2xl font-bold text-gray-900">{overview?.total_labs ?? 0}</div>
                </div>
                <div className="card p-4">
                  <div className="text-xs text-gray-500">Open Findings</div>
                  <div className="text-2xl font-bold text-gray-900">{overview?.open_findings ?? 0}</div>
                </div>
                <div className="card p-4">
                  <div className="text-xs text-gray-500">Manifest Needs Verification</div>
                  <div className="text-2xl font-bold text-gray-900">{overview?.manifest_needs_verification ?? 0}</div>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="card p-4 flex flex-col gap-2">
                  <h4 className="text-xs font-semibold uppercase text-gray-600">Validation Stats by State</h4>
                  {(overview?.validation_stats || []).length === 0 ? (
                    <div className="text-xs text-gray-500">No validation executions yet.</div>
                  ) : (
                    (overview?.validation_stats || []).map((v, i) => (
                      <div key={i} className="flex justify-between items-center text-xs border-b border-gray-800 pb-1">
                        <span className="font-mono">{v.state}</span>
                        <span>
                          <span className="badge badge-xs badge-outline me-1">{v.result}</span>
                          <strong>{v.count}</strong>
                        </span>
                      </div>
                    ))
                  )}
                </div>

                <div className="card p-4 flex flex-col gap-2">
                  <h4 className="text-xs font-semibold uppercase text-gray-600">Latest Runs</h4>
                  {(overview?.latest_runs || []).length === 0 ? (
                    <div className="text-xs text-gray-500">No recent runs recorded.</div>
                  ) : (
                    (overview?.latest_runs || []).map((r, i) => (
                      <div key={i} className="flex justify-between items-center text-xs border-b border-gray-800 pb-1">
                        <span className="truncate">{r.lab_id}</span>
                        <span className="badge badge-xs badge-outline">{r.lab_verdict || r.state}</span>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </>
          )}
        </div>
      )}

      {tab === "validation" && (
        <div className="card p-0 card-table scrollable-x-auto">
          <table className="table table-border align-middle text-sm">
            <thead>
              <tr>
                <th>Lab</th>
                <th>Unsolved</th>
                <th>Solved</th>
                <th>Near-Miss</th>
              </tr>
            </thead>
            <tbody>
              {matrix.length === 0 ? (
                <tr>
                  <td colSpan="4" className="text-center py-8 text-gray-500">
                    No validation matrix entries recorded yet.
                  </td>
                </tr>
              ) : (
                matrix.map((row) => (
                  <tr key={row.lab_id}>
                    <td>{row.description}</td>
                    <td>{row.states?.unsolved?.result || "NOT RUN"}</td>
                    <td>{row.states?.solved?.result || "NOT RUN"}</td>
                    <td>{row.states?.["near-miss"]?.result || "NOT RUN"}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}

      {tab === "findings" && (
        <div className="card p-4 flex flex-col gap-2">
          {findings.length === 0 ? (
            <div className="text-center py-8 text-xs text-gray-500">No findings recorded.</div>
          ) : (
            findings.map((f) => (
              <div key={f.id} className="card p-3 text-xs">
                <strong>[{f.priority}]</strong> {f.title} — <span className="text-gray-500">{f.status}</span>
              </div>
            ))
          )}
        </div>
      )}

      {tab === "manifest" && (
        <div className="card p-0 card-table scrollable-x-auto">
          <table className="table table-border align-middle text-sm">
            <thead>
              <tr>
                <th>Component</th>
                <th>Baseline</th>
                <th>Verified Stable</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {manifest.length === 0 ? (
                <tr>
                  <td colSpan="4" className="text-center py-8 text-gray-500">
                    No version manifest rows configured.
                  </td>
                </tr>
              ) : (
                manifest.map((m) => (
                  <tr key={m.id}>
                    <td>{m.component}</td>
                    <td>{m.course_baseline}</td>
                    <td>{m.verified_stable}</td>
                    <td>
                      <span className="badge badge-xs badge-outline">{m.status}</span>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}

      {tab === "activity" && (
        <div className="card p-4 flex flex-col gap-1.5 text-xs">
          {activity.length === 0 ? (
            <div className="text-center py-8 text-gray-500">No activity log events yet.</div>
          ) : (
            activity.map((a) => (
              <div key={a.id} className="border-b border-gray-800 pb-1">
                <span className="font-mono text-gray-500">{a.created_at}</span> — <strong>{a.user_id}</strong> {a.action} ({a.entity_type} {a.entity_id})
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
}
