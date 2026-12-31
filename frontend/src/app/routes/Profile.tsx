import { useEffect, useState, type FormEvent } from 'react';
import { Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import {
  ArrowRight,
  Crown,
  Globe,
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
import { SearchInput } from '@/components/ui/search-input';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import {
  SUPPORTED_LANGUAGES,
  getDefaultPreferredLanguage,
  getLanguageLabel,
  setPreferredLanguageCache,
} from '@/constants/languages';
import { cn } from '@/lib/utils';

type ProfileTab = 'account' | 'language';

const SERIES_LABELS: Record<string, string> = {
  Capri: 'Capri 3.0',
  Amalfi: 'Amalfi 1.0',
};

function RoleBadge({ role }: { role: UserRole }) {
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

export default function Profile() {
  const { user, refreshUser } = useAuth();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();

  const rawTab = searchParams.get('tab');
  const activeTab: ProfileTab = rawTab === 'language' ? 'language' : 'account';

  const [fullNameInput, setFullNameInput] = useState(user?.fullName || '');
  const [isSavingName, setIsSavingName] = useState(false);

  const [selectedLanguage, setSelectedLanguage] = useState<string>(() =>
    getDefaultPreferredLanguage(user?.preferredLanguage)
  );
  const [isSavingLang, setIsSavingLang] = useState(false);
  const [languageSearch, setLanguageSearch] = useState('');

  useEffect(() => {
    setFullNameInput(user?.fullName || '');
  }, [user?.fullName]);

  useEffect(() => {
    setSelectedLanguage(getDefaultPreferredLanguage(user?.preferredLanguage));
  }, [user?.preferredLanguage]);

  // Normalize invalid ?tab values back to ?tab=account cleanly
  useEffect(() => {
    if (rawTab && rawTab !== 'account' && rawTab !== 'language' && rawTab !== 'support') {
      setSearchParams({ tab: 'account' }, { replace: true });
    }
  }, [rawTab, setSearchParams]);

  // Redirect legacy /profile?tab=support links to dedicated /support route
  if (rawTab === 'support') {
    return <Navigate to="/support" replace />;
  }

  if (!user) return null;

  const isSysAdmin = user.role === 'sysadmin';

  const handleTabChange = (nextTab: string) => {
    const normalized: ProfileTab = nextTab === 'language' ? 'language' : 'account';
    setSearchParams({ tab: normalized }, { replace: true });
  };

  const handleSaveFullName = async (e?: FormEvent) => {
    e?.preventDefault();
    if (isSavingName || !nameChanged) return;
    setIsSavingName(true);
    try {
      await API.patch('/auth/me', { fullName: fullNameInput.trim() || null });
      await refreshUser();
      toast.success('Full name updated.');
    } catch (err: unknown) {
      const msg = (err as { response?: { data?: { error?: string } } })?.response?.data?.error;
      toast.error(msg || 'Failed to update full name.');
    } finally {
      setIsSavingName(false);
    }
  };

  const handleSelectLanguage = async (code: string) => {
    if (isSavingLang || code === selectedLanguage) return;
    const prev = selectedLanguage;
    setSelectedLanguage(code);
    setPreferredLanguageCache(code);
    setIsSavingLang(true);
    try {
      await API.patch('/auth/me', { preferredLanguage: code });
      await refreshUser();
      toast.success(`Preferred translation language set to ${getLanguageLabel(code)}.`);
    } catch (err: unknown) {
      setSelectedLanguage(prev);
      setPreferredLanguageCache(prev);
      const msg = (err as { response?: { data?: { error?: string } } })?.response?.data?.error;
      toast.error(msg || 'Failed to save preferred language.');
    } finally {
      setIsSavingLang(false);
    }
  };

  const displaySource = user.fullName || user.email.split('@')[0] || 'U';
  const initials =
    displaySource
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((p) => p[0]?.toUpperCase() || '')
      .join('')
      .slice(0, 2) || 'U';
  const nameChanged = fullNameInput.trim() !== (user.fullName || '').trim();

  const normalizedLangQuery = languageSearch.trim().toLowerCase();
  const filteredLanguages = normalizedLangQuery
    ? SUPPORTED_LANGUAGES.filter(
        (lang) =>
          lang.name.toLowerCase().includes(normalizedLangQuery) ||
          lang.nativeName.toLowerCase().includes(normalizedLangQuery) ||
          lang.code.toLowerCase().includes(normalizedLangQuery)
      )
    : SUPPORTED_LANGUAGES;

  return (
    <div className="w-full max-w-4xl mx-auto min-w-0 space-y-5 pb-10">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-foreground">Profile &amp; Settings</h1>
        <p className="text-sm text-muted-foreground mt-0.5">
          Manage your account identity, product access, and language preferences.
        </p>
      </div>

      <Tabs value={activeTab} onValueChange={handleTabChange} className="w-full space-y-4">
        <TabsList className="w-full sm:w-auto bg-muted/60 p-1 rounded-xl">
          <TabsTrigger value="account" className="gap-1.5 px-4">
            <UserIcon className="h-3.5 w-3.5" />
            <span>Account</span>
          </TabsTrigger>
          <TabsTrigger value="language" className="gap-1.5 px-4">
            <Globe className="h-3.5 w-3.5" />
            <span>Language</span>
          </TabsTrigger>
        </TabsList>

        <TabsContent value="account" className="space-y-4">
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
                  onChange={(e) => setFullNameInput(e.target.value)}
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
        </TabsContent>

        <TabsContent value="language" className="space-y-4">
          <div className="rounded-2xl border border-border bg-card p-5 sm:p-6 shadow-xs space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-bold text-foreground">Preferred Language</h2>
                <p className="text-xs text-muted-foreground mt-0.5">
                  Saved to your profile and synced across devices for Support Chat text and audio translations.
                </p>
              </div>
              <Badge variant="outline" className="border-primary/30 bg-primary/10 text-primary font-semibold gap-1.5">
                {isSavingLang && <Loader2 className="h-3 w-3 animate-spin" />}
                Current: {getLanguageLabel(selectedLanguage)}
              </Badge>
            </div>

            <SearchInput
              value={languageSearch}
              onChange={setLanguageSearch}
              placeholder="Filter 76 languages..."
              collapsedWidth={220}
              expandedWidth={320}
              resultBadge={normalizedLangQuery ? filteredLanguages.length : null}
            />

            {filteredLanguages.length === 0 ? (
              <div className="rounded-xl border border-dashed border-border p-8 text-center text-xs text-muted-foreground">
                No languages match &ldquo;{languageSearch}&rdquo;.
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 max-h-[420px] overflow-y-auto pr-1 custom-scrollbar">
                {filteredLanguages.map((lang) => {
                  const active = lang.code === selectedLanguage;
                  return (
                    <button
                      key={lang.code}
                      type="button"
                      disabled={isSavingLang}
                      aria-pressed={active}
                      onClick={() => void handleSelectLanguage(lang.code)}
                      className={cn(
                        'flex items-center justify-between rounded-xl border px-3 py-2.5 text-left transition-colors cursor-pointer disabled:opacity-60',
                        active
                          ? 'border-primary bg-primary/10 text-foreground'
                          : 'border-border bg-background hover:bg-accent/60 text-foreground'
                      )}
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-semibold truncate">{lang.name}</div>
                        <div className="text-[11px] text-muted-foreground truncate">{lang.nativeName}</div>
                      </div>
                      <span
                        className={cn(
                          'ml-2 rounded-md px-1.5 py-0.5 font-mono text-[10px] uppercase shrink-0',
                          active
                            ? 'bg-primary text-primary-foreground font-bold'
                            : 'bg-muted text-muted-foreground'
                        )}
                      >
                        {lang.code}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </TabsContent>
      </Tabs>
    </div>
  );
}
