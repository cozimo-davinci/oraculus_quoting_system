import { useEffect, useState } from 'react';

export interface VisualViewportState {
  height: number;
  offsetTop: number;
  keyboardHeight: number;
  isKeyboardOpen: boolean;
  isMobileViewport: boolean;
}

function readVisualViewport(): VisualViewportState {
  if (typeof window === 'undefined') {
    return {
      height: 800,
      offsetTop: 0,
      keyboardHeight: 0,
      isKeyboardOpen: false,
      isMobileViewport: false,
    };
  }

  const vv = window.visualViewport;
  const layoutHeight = window.innerHeight;
  const height = vv ? vv.height : layoutHeight;
  const offsetTop = vv ? vv.offsetTop : 0;
  const keyboardHeight = Math.max(0, Math.round(layoutHeight - height));
  const isMobileViewport = window.innerWidth < 768;
  // Soft keyboard typically occupies >= 120px on mobile devices
  const isKeyboardOpen = isMobileViewport && keyboardHeight >= 120;

  return {
    height: Math.round(height),
    offsetTop: Math.round(offsetTop),
    keyboardHeight,
    isKeyboardOpen,
    isMobileViewport,
  };
}

/**
 * Tracks window.visualViewport so iOS Safari / iOS Chrome chat composers
 * stay pinned flush above the on-screen keyboard instead of getting covered.
 */
export function useVisualViewport(): VisualViewportState {
  const [state, setState] = useState<VisualViewportState>(() => readVisualViewport());

  useEffect(() => {
    const update = () => {
      setState(readVisualViewport());
    };

    const onFocusOut = () => {
      window.setTimeout(update, 120);
    };
    const onFocusIn = () => {
      window.setTimeout(update, 180);
    };

    const vv = window.visualViewport;
    if (vv) {
      vv.addEventListener('resize', update);
      vv.addEventListener('scroll', update);
    }
    window.addEventListener('resize', update);
    window.addEventListener('orientationchange', update);
    window.addEventListener('focusin', onFocusIn);
    window.addEventListener('focusout', onFocusOut);

    update();

    return () => {
      if (vv) {
        vv.removeEventListener('resize', update);
        vv.removeEventListener('scroll', update);
      }
      window.removeEventListener('resize', update);
      window.removeEventListener('orientationchange', update);
      window.removeEventListener('focusin', onFocusIn);
      window.removeEventListener('focusout', onFocusOut);
    };
  }, []);

  return state;
}
