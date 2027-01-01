import { useId } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Bell, Check, Loader2, Mail, RefreshCw } from 'lucide-react';
import { toast } from 'sonner';
import type { NotificationPreferencesDTO } from '@sliding-doors/shared';
import API from '@/services/api';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

interface PrefToggleRowProps {
  label: string;
  description: string;
  checked: boolean;
  disabled?: boolean;
  onToggle: () => void;
}

function PrefToggleRow({ label, description, checked, disabled, onToggle }: PrefToggleRowProps) {
  const labelId = useId();
  const descId = useId();
  return (
    <div className="flex items-center justify-between gap-4 py-3">
      <div className="min-w-0">
        <div id={labelId} className="text-sm font-medium text-foreground">
          {label}
        </div>
        <div id={descId} className="text-xs text-muted-foreground mt-0.5">
          {description}
        </div>
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-labelledby={labelId}
        aria-describedby={descId}
        disabled={disabled}
        onClick={onToggle}
        className={cn(
          'relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border transition-colors cursor-pointer disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
          checked
            ? 'border-primary bg-primary text-primary-foreground'
            : 'border-border bg-muted text-muted-foreground'
        )}
      >
        <span
          className={cn(
            'inline-flex h-4.5 w-4.5 items-center justify-center rounded-full bg-background shadow-xs transition-transform',
            checked ? 'translate-x-5' : 'translate-x-0.5'
          )}
        >
          {checked && <Check className="h-2.5 w-2.5 text-primary" />}
        </span>
      </button>
    </div>
  );
}

export function NotificationSettings() {
  const queryClient = useQueryClient();

  const { data, isLoading, isError, refetch } = useQuery<{
    preferences: NotificationPreferencesDTO;
    emailProviderActive: boolean;
  }>({
    queryKey: ['inbox', 'preferences'],
    queryFn: async () => {
      const { data: res } = await API.get('/inbox/preferences');
      return res;
    },
  });

  const mutation = useMutation({
    mutationFn: async (patch: Partial<NotificationPreferencesDTO>) => {
      const { data: res } = await API.put('/inbox/preferences', patch);
      return res as { preferences: NotificationPreferencesDTO; emailProviderActive: boolean };
    },
    onSuccess: (next) => {
      queryClient.setQueryData(['inbox', 'preferences'], next);
      toast.success('Notification preferences saved');
    },
    onError: () => {
      toast.error('Failed to update notification preferences');
    },
  });

  if (isLoading) {
    return (
      <div className="flex items-center justify-center py-12 text-sm text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin mr-2" />
        Loading notification preferences...
      </div>
    );
  }

  if (isError || !data) {
    return (
      <div className="rounded-2xl border border-destructive/30 bg-card p-8 text-center space-y-3">
        <p className="text-sm font-semibold text-destructive">
          Could not load your notification preferences.
        </p>
        <Button size="sm" variant="outline" onClick={() => void refetch()}>
          <RefreshCw className="h-3.5 w-3.5 mr-1.5" /> Retry
        </Button>
      </div>
    );
  }

  const prefs = data.preferences;
  const toggle = (key: keyof NotificationPreferencesDTO) => {
    mutation.mutate({ [key]: !prefs[key] });
  };

  return (
    <div className="space-y-5">
      {/* In-App Notifications Card */}
      <div className="rounded-2xl border border-border bg-card p-5 shadow-xs">
        <div className="flex items-center gap-2.5 mb-2">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-primary/10 text-primary">
            <Bell className="h-4 w-4" />
          </div>
          <div>
            <h2 className="text-base font-bold text-foreground">In-App Inbox Alerts</h2>
            <p className="text-xs text-muted-foreground">
              Choose which events appear in your Personal Inbox and top-bar notification bell.
            </p>
          </div>
        </div>

        <div className="divide-y divide-border/70 mt-3">
          <PrefToggleRow
            label="@Mentions & Group Invites"
            description="When a teammate tags you in Team Chat or adds you to a group."
            checked={prefs.inAppMentions}
            disabled={mutation.isPending}
            onToggle={() => toggle('inAppMentions')}
          />
          <PrefToggleRow
            label="Direct Messages & Support Replies"
            description="Record direct messages and support replies in your Personal Inbox feed."
            checked={prefs.inAppDms}
            disabled={mutation.isPending}
            onToggle={() => toggle('inAppDms')}
          />
          <PrefToggleRow
            label="Quote Assignments, Edits, Shares & PDFs"
            description="When quotes you own or are assigned to are reassigned, updated, shared, or exported."
            checked={prefs.inAppQuoteEvents}
            disabled={mutation.isPending}
            onToggle={() => toggle('inAppQuoteEvents')}
          />
          <PrefToggleRow
            label="Account & Access Changes"
            description="When an Admin or SysAdmin updates your role or assigned product series."
            checked={prefs.inAppAccountEvents}
            disabled={mutation.isPending}
            onToggle={() => toggle('inAppAccountEvents')}
          />
          <PrefToggleRow
            label="Global Updates & Announcements"
            description="Catalog revisions, pricing updates, and product documentation notices."
            checked={prefs.inAppGlobalUpdates}
            disabled={mutation.isPending}
            onToggle={() => toggle('inAppGlobalUpdates')}
          />
        </div>
      </div>

      {/* Offline Email Digest Card */}
      <div className="rounded-2xl border border-border bg-card p-5 shadow-xs">
        <div className="flex items-start justify-between gap-3 mb-2">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-primary/10 text-primary">
              <Mail className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-base font-bold text-foreground">Offline Email Alerts</h2>
              <p className="text-xs text-muted-foreground">
                Sends at most one batched email digest after you have been inactive for 30 minutes.
              </p>
            </div>
          </div>
          <span
            className={cn(
              'shrink-0 rounded-full px-2.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide',
              data.emailProviderActive
                ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                : 'bg-amber-500/15 text-amber-800 dark:text-amber-300'
            )}
          >
            {data.emailProviderActive ? 'Email Active' : 'Email Delivery Pending Setup'}
          </span>
        </div>

        {!data.emailProviderActive && (
          <div className="mt-2 rounded-xl border border-border bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
            Your email rules below are saved now, and outbound email delivery will automatically begin once an email provider is connected for this workspace.
          </div>
        )}

        <div className="divide-y divide-border/70 mt-3">
          <PrefToggleRow
            label="Enable Offline Email Digests"
            description="Master switch for all email alerts when you are away from Oraculus for 30+ minutes."
            checked={prefs.emailEnabled}
            disabled={mutation.isPending}
            onToggle={() => toggle('emailEnabled')}
          />
          <PrefToggleRow
            label="Email on @Mentions"
            description="Include unread @mentions and group invites in offline digests."
            checked={prefs.emailMentions}
            disabled={mutation.isPending || !prefs.emailEnabled}
            onToggle={() => toggle('emailMentions')}
          />
          <PrefToggleRow
            label="Email on Direct Messages & Support"
            description="Include unread DMs and support replies in offline digests."
            checked={prefs.emailDms}
            disabled={mutation.isPending || !prefs.emailEnabled}
            onToggle={() => toggle('emailDms')}
          />
          <PrefToggleRow
            label="Email on Quote Activity"
            description="Include quote assignments, read-only shares, edits, and PDF exports."
            checked={prefs.emailQuoteEvents}
            disabled={mutation.isPending || !prefs.emailEnabled}
            onToggle={() => toggle('emailQuoteEvents')}
          />
          <PrefToggleRow
            label="Email on Account Changes"
            description="Include role and product-series permission updates."
            checked={prefs.emailAccountEvents}
            disabled={mutation.isPending || !prefs.emailEnabled}
            onToggle={() => toggle('emailAccountEvents')}
          />
        </div>
      </div>
    </div>
  );
}
