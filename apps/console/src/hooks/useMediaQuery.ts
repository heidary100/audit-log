import { useEffect, useState } from 'react';

function mediaMatches(query: string): boolean {
  // jsdom and non-browser renderers have no matchMedia; treat them as desktop
  // so the form is directly available rather than locked behind a disclosure.
  if (typeof window.matchMedia !== 'function') return true;
  return window.matchMedia(query).matches;
}

/** Subscribe to a CSS media query with a safe non-browser fallback. */
export function useMediaQuery(query: string): boolean {
  const [matches, setMatches] = useState(() => mediaMatches(query));

  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return;
    const media = window.matchMedia(query);
    setMatches(media.matches);
    const onChange = (event: MediaQueryListEvent): void => {
      setMatches(event.matches);
    };
    media.addEventListener('change', onChange);
    return () => media.removeEventListener('change', onChange);
  }, [query]);

  return matches;
}
