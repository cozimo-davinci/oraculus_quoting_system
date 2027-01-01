import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  ArrowRight,
  Crown,
  Layers,
  LifeBuoy,
  Loader2,
  Mail,
  Shield,
  User as UserIcon,
} from 'lucide-react';
import { toast } from 'sonner';
import type { UserRole } from '@sliding-doors/shared';
import API from '@/services/api';
import { useAuth } from '@/context/AuthContext';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { getUserInitials } from '../settingsNav';

const SERIES_LABELS: Record<string, string> = {
  Capri: 'Capri 3.0',
  Amalfi: 'Amalfi 1.0',
};

export function RoleBadge({ role }: { role: UserRole }) {
  if (role === 'sysadmin') {
    return (
      <Badge className="gap-1 bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/30 hover:bg-amber-500/20 shrink-0">
        <Crown className="h-3 w-3" /> SysAdmin
      </Badge>
    );
  }
  if (role === 'admin') {
    return (
      <Badge variant="default" className="gap-1 shrink-0">
        <Shield className="h-3 w-3" /> Admin
      </Badge>
    );
  }
  return (
    <Badge variant="secondary" className="gap-1 shrink-0">
      <UserIcon className="h-3 w-3" /> Sales Rep
    </Badge>
  );
}

export function AccountSettings() {
  const { user, refreshUser } = useAuth();
  const navigate = useNavigate();

  // Derived overlay avoids synchronous setState inside useEffect when user.fullName refreshes
  const [editedName, setEditedName] = useState<string | null>(null);
  const [isSavingName, setIsSavingName] = useState(false);

  if (!user) return null;

  const persistedName = user.fullName || '';
  const fullNameInput = editedName ?? persistedName;
  const nameChanged = fullNameInput.trim() !== persistedName.trim();
  const isSysAdmin = user.role === 'sysadmin';
  const initials = getUserInitials(user.fullName, user.email);

  const handleSaveFullName = async (e?: FormEvent) => {
    e?.preventDefault();
    if (isSavingName || !nameChanged) return;
    setIsSavingName(true);
    try {
      await API.patch('/auth/me', { fullName: fullNameInput.trim() || null });
      await refreshUser();
      setEditedName(null);
      toast.success('Full name updated.');
    } catch (err: unknown) {
      const msg = (err as { response?: { data?: { error?: string } } })?.response?.data?.error;
      toast.error(msg || 'Failed to update full name.');
    } finally {
      setIsSavingName(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="rounded-2xl border border-border bg-card p-5 sm:p-6 shadow-xs space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 min-w-0">
          <div className="flex items-start sm:items-center gap-3.5 min-w-0 flex-1">
            <div className="flex h-12 w-12 sm:h-14 sm:w-14 shrink-0 items-center justify-center rounded-xl sm:rounded-2xl bg-primary text-base sm:text-lg font-bold text-primary-foreground shadow-sm">
              {initials}
            </div>
            <div className="min-w-0 flex-1 space-y-1">
              <div className="flex flex-wrap items-center gap-2 min-w-0">
                <h2 className="text-base sm:text-xl font-bold tracking-tight text-foreground break-all sm:truncate max-w-full">
                  {user.fullName || user.email}
                </h2>
                <RoleBadge role={user.role} />
              </div>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                {user.fullName && (
                  <span className="inline-flex items-center gap-1 break-all">
                    <Mail className="h-3.5 w-3.5 shrink-0" /> {user.email}
                  </span>
                )}
                <span className="inline-flex items-center gap-1">
                  Account ID: <code className="font-mono">{user.id.slice(0, 8)}...</code>
                </span>
              </div>
            </div>
          </div>

          <div className="flex flex-col items-start sm:items-end gap-1.5 shrink-0 pt-2 sm:pt-0 border-t sm:border-t-0 border-border/60">
            <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
              <Layers className="h-3.5 w-3.5 text-primary" /> Assigned Product Series
            </span>
            <div className="flex flex-wrap gap-1.5">
              {user.allowedSeries.map((series) => (
                <Badge
                  key={series}
                  variant="outline"
                  className="border-primary/30 bg-primary/10 text-primary font-semibold"
                >
                  {SERIES_LABELS[series] ?? series}
                </Badge>
              ))}
            </div>
          </div>
        </div>

        <form
          onSubmit={(e) => void handleSaveFullName(e)}
          className="pt-4 border-t border-border/70 flex flex-col sm:flex-row sm:items-end gap-2.5"
        >
          <div className="space-y-1.5 flex-1 max-w-sm">
            <label
              htmlFor="profile-full-name"
              className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground"
            >
              Full Name (Shown on PDFs, Quotes &amp; Chat)
            </label>
            <Input
              id="profile-full-name"
              value={fullNameInput}
              onChange={(e) => setEditedName(e.target.value)}
              maxLength={120}
              placeholder="e.g. Jane Doe"
              className="h-9 bg-background text-sm"
            />
          </div>
          <Button
            type="submit"
            size="sm"
            disabled={isSavingName || !nameChanged}
            className="h-9 px-4 w-fit font-semibold"
          >
            {isSavingName ? <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" /> : null}
            Save Name
          </Button>
        </form>
        {!user.fullName && (
          <p className="text-xs text-amber-700 dark:text-amber-300">
            Add your full name to enable &ldquo;Include sales rep name&rdquo; on exported PDFs and display your
            name in Support Chat.
          </p>
        )}
      </div>

      <div className="rounded-2xl border border-border bg-card p-5 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">
            <LifeBuoy className="h-5 w-5" />
          </div>
          <div className="space-y-0.5">
            <h3 className="text-sm font-bold text-foreground">
              {isSysAdmin ? 'Team Support Inbox' : 'Need Help or Product Access?'}
            </h3>
            <p className="text-xs text-muted-foreground">
              {isSysAdmin
                ? 'View and reply to support threads from sales reps and admins.'
                : 'Message SysAdmin directly about pricing, bugs, or additional series access.'}
            </p>
          </div>
        </div>
        <Button variant="outline" size="sm" onClick={() => navigate('/support')} className="shrink-0 w-fit">
          {isSysAdmin ? 'Go to Support Inbox' : 'Go to Support Chat'}
          <ArrowRight className="h-3.5 w-3.5 ml-1" />
        </Button>
      </div>
    </div>
  );
}
