/**
 * Dashboard App — Shared Multi-Page Core (Auth, API Fetch, Theme, Navbar, Modals, Helpers).
 * Loaded by every page (runs.html, courses.html, vms.html, reports.html).
 */

const API_BASE = (window.location.protocol === "file:") ? "http://127.0.0.1:8080/api/v1" : "/api/v1";

let appState = {
  activeView: "runs",
  selectedCourse: localStorage.getItem("selectedCourse") || "",
  contentLanguage: "id",
  uiLanguage: "en",
  userRole: "Operator",
  userId: "operator",
  userName: "Operator",
  authenticated: false,
  sessionToken: localStorage.getItem("dashboard_token") || null,
  editingTargetId: null,
  labs: [],
  targets: [],
  courses: [],
  currentLabMd: "",
  activeRunEventSource: null
};

// Global transparent auth injection for all fetch requests
const _nativeFetch = window.fetch;
window.fetch = function(url, options = {}) {
  const opts = { ...options };
  opts.credentials = opts.credentials || "same-origin";
  const token = appState.sessionToken || localStorage.getItem("dashboard_token");
  const h = new Headers(opts.headers || {});
  if (token && !h.has("Authorization")) {
    h.set("Authorization", `Bearer ${token}`);
  }
  if (token && !h.has("X-Session-Token")) {
    h.set("X-Session-Token", token);
  }
  if (!h.has("X-User-Role")) {
    h.set("X-User-Role", appState.userRole || "Operator");
  }
  if (!h.has("X-User-Id")) {
    h.set("X-User-Id", appState.userId || "operator");
  }
  opts.headers = h;
  return _nativeFetch(url, opts);
};

// UI Translations dictionary
const I18N = {
  en: {
    overview: "Overview",
    explorer: "Courses Explorer",
    runs: "Run Console",
    validation: "Validation Matrix",
    crosscheck: "Cross-Check",
    findings: "Findings Board",
    audit: "Course Audit",
    content: "Content Studio",
    manifest: "Version Manifest",
    reports: "Reports & Exports",
    settings: "Settings",
    readiness: "Lab Readiness",
    ready: "Ready",
    unsolved: "Unsolved",
    solved: "Solved",
    nearMiss: "Near-Miss"
  },
  id: {
    overview: "Ringkasan",
    explorer: "Penjelajah Course",
    runs: "Konsol Pengujian",
    validation: "Matriks Validasi",
    crosscheck: "Pemeriksaan Silang",
    findings: "Papan Temuan",
    audit: "Audit Course",
    content: "Studio Konten",
    manifest: "Manifest Versi",
    reports: "Laporan & Ekspor",
    settings: "Pengaturan",
    readiness: "Kesiapan Lab",
    ready: "Siap",
    unsolved: "Belum Dipecahkan",
    solved: "Terpecahkan",
    nearMiss: "Mendekati Jawaban"
  }
};

const CORE_PAGE_MAP = {
  runs: "runs.html",
  courses: "courses.html",
  vms: "vms.html",
  reports: "reports.html"
};

// Initialize Shared Page Shell
document.addEventListener("DOMContentLoaded", () => {
  restoreSavedTheme();
  const initialView = resolveCurrentPageView();
  appState.activeView = initialView;
  setupGlobalControls();
  setupMetronicControlEnhancer();
  checkAuthStatus();
  fetchInitialData();
});

// ==================== HTTP Authentication Methods ====================

async function checkAuthStatus() {
  try {
    const res = await fetch(`${API_BASE}/auth/me`);
    if (res.ok) {
      const data = await res.json();
      appState.authenticated = true;
      appState.currentUser = data.user;
      appState.userRole = data.user.role;
      appState.userId = data.user.username;
      appState.userName = data.user.name || data.user.username;

      const profileEl = document.getElementById("navUserProfile");
      const loginBtn = document.getElementById("navLoginBtn");
      const nameEl = document.getElementById("navUserName");
      const roleEl = document.getElementById("navUserRole");
      if (profileEl) profileEl.style.display = "flex";
      if (loginBtn) loginBtn.style.display = "none";
      if (nameEl) nameEl.textContent = appState.userName;
      if (roleEl) roleEl.textContent = appState.userRole;

      ktHideModal("loginModal");
    } else {
      setUnauthenticatedState();
    }
  } catch (e) {
    setUnauthenticatedState();
  }
}

function setUnauthenticatedState() {
  appState.authenticated = false;
  appState.currentUser = null;
  const profileEl = document.getElementById("navUserProfile");
  const loginBtn = document.getElementById("navLoginBtn");
  if (profileEl) profileEl.style.display = "none";
  if (loginBtn) loginBtn.style.display = "inline-flex";
}

window.openLoginModal = function() {
  const errEl = document.getElementById("loginErrorMsg");
  if (errEl) errEl.style.display = "none";
  ktShowModal("loginModal");
};

window.closeLoginModal = function() {
  ktHideModal("loginModal");
};

window.quickFillLogin = function(username, password) {
  const u = document.getElementById("loginUsernameInput");
  const p = document.getElementById("loginPasswordInput");
  if (u) u.value = username;
  if (p) p.value = password;
};

window.submitLogin = async function() {
  const uEl = document.getElementById("loginUsernameInput");
  const pEl = document.getElementById("loginPasswordInput");
  const errEl = document.getElementById("loginErrorMsg");
  const username = uEl ? uEl.value.trim() : "";
  const password = pEl ? pEl.value : "";

  if (!username || !password) {
    if (errEl) {
      errEl.textContent = "Please enter both username and password.";
      errEl.style.display = "block";
    }
    return;
  }

  try {
    const res = await _nativeFetch(`${API_BASE}/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username, password })
    });
    const data = await res.json();
    if (res.ok && data.status === "ok") {
      appState.sessionToken = data.token;
      localStorage.setItem("dashboard_token", data.token);
      if (errEl) errEl.style.display = "none";
      await checkAuthStatus();
      showToast(`Signed in as ${data.user.name || data.user.username} (${data.user.role})`);
      ktHideModal("loginModal");
    } else {
      if (errEl) {
        errEl.textContent = data.error || "Authentication failed. Please verify credentials.";
        errEl.style.display = "block";
      }
    }
  } catch (e) {
    if (errEl) {
      errEl.textContent = `Login error: ${e.message}`;
      errEl.style.display = "block";
    }
  }
};

window.handleLogout = async function() {
  try {
    await fetch(`${API_BASE}/auth/logout`, { method: "POST" });
  } catch (e) {
    // Ignore network error on logout
  }
  appState.sessionToken = null;
  localStorage.removeItem("dashboard_token");
  showToast("You have been signed out.");
  setUnauthenticatedState();
  ktShowModal("loginModal");
};

// ==================== Theme & Page Navigation ====================

function restoreSavedTheme() {
  const saved = localStorage.getItem("theme");
  const html = document.documentElement;
  if (saved === "light") {
    html.classList.remove("dark");
    html.setAttribute("data-theme", "light");
    html.setAttribute("data-theme-mode", "light");
  } else if (saved === "dark") {
    html.classList.add("dark");
    html.setAttribute("data-theme", "dark");
    html.setAttribute("data-theme-mode", "dark");
  }
}

function resolveCurrentPageView() {
  const bodyView = document.body && document.body.getAttribute("data-page-view");
  if (bodyView) return bodyView;

  const path = (window.location.pathname || "").toLowerCase();
  if (path.endsWith("/courses") || path.endsWith("/courses.html")) return "courses";
  if (path.endsWith("/vms") || path.endsWith("/vms.html")) return "vms";
  if (path.endsWith("/reports") || path.endsWith("/reports.html")) return "reports";
  return "runs";
}

function switchView(viewName, extraParams = "") {
  if (CORE_PAGE_MAP[viewName]) {
    window.location.href = CORE_PAGE_MAP[viewName] + (extraParams ? `?${extraParams}` : "");
    return;
  }
  // Secondary analytical views live under reports.html?tab=<viewName>
  const tabQuery = `tab=${encodeURIComponent(viewName)}` + (extraParams ? `&${extraParams}` : "");
  window.location.href = `reports.html?${tabQuery}`;
}

// ==================== Metronic Component Helpers ====================

function ktShowModal(id) {
  const el = document.getElementById(id);
  if (!el) return;
  if (typeof KTModal !== "undefined" && typeof KTModal.getInstance === "function") {
    const inst = KTModal.getInstance(el) || (typeof KTModal.createInstances === "function" ? (KTModal.createInstances(), KTModal.getInstance(el)) : null);
    if (inst && typeof inst.show === "function") {
      inst.show();
      return;
    }
  }
  el.style.display = "flex";
  el.classList.add("open");
}

function ktHideModal(id) {
  const el = document.getElementById(id);
  if (!el) return;
  if (typeof KTModal !== "undefined" && typeof KTModal.getInstance === "function") {
    const inst = KTModal.getInstance(el);
    if (inst && typeof inst.hide === "function") {
      inst.hide();
      el.style.display = "none";
      return;
    }
  }
  el.classList.remove("open");
  el.style.display = "none";
}

function applyMetronicControlClasses(root) {
  if (!root || !root.querySelectorAll) return;
  root.querySelectorAll("input.form-control").forEach((el) => {
    el.classList.add("input", "input-sm");
  });
  root.querySelectorAll("select.form-control").forEach((el) => {
    el.classList.add("select", "select-sm");
  });
  root.querySelectorAll("textarea.form-control").forEach((el) => {
    el.classList.add("textarea");
  });
  root.querySelectorAll("button.btn, a.btn").forEach((el) => {
    if (el.classList.contains("btn-secondary") && !el.classList.contains("btn-light")) {
      el.classList.add("btn-light");
    }
    if (!el.classList.contains("btn-xs") && !el.classList.contains("btn-sm") && !el.classList.contains("btn-lg")) {
      el.classList.add("btn-sm");
    }
  });
}

function setupMetronicControlEnhancer() {
  applyMetronicControlClasses(document.body);
  const observer = new MutationObserver((mutations) => {
    mutations.forEach((m) => {
      m.addedNodes.forEach((node) => {
        if (node.nodeType === 1) applyMetronicControlClasses(node);
      });
    });
  });
  observer.observe(document.body, { childList: true, subtree: true });
}

function closeMobileSidebar() {
  const sb = document.getElementById("sidebar");
  if (sb) sb.classList.remove("mobile-open");
}

// ==================== Global Header Controls & Data Bootstrap ====================

function setupGlobalControls() {
  const courseSelectEl = document.getElementById("courseSelect");
  if (courseSelectEl) {
    courseSelectEl.addEventListener("change", async (e) => {
      appState.selectedCourse = e.target.value;
      localStorage.setItem("selectedCourse", e.target.value);
      showToast(`Switched active course to: ${appState.selectedCourse}`);
      try {
        const res = await fetch(`${API_BASE}/courses/${encodeURIComponent(appState.selectedCourse)}/labs`);
        if (res.ok) {
          appState.labs = await res.json();
        }
      } catch (err) {
        console.error("Failed to load labs", err);
      }
      renderActiveView();
    });
  }

  const contentLangEl = document.getElementById("contentLangSelect");
  if (contentLangEl) {
    contentLangEl.addEventListener("change", (e) => {
      appState.contentLanguage = e.target.value;
      renderActiveView();
    });
  }

  const uiLangEl = document.getElementById("uiLangSelect");
  if (uiLangEl) {
    uiLangEl.addEventListener("change", (e) => {
      appState.uiLanguage = e.target.value;
      updateUILabels();
    });
  }

  const roleEl = document.getElementById("userRoleSelect");
  if (roleEl) {
    roleEl.addEventListener("change", (e) => {
      appState.userRole = e.target.value;
      appState.userId = e.target.value.toLowerCase();
      showToast(`Role switched to ${appState.userRole}`);
    });
  }

  const themeBtn = document.getElementById("themeToggleBtn");
  if (themeBtn) {
    themeBtn.addEventListener("click", () => {
      const html = document.documentElement;
      const isDark = html.classList.contains("dark") || html.getAttribute("data-theme") === "dark";
      if (isDark) {
        html.classList.remove("dark");
        html.setAttribute("data-theme", "light");
        html.setAttribute("data-theme-mode", "light");
        localStorage.setItem("theme", "light");
      } else {
        html.classList.add("dark");
        html.setAttribute("data-theme", "dark");
        html.setAttribute("data-theme-mode", "dark");
        localStorage.setItem("theme", "dark");
      }
    });
  }

  const mobileBtn = document.getElementById("mobileSidebarToggleBtn");
  if (mobileBtn) {
    mobileBtn.addEventListener("click", () => {
      const sb = document.getElementById("sidebar");
      if (sb) sb.classList.toggle("mobile-open");
    });
  }
}

function updateUILabels() {
  // Reserved for dynamic UI label translations
}

async function fetchInitialData() {
  await refreshCourseDropdown();
  await refreshTargetsList();
  if (appState.selectedCourse) {
    try {
      const res = await fetch(`${API_BASE}/courses/${encodeURIComponent(appState.selectedCourse)}/labs`);
      if (res.ok) {
        appState.labs = await res.json();
      }
    } catch (e) {
      console.error("Failed to load initial labs", e);
    }
  }
  renderActiveView();
}

function renderActiveView() {
  if (typeof window.renderPage === "function") {
    window.renderPage();
  }
}

async function refreshTargetsList() {
  try {
    const res = await fetch(`${API_BASE}/targets`);
    appState.targets = await res.json();
    if (appState.targets.length > 0) {
      const tgt = appState.targets[0];
      const banner = document.getElementById("envBanner");
      const bannerText = document.getElementById("envBannerText");
      if (banner && bannerText) {
        if (tgt.modifiable) {
          banner.className = "env-banner safe";
          bannerText.textContent = `Target: ${tgt.name} (${tgt.host}) — Testing Environment [MODIFIABLE]`;
        } else {
          banner.className = "env-banner";
          bannerText.textContent = `Target: ${tgt.name} (${tgt.host}) — IMMUTABLE PRODUCTION [STATE CHANGES FORBIDDEN WITHOUT GATE]`;
        }
      }
    }
  } catch (e) {
    console.error("Failed to load targets", e);
  }
}

async function refreshCourseDropdown() {
  const select = document.getElementById("courseSelect");
  try {
    const res = await fetch(`${API_BASE}/courses`);
    if (!res.ok) {
      if (select) select.innerHTML = '<option value="">(Failed to load courses)</option>';
      return;
    }
    const courses = await res.json();
    appState.courses = Array.isArray(courses) ? courses : [];
    if (!Array.isArray(courses) || courses.length === 0) {
      if (select) select.innerHTML = '<option value="">(No courses uploaded)</option>';
      appState.selectedCourse = "";
      return;
    }
    if (select) {
      select.innerHTML = courses.map(c => `<option value="${c.slug}">${c.slug} (${c.title || c.slug})</option>`).join('');
    }
    if (!appState.selectedCourse || !courses.find(c => c.slug === appState.selectedCourse)) {
      appState.selectedCourse = courses[0].slug;
    }
    if (select) {
      select.value = appState.selectedCourse;
    }
  } catch (e) {
    console.error("Failed to load courses:", e);
    if (select) select.innerHTML = '<option value="">(Error loading courses)</option>';
  }
}

// ==================== Import Modal Handlers ====================
let selectedZipBase64 = null;
let selectedGradeJsonContent = null;

function openImportModal() {
  ktShowModal("importModal");
}

function closeImportModal() {
  ktHideModal("importModal");
  selectedZipBase64 = null;
  selectedGradeJsonContent = null;
  const zipInput = document.getElementById("importZipFileInput");
  if (zipInput) zipInput.value = "";
  const gradeInput = document.getElementById("importGradeFileInput");
  if (gradeInput) gradeInput.value = "";
  const gradeText = document.getElementById("importGradeJsonText");
  if (gradeText) gradeText.value = "";
  const zipLabel = document.getElementById("zipSelectedLabel");
  if (zipLabel) zipLabel.textContent = "";
}

function handleZipFileSelect(e) {
  const file = e.target.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = (event) => {
    const dataUrl = String(event.target.result || "");
    selectedZipBase64 = dataUrl.includes(",") ? dataUrl.split(",", 2)[1] : dataUrl;
    document.getElementById("zipSelectedLabel").textContent = `Selected: ${file.name} (${Math.round(file.size / 1024)} KB) — Only Lab sections will be imported`;
  };
  reader.readAsDataURL(file);
}

function handleGradeFileSelect(e) {
  const file = e.target.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = (event) => {
    selectedGradeJsonContent = event.target.result;
    document.getElementById("importGradeJsonText").value = event.target.result;
  };
  reader.readAsText(file);
}

async function applyImportedCourseState(data) {
  const importedSlug = data.course_slug || data.course;
  if (importedSlug) {
    appState.selectedCourse = importedSlug;
    localStorage.setItem("selectedCourse", importedSlug);
  }
  await refreshCourseDropdown();
  if (appState.selectedCourse) {
    try {
      const res = await fetch(`${API_BASE}/courses/${encodeURIComponent(appState.selectedCourse)}/labs`);
      if (res.ok) {
        const labsData = await res.json();
        appState.labs = Array.isArray(labsData) ? labsData : [];
      }
    } catch (e) {
      console.error("Failed to refresh labs after import", e);
    }
  }
  renderActiveView();
}

async function loadSamplePackage(sampleName) {
  try {
    const res = await fetch(`${API_BASE}/imports/package`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-User-Role": appState.userRole,
        "X-User-Id": appState.userId
      },
      body: JSON.stringify({ sample: sampleName })
    });
    const data = await res.json();
    if (res.ok && data.status === "success") {
      const labsCount = data.labs_imported !== undefined ? data.labs_imported : (data.total || 0);
      showToast(`Imported ${data.course_title}: ${labsCount} Labs loaded`);
      closeImportModal();
      await applyImportedCourseState(data);
    } else {
      alert(`Load failed: ${data.message || data.error}`);
    }
  } catch (e) {
    alert(`Error: ${e.message}`);
  }
}

async function submitPackageImport() {
  const gradeText = document.getElementById("importGradeJsonText").value.trim() || selectedGradeJsonContent;

  if (!selectedZipBase64 && !gradeText) {
    alert("Please select a Course Archive (.zip) and/or Grading Export (.json).");
    return;
  }

  try {
    let payload = {};
    if (selectedZipBase64) {
      payload.zip_base64 = selectedZipBase64;
    }
    if (gradeText) {
      try {
        payload.grade_json = JSON.parse(gradeText);
      } catch (e) {
        payload.grade_json = gradeText;
      }
    }

    const endpoint = selectedZipBase64 ? `${API_BASE}/imports/package` : `${API_BASE}/imports/course-export`;
    const res = await fetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-User-Role": appState.userRole,
        "X-User-Id": appState.userId
      },
      body: JSON.stringify(selectedZipBase64 ? payload : payload.grade_json)
    });
    const data = await res.json();

    if (res.ok && data.status === "success") {
      const labsCount = data.labs_imported !== undefined ? data.labs_imported : (data.total || 0);
      showToast(`Imported ${data.course_title || data.course}: ${labsCount} Labs loaded`);
      closeImportModal();
      await applyImportedCourseState(data);
    } else {
      alert(`Import error: ${data.message || data.error || 'Server error'}`);
    }
  } catch (e) {
    alert(`Import failed: ${e.message}`);
  }
}

async function loadSampleImport(sampleName) {
  try {
    const res = await fetch(`${API_BASE}/imports/load-sample`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ sample: sampleName })
    });
    const data = await res.json();
    if (res.ok) {
      showToast(`Sample imported: ${data.sample}`);
      closeImportModal();
      await applyImportedCourseState(data.details || { course_slug: data.sample });
    } else {
      alert(`Load failed: ${data.error}`);
    }
  } catch (e) {
    alert(`Error: ${e.message}`);
  }
}

// ==================== Helper Utilities ====================
function escapeHtml(str) {
  if (!str) return "";
  return str.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#039;");
}

function escapeQuotes(str) {
  if (!str) return "";
  return str.replace(/'/g, "\\'").replace(/"/g, '\\"');
}

function showToast(msg) {
  const toast = document.createElement("div");
  toast.style.position = "fixed";
  toast.style.bottom = "20px";
  toast.style.right = "20px";
  toast.style.backgroundColor = "var(--bg-secondary)";
  toast.style.border = "1px solid var(--accent-blue)";
  toast.style.color = "var(--text-primary)";
  toast.style.padding = "10px 16px";
  toast.style.borderRadius = "6px";
  toast.style.boxShadow = "0 4px 12px rgba(0,0,0,0.3)";
  toast.style.fontSize = "13px";
  toast.style.zIndex = "999";
  toast.textContent = msg;
  document.body.appendChild(toast);
  setTimeout(() => toast.remove(), 3000);
}

