import { lazy, Suspense, useEffect } from 'react';
import { Toaster } from '@/components/ui/sonner';
import { TooltipProvider } from '@/components/ui/tooltip';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { BrowserRouter, Routes, Route, useLocation } from 'react-router-dom';
import Index from './pages/Index';
import AuthCallback from './pages/AuthCallback';

// MODULE_IMPORTS_START
import { AuthProvider } from './contexts/AuthContext';
import HomePage from './pages/HomePage';
import LogoutCallbackPage from './pages/LogoutCallbackPage';
// MODULE_IMPORTS_END

const pageRoutes = [
  { path: '/auth/error', load: () => import('./pages/AuthError') },
  // { path: '/blog/*', load: () => import('./blog-routes') },
].map(({ path, load }) => ({ path, Page: lazy(load) }));

const queryClient = new QueryClient();

const TelemetryNavigation = () => {
  const { pathname } = useLocation();
  useEffect(() => {
    window.dispatchEvent(new Event('atoms:page-view'));
  }, [pathname]);
  return null;
};

const AppRoutes = () => (
  <Suspense fallback={<div role="status" className="p-6 text-center">Loading...</div>}>
    <Routes>
      <Route path="/" element={<Index />} />
      <Route path="/auth/callback" element={<AuthCallback />} />
      {pageRoutes.map(({ path, Page }) => (
        <Route key={path} path={path} element={<Page />} />
      ))}
      {/* MODULE_ROUTES_START */}
      <Route path='/profile' element={<HomePage />} />
      <Route path='/logout-callback' element={<LogoutCallbackPage />} />
      {/* MODULE_ROUTES_END */}
    </Routes>
  </Suspense>
);

const App = () => (
  <QueryClientProvider client={queryClient}>
    {/* MODULE_PROVIDERS_START */}
    <AuthProvider>
    {/* MODULE_PROVIDERS_END */}
    <TooltipProvider>
      <Toaster />
      <BrowserRouter future={{ v7_startTransition: true }}>
        <TelemetryNavigation />
        <AppRoutes />
      </BrowserRouter>
    </TooltipProvider>
    </AuthProvider>
    {/* MODULE_PROVIDERS_CLOSE */}
  </QueryClientProvider>
);

export default App;
export { AppRoutes };
