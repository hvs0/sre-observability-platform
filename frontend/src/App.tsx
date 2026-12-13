import { BrowserRouter, Route, Routes } from "react-router-dom";
import { Layout } from "./components/Layout";
import Alerts from "./pages/Alerts";
import FailureDrill from "./pages/FailureDrill";
import Incidents from "./pages/Incidents";
import Logs from "./pages/Logs";
import Metrics from "./pages/Metrics";
import Overview from "./pages/Overview";
import Slo from "./pages/Slo";

export function AppRoutes() {
  return (
    <Routes>
      <Route element={<Layout />}>
        <Route index element={<Overview />} />
        <Route path="metrics" element={<Metrics />} />
        <Route path="logs" element={<Logs />} />
        <Route path="alerts" element={<Alerts />} />
        <Route path="slo" element={<Slo />} />
        <Route path="incidents" element={<Incidents />} />
        <Route path="failure-drill" element={<FailureDrill />} />
        <Route path="*" element={<p className="text-sm text-slate-400">Page not found.</p>} />
      </Route>
    </Routes>
  );
}

export default function App() {
  return (
    <BrowserRouter>
      <AppRoutes />
    </BrowserRouter>
  );
}
