import { useState } from 'react';
import { Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import API from '@/services/api';
import { useAuth } from '@/context/AuthContext';
import { Badge } from '@/components/ui/badge';
import { SearchInput } from '@/components/ui/search-input';
import {
  SUPPORTED_LANGUAGES,
  getDefaultPreferredLanguage,
  getLanguageLabel,
  setPreferredLanguageCache,
} from '@/constants/languages';
import { cn } from '@/lib/utils';

export function LanguageSettings() {
  const { user, refreshUser } = useAuth();
  const [optimisticLanguage, setOptimisticLanguage] = useState<string | null>(null);
  const [isSavingLang, setIsSavingLang] = useState(false);
  const [languageSearch, setLanguageSearch] = useState('');

  if (!user) return null;

  const selectedLanguage =
    optimisticLanguage ?? getDefaultPreferredLanguage(user.preferredLanguage);

  const handleSelectLanguage = async (code: string) => {
    if (isSavingLang || code === selectedLanguage) return;
    const prev = selectedLanguage;
    setOptimisticLanguage(code);
    setPreferredLanguageCache(code);
    setIsSavingLang(true);
    try {
      await API.patch('/auth/me', { preferredLanguage: code });
      await refreshUser();
      setOptimisticLanguage(null);
      toast.success(`Preferred translation language set to ${getLanguageLabel(code)}.`);
    } catch (err: unknown) {
      setOptimisticLanguage(null);
      setPreferredLanguageCache(prev);
      const msg = (err as { response?: { data?: { error?: string } } })?.response?.data?.error;
      toast.error(msg || 'Failed to save preferred language.');
    } finally {
      setIsSavingLang(false);
    }
  };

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
        fullWidthOnMobile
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
  );
}
