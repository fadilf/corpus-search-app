/**
 * Sidebar width on wide screens, saved per browser. The root layout applies the saved value to <html> as
 * --side-w before first paint (SIDE_WIDTH_SCRIPT), so pages don't flash at the default width; Shell's
 * resize handle updates it. Kept out of the "use client" Shell module so the server layout gets the string.
 */
export const SIDE_KEY = "side-w";
export const SIDE_DEFAULT = 272, SIDE_MIN = 200, SIDE_MAX = 560;
export const SIDE_WIDTH_SCRIPT = `(function(){try{var w=+localStorage.getItem(${JSON.stringify(SIDE_KEY)});if(w>=${SIDE_MIN}&&w<=${SIDE_MAX})document.documentElement.style.setProperty("--side-w",w+"px")}catch(e){}})()`;
