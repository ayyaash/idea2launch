import { lazy, Suspense } from "react";
import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { AuthProvider, useAuth } from "./lib/auth";
import { StoreProvider } from "./lib/store";
import { ToastProvider } from "./components/Toast";
import { ConfirmProvider, Spinner } from "./components/ui";
import { Layout } from "./components/Layout";
import { InternGate } from "./components/Interns";
import { canSeePayments } from "./lib/payments";
import Login from "./pages/Login";
import SetPassword from "./pages/SetPassword";

const Dashboard = lazy(() => import("./pages/Dashboard"));
const Projects = lazy(() => import("./pages/Projects"));
const ProjectPage = lazy(() => import("./pages/ProjectPage"));
const Templates = lazy(() => import("./pages/Templates"));
const MyTasks = lazy(() => import("./pages/MyTasks"));
const Todos = lazy(() => import("./pages/Todos"));
const Workload = lazy(() => import("./pages/Workload"));
const Trials = lazy(() => import("./pages/Trials"));
const Payments = lazy(() => import("./pages/Payments"));
const Events = lazy(() => import("./pages/Events"));
const Admin = lazy(() => import("./pages/Admin"));
const Account = lazy(() => import("./pages/Account"));
const SignTrial = lazy(() => import("./pages/SignTrial"));
const SharedTrials = lazy(() => import("./pages/SharedTrials"));

/** Sign links and the share link open without login. */
function publicPage() {
  const [, kind, token, plantToken] = window.location.pathname.split("/");
  if (kind === "sign" && token) return <SignTrial token={token} />;
  // older per-plant links: /shared/plant/<secret>
  if (kind === "shared" && token === "plant" && plantToken) return <SharedTrials token={plantToken} />;
  if (kind === "shared" && token) return <SharedTrials token={token} />;
  return null;
}

function Gate() {
  const { session, me, loading } = useAuth();
  if (loading) return <Spinner label="Starting" />;
  if (!session || !me) return <Login />;
  if (me.must_change_password) return <SetPassword />;
  return (
    <StoreProvider>
      <InternGate>
      <Suspense fallback={<Spinner />}>
        <Routes>
          <Route element={<Layout />}>
            <Route index element={<Dashboard />} />
            <Route path="projects" element={<Projects />} />
            <Route path="projects/:id" element={<ProjectPage />} />
            <Route path="templates" element={<Templates />} />
            <Route path="templates/:id" element={<ProjectPage />} />
            <Route path="my-tasks" element={<MyTasks />} />
            <Route path="todos" element={<Todos />} />
            <Route path="workload" element={<Workload />} />
            <Route path="trials" element={<Trials />} />
            <Route path="payments" element={!canSeePayments(me) ? <Navigate to="/" replace /> : <Payments />} />
            <Route path="events" element={<Events />} />
            <Route path="birthdays" element={<Navigate to="/events" replace />} />
            <Route path="admin" element={me.role === "admin" || me.role === "manager" ? <Admin /> : <Navigate to="/" replace />} />
            <Route path="account" element={<Account />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Route>
        </Routes>
      </Suspense>
      </InternGate>
    </StoreProvider>
  );
}

export default function App() {
  return (
    <BrowserRouter>
      <ToastProvider>
        <ConfirmProvider>
          {publicPage() ? <Suspense fallback={<Spinner />}>{publicPage()}</Suspense> : (
            <AuthProvider>
              <Gate />
            </AuthProvider>
          )}
        </ConfirmProvider>
      </ToastProvider>
    </BrowserRouter>
  );
}
