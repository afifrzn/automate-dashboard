import React from "react";
import { BrowserRouter, Routes, Route, Navigate } from "react-router-dom";
import { AppProvider } from "./context/AppContext";
import Layout from "./components/Layout";
import RunsPage from "./pages/RunsPage";
import CoursesPage from "./pages/CoursesPage";
import VmsPage from "./pages/VmsPage";
import ReportsPage from "./pages/ReportsPage";

export default function App() {
  return (
    <BrowserRouter>
      <AppProvider>
        <Layout>
          <Routes>
            <Route path="/" element={<RunsPage />} />
            <Route path="/index.html" element={<RunsPage />} />
            <Route path="/runs" element={<RunsPage />} />
            <Route path="/runs.html" element={<RunsPage />} />
            <Route path="/courses" element={<CoursesPage />} />
            <Route path="/courses.html" element={<CoursesPage />} />
            <Route path="/vms" element={<VmsPage />} />
            <Route path="/vms.html" element={<VmsPage />} />
            <Route path="/reports" element={<ReportsPage />} />
            <Route path="/reports.html" element={<ReportsPage />} />
            <Route path="*" element={<Navigate to="/runs" replace />} />
          </Routes>
        </Layout>
      </AppProvider>
    </BrowserRouter>
  );
}
