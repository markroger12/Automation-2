/**
 * Runs before the first paint (app/layout.tsx): the saved or Windows theme, the folded menu, and the look — New UI or
 * Legacy (owner request 2026-12-13) — so a page never flashes in the other one. ThemeKeeper keeps them afterwards.
 */
export const LOOK_SCRIPT = `(function(){try{var t=localStorage.getItem('bas-theme');var d=t?t==='dark':window.matchMedia('(prefers-color-scheme: dark)').matches;if(d)document.documentElement.classList.add('dark');if(localStorage.getItem('bas-sidebar')==='collapsed')document.documentElement.classList.add('sb-collapsed');if(localStorage.getItem('bas-ui')==='new')document.documentElement.classList.add('ui-new');}catch(e){}})();`;
