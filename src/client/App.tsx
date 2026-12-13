import { useEffect } from "preact/hooks";
import type { ComponentChildren } from "preact";
import { useLocation, match } from "./lib/router";
import { Icon } from "./components/GameParts";
import { Home } from "./pages/Home";
import { LocalPlay } from "./pages/LocalPlay";
import { NotFound } from "./pages/NotFound";
import { Bots } from "./pages/Bots";
import { BotPlay } from "./pages/BotPlay";
import { AboutBots } from "./pages/AboutBots";
import { Analysis } from "./pages/Analysis";
import { Auth } from "./pages/Auth";
import { Profile } from "./pages/Profile";
import { Settings } from "./pages/Settings";
import { OnlineSeek, FriendChallenge, ChallengePage } from "./pages/Online";
import { OnlineGame } from "./pages/OnlineGame";
import { Openings } from "./pages/Openings";
import { Learn, LessonPage } from "./pages/Learn";
import { Puzzles } from "./pages/Puzzles";
import { CommunityHub, Leaderboard, Friends, Clubs, ClubPage, Tournaments, TournamentPage } from "./pages/Community";
import "./lib/a11y";
import { useMe } from "./lib/me";
import { loadMe } from "./lib/api";

interface Route {
  path: string;
  view: (params: Record<string, string>, query: URLSearchParams) => ComponentChildren;
  title: string;
  wide?: boolean;
}

export const routes: Route[] = [
  { path: "/", view: () => <Home />, title: "Woodpusher — play chess" },
  { path: "/play/local", view: (_, q) => <LocalPlay query={q} />, title: "Same-device game", wide: true },
  { path: "/bots", view: () => <Bots />, title: "Bots" },
  { path: "/about/bots", view: () => <AboutBots />, title: "How the bots work" },
  { path: "/play/bot/:id", view: (p, q) => <BotPlay id={p.id} query={q} />, title: "Bot game", wide: true },
  { path: "/analysis", view: (_p, q) => <Analysis query={q} />, title: "Analysis", wide: true },
  { path: "/login", view: (_p, q) => <Auth mode="login" query={q} />, title: "Log in" },
  { path: "/signup", view: (_p, q) => <Auth mode="signup" query={q} />, title: "Create an account" },
  { path: "/@/:name", view: (p) => <Profile name={p.name} />, title: "Player" },
  { path: "/settings", view: () => <Settings />, title: "Settings" },
  { path: "/play/online", view: (_p, q) => <OnlineSeek query={q} />, title: "Play online" },
  { path: "/play/friend", view: (_p, q) => <FriendChallenge query={q} />, title: "Challenge a friend" },
  { path: "/challenge/:id", view: (p) => <ChallengePage id={p.id} />, title: "Challenge" },
  { path: "/game/:id", view: (p) => <OnlineGame id={p.id} />, title: "Online game", wide: true },
  { path: "/puzzles", view: (_p, q) => <Puzzles query={q} />, title: "Puzzles", wide: true },
  { path: "/learn", view: () => <Learn />, title: "Learn" },
  { path: "/learn/:id", view: (p) => <LessonPage id={p.id} />, title: "Lesson", wide: true },
  { path: "/openings", view: (_p, q) => <Openings query={q} />, title: "Openings", wide: true },
  { path: "/community", view: () => <CommunityHub />, title: "Community" },
  { path: "/leaderboard", view: (_p, q) => <Leaderboard query={q} />, title: "Leaderboard" },
  { path: "/friends", view: () => <Friends />, title: "Friends" },
  { path: "/clubs", view: (_p, q) => <Clubs query={q} />, title: "Clubs" },
  { path: "/clubs/:slug", view: (p) => <ClubPage slug={p.slug} />, title: "Club" },
  { path: "/tournaments", view: (_p, q) => <Tournaments query={q} />, title: "Tournaments" },
  { path: "/tournaments/:id", view: (p) => <TournamentPage id={p.id} />, title: "Tournament" },
];

export function App() {
  const { path, query } = useLocation();
  useEffect(() => void loadMe(), []);
  let found: { r: Route; params: Record<string, string> } | null = null;
  for (const r of routes) {
    const params = match(r.path, path);
    if (params) {
      found = { r, params };
      break;
    }
  }
  useEffect(() => {
    document.title = found ? (found.r.path === "/" ? found.r.title : `${found.r.title} · Woodpusher`) : "Not found · Woodpusher";
  }, [path]);
  return (
    <div class="shell">
      <Header path={path} />
      <main class={"page" + (found?.r.wide ? " page-wide" : "")} key={path}>
        {found ? found.r.view(found.params, query) : <NotFound />}
      </main>
      <TabBar path={path} />
    </div>
  );
}

const NAV = [
  { href: "/", label: "Play", icon: "play", match: (p: string) => p === "/" || p.startsWith("/play") || p.startsWith("/game") },
  { href: "/puzzles", label: "Puzzles", icon: "puzzle", match: (p: string) => p.startsWith("/puzzles") },
  { href: "/learn", label: "Learn", icon: "learn", match: (p: string) => p.startsWith("/learn") || p.startsWith("/openings") },
  { href: "/community", label: "Community", icon: "people", match: (p: string) => /^\/(community|clubs|tournaments|leaderboard|friends)/.test(p) },
];

/** Sections appear in the navigation once their pages exist. */
const LIVE_NAV = () => NAV.filter((n) => routes.some((r) => match(r.path, n.href)));

function Header({ path }: { path: string }) {
  return (
    <header class="topbar">
      <a href="/" class="wordmark" aria-label="Woodpusher home">
        <Mark />
        <span>Woodpusher</span>
      </a>
      <nav class="topnav" aria-label="Main">
        {LIVE_NAV().map((n) => (
          <a href={n.href} class={n.match(path) ? "active" : ""} aria-current={n.match(path) ? "page" : undefined}>{n.label}</a>
        ))}
      </nav>
      <div class="topbar-right">
        <AccountLink />
        <a href="/settings" class="iconlink" aria-label="Settings"><Icon name="gear" /></a>
      </div>
    </header>
  );
}

function AccountLink() {
  const me = useMe();
  if (me) return <a href={`/@/${me.username}`} class="account-link">{me.username}</a>;
  return <a href="/login" class="account-link">Log in</a>;
}

function TabBar({ path }: { path: string }) {
  const me = useMe();
  return (
    <nav class="tabbar" aria-label="Main">
      {LIVE_NAV().map((n) => (
        <a href={n.href} class={n.match(path) ? "active" : ""} aria-current={n.match(path) ? "page" : undefined}>
          <Icon name={n.icon} size={22} />
          <span>{n.label}</span>
        </a>
      ))}
      <a href={me ? `/@/${me.username}` : "/settings"} class={path.startsWith("/settings") || path.startsWith("/@") || path === "/login" || path === "/signup" ? "active" : ""}>
        <Icon name="user" size={22} />
        <span>You</span>
      </a>
    </nav>
  );
}

/** The site mark: a pawn silhouette cut from a square, drawn for this site. */
export function Mark() {
  return (
    <svg class="mark" viewBox="0 0 32 32" width="26" height="26" aria-hidden="true">
      <rect x="1" y="1" width="30" height="30" rx="3" fill="var(--accent)" />
      <path
        d="M16 6.5a3.6 3.6 0 0 0-2.2 6.45c-1.9.85-3 2.4-3 4.05h2.6c-.6 2.6-2 4.6-3.9 6.2V25h13v-1.8c-1.9-1.6-3.3-3.6-3.9-6.2h2.6c0-1.65-1.1-3.2-3-4.05A3.6 3.6 0 0 0 16 6.5z"
        fill="var(--paper)"
      />
    </svg>
  );
}
