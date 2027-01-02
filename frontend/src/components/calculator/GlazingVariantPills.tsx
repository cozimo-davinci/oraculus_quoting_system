import type { GlazingVariantGroup } from '@sliding-doors/shared';

interface GlazingVariantPillsProps {
  group: GlazingVariantGroup;
  selectedValue: string | null;
  disabled?: boolean;
  onSelect: (variantValue: string) => void;
}

export function GlazingVariantPills({
  group,
  selectedValue,
  disabled = false,
  onSelect,
}: GlazingVariantPillsProps) {
  if (group.axes) {
    const activeVariant = group.variants.find((v) => v.value === selectedValue) ?? null;
    const activeAxis1 = activeVariant?.axis1 ?? null;
    const activeAxis2 = activeVariant?.axis2 ?? null;
    const defaultAxis1 = group.axes.axis1Options[0];
    const defaultAxis2 = group.axes.axis2Options[0];

    const selectAxes = (nextAxis1: string, nextAxis2: string) => {
      if (disabled) return;
      const matched = group.variants.find((v) => v.axis1 === nextAxis1 && v.axis2 === nextAxis2);
      if (matched) onSelect(matched.value);
    };

    return (
      <div
        className="mt-2.5 pt-2.5 border-t border-primary/20 space-y-2"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground mr-1 min-w-[62px]">
            {group.axes.axis1Label}
          </span>
          {group.axes.axis1Options.map((opt1) => {
            const isActive = activeAxis1 === opt1;
            return (
              <button
                key={opt1}
                type="button"
                disabled={disabled}
                onClick={() => selectAxes(opt1, activeAxis2 ?? defaultAxis2)}
                className={`px-2.5 py-1 rounded-lg text-xs font-semibold border transition-all ${
                  disabled
                    ? 'opacity-50 cursor-not-allowed'
                    : isActive
                      ? 'cursor-pointer bg-primary text-primary-foreground border-primary shadow-2xs'
                      : 'cursor-pointer bg-background text-foreground border-border hover:border-primary/50 hover:bg-accent/60'
                }`}
              >
                {opt1}
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground mr-1 min-w-[62px]">
            {group.axes.axis2Label}
          </span>
          {group.axes.axis2Options.map((opt2) => {
            const isActive = activeAxis2 === opt2;
            return (
              <button
                key={opt2}
                type="button"
                disabled={disabled}
                onClick={() => selectAxes(activeAxis1 ?? defaultAxis1, opt2)}
                className={`px-2.5 py-1 rounded-lg text-xs font-semibold border transition-all ${
                  disabled
                    ? 'opacity-50 cursor-not-allowed'
                    : isActive
                      ? 'cursor-pointer bg-primary text-primary-foreground border-primary shadow-2xs'
                      : 'cursor-pointer bg-background text-foreground border-border hover:border-primary/50 hover:bg-accent/60'
                }`}
              >
                {opt2}
              </button>
            );
          })}
        </div>
      </div>
    );
  }

  return (
    <div
      className="mt-2.5 pt-2.5 border-t border-primary/20 space-y-1.5"
      onClick={(e) => e.stopPropagation()}
    >
      <span className="block text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
        Select Combination
      </span>
      <div className="flex flex-wrap gap-1.5">
        {group.variants.map((variant) => {
          const isActive = selectedValue === variant.value;
          return (
            <button
              key={variant.value}
              type="button"
              disabled={disabled}
              onClick={() => !disabled && onSelect(variant.value)}
              className={`px-2.5 py-1 rounded-lg text-xs font-semibold border transition-all text-left ${
                disabled
                  ? 'opacity-50 cursor-not-allowed'
                  : isActive
                    ? 'cursor-pointer bg-primary text-primary-foreground border-primary shadow-2xs'
                    : 'cursor-pointer bg-background text-foreground border-border hover:border-primary/50 hover:bg-accent/60'
              }`}
            >
              {variant.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}
