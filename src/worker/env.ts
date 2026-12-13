export interface Env {
  ASSETS: Fetcher;
  DB: D1Database;
  GAME_ROOM: DurableObjectNamespace<import("./gameroom").GameRoom>;
  LOBBY: DurableObjectNamespace<import("./lobby").Lobby>;
  ARENA: DurableObjectNamespace<import("./arena").ArenaRoom>;
  /** Shared with the Pages proxy so it can pass the real client IP. */
  PROXY_SECRET?: string;
  /** Local timing tests only ("1"): 3 s first-move limit, 4 s abandon limit, clocks 1/10th. Never set in production. */
  FAST_TIMEOUTS?: string;
}

/** Origins allowed to make state-changing requests (CSRF guard). Exact matches only. */
export const ALLOWED_ORIGINS = ["https://woodpusher.pages.dev", "https://woodpusher.riftbound-town-server.workers.dev"];
/** Local development origins, accepted only when the request itself is to a local host. */
export const DEV_ORIGINS = ["http://localhost:5173"];
