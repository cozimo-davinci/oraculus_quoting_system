import { Navigate, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useTheme } from 'next-themes';
import { ArrowUpRight, ChevronLeft, ChevronRight } from 'lucide-react';
import { hasRoleAtLeast } from '@sliding-doors/shared';
import { useAuth } from '@/context/AuthContext';
import { useIsMobile } from '@/hooks/use-mobile';
import { getDefaultPreferredLanguage, getLanguageLabel } from '@/constants/languages';
import { cn } from '@/lib/utils';
import {
  SETTINGS_GROUPS,
  SETTINGS_NAV_ITEMS,
  getUserInitials,
  isProfileSectionId,
  type ProfileSectionId,
} from './settingsNav';
import { AccountSettings, RoleBadge } from './modules/AccountSettings';
import { AppearanceSettings } from './modules/AppearanceSettings';
import { LanguageSettings } from './modules/LanguageSettings';
import { NotificationSettings } from './modules/NotificationSettings';

function renderSectionModule(section: ProfileSectionId) {
  switch (section) {
    case 'appearance':
      return <AppearanceSettings />;
    case 'language':
      return <LanguageSettings />;
    case 'notifications':
      return <NotificationSettings />;
    case 'account':
    default:
      return <AccountSettings />;
  }
}

export default function Profile() {
  const { user } = useAuth();
  const { theme } = useTheme();
  const navigate = useNavigate();
  const isMobile = useIsMobile();
  const { section: rawSection } = useParams<{ section?: string }>();
  const [searchParams] = useSearchParams();

  // Preserve backward compatibility with legacy ?tab= links
  const legacyTab = searchParams.get('tab');
  if (legacyTab === 'support') {
    return <Navigate to="/support" replace />;
  }
  if (legacyTab === 'language' || legacyTab === 'appearance' || legacyTab === 'account' || legacyTab === 'notifications') {
    return <Navigate to={`/profile/${legacyTab}`} replace />;
  }

  // Normalize unknown /profile/:section paths cleanly
  if (rawSection && !isProfileSectionId(rawSection)) {
    return <Navigate to={isMobile ? '/profile' : '/profile/account'} replace />;
  }

  if (!user) return null;

  const isSysAdmin = user.role === 'sysadmin';
  const visibleItems = SETTINGS_NAV_ITEMS.filter(
    (item) => !item.minRole || hasRoleAtLeast(user.role, item.minRole)
  );

  const activeSection: ProfileSectionId = isProfileSectionId(rawSection) ? rawSection : 'account';
  const activeItem = visibleItems.find((item) => item.id === activeSection) ?? visibleItems[0];

  const preferredLangLabel = getLanguageLabel(getDefaultPreferredLanguage(user.preferredLanguage));
  const themeLabel = theme === 'dark' ? 'Dark' : theme === 'light' ? 'Light' : 'System';

  const getMobileRowPreview = (id: string): string | null => {
    if (id === 'account') return user.fullName?.trim() || 'Add name';
    if (id === 'appearance') return themeLabel;
    if (id === 'language') return preferredLangLabel;
    if (id === 'notifications') return 'Rules & email';
    return null;
  };

  // Mobile (< 768px): Native iOS-style Master -> Detail navigation
  if (isMobile) {
    // Master Menu View (/profile)
    if (!rawSection) {
      const initials = getUserInitials(user.fullName, user.email);
      return (
        <div className="w-full max-w-2xl mx-auto min-w-0 space-y-5 pb-10">
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-foreground">Profile &amp; Settings</h1>
            <p className="text-sm text-muted-foreground mt-0.5">
              Manage your account identity, appearance, language, and notification preferences.
            </p>
          </div>

          {/* Compact Identity Summary Header Card */}
          <button
            type="button"
            onClick={() => navigate('/profile/account')}
            className="w-full flex items-center gap-3.5 rounded-2xl border border-border bg-card p-4 text-left shadow-xs active:scale-[0.99] transition-transform cursor-pointer"
          >
            <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-primary text-base font-bold text-primary-foreground shadow-sm">
              {initials}
            </div>
            <div className="min-w-0 flex-1 space-y-1">
              <div className="flex items-center gap-2 min-w-0">
                <span className="text-base font-bold text-foreground truncate">
                  {user.fullName || user.email}
                </span>
                <RoleBadge role={user.role} />
              </div>
              {user.fullName && (
                <p className="text-xs text-muted-foreground truncate">{user.email}</p>
              )}
            </div>
            <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground/70" aria-hidden="true" />
          </button>

          {/* Grouped Vertical Settings Menu */}
          <div className="space-y-4">
            {SETTINGS_GROUPS.map((group) => {
              const groupItems = visibleItems.filter((item) => item.group === group.id);
              if (groupItems.length === 0) return null;
              return (
                <section key={group.id} aria-label={group.label} className="space-y-1.5">
                  <h2 className="px-2 text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                    {group.label}
                  </h2>
                  <div className="overflow-hidden rounded-2xl border border-border bg-card divide-y divide-border/80 shadow-xs">
                    {groupItems.map((item) => {
                      const Icon = item.icon;
                      const label = isSysAdmin && item.sysAdminLabel ? item.sysAdminLabel : item.label;
                      const preview = getMobileRowPreview(item.id);
                      return (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => navigate(item.path)}
                          className="flex w-full items-center gap-3 px-4 py-3.5 text-left transition-colors active:bg-accent/70 cursor-pointer"
                        >
                          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">
                            <Icon className="h-4 w-4" aria-hidden="true" />
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="block text-sm font-semibold text-foreground truncate">
                              {label}
                            </span>
                            <span className="block text-[11px] text-muted-foreground truncate">
                              {item.description}
                            </span>
                          </span>
                          {preview && (
                            <span className="text-xs font-medium text-muted-foreground truncate max-w-[110px]">
                              {preview}
                            </span>
                          )}
                          {item.external ? (
                            <ArrowUpRight className="h-4 w-4 shrink-0 text-muted-foreground/70" aria-hidden="true" />
                          ) : (
                            <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground/70" aria-hidden="true" />
                          )}
                        </button>
                      );
                    })}
                  </div>
                </section>
              );
            })}
          </div>
        </div>
      );
    }

    // Mobile Detail View (/profile/:section)
    const activeLabel =
      isSysAdmin && activeItem?.sysAdminLabel ? activeItem.sysAdminLabel : activeItem?.label;

    return (
      <div className="w-full max-w-2xl mx-auto min-w-0 space-y-4 pb-10">
        <div className="space-y-2">
          <button
            type="button"
            onClick={() => navigate('/profile')}
            className="inline-flex items-center gap-1 -ml-1.5 rounded-lg px-2 py-1.5 text-xs font-semibold text-primary hover:bg-primary/10 active:bg-primary/15 transition-colors cursor-pointer"
          >
            <ChevronLeft className="h-4 w-4" />
            <span>Profile &amp; Settings</span>
          </button>
          <div>
            <h1 className="text-xl font-bold tracking-tight text-foreground">{activeLabel}</h1>
            {activeItem?.description && (
              <p className="text-xs text-muted-foreground mt-0.5">{activeItem.description}</p>
            )}
          </div>
        </div>

        {renderSectionModule(activeSection)}
      </div>
    );
  }

  // Desktop (>= 768px): Option A — Lightweight in-page Settings sidebar + spacious module pane
  return (
    <div className="w-full max-w-5xl mx-auto min-w-0 space-y-6 pb-10">
      <div className="border-b border-border/80 pb-4">
        <h1 className="text-2xl font-bold tracking-tight text-foreground">Profile &amp; Settings</h1>
        <p className="text-sm text-muted-foreground mt-0.5">
          Manage your account identity, appearance, language, and notification preferences.
        </p>
      </div>

      <div className="flex items-start gap-8 min-w-0">
        {/* Lightweight sticky settings sidebar menu */}
        <aside aria-label="Settings navigation" className="w-56 shrink-0 sticky top-20 space-y-5">
          {SETTINGS_GROUPS.map((group) => {
            const groupItems = visibleItems.filter((item) => item.group === group.id);
            if (groupItems.length === 0) return null;
            return (
              <div key={group.id} className="space-y-1">
                <div className="px-3 text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                  {group.label}
                </div>
                <nav className="space-y-0.5">
                  {groupItems.map((item) => {
                    const Icon = item.icon;
                    const label = isSysAdmin && item.sysAdminLabel ? item.sysAdminLabel : item.label;
                    const isActive = !item.external && activeSection === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        aria-current={isActive ? 'page' : undefined}
                        onClick={() => navigate(item.path)}
                        className={cn(
                          'flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-sm transition-colors cursor-pointer text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                          isActive
                            ? 'bg-primary/12 text-primary font-semibold'
                            : 'text-muted-foreground font-medium hover:bg-accent/60 hover:text-foreground'
                        )}
                      >
                        <Icon
                          className={cn(
                            'h-4 w-4 shrink-0',
                            isActive ? 'text-primary' : 'text-muted-foreground'
                          )}
                          aria-hidden="true"
                        />
                        <span className="truncate flex-1">{label}</span>
                        {item.external && (
                          <ArrowUpRight className="h-3.5 w-3.5 shrink-0 opacity-60" aria-hidden="true" />
                        )}
                      </button>
                    );
                  })}
                </nav>
              </div>
            );
          })}
        </aside>

        {/* Active Settings Module Content */}
        <section
          aria-label={isSysAdmin && activeItem?.sysAdminLabel ? activeItem.sysAdminLabel : activeItem?.label}
          className="flex-1 min-w-0 max-w-3xl space-y-4"
        >
          {renderSectionModule(activeSection)}
        </section>
      </div>
    </div>
  );
}
