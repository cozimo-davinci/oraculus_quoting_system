import type { LucideIcon } from 'lucide-react';
import { Bell, Globe, LifeBuoy, Palette, User as UserIcon } from 'lucide-react';
import type { UserRole } from '@sliding-doors/shared';

export type ProfileSectionId = 'account' | 'appearance' | 'language' | 'notifications';

export type SettingsGroupId = 'general' | 'preferences' | 'help';

export interface SettingsNavItem {
  id: ProfileSectionId | 'support';
  group: SettingsGroupId;
  label: string;
  sysAdminLabel?: string;
  description: string;
  path: string;
  icon: LucideIcon;
  /** External workspace routes (e.g. /support) leave the Profile settings shell. */
  external?: boolean;
  minRole?: UserRole;
}

export const SETTINGS_GROUPS: Array<{ id: SettingsGroupId; label: string }> = [
  { id: 'general', label: 'General' },
  { id: 'preferences', label: 'Preferences' },
  { id: 'help', label: 'Help' },
];

/**
 * Declarative registry for Profile & Settings modules.
 *
 * Scalability Note (Option A -> Option B):
 * Currently rendered inside ProfileLayout as an in-page vertical settings sidebar (Option A)
 * on desktop and an iOS-style Master -> Detail drill-down on mobile.
 * Once Oraculus grows beyond ~6-7 settings sections (e.g. Security & Sessions, Quote/PDF Defaults,
 * Notifications, Billing/Org), this exact registry and route structure can switch to Option B
 * (dedicated full-screen Settings Mode replacing AppSidebar with a "Back to Workspace" header)
 * by swapping only the layout shell—zero module rewrites required.
 * See docs/architecture/profile-settings.md for full details.
 */
export const SETTINGS_NAV_ITEMS: SettingsNavItem[] = [
  {
    id: 'account',
    group: 'general',
    label: 'Account',
    description: 'Profile identity, role, and assigned product series',
    path: '/profile/account',
    icon: UserIcon,
  },
  {
    id: 'appearance',
    group: 'preferences',
    label: 'Appearance',
    description: 'Choose light, dark, or system theme',
    path: '/profile/appearance',
    icon: Palette,
  },
  {
    id: 'language',
    group: 'preferences',
    label: 'Language',
    description: 'Preferred language for Team Chat and Support translations',
    path: '/profile/language',
    icon: Globe,
  },
  {
    id: 'notifications',
    group: 'preferences',
    label: 'Notifications',
    description: 'In-app Inbox rules and 30-minute offline email alerts',
    path: '/profile/notifications',
    icon: Bell,
  },
  {
    id: 'support',
    group: 'help',
    label: 'Support Chat',
    sysAdminLabel: 'Support Queue',
    description: 'Message SysAdmin or manage team support threads',
    path: '/support',
    icon: LifeBuoy,
    external: true,
  },
];

export const VALID_PROFILE_SECTIONS = new Set<ProfileSectionId>([
  'account',
  'appearance',
  'language',
  'notifications',
]);

export function isProfileSectionId(value: string | undefined | null): value is ProfileSectionId {
  return Boolean(value && VALID_PROFILE_SECTIONS.has(value as ProfileSectionId));
}

export function getUserInitials(fullName?: string | null, email?: string): string {
  const source = fullName?.trim() || email?.split('@')[0] || 'U';
  return (
    source
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((p) => p[0]?.toUpperCase() || '')
      .join('')
      .slice(0, 2) || 'U'
  );
}
