'use client';

import { useEffect, useState } from 'react';

const KEY = 'inbox:view';

// The presentation view is for screenshots and recordings: the role next to the name, a solid header and one quiet note about what the page runs on, below the
// first screen. `?view=present` turns it on for the tab and the tab keeps it while the person moves between pages. The normal view does not change.
export function usePresent(): boolean {
  const [present, setPresent] = useState(false);
  useEffect(() => {
    const asked = new URLSearchParams(window.location.search).get('view');
    if (asked === 'present') window.sessionStorage.setItem(KEY, 'present');
    else if (asked === 'normal') window.sessionStorage.removeItem(KEY);
    const on = window.sessionStorage.getItem(KEY) === 'present';
    setPresent(on);
    document.documentElement.dataset.view = on ? 'present' : '';
  }, []);
  return present;
}
