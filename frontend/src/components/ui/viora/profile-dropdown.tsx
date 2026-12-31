import { DropdownMenu } from 'radix-ui';
import { useQuery } from '@tanstack/react-query';
import { useNavigate, useLocation } from 'react-router-dom';
import { useTheme } from 'next-themes';
import {
  ChevronsUpDown,
  Crown,
  LifeBuoy,
  LogOut,
  Moon,
  Shield,
  Sun,
  User as UserIcon,
} from 'lucide-react';
import type { UserRole } from '@sliding-doors/shared';
import API from '@/services/api';
import { useAuth } from '@/context/AuthContext';
import { useQuoteStore } from '@/app/store/quoteStore';
import { cn } from '@/lib/utils';

function formatRoleLabel(role?: UserRole): string {
  if (role === 'sysadmin') return 'SysAdmin';
  if (role === 'admin') return 'Admin';
  return 'Sales Rep';
}

function getInitials(fullName?: string | null, email?: string): string {
  const source = fullName?.trim();
  if (source) {
    const parts = source.split(/\s+/).filter(Boolean);
    if (parts.length >= 2) {
      return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
    }
    return source.slice(0, 2).toUpperCase();
  }
  if (!email) return 'U';
  const local = email.split('@')[0] || 'U';
  const parts = local.split(/[._-]+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  }
  return local.slice(0, 2).toUpperCase();
}

export function ProfileDropdown() {
  const navigate = useNavigate();
  const location = useLocation();
  const isOnSupport = location.pathname === '/support';
  const { user, logout } = useAuth();
  const { resolvedTheme, setTheme } = useTheme();
  const resetConfigAndTabs = useQuoteStore((s) => s.resetConfigAndTabs);

  const { data: unreadData } = useQuery<{ unreadCount: number }>({
    queryKey: ['support', 'unread-count'],
    queryFn: async () => {
      const { data } = await API.get('/support/unread-count');
      return { unreadCount: Number(data?.unreadCount || 0) };
    },
    enabled: Boolean(user),
    // Pause background unread poll only on /support (Support.tsx polls every 15s and invalidates on read/send)
    refetchInterval: isOnSupport ? false : 30_000,
    refetchIntervalInBackground: false,
    staleTime: 10_000,
  });

  const unreadCount = unreadData?.unreadCount ?? 0;

  const handleLogout = async () => {
    resetConfigAndTabs();
    await logout();
    navigate('/login');
  };

  const toggleTheme = () => {
    setTheme(resolvedTheme === 'dark' ? 'light' : 'dark');
  };

  const roleLabel = formatRoleLabel(user?.role);
  const displayName = user?.fullName?.trim() || user?.email || 'Account';
  const initials = getInitials(user?.fullName, user?.email);

  const RoleIcon = user?.role === 'sysadmin' ? Crown : user?.role === 'admin' ? Shield : UserIcon;

  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild>
        <button
          type="button"
          className={cn(
            'group/profile relative flex w-full items-center gap-2.5 rounded-xl border border-sidebar-border/80 bg-sidebar-accent/40 p-2 text-left transition-all duration-150 hover:bg-sidebar-accent focus:outline-none focus-visible:ring-2 focus-visible:ring-ring cursor-pointer',
            'group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:p-0 group-data-[collapsible=icon]:border-transparent group-data-[collapsible=icon]:bg-transparent'
          )}
          aria-label={
            unreadCount > 0
              ? `Open account menu (${unreadCount} unread support message${unreadCount === 1 ? '' : 's'})`
              : 'Open account menu'
          }
        >
          <div className="relative flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-primary text-xs font-bold text-primary-foreground shadow-xs">
            {initials}
            {unreadCount > 0 && (
              <span
                className="absolute -right-1 -top-1 flex h-2.5 w-2.5 rounded-full bg-destructive ring-2 ring-sidebar"
                title={`${unreadCount} unread support message${unreadCount === 1 ? '' : 's'}`}
              />
            )}
          </div>

          <div className="min-w-0 flex-1 group-data-[collapsible=icon]:hidden">
            <div className="truncate text-xs font-semibold text-sidebar-foreground">
              {displayName}
            </div>
            <div className="flex items-center gap-1.5 text-[10px] font-medium text-muted-foreground">
              <RoleIcon className="h-3 w-3 shrink-0 text-primary" />
              <span className="truncate">{roleLabel}</span>
              {unreadCount > 0 && (
                <span className="ml-auto rounded-full bg-destructive px-1.5 py-0.2 text-[9px] font-bold text-white">
                  {unreadCount}
                </span>
              )}
            </div>
          </div>

          <ChevronsUpDown className="h-3.5 w-3.5 shrink-0 text-muted-foreground transition-colors group-hover/profile:text-sidebar-foreground group-data-[collapsible=icon]:hidden" />
        </button>
      </DropdownMenu.Trigger>

      <DropdownMenu.Portal>
        <DropdownMenu.Content
          side="top"
          align="start"
          sideOffset={8}
          className="z-50 w-64 rounded-2xl border border-border bg-popover p-1.5 text-popover-foreground shadow-xl animate-in fade-in-0 zoom-in-95"
        >
          {/* Account Header */}
          <div className="rounded-xl bg-muted/50 px-3 py-2.5 mb-1">
            <div className="flex items-center gap-2.5">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-primary text-xs font-bold text-primary-foreground">
                {initials}
              </div>
              <div className="min-w-0 flex-1">
                <p className="truncate text-xs font-semibold text-foreground">{displayName}</p>
                {user?.fullName?.trim() && (
                  <p className="truncate text-[10px] text-muted-foreground">{user.email}</p>
                )}
                <div className="mt-0.5 flex items-center gap-1 text-[11px] text-muted-foreground">
                  <RoleIcon className="h-3 w-3 text-primary" />
                  <span>{roleLabel}</span>
                </div>
              </div>
            </div>
            {user?.allowedSeries && (
              <div className="mt-2 flex flex-wrap gap-1">
                {user.allowedSeries.map((s) => (
                  <span
                    key={s}
                    className="rounded-md border border-border bg-background px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground"
                  >
                    {s}
                  </span>
                ))}
              </div>
            )}
          </div>

          <DropdownMenu.Item
            onSelect={() => navigate('/profile')}
            className="flex cursor-pointer items-center justify-between rounded-xl px-3 py-2 text-xs font-medium text-foreground outline-none transition-colors hover:bg-accent focus:bg-accent"
          >
            <span className="flex items-center gap-2">
              <UserIcon className="h-4 w-4 text-primary" />
              <span>Profile &amp; Settings</span>
            </span>
          </DropdownMenu.Item>

          <DropdownMenu.Item
            onSelect={() => navigate('/support')}
            className="flex cursor-pointer items-center justify-between rounded-xl px-3 py-2 text-xs font-medium text-foreground outline-none transition-colors hover:bg-accent focus:bg-accent"
          >
            <span className="flex items-center gap-2">
              <LifeBuoy className="h-4 w-4 text-primary" />
              <span>{user?.role === 'sysadmin' ? 'Support Inbox' : 'Support Chat'}</span>
            </span>
            {unreadCount > 0 && (
              <span className="rounded-full bg-destructive px-1.5 py-0.5 text-[10px] font-bold text-white">
                {unreadCount}
              </span>
            )}
          </DropdownMenu.Item>

          <DropdownMenu.Item
            onSelect={(e) => {
              e.preventDefault();
              toggleTheme();
            }}
            className="flex cursor-pointer items-center justify-between rounded-xl px-3 py-2 text-xs font-medium text-foreground outline-none transition-colors hover:bg-accent focus:bg-accent"
          >
            <span className="flex items-center gap-2">
              {resolvedTheme === 'dark' ? (
                <Sun className="h-4 w-4 text-amber-400" />
              ) : (
                <Moon className="h-4 w-4 text-primary" />
              )}
              <span>{resolvedTheme === 'dark' ? 'Switch to Light Mode' : 'Switch to Dark Mode'}</span>
            </span>
          </DropdownMenu.Item>

          <DropdownMenu.Separator className="my-1.5 h-px bg-border" />

          <DropdownMenu.Item
            onSelect={handleLogout}
            className="flex cursor-pointer items-center gap-2 rounded-xl px-3 py-2 text-xs font-medium text-destructive outline-none transition-colors hover:bg-destructive/10 focus:bg-destructive/10"
          >
            <LogOut className="h-4 w-4" />
            <span>Sign Out</span>
          </DropdownMenu.Item>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}
