import React, { useState } from "react";
import { NavLink, useLocation } from "react-router-dom";
import { useApp } from "../context/AppContext";
import { ImportModal, LoginModal } from "./Modals";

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
    toggleTheme,
    setShowLoginModal,
    setShowImportModal,
    showToast,
  } = useApp();

  const [mobileOpen, setMobileOpen] = useState(false);
  const loc = useLocation();

  const breadcrumbMap = {
    "/": "Run Console",
    "/runs": "Run Console",
    "/runs.html": "Run Console",
    "/courses": "Courses Explorer",
    "/courses.html": "Courses Explorer",
    "/vms": "Test VMs & Credentials",
    "/vms.html": "Test VMs & Credentials",
    "/reports": "Reports & Exports",
    "/reports.html": "Reports & Exports",
  };
  const pageTitle = breadcrumbMap[loc.pathname] || "Dashboard App";
  const activeTarget = targets[0];

  const navClass = ({ isActive }) =>
    `menu-link border border-transparent items-center grow rounded-lg gap-[10px] ps-[10px] pe-[10px] py-[8px] cursor-pointer ${
      isActive ? "bg-secondary-active dark:bg-coal-300 border-gray-100 text-primary" : "hover:bg-secondary-active dark:hover:bg-coal-300"
    }`;

  return (
    <div className="app-container">
      <aside
        className={`app-sidebar bg-light dark:bg-coal-600 border-e border-e-gray-200 dark:border-e-coal-100 ${mobileOpen ? "mobile-open" : ""}`}
        id="sidebar"
      >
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
            <div className="menu flex flex-col gap-0.5">
              <div className="menu-item pb-1">
                <span className="menu-heading uppercase text-2sm font-medium text-gray-500 ps-[10px] pe-[10px]">Core Modules</span>
              </div>

              <div className="menu-item">
                <NavLink to="/runs" className={navClass} onClick={() => setMobileOpen(false)}>
                  <span className="menu-icon text-gray-500 dark:text-gray-400 w-[20px]">
                    <i className="ki-filled ki-rocket text-lg"></i>
                  </span>
                  <span className="menu-title text-sm font-medium text-gray-800">Run Console</span>
                </NavLink>
              </div>

              <div className="menu-item">
                <NavLink to="/courses" className={navClass} onClick={() => setMobileOpen(false)}>
                  <span className="menu-icon text-gray-500 dark:text-gray-400 w-[20px]">
                    <i className="ki-filled ki-book-open text-lg"></i>
                  </span>
                  <span className="menu-title text-sm font-medium text-gray-800">Courses Explorer</span>
                </NavLink>
              </div>

              <div className="menu-item">
                <NavLink to="/vms" className={navClass} onClick={() => setMobileOpen(false)}>
                  <span className="menu-icon text-gray-500 dark:text-gray-400 w-[20px]">
                    <i className="ki-filled ki-data text-lg"></i>
                  </span>
                  <span className="menu-title text-sm font-medium text-gray-800">Test VMs &amp; Credentials</span>
                </NavLink>
              </div>

              <div className="menu-item">
                <NavLink to="/reports" className={navClass} onClick={() => setMobileOpen(false)}>
                  <span className="menu-icon text-gray-500 dark:text-gray-400 w-[20px]">
                    <i className="ki-filled ki-chart-line text-lg"></i>
                  </span>
                  <span className="menu-title text-sm font-medium text-gray-800">Reports &amp; Exports</span>
                </NavLink>
              </div>
            </div>
          </div>
        </div>

        <div className="sidebar-footer border-t border-t-gray-200 dark:border-t-coal-100">
          <div className="status-row">
            <span className="status-label text-gray-500">Backend:</span>
            <span className="badge badge-sm badge-success badge-outline">Rust / MariaDB</span>
          </div>
          <div className="status-row">
            <span className="status-label text-gray-500">Active Role:</span>
            <span className="badge badge-sm badge-outline">{userRole}</span>
          </div>
        </div>
      </aside>

      {mobileOpen && <div className="app-sidebar-backdrop" style={{ display: "block" }} onClick={() => setMobileOpen(false)}></div>}

      <div className="app-main">
        <header className="app-navbar bg-[--tw-page-bg] dark:bg-[--tw-page-bg-dark] border-b border-b-gray-200 dark:border-b-coal-100" id="header">
          <div className="navbar-left">
            <button
              className="btn btn-icon btn-light btn-sm mobile-menu-btn"
              onClick={() => setMobileOpen((v) => !v)}
              title="Toggle Sidebar"
            >
              <i className="ki-filled ki-menu text-lg"></i>
            </button>

            <div className="hidden sm:flex items-center gap-1.5 text-xs font-medium text-gray-500 me-1 shrink-0">
              <span>Module</span>
              <i className="ki-filled ki-right text-2xs"></i>
              <span className="text-gray-900 font-semibold">{pageTitle}</span>
            </div>

            <div className="h-4 w-px bg-gray-200 dark:bg-coal-100 hidden sm:block"></div>

            <div className="flex items-center gap-1.5">
              <label className="text-xs font-medium text-gray-600 hidden md:inline">Course:</label>
              <select
                className="select select-sm w-36 md:w-44"
                value={selectedCourse}
                onChange={(e) => selectCourse(e.target.value)}
              >
                {courses.length === 0 ? (
                  <option value="">(No courses uploaded)</option>
                ) : (
                  courses.map((c) => (
                    <option key={c.slug} value={c.slug}>
                      {c.slug} ({c.title || c.slug})
                    </option>
                  ))
                )}
              </select>
            </div>

            <div className="flex items-center gap-1.5">
              <label className="text-xs font-medium text-gray-600 hidden lg:inline">Content:</label>
              <select
                className="select select-sm w-24"
                value={contentLanguage}
                onChange={(e) => setContentLanguage(e.target.value)}
              >
                <option value="id">ID</option>
                <option value="en">EN</option>
              </select>
            </div>

            <button className="btn btn-sm btn-primary shrink-0" onClick={() => setShowImportModal(true)}>
              <i className="ki-filled ki-cloud-add"></i>
              <span className="hidden sm:inline">Import Course / Grading</span>
            </button>
          </div>

          <div className="navbar-right">
            <div className={`env-banner ${activeTarget?.modifiable ? "safe" : ""}`} title="Target safety indicator">
              <span className="env-dot"></span>
              <span className="truncate">
                {activeTarget
                  ? `Target: ${activeTarget.name} (${activeTarget.host}) — ${activeTarget.modifiable ? "MODIFIABLE" : "IMMUTABLE"}`
                  : "Target: Not selected"}
              </span>
            </div>

            <div className="flex items-center gap-1.5">
              <label className="text-xs font-medium text-gray-600 hidden lg:inline">Role:</label>
              <select
                className="select select-sm w-28"
                value={userRole}
                onChange={(e) => {
                  const val = e.target.value;
                  setUserRole(val);
                  setUserId(val.toLowerCase());
                  showToast(`Role switched to ${val}`);
                }}
              >
                <option value="Admin">Admin</option>
                <option value="Operator">Operator</option>
                <option value="Author">Author</option>
                <option value="Viewer">Viewer</option>
              </select>
            </div>

            <div className="flex items-center gap-2">
              {authenticated ? (
                <div className="flex items-center gap-2">
                  <span className="badge badge-sm badge-primary badge-outline font-medium">
                    <i className="ki-filled ki-user me-1"></i>
                    <span>{userName}</span> ({userRole})
                  </span>
                  <button className="btn btn-xs btn-light" onClick={logout} title="Sign Out">
                    <i className="ki-filled ki-exit-right"></i> Logout
                  </button>
                </div>
              ) : (
                <button className="btn btn-xs btn-primary" onClick={() => setShowLoginModal(true)}>
                  <i className="ki-filled ki-entrance-left me-1"></i> Login
                </button>
              )}
            </div>

            <button
              className="btn btn-icon btn-light btn-sm"
              onClick={toggleTheme}
              title="Toggle Dark/Light Theme"
            >
              <i className="ki-filled ki-moon text-base"></i>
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
