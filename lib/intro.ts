import { createContext, useContext } from 'react';

/**
 * Intro gate. Kept out of the intro component itself so the main bundle can
 * decide whether to play it without downloading the intro chunk.
 */
const SEEN_KEY = 'intro-seen';

/** First visit only, never under reduced motion. `?intro` forces a replay. */
export function shouldPlayIntro(): boolean {
  if (typeof window === 'undefined') return false;
  if (new URLSearchParams(window.location.search).has('intro')) return true;
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return false;
  try {
    return window.localStorage.getItem(SEEN_KEY) !== '1';
  } catch {
    return false;
  }
}

export function markIntroSeen(): void {
  try {
    window.localStorage.setItem(SEEN_KEY, '1');
  } catch {
    /* storage blocked: the intro simply plays again next time */
  }
}

/** False while the intro covers the page; the hero holds its reveal until true. */
export const IntroDoneContext = createContext(true);
export const useIntroDone = () => useContext(IntroDoneContext);
