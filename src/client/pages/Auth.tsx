import { useState } from "preact/hooks";
import { login, signup, ApiError } from "../lib/api";
import { navigate } from "../lib/router";
import { checkUsername, checkPassword } from "../../shared/filter";
import { ReplayBoard, IMMORTAL_GAME } from "../components/ReplayBoard";

export function Auth({ mode, query }: { mode: "login" | "signup"; query: URLSearchParams }) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const next = safeNext(query.get("next"));
  const isSignup = mode === "signup";

  async function submit(e: Event) {
    e.preventDefault();
    setError(null);
    const name = username.trim();
    if (isSignup) {
      const err = checkUsername(name) ?? checkPassword(password, name);
      if (err) return setError(err);
    } else if (!name || !password) {
      return setError("Enter your username and password.");
    }
    setBusy(true);
    try {
      await (isSignup ? signup(name, password) : login(name, password));
      navigate(next, true);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Something went wrong.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div class="auth-layout">
    <div class="auth">
      <h1 class="section-title">{isSignup ? "Create an account" : "Log in"}</h1>
      <p class="muted">
        {isSignup
          ? "Free, no email needed. You get ratings for each time control, a game history and online play."
          : "Welcome back."}
      </p>
      <form class="panel pad" onSubmit={submit} noValidate>
        <div class="field">
          <label for="username">Username</label>
          <input
            id="username"
            name="username"
            autocomplete="username"
            autocapitalize="off"
            spellcheck={false}
            maxLength={20}
            required
            aria-invalid={!!error}
            aria-describedby={isSignup ? "username-help" : undefined}
            value={username}
            onInput={(e) => setUsername((e.target as HTMLInputElement).value)}
          />
          {isSignup && <small class="muted" id="username-help">3–20 letters, digits, _ or -. Shown to other players.</small>}
        </div>
        <div class="field">
          <label for="password">Password</label>
          <input
            id="password"
            name="password"
            type="password"
            autocomplete={isSignup ? "new-password" : "current-password"}
            minLength={isSignup ? 8 : undefined}
            required
            aria-invalid={!!error}
            aria-describedby={isSignup ? "password-help" : undefined}
            value={password}
            onInput={(e) => setPassword((e.target as HTMLInputElement).value)}
          />
          {isSignup && (
            <small class="muted" id="password-help">
              At least 8 characters. There's no email, so there's no password reset: a password manager is a good idea.
            </small>
          )}
        </div>
        {error && <p class="form-error" role="alert">{error}</p>}
        <button class="btn btn-lg btn-block" type="submit" disabled={busy}>
          {busy ? "One moment…" : isSignup ? "Create account" : "Log in"}
        </button>
      </form>
      <p class="auth-switch">
        {isSignup ? (
          <>Already have an account? <a href={`/login${next !== "/" ? `?next=${encodeURIComponent(next)}` : ""}`}>Log in</a></>
        ) : (
          <>New here? <a href={`/signup${next !== "/" ? `?next=${encodeURIComponent(next)}` : ""}`}>Create an account</a></>
        )}
      </p>
    </div>
    <aside class="auth-side" aria-hidden="true">
      <ReplayBoard
        pgnMoves={IMMORTAL_GAME}
        title="London, 1851 — the Immortal Game"
        caption="Anderssen gives up both rooks, a bishop and his queen, then mates with three minor pieces."
      />
    </aside>
    </div>
  );
}

/** Only follow same-site paths after login. */
/** Only same-site paths; anything a URL parser could read as another site goes home. */
function safeNext(n: string | null): string {
  if (!n || !n.startsWith("/") || /[\x00-\x1f\\]/.test(n)) return "/";
  try {
    const u = new URL(n, location.origin);
    if (u.origin !== location.origin) return "/";
    return u.pathname + u.search + u.hash;
  } catch {
    return "/";
  }
}
