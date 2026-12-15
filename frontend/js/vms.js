/**
 * Dashboard App — Test VMs & Credentials Page Controller.
 */

// ==================== 7.12 Test VMs & Credentials Management ====================
async function renderTestVMs() {
  const container = document.getElementById("view-vms");
  container.innerHTML = `<div class="text-xs text-gray-500">Loading Test VMs...</div>`;

  try {
    const res = await fetch(`${API_BASE}/targets`);
    const targets = await res.json();
    appState.targets = targets;

    container.innerHTML = `
      <div class="vms-layout-grid">
        <!-- Left: Add / Configure VM Form (Metronic Card) -->
        <div class="card card-compact">
          <div class="card-header">
            <h3 class="card-title text-sm font-semibold text-gray-900" id="vmFormTitle">
              <i class="ki-filled ki-data text-primary me-1.5"></i> Add / Configure Testing VM
            </h3>
            <span class="badge badge-xs badge-primary badge-outline" id="vmFormBadge">SSH + nusactl</span>
          </div>

          <div class="card-body flex flex-col gap-3">
            <div class="flex flex-col gap-1">
              <label class="form-label text-xs text-gray-600 uppercase">VM Name / Label:</label>
              <input type="text" id="vmNameInput" class="input input-sm" placeholder="e.g. Lab Testing VM (Ubuntu 24.04)">
            </div>

            <div class="grid gap-2.5" style="grid-template-columns: 2fr 1fr;">
              <div class="flex flex-col gap-1">
                <label class="form-label text-xs text-gray-600 uppercase">IP Host / Hostname:</label>
                <input type="text" id="vmHostInput" class="input input-sm font-mono" placeholder="192.168.10.50 or 127.0.0.1">
              </div>
              <div class="flex flex-col gap-1">
                <label class="form-label text-xs text-gray-600 uppercase">Port:</label>
                <input type="number" id="vmPortInput" class="input input-sm font-mono" value="22">
              </div>
            </div>

            <div class="border-t border-t-gray-200 dark:border-t-coal-100 pt-3 flex flex-col gap-2.5">
              <span class="text-xs font-semibold text-primary uppercase">1. SSH Credentials</span>
              <div class="flex flex-col gap-1">
                <label class="form-label text-xs text-gray-600">SSH Username:</label>
                <input type="text" id="vmUserInput" class="input input-sm font-mono" placeholder="e.g. student or root">
              </div>
              <div class="flex flex-col gap-1">
                <label class="form-label text-xs text-gray-600">SSH Password:</label>
                <div class="flex gap-1.5">
                  <input type="password" id="vmPassInput" class="input input-sm flex-1" placeholder="Enter SSH password">
                  <button type="button" class="btn btn-sm btn-icon btn-light" onclick="togglePassVisibility('vmPassInput')" title="Toggle password">
                    <i class="ki-filled ki-eye"></i>
                  </button>
                </div>
              </div>
            </div>

            <div class="border-t border-t-gray-200 dark:border-t-coal-100 pt-3 flex flex-col gap-2.5">
              <span class="text-xs font-semibold text-primary uppercase">2. nusactl Tool Credentials</span>
              <div class="flex flex-col gap-1">
                <label class="form-label text-xs text-gray-600">nusactl Username (<code>$NUSA_USERNAME</code>):</label>
                <input type="text" id="vmNusaUserInput" class="input input-sm font-mono" placeholder="e.g. student or nusa">
              </div>
              <div class="flex flex-col gap-1">
                <label class="form-label text-xs text-gray-600">nusactl Password:</label>
                <div class="flex gap-1.5">
                  <input type="password" id="vmNusaPassInput" class="input input-sm flex-1" placeholder="Enter nusactl password">
                  <button type="button" class="btn btn-sm btn-icon btn-light" onclick="togglePassVisibility('vmNusaPassInput')" title="Toggle password">
                    <i class="ki-filled ki-eye"></i>
                  </button>
                </div>
              </div>
              <div class="flex justify-end">
                <button type="button" class="btn btn-xs btn-light" onclick="testInputNusactlLogin()">
                  <i class="ki-filled ki-entrance-left me-1"></i> Test nusactl Login
                </button>
              </div>
            </div>

            <div class="card p-3 bg-light-active">
              <label class="checkbox-group cursor-pointer">
                <input type="checkbox" id="vmModifiableInput" class="checkbox checkbox-sm" checked>
                <span class="checkbox-label font-semibold text-xs text-gray-900">Allow VM State Modification (start/finish/solutions)</span>
              </label>
              <div class="text-2xs text-gray-500 mt-1">If unchecked, target is treated as immutable and all state-changing commands require operator gates.</div>
            </div>

            <div class="flex flex-col gap-1">
              <label class="form-label text-xs text-gray-600 uppercase">Notes / Description:</label>
              <input type="text" id="vmNotesInput" class="input input-sm" placeholder="e.g. Local runner testing VM">
            </div>

            <div id="connectionStatusBanner" style="display: none;"></div>
          </div>

          <div class="card-footer flex gap-2.5">
            <button type="button" class="btn btn-sm btn-light flex-1 justify-center" onclick="testInputVMConnection()">
              <i class="ki-filled ki-flash me-1"></i> Test Connection
            </button>
            <button type="button" id="vmCancelEditBtn" class="btn btn-sm btn-light justify-center" style="display: none;" onclick="cancelEditVM()">
              Cancel
            </button>
            <button type="button" id="vmSaveButton" class="btn btn-sm btn-primary flex-1 justify-center" onclick="saveTestVM()">
              Save VM Configuration
            </button>
          </div>
        </div>

        <!-- Right: List of Configured VMs -->
        <div class="flex flex-col gap-3.5">
          <div class="card card-compact">
            <div class="card-header">
              <h3 class="card-title text-sm font-semibold text-gray-900">
                Configured Testing Environments
              </h3>
              <span class="badge badge-sm badge-primary badge-outline">${targets.length} Targets</span>
            </div>
          </div>

          ${targets.length === 0 ? `
            <div class="card">
              <div class="card-body py-10 text-center text-gray-500">
                No testing VMs configured yet. Use the form on the left to add your first VM.
              </div>
            </div>
          ` : `
            <div class="flex flex-col gap-3.5">
              ${targets.map(t => `
                <div class="card card-compact">
                  <div class="card-header">
                    <div class="flex flex-col gap-0.5">
                      <span class="text-sm font-semibold text-gray-900">${escapeHtml(t.name)}</span>
                      <span class="text-xs text-gray-500 font-mono">
                        Host: ${escapeHtml(t.host)}:${t.port || 22} | SSH User: ${escapeHtml(t.user)}
                      </span>
                    </div>
                    <span class="badge badge-sm ${t.modifiable ? 'badge-success badge-outline' : 'badge-danger badge-outline'}">
                      ${t.modifiable ? 'MODIFIABLE' : 'IMMUTABLE'}
                    </span>
                  </div>

                  <div class="card-body">
                    <div class="grid grid-cols-2 gap-2.5 text-xs">
                      <div class="card p-2.5">
                        <span class="text-2xs text-gray-500 uppercase">SSH Password</span>
                        <span class="font-semibold ${t.has_password ? 'text-success' : 'text-gray-600'}">${t.has_password ? 'Configured' : '(None / Key only)'}</span>
                      </div>
                      <div class="card p-2.5">
                        <span class="text-2xs text-gray-500 uppercase">nusactl User</span>
                        <span class="font-mono font-semibold text-gray-900">${escapeHtml(t.nusactl_username || '(Not set)')}</span>
                      </div>
                      <div class="card p-2.5">
                        <span class="text-2xs text-gray-500 uppercase">nusactl Password</span>
                        <span class="font-semibold ${t.has_nusactl_password ? 'text-success' : 'text-gray-600'}">${t.has_nusactl_password ? 'Configured' : '(Not set)'}</span>
                      </div>
                      <div class="card p-2.5">
                        <span class="text-2xs text-gray-500 uppercase">Notes</span>
                        <span class="text-gray-700">${escapeHtml(t.notes || 'None')}</span>
                      </div>
                    </div>
                  </div>

                  <div class="card-footer flex flex-wrap justify-end gap-2">
                    <button class="btn btn-xs btn-light" onclick="testExistingVMConnection('${t.id}')">Test SSH Ping</button>
                    <button class="btn btn-xs btn-light" onclick="testExistingNusactlLogin('${t.id}')">Test nusactl Login</button>
                    <button class="btn btn-xs btn-light" onclick="editExistingVM('${t.id}')">
                      <i class="ki-filled ki-pencil me-1"></i> Edit
                    </button>
                    <button class="btn btn-xs btn-primary" onclick="setActiveTargetVM('${t.id}')">Set Active Target</button>
                    <button class="btn btn-xs btn-danger btn-outline" onclick="deleteTargetVM('${t.id}')">Delete</button>
                  </div>
                  <div id="vmNusactlResult-${t.id}" class="px-5 pb-4" style="display: none;"></div>
                </div>
              `).join('')}
            </div>
          `}
        </div>
      </div>
    `;
  } catch (e) {
    container.innerHTML = `<div class="text-danger">Failed to load Test VMs: ${e.message}</div>`;
  }
}

function togglePassVisibility(inputId) {
  const el = document.getElementById(inputId);
  if (el) {
    el.type = el.type === "password" ? "text" : "password";
  }
}

window.editExistingVM = function(targetId) {
  const tgt = (appState.targets || []).find(t => t.id === targetId);
  if (!tgt) {
    alert("Target VM not found.");
    return;
  }
  appState.editingTargetId = targetId;

  const nameInput = document.getElementById("vmNameInput");
  const hostInput = document.getElementById("vmHostInput");
  const portInput = document.getElementById("vmPortInput");
  const userInput = document.getElementById("vmUserInput");
  const passInput = document.getElementById("vmPassInput");
  const nusaUserInput = document.getElementById("vmNusaUserInput");
  const nusaPassInput = document.getElementById("vmNusaPassInput");
  const modInput = document.getElementById("vmModifiableInput");
  const notesInput = document.getElementById("vmNotesInput");

  if (nameInput) nameInput.value = tgt.name || "";
  if (hostInput) hostInput.value = tgt.host || "";
  if (portInput) portInput.value = tgt.port || 22;
  if (userInput) userInput.value = tgt.user || "";
  if (passInput) {
    passInput.value = "";
    passInput.placeholder = tgt.has_password ? "(Unchanged: password configured)" : "Enter SSH password";
  }
  if (nusaUserInput) nusaUserInput.value = tgt.nusactl_username || "";
  if (nusaPassInput) {
    nusaPassInput.value = "";
    nusaPassInput.placeholder = tgt.has_nusactl_password ? "(Unchanged: password configured)" : "Enter nusactl password";
  }
  if (modInput) modInput.checked = Boolean(tgt.modifiable);
  if (notesInput) notesInput.value = tgt.notes || "";

  const formTitle = document.getElementById("vmFormTitle");
  const formBadge = document.getElementById("vmFormBadge");
  const saveBtn = document.getElementById("vmSaveButton");
  const cancelBtn = document.getElementById("vmCancelEditBtn");

  if (formTitle) formTitle.innerHTML = `<i class="ki-filled ki-pencil text-primary me-1.5"></i> Edit Testing VM: ${escapeHtml(tgt.name)}`;
  if (formBadge) formBadge.textContent = "Editing Target";
  if (saveBtn) saveBtn.innerHTML = `<i class="ki-filled ki-check me-1"></i> Update VM Configuration`;
  if (cancelBtn) cancelBtn.style.display = "inline-flex";

  if (nameInput) {
    nameInput.scrollIntoView({ behavior: "smooth", block: "center" });
    nameInput.focus();
  }
};

window.cancelEditVM = function() {
  appState.editingTargetId = null;

  const nameInput = document.getElementById("vmNameInput");
  const hostInput = document.getElementById("vmHostInput");
  const portInput = document.getElementById("vmPortInput");
  const userInput = document.getElementById("vmUserInput");
  const passInput = document.getElementById("vmPassInput");
  const nusaUserInput = document.getElementById("vmNusaUserInput");
  const nusaPassInput = document.getElementById("vmNusaPassInput");
  const modInput = document.getElementById("vmModifiableInput");
  const notesInput = document.getElementById("vmNotesInput");

  if (nameInput) nameInput.value = "";
  if (hostInput) hostInput.value = "";
  if (portInput) portInput.value = "22";
  if (userInput) userInput.value = "";
  if (passInput) { passInput.value = ""; passInput.placeholder = "Enter SSH password"; }
  if (nusaUserInput) nusaUserInput.value = "";
  if (nusaPassInput) { nusaPassInput.value = ""; nusaPassInput.placeholder = "Enter nusactl password"; }
  if (modInput) modInput.checked = true;
  if (notesInput) notesInput.value = "";

  const formTitle = document.getElementById("vmFormTitle");
  const formBadge = document.getElementById("vmFormBadge");
  const saveBtn = document.getElementById("vmSaveButton");
  const cancelBtn = document.getElementById("vmCancelEditBtn");

  if (formTitle) formTitle.innerHTML = `<i class="ki-filled ki-data text-primary me-1.5"></i> Add / Configure Testing VM`;
  if (formBadge) formBadge.textContent = "SSH + nusactl";
  if (saveBtn) saveBtn.innerHTML = `Save VM Configuration`;
  if (cancelBtn) cancelBtn.style.display = "none";
};

async function testInputVMConnection() {
  const host = document.getElementById("vmHostInput").value.trim();
  const port = document.getElementById("vmPortInput").value.trim() || 22;
  const user = document.getElementById("vmUserInput").value.trim();
  const pass = document.getElementById("vmPassInput").value;

  if (!host || !user) {
    alert("Please enter both Host IP and SSH Username.");
    return;
  }

  const banner = document.getElementById("connectionStatusBanner");
  banner.style.display = "block";
  banner.innerHTML = `<div class="card p-5" style="border-left: 3px solid #38bdf8;">Testing connection to ${user}@${host}:${port}...</div>`;

  try {
    const res = await fetch(`${API_BASE}/targets/test-connection`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ host, port, user, password: pass })
    });
    const data = await res.json();
    if (data.status === "ok") {
      banner.innerHTML = `<div class="card p-5" style="border-left: 3px solid #4ade80; color: #4ade80;"><i class="ki-filled ki-check me-1"></i> ${escapeHtml(data.message)}</div>`;
    } else {
      banner.innerHTML = `<div class="card p-5" style="border-left: 3px solid #ef4444; color: #ef4444;"><i class="ki-filled ki-cross me-1"></i> ${escapeHtml(data.message)}</div>`;
    }
  } catch (e) {
    banner.innerHTML = `<div class="card p-5" style="border-left: 3px solid #ef4444; color: #ef4444;">Connection test failed: ${e.message}</div>`;
  }
}

async function testExistingVMConnection(targetId) {
  showToast("Testing SSH connection to target...");
  try {
    const res = await fetch(`${API_BASE}/targets/test-connection`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ target_id: targetId })
    });
    const data = await res.json();
    if (data.status === "ok") {
      alert(`Connection Successful!\n\n${data.message}`);
    } else {
      alert(`Connection Failed:\n\n${data.message}`);
    }
  } catch (e) {
    alert(`Error: ${e.message}`);
  }
}

async function testInputNusactlLogin() {
  const host = document.getElementById("vmHostInput").value.trim();
  const port = document.getElementById("vmPortInput").value.trim() || 22;
  const user = document.getElementById("vmUserInput").value.trim();
  const pass = document.getElementById("vmPassInput").value;
  const nusaUser = document.getElementById("vmNusaUserInput").value.trim();
  const nusaPass = document.getElementById("vmNusaPassInput").value;

  if (!host || !user) {
    alert("Please enter both Host IP and SSH Username first.");
    return;
  }
  if (!nusaUser) {
    alert("Please enter nusactl Username.");
    return;
  }

  const banner = document.getElementById("connectionStatusBanner");
  banner.style.display = "block";
  banner.innerHTML = `<div class="card p-5" style="border-left: 3px solid #38bdf8;">Testing nusactl login for ${escapeHtml(nusaUser)} on ${escapeHtml(user)}@${escapeHtml(host)}:${escapeHtml(String(port))}...</div>`;

  try {
    const res = await fetch(`${API_BASE}/targets/test-nusactl-login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        target_id: appState.editingTargetId || null,
        host,
        port,
        user,
        password: pass,
        nusactl_username: nusaUser,
        nusactl_password: nusaPass
      })
    });
    const data = await res.json();
    const outBlock = data.output
      ? `<pre class="kt-terminal p-2 mt-2 text-2xs" style="max-height: 120px; overflow-y: auto;">${escapeHtml(data.output)}</pre>`
      : "";
    if (data.status === "ok") {
      banner.innerHTML = `<div class="card p-5" style="border-left: 3px solid #4ade80; color: #4ade80;"><i class="ki-filled ki-check me-1"></i> ${escapeHtml(data.message)}${outBlock}</div>`;
    } else {
      banner.innerHTML = `<div class="card p-5" style="border-left: 3px solid #ef4444; color: #ef4444;"><i class="ki-filled ki-cross me-1"></i> ${escapeHtml(data.message)}${outBlock}</div>`;
    }
  } catch (e) {
    banner.innerHTML = `<div class="card p-5" style="border-left: 3px solid #ef4444; color: #ef4444;">nusactl login test failed: ${escapeHtml(e.message)}</div>`;
  }
}

async function testExistingNusactlLogin(targetId) {
  const resultBox = document.getElementById(`vmNusactlResult-${targetId}`);
  if (resultBox) {
    resultBox.style.display = "block";
    resultBox.innerHTML = `<div class="card p-3 text-xs" style="border-left: 3px solid #38bdf8;">Testing nusactl login on target VM...</div>`;
  }
  try {
    const res = await fetch(`${API_BASE}/targets/test-nusactl-login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ target_id: targetId })
    });
    const data = await res.json();
    const outBlock = data.output
      ? `<pre class="kt-terminal p-2.5 mt-2 text-2xs" style="max-height: 140px; overflow-y: auto; white-space: pre-wrap;">${escapeHtml(data.output)}</pre>`
      : "";
    if (resultBox) {
      if (data.status === "ok") {
        resultBox.innerHTML = `<div class="card p-3 text-xs" style="border-left: 3px solid #4ade80; color: #4ade80;"><i class="ki-filled ki-check me-1"></i> ${escapeHtml(data.message)}${outBlock}</div>`;
      } else {
        resultBox.innerHTML = `<div class="card p-3 text-xs" style="border-left: 3px solid #ef4444; color: #ef4444;"><i class="ki-filled ki-cross me-1"></i> ${escapeHtml(data.message)}${outBlock}</div>`;
      }
    }
  } catch (e) {
    if (resultBox) {
      resultBox.innerHTML = `<div class="card p-3 text-xs" style="border-left: 3px solid #ef4444; color: #ef4444;">Error testing nusactl login: ${escapeHtml(e.message)}</div>`;
    }
  }
}

async function saveTestVM() {
  const name = document.getElementById("vmNameInput").value.trim() || "Testing VM";
  const host = document.getElementById("vmHostInput").value.trim();
  const port = parseInt(document.getElementById("vmPortInput").value.trim() || "22");
  const user = document.getElementById("vmUserInput").value.trim();
  const pass = document.getElementById("vmPassInput").value;
  const nusaUser = document.getElementById("vmNusaUserInput").value.trim();
  const nusaPass = document.getElementById("vmNusaPassInput").value;
  const modifiable = document.getElementById("vmModifiableInput").checked;
  const notes = document.getElementById("vmNotesInput").value.trim();

  if (!host || !user) {
    alert("Please provide both IP Host and SSH Username.");
    return;
  }

  const payload = {
    name, host, port, user,
    password: pass,
    nusactl_username: nusaUser,
    nusactl_password: nusaPass,
    modifiable, notes
  };

  const isEditing = Boolean(appState.editingTargetId);
  const url = isEditing ? `${API_BASE}/targets/${appState.editingTargetId}` : `${API_BASE}/targets`;
  const method = isEditing ? "PUT" : "POST";
  if (isEditing) payload.id = appState.editingTargetId;

  try {
    const res = await fetch(url, {
      method: method,
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify(payload)
    });
    const data = await res.json();
    if (res.ok) {
      showToast(isEditing ? `VM updated: ${name}` : `VM saved: ${name}`);
      cancelEditVM();
      await refreshTargetsList();
      renderTestVMs();
    } else {
      alert(`Save failed: ${data.error || 'Server error'}`);
    }
  } catch (e) {
    alert(`Error: ${e.message}`);
  }
}

async function testInputNusactlLogin() {
  const host = document.getElementById("vmHostInput").value.trim();
  const port = document.getElementById("vmPortInput").value.trim() || 22;
  const user = document.getElementById("vmUserInput").value.trim();
  const pass = document.getElementById("vmPassInput").value;
  const nusaUser = document.getElementById("vmNusaUserInput").value.trim();
  const nusaPass = document.getElementById("vmNusaPassInput").value;

  if (!host || !user) {
    alert("Please enter both Host IP and SSH Username first.");
    return;
  }
  if (!nusaUser) {
    alert("Please enter nusactl Username.");
    return;
  }

  const banner = document.getElementById("connectionStatusBanner");
  banner.style.display = "block";
  banner.innerHTML = `<div class="card p-5" style="border-left: 3px solid #38bdf8;">Testing nusactl login for ${escapeHtml(nusaUser)} on ${escapeHtml(user)}@${escapeHtml(host)}:${escapeHtml(String(port))}...</div>`;

  try {
    const res = await fetch(`${API_BASE}/targets/test-nusactl-login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        target_id: appState.editingTargetId || null,
        host,
        port,
        user,
        password: pass,
        nusactl_username: nusaUser,
        nusactl_password: nusaPass
      })
    });
    const data = await res.json();
    const outBlock = data.output
      ? `<pre class="kt-terminal p-2 mt-2 text-2xs" style="max-height: 120px; overflow-y: auto;">${escapeHtml(data.output)}</pre>`
      : "";
    if (data.status === "ok") {
      banner.innerHTML = `<div class="card p-5" style="border-left: 3px solid #4ade80; color: #4ade80;"><i class="ki-filled ki-check me-1"></i> ${escapeHtml(data.message)}${outBlock}</div>`;
    } else {
      banner.innerHTML = `<div class="card p-5" style="border-left: 3px solid #ef4444; color: #ef4444;"><i class="ki-filled ki-cross me-1"></i> ${escapeHtml(data.message)}${outBlock}</div>`;
    }
  } catch (e) {
    banner.innerHTML = `<div class="card p-5" style="border-left: 3px solid #ef4444; color: #ef4444;">nusactl login test failed: ${escapeHtml(e.message)}</div>`;
  }
}

async function testExistingNusactlLogin(targetId) {
  const resultBox = document.getElementById(`vmNusactlResult-${targetId}`);
  if (resultBox) {
    resultBox.style.display = "block";
    resultBox.innerHTML = `<div class="card p-3 text-xs" style="border-left: 3px solid #38bdf8;">Testing nusactl login on target VM...</div>`;
  }
  try {
    const res = await fetch(`${API_BASE}/targets/test-nusactl-login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ target_id: targetId })
    });
    const data = await res.json();
    const outBlock = data.output
      ? `<pre class="kt-terminal p-2.5 mt-2 text-2xs" style="max-height: 140px; overflow-y: auto; white-space: pre-wrap;">${escapeHtml(data.output)}</pre>`
      : "";
    if (resultBox) {
      if (data.status === "ok") {
        resultBox.innerHTML = `<div class="card p-3 text-xs" style="border-left: 3px solid #4ade80; color: #4ade80;"><i class="ki-filled ki-check me-1"></i> ${escapeHtml(data.message)}${outBlock}</div>`;
      } else {
        resultBox.innerHTML = `<div class="card p-3 text-xs" style="border-left: 3px solid #ef4444; color: #ef4444;"><i class="ki-filled ki-cross me-1"></i> ${escapeHtml(data.message)}${outBlock}</div>`;
      }
    }
  } catch (e) {
    if (resultBox) {
      resultBox.innerHTML = `<div class="card p-3 text-xs" style="border-left: 3px solid #ef4444; color: #ef4444;">Error testing nusactl login: ${escapeHtml(e.message)}</div>`;
    }
  }
}

async function deleteTargetVM(targetId) {
  if (!confirm("Are you sure you want to delete this target VM?")) return;
  try {
    const res = await fetch(`${API_BASE}/targets/${targetId}`, {
      method: "DELETE",
      headers: {
        "X-User-Role": appState.userRole,
        "X-User-Id": appState.userId
      }
    });
    if (res.ok) {
      showToast("Target VM deleted.");
      await refreshTargetsList();
      renderTestVMs();
    }
  } catch (e) {
    alert(`Delete failed: ${e.message}`);
  }
}

function setActiveTargetVM(targetId) {
  const tgt = appState.targets.find(t => t.id === targetId);
  if (tgt) {
    const banner = document.getElementById("envBanner");
    const bannerText = document.getElementById("envBannerText");
    if (tgt.modifiable) {
      banner.className = "env-banner safe";
      bannerText.textContent = `Target: ${tgt.name} (${tgt.host}) — Testing Environment [MODIFIABLE]`;
    } else {
      banner.className = "env-banner";
      bannerText.textContent = `Target: ${tgt.name} (${tgt.host}) — IMMUTABLE PRODUCTION [STATE CHANGES FORBIDDEN WITHOUT GATE]`;
    }
    showToast(`Active target set to: ${tgt.name}`);
  }
}


window.renderPage = renderTestVMs;
