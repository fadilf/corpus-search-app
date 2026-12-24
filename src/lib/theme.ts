/**
 * Colour theme chosen in the sidebar, saved per browser. "system" (the default, nothing saved) follows the OS;
 * "light" and "dark" set data-theme on <html>, which globals.css turns into color-scheme. The root layout runs
 * THEME_SCRIPT before first paint so a saved choice never flashes the other theme. Kept out of "use client"
 * modules so the server layout gets the string itself.
 */
export type Theme = "light" | "dark" | "system";
export const THEME_KEY = "theme";
export const THEME_SCRIPT = `(function(){try{var t=localStorage.getItem(${JSON.stringify(THEME_KEY)});if(t==="light"||t==="dark")document.documentElement.setAttribute("data-theme",t)}catch(e){}})()`;
