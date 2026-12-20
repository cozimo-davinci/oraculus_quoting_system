import { motion } from 'motion/react';
import { cn } from '@/lib/utils';

interface FluidOrbProps {
  state?: 'idle' | 'listening' | 'thinking';
  size?: 'sm' | 'md' | 'lg';
  className?: string;
}

/**
 * VioraUI / Claude Duet inspired Fluid Orb ambient assistant emblem.
 */
export function FluidOrb({ state = 'idle', size = 'md', className }: FluidOrbProps) {
  const dims = size === 'sm' ? 'w-8 h-8' : size === 'lg' ? 'w-14 h-14' : 'w-11 h-11';
  const dotDims = size === 'sm' ? 'w-3.5 h-3.5' : size === 'lg' ? 'w-6 h-6' : 'w-5 h-5';

  return (
    <div
      className={cn(
        'relative rounded-full bg-card border border-border shadow-sm flex items-center justify-center overflow-hidden shrink-0',
        dims,
        className
      )}
      aria-label={`Dalibor ${state}`}
    >
      <motion.div
        animate={
          state === 'thinking'
            ? { scale: [1, 1.18, 0.94, 1], rotate: [0, 120, 240, 360] }
            : state === 'listening'
              ? { scale: [1, 1.28, 1], opacity: [0.85, 1, 0.85] }
              : { scale: [1, 1.05, 1] }
        }
        transition={{
          duration: state === 'listening' ? 1.1 : state === 'thinking' ? 2.2 : 4,
          repeat: Infinity,
          ease: 'easeInOut',
        }}
        className={cn(
          'rounded-full blur-[0.5px]',
          dotDims,
          state === 'listening'
            ? 'bg-gradient-to-tr from-rose-500 to-amber-400'
            : 'bg-gradient-to-tr from-[#EA580C] via-[#F97316] to-[#FDBA74]'
        )}
      />
      <svg
        viewBox="0 0 36 36"
        className="absolute inset-0 w-full h-full pointer-events-none"
        fill="none"
      >
        <path
          d="M 8 20 Q 14 14, 18 18 T 28 16"
          stroke="currentColor"
          strokeWidth="1.6"
          strokeLinecap="round"
          className="text-foreground/75"
        />
      </svg>
    </div>
  );
}
