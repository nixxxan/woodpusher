export interface Env {
  ASSETS: Fetcher;
  DB: D1Database;
  /** Shared with the Pages proxy so it can pass the real client IP. */
  PROXY_SECRET?: string;
}

/** Origins allowed to make state-changing requests (CSRF guard). */
export const ALLOWED_HOSTS = ["woodpusher.pages.dev", "woodpusher.riftbound-town-server.workers.dev", "localhost:8787", "127.0.0.1:8787", "localhost:5173"];
