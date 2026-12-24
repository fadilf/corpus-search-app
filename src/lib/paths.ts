import path from "node:path";

/**
 * Two folders matter. The site folder (SITE_DIR, else the current folder) holds what belongs to one
 * deployment: corpus.yaml, .env, bundle/ and data/. The app folder (APP_DIR, else the current folder)
 * holds the code and node_modules. In a checkout they are the same; `corpus start` and Docker keep them apart.
 */
export const sitePath = (p: string) => path.resolve(/* turbopackIgnore: true */ process.env.SITE_DIR || process.cwd(), p);
export const appPath = (p: string) => path.resolve(/* turbopackIgnore: true */ process.env.APP_DIR || process.cwd(), p);
