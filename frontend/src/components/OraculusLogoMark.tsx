import { cn } from '@/lib/utils';

interface OraculusLogoMarkProps {
  className?: string;
}

export function OraculusLogoMark({ className }: OraculusLogoMarkProps) {
  return (
    <div
      className={cn(
        'w-8 h-8 rounded-lg bg-primary text-primary-foreground flex items-center justify-center shrink-0 shadow-xs',
        className
      )}
      aria-hidden="true"
    >
      <svg viewBox="0 0 32 32" fill="none" className="w-[72%] h-[72%]">
        <circle cx="16" cy="16" r="9.5" stroke="currentColor" strokeWidth="2.6" />
        <path d="M16 10.75L21.25 16L16 21.25L10.75 16L16 10.75Z" fill="currentColor" />
      </svg>
    </div>
  );
}
