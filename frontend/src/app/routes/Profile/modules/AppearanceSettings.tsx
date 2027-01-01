import { useTheme } from 'next-themes';
import { Check, Monitor, Moon, Sun } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';

type ThemeOptionId = 'light' | 'dark' | 'system';

const THEME_OPTIONS: Array<{
  id: ThemeOptionId;
  label: string;
  description: string;
  icon: typeof Sun;
}> = [
  {
    id: 'light',
    label: 'Light',
    description: 'Warm neutral canvas tuned for daytime clarity.',
    icon: Sun,
  },
  {
    id: 'dark',
    label: 'Dark',
    description: 'Low-glare charcoal palette for extended sessions.',
    icon: Moon,
  },
  {
    id: 'system',
    label: 'System',
    description: 'Automatically follows your device appearance.',
    icon: Monitor,
  },
];

function ThemePreviewSwatch({ variant }: { variant: ThemeOptionId }) {
  if (variant === 'system') {
    return (
      <div
        aria-hidden="true"
        className="relative h-20 w-full overflow-hidden rounded-xl border border-border/80 flex"
      >
        {/* Left half: Light */}
        <div className="w-1/2 bg-[#FAF9F5] p-2 flex flex-col gap-1.5 border-r border-[#E5E2DC]">
          <div className="flex items-center gap-1">
            <span className="h-2 w-2 rounded-full bg-[#1F4E5A]" />
            <span className="h-1.5 w-8 rounded-full bg-[#1C1917]/25" />
          </div>
          <div className="flex-1 rounded-md bg-white border border-[#E5E2DC] p-1.5 space-y-1">
            <div className="h-1.5 w-10 rounded-full bg-[#1F4E5A]/70" />
            <div className="h-1.5 w-7 rounded-full bg-[#E5E2DC]" />
          </div>
        </div>
        {/* Right half: Dark */}
        <div className="w-1/2 bg-[#161614] p-2 flex flex-col gap-1.5">
          <div className="flex items-center gap-1">
            <span className="h-2 w-2 rounded-full bg-[#3A8496]" />
            <span className="h-1.5 w-8 rounded-full bg-white/25" />
          </div>
          <div className="flex-1 rounded-md bg-[#20201D] border border-white/10 p-1.5 space-y-1">
            <div className="h-1.5 w-10 rounded-full bg-[#3A8496]/80" />
            <div className="h-1.5 w-7 rounded-full bg-white/15" />
          </div>
        </div>
      </div>
    );
  }

  const isDark = variant === 'dark';
  return (
    <div
      aria-hidden="true"
      className={cn(
        'h-20 w-full overflow-hidden rounded-xl border p-2 flex gap-2',
        isDark ? 'bg-[#161614] border-white/10' : 'bg-[#FAF9F5] border-[#E5E2DC]'
      )}
    >
      {/* Mini sidebar */}
      <div
        className={cn(
          'w-7 rounded-lg p-1 flex flex-col gap-1.5 shrink-0',
          isDark ? 'bg-[#1D1D1A] border border-white/10' : 'bg-[#F2F0E9] border border-[#E5E2DC]'
        )}
      >
        <div className={cn('h-2.5 w-2.5 rounded-sm mx-auto', isDark ? 'bg-[#3A8496]' : 'bg-[#1F4E5A]')} />
        <div className={cn('h-1 w-4 rounded-full mx-auto', isDark ? 'bg-white/25' : 'bg-[#1C1917]/25')} />
        <div className={cn('h-1 w-4 rounded-full mx-auto', isDark ? 'bg-white/15' : 'bg-[#1C1917]/15')} />
      </div>
      {/* Mini content */}
      <div className="flex-1 flex flex-col gap-1.5 min-w-0">
        <div className="flex items-center justify-between">
          <div className={cn('h-2 w-14 rounded-full', isDark ? 'bg-white/30' : 'bg-[#1C1917]/30')} />
          <div className={cn('h-3 w-7 rounded-md', isDark ? 'bg-[#3A8496]' : 'bg-[#1F4E5A]')} />
        </div>
        <div
          className={cn(
            'flex-1 rounded-lg border p-1.5 space-y-1',
            isDark ? 'bg-[#20201D] border-white/10' : 'bg-white border-[#E5E2DC]'
          )}
        >
          <div className={cn('h-1.5 w-3/4 rounded-full', isDark ? 'bg-white/25' : 'bg-[#1C1917]/20')} />
          <div className={cn('h-1.5 w-1/2 rounded-full', isDark ? 'bg-white/15' : 'bg-[#1C1917]/10')} />
        </div>
      </div>
    </div>
  );
}

export function AppearanceSettings() {
  const { theme, resolvedTheme, setTheme } = useTheme();
  const activeTheme: ThemeOptionId =
    theme === 'light' || theme === 'dark' || theme === 'system' ? theme : 'system';

  const statusLabel =
    activeTheme === 'system'
      ? `System (${resolvedTheme === 'dark' ? 'Dark' : 'Light'})`
      : activeTheme === 'dark'
        ? 'Dark'
        : 'Light';

  return (
    <div className="rounded-2xl border border-border bg-card p-5 sm:p-6 shadow-xs space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-bold text-foreground">Theme Preference</h2>
          <p className="text-xs text-muted-foreground mt-0.5">
            Applies immediately across Dashboard, Calculator, Dalibor, and Support Chat.
          </p>
        </div>
        <Badge variant="outline" className="border-primary/30 bg-primary/10 text-primary font-semibold">
          Active: {statusLabel}
        </Badge>
      </div>

      <div
        role="radiogroup"
        aria-label="Theme mode"
        className="grid grid-cols-1 sm:grid-cols-3 gap-3"
      >
        {THEME_OPTIONS.map((opt) => {
          const Icon = opt.icon;
          const isSelected = activeTheme === opt.id;
          return (
            <button
              key={opt.id}
              type="button"
              role="radio"
              aria-checked={isSelected}
              onClick={() => setTheme(opt.id)}
              className={cn(
                'group flex flex-col gap-3 rounded-2xl border p-3.5 text-left transition-all cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                isSelected
                  ? 'border-primary bg-primary/5 ring-1 ring-primary/20 shadow-xs'
                  : 'border-border bg-background hover:bg-accent/50'
              )}
            >
              <ThemePreviewSwatch variant={opt.id} />

              <div className="space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-foreground">
                    <Icon
                      className={cn(
                        'h-3.5 w-3.5',
                        isSelected ? 'text-primary' : 'text-muted-foreground'
                      )}
                    />
                    {opt.label}
                  </span>
                  <span
                    className={cn(
                      'flex h-4 w-4 items-center justify-center rounded-full border transition-colors',
                      isSelected
                        ? 'border-primary bg-primary text-primary-foreground'
                        : 'border-border bg-card'
                    )}
                    aria-hidden="true"
                  >
                    {isSelected && <Check className="h-2.5 w-2.5 stroke-[3]" />}
                  </span>
                </div>
                <p className="text-[11px] leading-relaxed text-muted-foreground">{opt.description}</p>
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
}
