export const routeLoaders = {
  login: () => import('@/app/routes/Login'),
  dashboard: () => import('@/app/routes/Dashboard'),
  createUser: () => import('@/app/routes/Admin/CreateUser'),
  allUsers: () => import('@/app/routes/Admin/AllUsers'),
  productVault: () => import('@/app/routes/Admin/ProductVault'),
  calculator: () => import('@/app/routes/Calculator'),
  quotePreview: () => import('@/app/routes/QuotePreview'),
  aiAssistant: () => import('@/app/routes/AiAssistant'),
  profile: () => import('@/app/routes/Profile'),
  support: () => import('@/app/routes/Support'),
  chat: () => import('@/app/routes/Chat'),
  inbox: () => import('@/app/routes/Inbox'),
} as const;

type RouteLoaderKey = keyof typeof routeLoaders;

const prefetched = new Set<RouteLoaderKey>();

function matchLoaderKey(pathname: string): RouteLoaderKey | null {
  if (pathname === '/' || pathname.startsWith('/dashboard')) return 'dashboard';
  if (pathname.startsWith('/admin/vault')) return 'productVault';
  if (pathname.startsWith('/support')) return 'support';
  if (pathname.startsWith('/chat')) return 'chat';
  if (pathname.startsWith('/inbox')) return 'inbox';
  if (pathname.startsWith('/calculator')) return 'calculator';
  if (pathname.startsWith('/assistant')) return 'aiAssistant';
  if (pathname.startsWith('/all-users')) return 'allUsers';
  if (pathname.startsWith('/admin/create-user')) return 'createUser';
  if (pathname.startsWith('/profile')) return 'profile';
  if (pathname.startsWith('/quote/preview/')) return 'quotePreview';
  if (pathname.startsWith('/login')) return 'login';
  return null;
}

/**
 * Triggers a best-effort preload of a lazy route chunk so JS downloads in parallel
 * with auth checks or while the user hovers a navigation link.
 */
export function prefetchRoute(pathname: string): void {
  const key = matchLoaderKey(pathname);
  if (!key || prefetched.has(key)) return;
  prefetched.add(key);
  void routeLoaders[key]().catch(() => {
    prefetched.delete(key);
  });
}
