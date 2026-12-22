import React, { useState } from "react";
import { NavLink, useLocation } from "react-router-dom";
import { useApp } from "../context/AppContext";
import { ImportModal, LoginModal } from "./Modals";

const NAV_ITEMS = [
  { to: "/runs", alias: ["/", "/index.html", "/runs.html"], icon: "ki-rocket", label: "Run Console" },
  { to: "/courses", alias: ["/courses.html"], icon: "ki-book-open", label: "Courses Explorer" },
  { to: "/vms", alias: ["/vms.html"], icon: "ki-data", label: "Test VMs & Credentials" },
  { to: "/reports", alias: ["/reports.html"], icon: "ki-chart-line", label: "Reports & Exports" },
];

export default function Layout({ children }) {
  const {
    courses,
    selectedCourse,
    selectCourse,
    targets,
    contentLanguage,
    setContentLanguage,
    userRole,
    setUserRole,
    setUserId,
    authenticated,
    userName,
    logout,
    theme,
    toggleTheme,
    setShowLoginModal,
    setShowImportModal,
    showToast,
  } = useApp();

  const [mobileOpen, setMobileOpen] = useState(false);
  const loc = useLocation();

  const breadcrumbMap = {
    "/": ["Run Console", "4-Step Grading Execution & Live Stream"],
    "/index.html": ["Run Console", "4-Step Grading Execution & Live Stream"],
    "/runs": ["Run Console", "4-Step Grading Execution & Live Stream"],
    "/runs.html": ["Run Console", "4-Step Grading Execution & Live Stream"],
    "/courses": ["Courses Explorer", "Labs, Grader Lint & Course Management"],
    "/courses.html": ["Courses Explorer", "Labs, Grader Lint & Course Management"],
    "/vms": ["Test VMs & Credentials", "SSH & nusactl Environment Setup"],
    "/vms.html": ["Test VMs & Credentials", "SSH & nusactl Environment Setup"],
    "/reports": ["Reports & Exports", "Overview, Validation Matrix, Findings & Exports"],
    "/reports.html": ["Reports & Exports", "Overview, Validation Matrix, Findings & Exports"],
  };
  const [pageTitle, pageSub] = breadcrumbMap[loc.pathname] || ["Dashboard App", "Automate Dashboard"];
  const activeTarget = targets[0];

  return (
    <div className="app-container">
      <aside className={`app-sidebar ${mobileOpen ? "mobile-open" : ""}`} id="sidebar">
        <div className="flex flex-col grow min-h-0">
          <div className="sidebar-brand">
            <div className="brand-icon">
              <i className="ki-filled ki-abstract-26 text-2xl"></i>
            </div>
            <div className="brand-text">
              <span className="brand-title text-gray-900">Dashboard App</span>
              <span className="brand-badge text-primary">React + Rust + MariaDB</span>
            </div>
          </div>

          <div className="scrollable-y-auto grow px-3 py-4">
            <div className="menu flex flex-col gap-1">
              <div className="menu-item pb-1">
                <span className="menu-heading uppercase text-2sm font-medium text-gray-500 ps-[10px] pe-[10px]">
                  Core Modules
                </span>
              </div>

              {NAV_ITEMS.map((item) => {
                const isActive = loc.pathname === item.to || item.alias.includes(loc.pathname);
                return (
                  <div key={item.to} className={`menu-item nav-tab ${isActive ? "active" : ""}`}>
                    <NavLink to={item.to} className="menu-link" onClick={() => setMobileOpen(false)}>
                      <span className="menu-icon text-gray-500 dark:text-gray-400 w-[20px]">
                        <i className={`ki-filled ${item.icon} text-lg`}></i>
                      </span>
                      <span className="menu-title text-sm font-medium">{item.label}</span>
                    </NavLink>
                  </div>
                );
              })}

              <div className="mt-4 pt-3 border-t border-gray-200 dark:border-t-coal-100 px-1">
                <button
                  type="button"
                  className="btn btn-sm btn-primary w-full justify-center"
                  onClick={() => {
                    setMobileOpen(false);
                    setShowImportModal(true);
                  }}
                >
                  <i className="ki-filled ki-cloud-add me-1"></i>
                  Import Course / Grading
                </button>
              </div>
            </div>
          </div>
        </div>

        <div className="sidebar-footer">
          <div className="status-row">
            <span className="status-label text-gray-500">Backend:</span>
            <span className="badge badge-sm badge-success badge-outline">Rust / MariaDB</span>
          </div>
          <div className="status-row">
            <span className="status-label text-gray-500">Role:</span>
            <span className="badge badge-sm badge-outline">{userRole}</span>
          </div>
        </div>
      </aside>

      <div className="app-sidebar-backdrop" onClick={() => setMobileOpen(false)} />

      <div className="app-main">
        <header className="app-navbar" id="header">
          <div className="navbar-left">
            <button
              type="button"
              className="btn btn-icon btn-light btn-sm mobile-toggle-btn"
              onClick={() => setMobileOpen((v) => !v)}
              title="Toggle Sidebar"
            >
              <i className="ki-filled ki-burger-menu-2 text-lg"></i>
            </button>

            <div className="breadcrumb-group">
              <span className="breadcrumb-active">{pageTitle}</span>
              <span className="breadcrumb-sep">/</span>
              <span className="breadcrumb-sub hidden md:inline">{pageSub}</span>
            </div>
          </div>

          <div className="navbar-right">
            <div className={`env-banner ${activeTarget?.modifiable ? "safe" : ""}`} title="Target safety indicator">
              <span className="env-dot"></span>
              <span className="truncate">
                {activeTarget
                  ? `${activeTarget.name} (${activeTarget.host}) — ${activeTarget.modifiable ? "MODIFIABLE" : "IMMUTABLE"}`
                  : "Target: Not selected"}
              </span>
            </div>

            <div className="flex items-center gap-1.5">
              <label className="text-xs font-medium text-gray-600 hidden lg:inline">Course:</label>
              <select
                className="select select-sm w-36 md:w-44"
                value={selectedCourse}
                onChange={(e) => selectCourse(e.target.value)}
                title="Active Course"
              >
                {courses.length === 0 ? (
                  <option value="">(No courses loaded)</option>
                ) : (
                  courses.map((c) => (
                    <option key={c.slug} value={c.slug}>
                      {c.slug} — {c.title || c.slug}
                    </option>
                  ))
                )}
              </select>
            </div>

            <select
              className="select select-sm w-24"
              value={contentLanguage}
              onChange={(e) => setContentLanguage(e.target.value)}
              title="Content Language"
            >
              <option value="id">Lang: ID</option>
              <option value="en">Lang: EN</option>
            </select>

            <select
              className="select select-sm w-28"
              value={userRole}
              onChange={(e) => {
                const val = e.target.value;
                setUserRole(val);
                setUserId(val.toLowerCase());
                showToast(`Role switched to ${val}`);
              }}
              title="Active User Role"
            >
              <option value="Admin">Admin</option>
              <option value="Operator">Operator</option>
              <option value="Author">Author</option>
              <option value="Viewer">Viewer</option>
            </select>

            {authenticated ? (
              <div className="flex items-center gap-1.5">
                <span className="badge badge-sm badge-primary badge-outline font-medium">
                  <i className="ki-filled ki-user me-1"></i>
                  <span>{userName}</span>
                </span>
                <button type="button" className="btn btn-xs btn-light" onClick={logout} title="Sign Out">
                  <i className="ki-filled ki-exit-right me-1"></i>Logout
                </button>
              </div>
            ) : (
              <button type="button" className="btn btn-xs btn-primary" onClick={() => setShowLoginModal(true)}>
                <i className="ki-filled ki-entrance-left me-1"></i>Login
              </button>
            )}

            <button
              type="button"
              className="btn btn-icon btn-light btn-sm"
              onClick={toggleTheme}
              title={theme === "dark" ? "Switch to Light Theme" : "Switch to Dark Theme"}
            >
              <i className={`ki-filled ${theme === "dark" ? "ki-sun" : "ki-moon"} text-base`}></i>
            </button>
          </div>
        </header>

        <main className="app-content-body">{children}</main>
      </div>

      <ImportModal />
      <LoginModal />
    </div>
  );
}
