import { useEffect, useRef } from 'react';
import { cn } from '@/lib/utils';

interface DotFieldProps {
  className?: string;
  spacing?: number;
  dotRadius?: number;
}

/**
 * Subtle KokonutUI-inspired ambient Dot Field background.
 * Honors prefers-reduced-motion (static paint) and pauses RAF when document.hidden.
 */
export function DotField({ className, spacing = 24, dotRadius = 1.2 }: DotFieldProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let pointerX = -9999;
    let pointerY = -9999;
    let rafId = 0;

    const draw = () => {
      const rect = canvas.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = Math.max(1, Math.floor(rect.width));
      const h = Math.max(1, Math.floor(rect.height));

      if (canvas.width !== w * dpr || canvas.height !== h * dpr) {
        canvas.width = w * dpr;
        canvas.height = h * dpr;
      }

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);

      const isDark = document.documentElement.classList.contains('dark');
      const baseColor = isDark ? 'rgba(243, 241, 236, 0.08)' : 'rgba(28, 25, 23, 0.09)';
      const activeColor = isDark ? 'rgba(124, 196, 216, 0.38)' : 'rgba(31, 78, 90, 0.34)';
      const influenceRadius = 110;

      for (let y = spacing / 2; y < h; y += spacing) {
        for (let x = spacing / 2; x < w; x += spacing) {
          const dx = x - pointerX;
          const dy = y - pointerY;
          const dist = Math.hypot(dx, dy);

          if (!reducedMotion && dist < influenceRadius) {
            const ratio = 1 - dist / influenceRadius;
            ctx.fillStyle = activeColor;
            ctx.beginPath();
            ctx.arc(x, y, dotRadius + ratio * 1.3, 0, Math.PI * 2);
            ctx.fill();
          } else {
            ctx.fillStyle = baseColor;
            ctx.beginPath();
            ctx.arc(x, y, dotRadius, 0, Math.PI * 2);
            ctx.fill();
          }
        }
      }
    };

    const schedule = () => {
      if (document.hidden) return;
      cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(draw);
    };

    const onMove = (e: MouseEvent) => {
      if (reducedMotion || document.hidden) return;
      const rect = canvas.getBoundingClientRect();
      pointerX = e.clientX - rect.left;
      pointerY = e.clientY - rect.top;
      schedule();
    };

    const onLeave = () => {
      pointerX = -9999;
      pointerY = -9999;
      schedule();
    };

    const onVisibility = () => {
      if (!document.hidden) schedule();
      else cancelAnimationFrame(rafId);
    };

    const resizeObserver = new ResizeObserver(() => schedule());
    resizeObserver.observe(canvas);

    const mutationObserver = new MutationObserver(() => schedule());
    mutationObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });

    window.addEventListener('mousemove', onMove, { passive: true });
    window.addEventListener('mouseleave', onLeave);
    document.addEventListener('visibilitychange', onVisibility);

    schedule();

    return () => {
      cancelAnimationFrame(rafId);
      resizeObserver.disconnect();
      mutationObserver.disconnect();
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseleave', onLeave);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [spacing, dotRadius]);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className={cn('pointer-events-none absolute inset-0 h-full w-full', className)}
    />
  );
}
