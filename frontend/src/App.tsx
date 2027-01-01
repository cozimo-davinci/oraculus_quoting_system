import { Suspense } from 'react';
import { createBrowserRouter, RouterProvider, Navigate, Outlet } from 'react-router-dom';
import { QueryClientProvider } from '@tanstack/react-query';
import { ThemeProvider } from 'next-themes';
import { Loader2 } from 'lucide-react';
import { hasRoleAtLeast, type UserRole } from '@sliding-doors/shared';
import SidebarLayout from '@/app/layout/SidebarLayout';
import { RouteErrorBoundary } from '@/components/RouteErrorBoundary';
import { Toaster } from '@/components/ui/sonner';
import { AuthProvider, useAuth } from '@/context/AuthContext';
import { useRealtimeHub } from '@/hooks/useRealtimeHub';
import { lazyWithRetry } from '@/lib/lazyWithRetry';
import { prefetchRoute, routeLoaders } from '@/lib/routePrefetch';
import { queryClient } from '@/lib/queryClient';

const Login = lazyWithRetry(routeLoaders.login);
const Dashboard = lazyWithRetry(routeLoaders.dashboard);
const CreateUser = lazyWithRetry(routeLoaders.createUser);
const AllUsers = lazyWithRetry(routeLoaders.allUsers);
const ProductVault = lazyWithRetry(routeLoaders.productVault);
const Calculator = lazyWithRetry(routeLoaders.calculator);
const QuotePreview = lazyWithRetry(routeLoaders.quotePreview);
const AiAssistant = lazyWithRetry(routeLoaders.aiAssistant);
const Profile = lazyWithRetry(routeLoaders.profile);
const Support = lazyWithRetry(routeLoaders.support);
const TeamChat = lazyWithRetry(routeLoaders.chat);
const Inbox = lazyWithRetry(routeLoaders.inbox);

// Start fetching the current route's JS chunk immediately in parallel with GET /api/auth/me
if (typeof window !== 'undefined') {
  prefetchRoute(window.location.pathname);
}

function RouteLoader() {
  return (
    <div className="min-h-[60vh] bg-background flex items-center justify-center">
      <Loader2 className="w-7 h-7 animate-spin text-primary" />
    </div>
  );
}

function LazyPage({ children }: { children: React.ReactNode }) {
  return <Suspense fallback={<RouteLoader />}>{children}</Suspense>;
}

function RealtimeBridge() {
  useRealtimeHub();
  return null;
}

const ProtectedRoute = ({ requiredRole }: { requiredRole?: UserRole }) => {
  const { user, isLoading } = useAuth();

  if (isLoading) {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center">
        <Loader2 className="w-8 h-8 animate-spin text-primary" />
      </div>
    );
  }

  if (!user) {
    return <Navigate to="/login" replace />;
  }

  if (requiredRole && !hasRoleAtLeast(user.role, requiredRole)) {
    return <Navigate to="/dashboard" replace />;
  }

  return (
    <>
      {!requiredRole && <RealtimeBridge />}
      <Outlet />
    </>
  );
};

const router = createBrowserRouter([
  {
    errorElement: <RouteErrorBoundary />,
    children: [
      { path: '/login', element: <LazyPage><Login /></LazyPage> },
      {
        element: <ProtectedRoute />,
        children: [
          {
            element: <SidebarLayout />,
            children: [
              {
                errorElement: <RouteErrorBoundary embedded />,
                children: [
                  { path: '/dashboard', element: <LazyPage><Dashboard /></LazyPage> },
                  { path: '/calculator', element: <LazyPage><Calculator /></LazyPage> },
                  { path: '/assistant', element: <LazyPage><AiAssistant /></LazyPage> },
                  { path: '/assistant/:conversationId', element: <LazyPage><AiAssistant /></LazyPage> },
                  { path: '/profile', element: <LazyPage><Profile /></LazyPage> },
                  { path: '/profile/:section', element: <LazyPage><Profile /></LazyPage> },
                  { path: '/support', element: <LazyPage><Support /></LazyPage> },
                  { path: '/chat', element: <LazyPage><TeamChat /></LazyPage> },
                  { path: '/chat/:channelId', element: <LazyPage><TeamChat /></LazyPage> },
                  { path: '/inbox', element: <Navigate to="/inbox/personal" replace /> },
                  { path: '/inbox/:tab', element: <LazyPage><Inbox /></LazyPage> },
                  { path: '/', element: <Navigate to="/dashboard" replace /> },
                  {
                    element: <ProtectedRoute requiredRole="admin" />,
                    children: [
                      { path: '/all-users', element: <LazyPage><AllUsers /></LazyPage> },
                      { path: '/admin/create-user', element: <LazyPage><CreateUser /></LazyPage> },
                    ],
                  },
                  {
                    element: <ProtectedRoute requiredRole="sysadmin" />,
                    children: [{ path: '/admin/vault', element: <LazyPage><ProductVault /></LazyPage> }],
                  },
                ],
              },
            ],
          },
          { path: '/quote/preview/:id', element: <LazyPage><QuotePreview /></LazyPage> },
        ],
      },
      { path: '*', element: <Navigate to="/login" replace /> },
    ],
  },
]);

function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <ThemeProvider attribute="class" defaultTheme="system" enableSystem disableTransitionOnChange>
        <AuthProvider>
          <Toaster position="bottom-right" richColors />
          <RouterProvider router={router} />
        </AuthProvider>
      </ThemeProvider>
    </QueryClientProvider>
  );
}

export default App;
