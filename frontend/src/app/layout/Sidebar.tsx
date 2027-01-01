import { useEffect } from 'react';
import {
  Sidebar,
  SidebarContent,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarFooter,
  SidebarRail,
  useSidebar,
} from '@/components/ui/sidebar';
import {
  LayoutDashboard,
  Users,
  Bot,
  Database,
  LifeBuoy,
  MessageSquare,
  Inbox,
} from 'lucide-react';
import { useNavigate, useLocation } from 'react-router-dom';
import { hasRoleAtLeast, type UserRole } from '@sliding-doors/shared';
import { useAuth } from '@/context/AuthContext';
import { WORKSPACE_BRAND } from '@/constants/brand';
import { OraculusLogoMark } from '@/components/OraculusLogoMark';
import { ProfileDropdown } from '@/components/ui/viora/profile-dropdown';
import { prefetchRoute } from '@/lib/routePrefetch';
import { useNavigationBadges } from '@/hooks/useNavigationBadges';

interface NavItemDef {
  title: string;
  sysAdminTitle?: string;
  url: string;
  icon: typeof LayoutDashboard;
  minRole?: UserRole;
  badgeKey?: 'inboxUnread' | 'chatUnread' | 'supportUnread';
  matchPrefix?: string;
}

const NAV_GROUPS: Array<{ label: string; items: NavItemDef[] }> = [
  {
    label: 'Workspace',
    items: [
      { title: 'Dashboard', url: '/dashboard', icon: LayoutDashboard },
      { title: 'Inbox', url: '/inbox/personal', matchPrefix: '/inbox', icon: Inbox, badgeKey: 'inboxUnread' },
      { title: 'Dalibor', url: '/assistant', matchPrefix: '/assistant', icon: Bot },
    ],
  },
  {
    label: 'Communication',
    items: [
      { title: 'Team Chat', url: '/chat', matchPrefix: '/chat', icon: MessageSquare, badgeKey: 'chatUnread' },
      {
        title: 'Support Chat',
        sysAdminTitle: 'Support Queue',
        url: '/support',
        icon: LifeBuoy,
        badgeKey: 'supportUnread',
      },
    ],
  },
  {
    label: 'Administration',
    items: [
      { title: 'All Users', url: '/all-users', icon: Users, minRole: 'admin' },
      { title: 'Product Vault', url: '/admin/vault', icon: Database, minRole: 'sysadmin' },
    ],
  },
];

export function AppSidebar({ ...props }: React.ComponentProps<typeof Sidebar>) {
  const navigate = useNavigate();
  const location = useLocation();
  const { user } = useAuth();
  const { setOpenMobile } = useSidebar();
  const badges = useNavigationBadges();

  useEffect(() => {
    setOpenMobile(false);
  }, [location.pathname, setOpenMobile]);

  const roleBadgeLabel =
    user?.role === 'sysadmin' ? 'SysAdmin' : hasRoleAtLeast(user?.role, 'admin') ? 'Admin' : 'Sales Rep';

  return (
    <Sidebar collapsible="icon" {...props} className="border-r border-sidebar-border bg-sidebar text-sidebar-foreground">
      <SidebarHeader>
        <button
          type="button"
          onMouseEnter={() => prefetchRoute('/dashboard')}
          onFocus={() => prefetchRoute('/dashboard')}
          onClick={() => navigate('/dashboard')}
          title={`${WORKSPACE_BRAND.name} — Dashboard`}
          className="flex w-full items-center gap-2.5 rounded-lg p-1.5 text-left transition-colors hover:bg-sidebar-accent/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring cursor-pointer group-data-[collapsible=icon]:p-0 group-data-[collapsible=icon]:justify-center"
        >
          <OraculusLogoMark />
          <div className="flex flex-col min-w-0 group-data-[collapsible=icon]:hidden">
            <span className="font-bold tracking-tight text-sidebar-foreground truncate">
              {WORKSPACE_BRAND.name}
            </span>
            <span className="text-[10px] uppercase tracking-widest text-muted-foreground truncate">
              {roleBadgeLabel}
            </span>
          </div>
        </button>
      </SidebarHeader>
      <SidebarContent>
        {NAV_GROUPS.map((group) => {
          const visible = group.items.filter((item) => !item.minRole || hasRoleAtLeast(user?.role, item.minRole));
          if (visible.length === 0) return null;

          return (
            <SidebarGroup key={group.label}>
              <SidebarGroupLabel className="text-muted-foreground">{group.label}</SidebarGroupLabel>
              <SidebarGroupContent>
                <SidebarMenu>
                  {visible.map((item) => {
                    const label =
                      user?.role === 'sysadmin' && item.sysAdminTitle ? item.sysAdminTitle : item.title;
                    const active = item.matchPrefix
                      ? location.pathname === item.matchPrefix ||
                        location.pathname.startsWith(`${item.matchPrefix}/`)
                      : location.pathname === item.url;
                    const badgeCount = item.badgeKey ? badges[item.badgeKey] : 0;

                    return (
                      <SidebarMenuItem key={item.url}>
                        <SidebarMenuButton
                          asChild
                          isActive={active}
                          tooltip={badgeCount > 0 ? `${label} (${badgeCount} unread)` : label}
                          className="relative text-sidebar-foreground hover:bg-sidebar-accent data-[active=true]:bg-sidebar-primary data-[active=true]:text-sidebar-primary-foreground font-medium"
                        >
                          <a
                            href={item.url}
                            aria-label={badgeCount > 0 ? `${label}, ${badgeCount} unread` : label}
                            onMouseEnter={() => prefetchRoute(item.url)}
                            onFocus={() => prefetchRoute(item.url)}
                            onClick={(e) => {
                              if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) {
                                return;
                              }
                              e.preventDefault();
                              navigate(item.url);
                            }}
                          >
                            <span className="relative flex items-center justify-center shrink-0">
                              <item.icon className="size-4 shrink-0" />
                              {badgeCount > 0 && (
                                <span
                                  className="hidden group-data-[collapsible=icon]:flex absolute -right-1.5 -top-1.5 min-w-3.5 h-3.5 items-center justify-center rounded-full bg-destructive px-0.5 text-[9px] font-bold text-white ring-1 ring-sidebar"
                                  aria-hidden="true"
                                >
                                  {badgeCount > 9 ? '9+' : badgeCount}
                                </span>
                              )}
                            </span>
                            <span className="truncate">{label}</span>
                            {badgeCount > 0 && (
                              <span className="ml-auto rounded-full bg-destructive px-1.5 py-0.5 text-[10px] font-bold text-white tabular-nums group-data-[collapsible=icon]:hidden">
                                {badgeCount > 99 ? '99+' : badgeCount}
                              </span>
                            )}
                          </a>
                        </SidebarMenuButton>
                      </SidebarMenuItem>
                    );
                  })}
                </SidebarMenu>
              </SidebarGroupContent>
            </SidebarGroup>
          );
        })}
      </SidebarContent>
      <SidebarFooter className="border-t border-sidebar-border/60 p-2">
        <ProfileDropdown />
      </SidebarFooter>
      <SidebarRail />
    </Sidebar>
  );
}
