import { Suspense, lazy } from "react";
import { Navigate, Route, Routes, useLocation } from "react-router-dom";
import { Box, CircularProgress } from "@mui/material";
import { useAuth } from "./lib/auth";
import ErrorBoundary from "./components/ErrorBoundary";

/**
 * Route-level code splitting: keeps the first paint small.
 *
 * Only the landing page is eager. It used to be joined by the sign-in form, the sign-up form and the authenticated
 * shell — which put the shell's Drawer/Menu/Badge, the registration form's zod schemas and password checks, and all
 * their MUI dependencies on the critical path. Someone who reads the landing page and leaves was downloading the
 * app's entire authenticated surface to do it.
 *
 * The trade is one extra round trip *after* first paint, on the single navigation where a brief "Booting" state is
 * expected anyway.
 */
import Landing from "./pages/Landing";

const Login = lazy(() => import("./pages/Login"));
const Register = lazy(() => import("./pages/Register"));
const NotFound = lazy(() => import("./pages/NotFound"));
const Shell = lazy(() => import("./components/Shell"));
const Onboarding = lazy(() => import("./pages/Onboarding"));
const Recovery = lazy(() => import("./pages/Recovery"));
const Feed = lazy(() => import("./pages/Feed"));
const Communities = lazy(() => import("./pages/Communities"));
const CommunityDetail = lazy(() => import("./pages/CommunityDetail"));
const PostDetail = lazy(() => import("./pages/PostDetail"));
const Learn = lazy(() => import("./pages/Learn"));
const CourseDetail = lazy(() => import("./pages/CourseDetail"));
const LessonPage = lazy(() => import("./pages/LessonPage"));
const Studio = lazy(() => import("./pages/Studio"));
const StudioWorkflow = lazy(() => import("./pages/StudioWorkflow"));
const StudioProject = lazy(() => import("./pages/StudioProject"));
const Play = lazy(() => import("./pages/Play"));
const Resources = lazy(() => import("./pages/Resources"));
const Profile = lazy(() => import("./pages/Profile"));
const Notifications = lazy(() => import("./pages/Notifications"));
const Admin = lazy(() => import("./pages/Admin"));
const Search = lazy(() => import("./pages/Search"));
const Privacy = lazy(() => import("./pages/Privacy"));

function Booting() {
  return (
    <Box sx={{ minHeight: "100vh", display: "grid", placeItems: "center" }}>
      <CircularProgress />
    </Box>
  );
}

function RequireAuth({ children }: { children: JSX.Element }) {
  const { me, loading } = useAuth();
  const location = useLocation();
  if (loading) return <Booting />;
  if (!me) return <Navigate to="/login" state={{ from: location.pathname }} replace />;
  if (!me.onboarding_completed_at && location.pathname !== "/onboarding") {
    return <Navigate to="/onboarding" replace />;
  }
  return children;
}

export default function App() {
  const { me, loading } = useAuth();

  return (
    <ErrorBoundary>
    <Suspense fallback={<Booting />}>
    <Routes>
      <Route path="/" element={loading ? <Booting /> : me ? <Navigate to="/home" replace /> : <Landing />} />
      <Route path="/login" element={<Login />} />
      <Route path="/register" element={<Register />} />
      <Route path="/onboarding" element={<RequireAuth><Onboarding /></RequireAuth>} />
      <Route path="/recover" element={<Recovery />} />
      {/* Public: a privacy policy behind a login is not a privacy policy. */}
      <Route path="/privacy" element={<Privacy />} />

      <Route element={<RequireAuth><Shell /></RequireAuth>}>
        <Route path="/home" element={<Feed />} />
        <Route path="/community" element={<Communities />} />
        <Route path="/community/:slug" element={<CommunityDetail />} />
        <Route path="/post/:id" element={<PostDetail />} />
        <Route path="/learn" element={<Learn />} />
        <Route path="/learn/:slug" element={<CourseDetail />} />
        <Route path="/lesson/:id" element={<LessonPage />} />
        <Route path="/studio" element={<Studio />} />
        <Route path="/studio/w/:slug" element={<StudioWorkflow />} />
        <Route path="/studio/project/:id" element={<StudioProject />} />
        <Route path="/play" element={<Play />} />
        <Route path="/resources" element={<Resources />} />
        <Route path="/profile" element={<Profile />} />
        <Route path="/profile/:username" element={<Profile />} />
        <Route path="/notifications" element={<Notifications />} />
        <Route path="/search" element={<Search />} />
        <Route path="/admin" element={<Admin />} />
      </Route>

      {/* A real 404, not a silent redirect home: a stale share link should say so. */}
      <Route path="*" element={<NotFound />} />
    </Routes>
    </Suspense>
    </ErrorBoundary>
  );
}
