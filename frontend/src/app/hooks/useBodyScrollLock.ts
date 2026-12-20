import { useEffect } from 'react';

let activeLocks = 0;
let isFixedLocked = false;
let savedScrollY = 0;
let savedHtmlOverflow = '';
let savedBodyOverflow = '';
let savedHtmlOverscroll = '';
let savedBodyOverscroll = '';
let savedBodyPosition = '';
let savedBodyTop = '';
let savedBodyLeft = '';
let savedBodyRight = '';
let savedBodyWidth = '';
let cleanupViewportReset: (() => void) | null = null;

/**
 * Reference-counted scroll lock for modals, drawers, and expandable panels.
 *
 * - On mobile (< 768px): uses `position: fixed; top: -scrollY` so iOS Safari / Chrome
 *   cannot pan `window.scrollY` when a soft keyboard opens or leave fixed/sticky panels
 *   stranded off-screen when the keyboard closes.
 * - On desktop (>= 768px): uses `overflow: hidden` so sticky headers keep their exact position.
 */
export function useBodyScrollLock(locked: boolean) {
  useEffect(() => {
    if (!locked || typeof document === 'undefined' || typeof window === 'undefined') return;

    const html = document.documentElement;
    const body = document.body;

    if (activeLocks === 0) {
      savedScrollY = window.scrollY || window.pageYOffset || 0;
      savedHtmlOverflow = html.style.overflow;
      savedBodyOverflow = body.style.overflow;
      savedHtmlOverscroll = html.style.overscrollBehavior;
      savedBodyOverscroll = body.style.overscrollBehavior;
      savedBodyPosition = body.style.position;
      savedBodyTop = body.style.top;
      savedBodyLeft = body.style.left;
      savedBodyRight = body.style.right;
      savedBodyWidth = body.style.width;

      const isMobile = window.innerWidth < 768;
      isFixedLocked = isMobile;

      html.style.overflow = 'hidden';
      body.style.overflow = 'hidden';
      html.style.overscrollBehavior = 'none';
      body.style.overscrollBehavior = 'none';

      if (isMobile) {
        body.style.position = 'fixed';
        body.style.top = `-${savedScrollY}px`;
        body.style.left = '0';
        body.style.right = '0';
        body.style.width = '100%';

        // When the iOS soft keyboard closes while body is fixed, snap any stray visualViewport pan back to 0.
        const resetViewportPan = () => {
          const vv = window.visualViewport;
          const kbHeight = vv ? Math.max(0, window.innerHeight - vv.height) : 0;
          if (kbHeight < 80 && (window.scrollY !== 0 || (vv && vv.offsetTop > 0))) {
            window.scrollTo(0, 0);
          }
        };
        const onFocusOut = () => {
          window.setTimeout(resetViewportPan, 120);
        };
        const vv = window.visualViewport;
        vv?.addEventListener('resize', resetViewportPan);
        window.addEventListener('focusout', onFocusOut);
        cleanupViewportReset = () => {
          vv?.removeEventListener('resize', resetViewportPan);
          window.removeEventListener('focusout', onFocusOut);
        };
      }
    }
    activeLocks += 1;

    return () => {
      activeLocks = Math.max(0, activeLocks - 1);
      if (activeLocks === 0) {
        cleanupViewportReset?.();
        cleanupViewportReset = null;

        html.style.overflow = savedHtmlOverflow;
        body.style.overflow = savedBodyOverflow;
        html.style.overscrollBehavior = savedHtmlOverscroll;
        body.style.overscrollBehavior = savedBodyOverscroll;

        if (isFixedLocked) {
          body.style.position = savedBodyPosition;
          body.style.top = savedBodyTop;
          body.style.left = savedBodyLeft;
          body.style.right = savedBodyRight;
          body.style.width = savedBodyWidth;
          isFixedLocked = false;
          window.scrollTo(0, savedScrollY);
        }
      }
    };
  }, [locked]);
}
