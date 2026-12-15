import React, { useState } from "react";
import { useApp } from "../context/AppContext";

export default function VmsPage() {
  const { targets, refreshTargets, apiFetch, showToast } = useApp();

  const [editingId, setEditingId] = useState(null);
  const [name, setName] = useState("");
  const [host, setHost] = useState("");
  const [port, setPort] = useState("22");
  const [user, setUser] = useState("");
  const [password, setPassword] = useState("");
  const [nusaUser, setNusaUser] = useState("");
  const [nusaPass, setNusaPass] = useState("");
  const [modifiable, setModifiable] = useState(true);
  const [notes, setNotes] = useState("");
  const [showSshPwd, setShowSshPwd] = useState(false);
  const [showNusaPwd, setShowNusaPwd] = useState(false);

  const [formBanner, setFormBanner] = useState(null);
  const [cardLogs, setCardLogs] = useState({});

  const resetForm = () => {
    setEditingId(null);
    setName("");
    setHost("");
    setPort("22");
    setUser("");
    setPassword("");
    setNusaUser("");
    setNusaPass("");
    setModifiable(true);
    setNotes("");
    setFormBanner(null);
  };

  const startEdit = (t) => {
    setEditingId(t.id);
    setName(t.name || "");
    setHost(t.host || "");
    setPort(String(t.port || 22));
    setUser(t.user || "");
    setPassword("");
    setNusaUser(t.nusactl_username || "");
    setNusaPass("");
    setModifiable(Boolean(t.modifiable));
    setNotes(t.notes || "");
    setFormBanner(null);
    showToast(`Editing VM: ${t.name}`);
  };

  const testInputConnection = async () => {
    if (!host.trim() || !user.trim()) {
      alert("Please enter both Host IP and SSH Username.");
      return;
    }
    setFormBanner({ status: "info", message: `Testing SSH connection to ${user}@${host}:${port}...` });
    const res = await apiFetch("/targets/test-connection", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ target_id: editingId || null, host, port: parseInt(port || "22", 10), user, password }),
    });
    setFormBanner(await res.json());
  };

  const testInputNusactl = async () => {
    if (!host.trim() || !user.trim() || !nusaUser.trim()) {
      alert("Please enter Host IP, SSH Username, and nusactl Username.");
      return;
    }
    setFormBanner({ status: "info", message: `Testing nusactl login for ${nusaUser} via ${user}@${host}:${port}...` });
    const res = await apiFetch("/targets/test-nusactl-login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        target_id: editingId || null,
        host,
        port: parseInt(port || "22", 10),
        user,
        password,
        nusactl_username: nusaUser,
        nusactl_password: nusaPass,
      }),
    });
    setFormBanner(await res.json());
  };

  const testCardSsh = async (tid) => {
    setCardLogs((prev) => ({ ...prev, [tid]: { status: "info", message: "Testing SSH connection..." } }));
    const res = await apiFetch("/targets/test-connection", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ target_id: tid }),
    });
    const data = await res.json();
    setCardLogs((prev) => ({ ...prev, [tid]: data }));
  };

  const testCardNusactl = async (tid) => {
    setCardLogs((prev) => ({ ...prev, [tid]: { status: "info", message: "Testing nusactl login via SSH..." } }));
    const res = await apiFetch("/targets/test-nusactl-login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ target_id: tid }),
    });
    const data = await res.json();
    setCardLogs((prev) => ({ ...prev, [tid]: data }));
  };

  const saveVm = async () => {
    if (!host.trim() || !user.trim()) {
      alert("Host IP and SSH Username are required.");
      return;
    }
    const payload = {
      name: name.trim() || "Testing VM",
      host: host.trim(),
      port: parseInt(port || "22", 10),
      user: user.trim(),
      password,
      nusactl_username: nusaUser.trim(),
      nusactl_password: nusaPass,
      modifiable,
      notes: notes.trim(),
    };
    const res = editingId
      ? await apiFetch(`/targets/${encodeURIComponent(editingId)}`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        })
      : await apiFetch("/targets", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });
    if (res.ok) {
      showToast(editingId ? "Updated VM configuration." : "Saved VM configuration.");
      resetForm();
      await refreshTargets();
    } else {
      const err = await res.json().catch(() => ({}));
      alert(err.error || "Failed to save VM");
    }
  };

  const deleteVm = async (tid) => {
    if (!confirm("Delete this Target VM configuration?")) return;
    const res = await apiFetch(`/targets/${encodeURIComponent(tid)}`, { method: "DELETE" });
    if (res.ok) {
      showToast("Target VM deleted.");
      await refreshTargets();
    }
  };

  return (
    <div className="vms-layout-grid">
      <div className="card card-compact">
        <div className="card-header">
          <h3 className="card-title text-sm font-semibold text-gray-900">
            <i className="ki-filled ki-data text-primary me-1.5"></i>
            {editingId ? "Edit Existing VM Configuration" : "Add / Configure Testing VM"}
          </h3>
          <span className="badge badge-xs badge-primary badge-outline">{editingId ? `Editing: ${editingId}` : "SSH + nusactl"}</span>
        </div>

        <div className="card-body flex flex-col gap-3">
          <div className="flex flex-col gap-1">
            <label className="form-label text-xs text-gray-600 uppercase">VM Name / Label:</label>
            <input type="text" className="input input-sm" value={name} onChange={(e) => setName(e.target.value)} placeholder="Lab Testing VM" />
          </div>

          <div className="grid gap-2.5" style={{ gridTemplateColumns: "2fr 1fr" }}>
            <div className="flex flex-col gap-1">
              <label className="form-label text-xs text-gray-600 uppercase">IP Host / Hostname:</label>
              <input type="text" className="input input-sm font-mono" value={host} onChange={(e) => setHost(e.target.value)} placeholder="10.10.10.11" />
            </div>
            <div className="flex flex-col gap-1">
              <label className="form-label text-xs text-gray-600 uppercase">Port:</label>
              <input type="number" className="input input-sm font-mono" value={port} onChange={(e) => setPort(e.target.value)} />
            </div>
          </div>

          <div className="border-t border-t-gray-200 dark:border-t-coal-100 pt-3 flex flex-col gap-2.5">
            <span className="text-xs font-semibold text-primary uppercase">1. SSH Credentials</span>
            <input type="text" className="input input-sm font-mono" value={user} onChange={(e) => setUser(e.target.value)} placeholder="SSH username (e.g. student)" />
            <div className="flex gap-1.5">
              <input
                type={showSshPwd ? "text" : "password"}
                className="input input-sm flex-1"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={editingId ? "(Leave blank to keep existing password)" : "Enter SSH password"}
              />
              <button type="button" className="btn btn-sm btn-icon btn-light" onClick={() => setShowSshPwd((v) => !v)}>
                <i className="ki-filled ki-eye"></i>
              </button>
            </div>
          </div>

          <div className="border-t border-t-gray-200 dark:border-t-coal-100 pt-3 flex flex-col gap-2.5">
            <span className="text-xs font-semibold text-primary uppercase">2. nusactl Tool Credentials</span>
            <input type="text" className="input input-sm font-mono" value={nusaUser} onChange={(e) => setNusaUser(e.target.value)} placeholder="nusactl username" />
            <div className="flex gap-1.5">
              <input
                type={showNusaPwd ? "text" : "password"}
                className="input input-sm flex-1"
                value={nusaPass}
                onChange={(e) => setNusaPass(e.target.value)}
                placeholder={editingId ? "(Leave blank to keep existing password)" : "Enter nusactl password"}
              />
              <button type="button" className="btn btn-sm btn-icon btn-light" onClick={() => setShowNusaPwd((v) => !v)}>
                <i className="ki-filled ki-eye"></i>
              </button>
            </div>
            <div className="flex justify-end">
              <button type="button" className="btn btn-xs btn-light" onClick={testInputNusactl}>
                <i className="ki-filled ki-entrance-left me-1"></i> Test nusactl Login
              </button>
            </div>
          </div>

          <div className="card p-3 bg-light-active">
            <label className="checkbox-group cursor-pointer">
              <input type="checkbox" className="checkbox checkbox-sm" checked={modifiable} onChange={(e) => setModifiable(e.target.checked)} />
              <span className="checkbox-label font-semibold text-xs text-gray-900">Allow VM State Modification (start/finish/solutions)</span>
            </label>
          </div>

          <input type="text" className="input input-sm" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Notes / Description" />

          {formBanner && (
            <div
              className="card p-3 text-xs"
              style={{
                borderLeft: `3px solid ${formBanner.status === "ok" ? "#4ade80" : formBanner.status === "info" ? "#38bdf8" : "#ef4444"}`,
                color: formBanner.status === "ok" ? "#4ade80" : formBanner.status === "info" ? "#38bdf8" : "#ef4444",
              }}
            >
              <div>{formBanner.message}</div>
              {formBanner.output && (
                <pre className="kt-terminal p-2 mt-2 text-2xs" style={{ maxHeight: 130, overflowY: "auto", whiteSpace: "pre-wrap" }}>
                  {formBanner.output}
                </pre>
              )}
            </div>
          )}
        </div>

        <div className="card-footer flex gap-2.5">
          <button type="button" className="btn btn-sm btn-light flex-1 justify-center" onClick={testInputConnection}>
            <i className="ki-filled ki-flash me-1"></i> Test Connection
          </button>
          {editingId && (
            <button type="button" className="btn btn-sm btn-light" onClick={resetForm}>
              Cancel
            </button>
          )}
          <button type="button" className="btn btn-sm btn-primary flex-1 justify-center" onClick={saveVm}>
            {editingId ? "Update VM Configuration" : "Save VM Configuration"}
          </button>
        </div>
      </div>

      <div className="flex flex-col gap-3.5">
        <div className="card card-compact">
          <div className="card-header">
            <h3 className="card-title text-sm font-semibold text-gray-900">Configured Testing Environments</h3>
            <span className="badge badge-sm badge-primary badge-outline">{targets.length} Targets</span>
          </div>
        </div>

        {targets.length === 0 ? (
          <div className="card p-10 text-center text-gray-500">No testing VMs configured yet.</div>
        ) : (
          targets.map((t) => {
            const log = cardLogs[t.id];
            return (
              <div key={t.id} className="card card-compact">
                <div className="card-header">
                  <div>
                    <div className="text-sm font-semibold text-gray-900">{t.name}</div>
                    <div className="text-xs text-gray-500 font-mono">
                      Host: {t.host}:{t.port || 22} | SSH User: {t.user}
                    </div>
                  </div>
                  <span className={`badge badge-sm ${t.modifiable ? "badge-success badge-outline" : "badge-danger badge-outline"}`}>
                    {t.modifiable ? "MODIFIABLE" : "IMMUTABLE"}
                  </span>
                </div>
                <div className="card-body">
                  <div className="grid grid-cols-2 gap-2.5 text-xs">
                    <div className="card p-2.5">
                      <span className="text-2xs text-gray-500 uppercase">SSH Password</span>
                      <span className={t.has_password ? "text-success font-semibold" : "text-gray-600"}>
                        {t.has_password ? "Configured" : "(Key only)"}
                      </span>
                    </div>
                    <div className="card p-2.5">
                      <span className="text-2xs text-gray-500 uppercase">nusactl User</span>
                      <span className="font-mono font-semibold text-gray-900">{t.nusactl_username || "(Not set)"}</span>
                    </div>
                  </div>
                </div>
                <div className="card-footer flex flex-wrap justify-end gap-2">
                  <button className="btn btn-xs btn-light" onClick={() => testCardSsh(t.id)}>
                    Test SSH Ping
                  </button>
                  <button className="btn btn-xs btn-light" onClick={() => testCardNusactl(t.id)}>
                    Test nusactl Login
                  </button>
                  <button className="btn btn-xs btn-light" onClick={() => startEdit(t)}>
                    <i className="ki-filled ki-pencil me-1"></i> Edit
                  </button>
                  <button className="btn btn-xs btn-danger btn-outline" onClick={() => deleteVm(t.id)}>
                    Delete
                  </button>
                </div>
                {log && (
                  <div className="px-5 pb-4">
                    <div
                      className="card p-3 text-xs"
                      style={{
                        borderLeft: `3px solid ${log.status === "ok" ? "#4ade80" : log.status === "info" ? "#38bdf8" : "#ef4444"}`,
                        color: log.status === "ok" ? "#4ade80" : log.status === "info" ? "#38bdf8" : "#ef4444",
                      }}
                    >
                      <div>{log.message}</div>
                      {log.output && (
                        <pre className="kt-terminal p-2.5 mt-2 text-2xs" style={{ maxHeight: 150, overflowY: "auto", whiteSpace: "pre-wrap" }}>
                          {log.output}
                        </pre>
                      )}
                    </div>
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
