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
} from '@/components/ui/sidebar';
import { LayoutDashboard, Users, Bot, Database } from 'lucide-react';
import { useNavigate, useLocation } from 'react-router-dom';
import { hasRoleAtLeast, type UserRole } from '@sliding-doors/shared';
import { useAuth } from '@/context/AuthContext';
import { WORKSPACE_BRAND } from '@/constants/brand';
import { OraculusLogoMark } from '@/components/OraculusLogoMark';
import { ProfileDropdown } from '@/components/ui/viora/profile-dropdown';

const items: Array<{
  title: string;
  url: string;
  icon: typeof LayoutDashboard;
  minRole?: UserRole;
}> = [
  {
    title: 'Dashboard',
    url: '/dashboard',
    icon: LayoutDashboard,
  },
  {
    title: 'Dalibor',
    url: '/assistant',
    icon: Bot,
  },
  {
    title: 'All Users',
    url: '/all-users',
    icon: Users,
    minRole: 'admin',
  },
  {
    title: 'Product Vault',
    url: '/admin/vault',
    icon: Database,
    minRole: 'sysadmin',
  },
];

export function AppSidebar({ ...props }: React.ComponentProps<typeof Sidebar>) {
  const navigate = useNavigate();
  const location = useLocation();
  const { user } = useAuth();

  const filteredItems = items.filter((item) => {
    if (!item.minRole) return true;
    return hasRoleAtLeast(user?.role, item.minRole);
  });

  const roleBadgeLabel =
    user?.role === 'sysadmin' ? 'SysAdmin' : hasRoleAtLeast(user?.role, 'admin') ? 'Admin' : 'Sales Rep';

  return (
    <Sidebar collapsible="icon" {...props} className="border-r border-sidebar-border bg-sidebar text-sidebar-foreground">
      <SidebarHeader>
        <button
          type="button"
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
        <SidebarGroup>
          <SidebarGroupLabel className="text-muted-foreground">Workspace</SidebarGroupLabel>
          <SidebarGroupContent>
            <SidebarMenu>
              {filteredItems.map((item) => {
                const active =
                  location.pathname === item.url ||
                  (item.url === '/assistant' && location.pathname.startsWith('/assistant/'));
                return (
                  <SidebarMenuItem key={item.title}>
                    <SidebarMenuButton
                      asChild
                      isActive={active}
                      tooltip={item.title}
                      className="text-sidebar-foreground hover:bg-sidebar-accent data-[active=true]:bg-sidebar-primary data-[active=true]:text-sidebar-primary-foreground font-medium"
                    >
                      <a
                        href={item.url}
                        onClick={(e) => {
                          e.preventDefault();
                          navigate(item.url);
                        }}
                      >
                        <item.icon className="shrink-0" />
                        <span>{item.title}</span>
                      </a>
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                );
              })}
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>
      </SidebarContent>
      <SidebarFooter className="border-t border-sidebar-border/60 p-2">
        <ProfileDropdown />
      </SidebarFooter>
      <SidebarRail />
    </Sidebar>
  );
}
