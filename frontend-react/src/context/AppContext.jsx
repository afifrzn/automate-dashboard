import React, { createContext, useContext, useEffect, useState, useCallback } from "react";

const AppContext = createContext(null);

export const API_BASE = "/api/v1";

export function AppProvider({ children }) {
  const [selectedCourse, setSelectedCourseState] = useState(() => localStorage.getItem("selectedCourse") || "");
  const [courses, setCourses] = useState([]);
  const [labs, setLabs] = useState([]);
  const [targets, setTargets] = useState([]);
  const [contentLanguage, setContentLanguage] = useState("id");
  const [userRole, setUserRole] = useState("Operator");
  const [userId, setUserId] = useState("operator");
  const [userName, setUserName] = useState("Operator");
  const [authenticated, setAuthenticated] = useState(false);
  const [sessionToken, setSessionToken] = useState(() => localStorage.getItem("dashboard_token") || "");
  const [toastMsg, setToastMsg] = useState("");
  const [showLoginModal, setShowLoginModal] = useState(false);
  const [showImportModal, setShowImportModal] = useState(false);

  const showToast = useCallback((msg) => {
    setToastMsg(msg);
    setTimeout(() => setToastMsg((prev) => (prev === msg ? "" : prev)), 3000);
  }, []);

  const apiFetch = useCallback(
    async (path, options = {}) => {
      const headers = new Headers(options.headers || {});
      const tok = sessionToken || localStorage.getItem("dashboard_token") || "";
      if (tok && !headers.has("Authorization")) headers.set("Authorization", `Bearer ${tok}`);
      if (tok && !headers.has("X-Session-Token")) headers.set("X-Session-Token", tok);
      if (!headers.has("X-User-Role")) headers.set("X-User-Role", userRole || "Operator");
      if (!headers.has("X-User-Id")) headers.set("X-User-Id", userId || "operator");
      return fetch(`${API_BASE}${path}`, {
        ...options,
        credentials: "same-origin",
        headers,
      });
    },
    [sessionToken, userRole, userId]
  );

  const checkAuth = useCallback(async () => {
    try {
      const res = await apiFetch("/auth/me");
      if (res.ok) {
        const data = await res.json();
        setAuthenticated(true);
        setUserRole(data.user.role);
        setUserId(data.user.username);
        setUserName(data.user.name || data.user.username);
      } else {
        setAuthenticated(false);
      }
    } catch {
      setAuthenticated(false);
    }
  }, [apiFetch]);

  const refreshTargets = useCallback(async () => {
    try {
      const res = await apiFetch("/targets");
      if (res.ok) {
        const data = await res.json();
        setTargets(Array.isArray(data) ? data : []);
      }
    } catch (e) {
      console.error("Failed to fetch targets", e);
    }
  }, [apiFetch]);

  const refreshLabs = useCallback(
    async (slug) => {
      if (!slug) {
        setLabs([]);
        return;
      }
      try {
        const res = await apiFetch(`/courses/${encodeURIComponent(slug)}/labs`);
        if (res.ok) {
          const data = await res.json();
          setLabs(Array.isArray(data) ? data : []);
        } else {
          setLabs([]);
        }
      } catch {
        setLabs([]);
      }
    },
    [apiFetch]
  );

  const refreshCourses = useCallback(
    async (preferredSlug = null) => {
      try {
        const res = await apiFetch("/courses");
        if (!res.ok) return;
        const data = await res.json();
        const list = Array.isArray(data) ? data : [];
        setCourses(list);
        const targetSlug = preferredSlug ?? selectedCourse;
        if (list.length === 0) {
          setSelectedCourseState("");
          localStorage.removeItem("selectedCourse");
          setLabs([]);
        } else if (!targetSlug || !list.find((c) => c.slug === targetSlug)) {
          const first = list[0].slug;
          setSelectedCourseState(first);
          localStorage.setItem("selectedCourse", first);
          await refreshLabs(first);
        } else {
          setSelectedCourseState(targetSlug);
          localStorage.setItem("selectedCourse", targetSlug);
          await refreshLabs(targetSlug);
        }
      } catch (e) {
        console.error("Failed to fetch courses", e);
      }
    },
    [apiFetch, selectedCourse, refreshLabs]
  );

  const selectCourse = useCallback(
    async (slug) => {
      setSelectedCourseState(slug);
      if (slug) localStorage.setItem("selectedCourse", slug);
      else localStorage.removeItem("selectedCourse");
      await refreshLabs(slug);
      if (slug) showToast(`Switched active course to: ${slug}`);
    },
    [refreshLabs, showToast]
  );

  useEffect(() => {
    const savedTheme = localStorage.getItem("theme");
    const html = document.documentElement;
    if (savedTheme === "light") {
      html.classList.remove("dark");
      html.setAttribute("data-theme", "light");
      html.setAttribute("data-theme-mode", "light");
    } else {
      html.classList.add("dark");
      html.setAttribute("data-theme", "dark");
      html.setAttribute("data-theme-mode", "dark");
    }
    checkAuth();
    refreshCourses();
    refreshTargets();
  }, []);

  const toggleTheme = () => {
    const html = document.documentElement;
    const isDark = html.classList.contains("dark") || html.getAttribute("data-theme") === "dark";
    const next = isDark ? "light" : "dark";
    if (next === "light") html.classList.remove("dark");
    else html.classList.add("dark");
    html.setAttribute("data-theme", next);
    html.setAttribute("data-theme-mode", next);
    localStorage.setItem("theme", next);
  };

  const logout = async () => {
    try {
      await apiFetch("/auth/logout", { method: "POST" });
    } catch {}
    setSessionToken("");
    localStorage.removeItem("dashboard_token");
    setAuthenticated(false);
    showToast("You have been signed out.");
    setShowLoginModal(true);
  };

  return (
    <AppContext.Provider
      value={{
        selectedCourse,
        selectCourse,
        courses,
        refreshCourses,
        labs,
        refreshLabs,
        targets,
        refreshTargets,
        contentLanguage,
        setContentLanguage,
        userRole,
        setUserRole,
        userId,
        setUserId,
        userName,
        setUserName,
        authenticated,
        setAuthenticated,
        sessionToken,
        setSessionToken,
        apiFetch,
        checkAuth,
        logout,
        toggleTheme,
        toastMsg,
        showToast,
        showLoginModal,
        setShowLoginModal,
        showImportModal,
        setShowImportModal,
      }}
    >
      {children}
      {toastMsg && (
        <div
          style={{
            position: "fixed",
            bottom: 20,
            right: 20,
            backgroundColor: "var(--bg-secondary)",
            border: "1px solid var(--accent-blue)",
            color: "var(--text-primary)",
            padding: "10px 16px",
            borderRadius: "6px",
            boxShadow: "0 4px 12px rgba(0,0,0,0.3)",
            fontSize: "13px",
            zIndex: 999,
          }}
        >
          {toastMsg}
        </div>
      )}
    </AppContext.Provider>
  );
}

export function useApp() {
  return useContext(AppContext);
}
