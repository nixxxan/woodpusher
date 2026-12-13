# Woodpusher — Roadmap

A free, open-source (AGPL-3.0) chess site for phones and desktop.
Hosted on Cloudflare (Worker + static assets, D1, Durable Objects).

Each milestone ends with: unit tests, a browser test pass, phone + desktop
screenshots with a written critique, a deploy, and a read-only review by
`agy` whose findings are verified and fixed.

## Stack

| Concern | Choice | Licence |
|---|---|---|
| Rules | chess.js | BSD-2 |
| Board UI | chessground (lichess) | GPL-3.0 |
| Pieces | cburnett set (Colin M.L. Burnett) | GPL-2.0+ / CC BY-SA 3.0 |
| Human-like bots | Maia-3 5M via maia3-js + onnxruntime-web | AGPL-3.0 model / MIT JS |
| Analysis | Stockfish 17 (lite, WASM) | GPL-3.0 |
| Front end | Preact + TypeScript + Vite | MIT |
| Server | Cloudflare Worker, D1, Durable Objects | — |
| Sounds | Freesound recordings, CC0 only | CC0 |
| Puzzles | Lichess puzzle database | CC0 |
| Opening names | lichess-org/chess-openings | CC0 |

## Milestone 1 — Play
- Full rules via chess.js (castling, en passant, promotion, all draw rules).
- Board with drag and tap-to-move, premoves, legal-move hints, flip.
- Clocks with increment, low-time warning, flag fall.
- Move list (SAN), navigation through history, resign/draw/abort.
- Pass-and-play on one device.
- Recorded CC0 sounds: move, capture, castle, check, promotion,
  game start, game end, low time.

## Milestone 2 — Bots
- 16+ original characters: name, illustrated avatar, personality, Elo.
- Moves from Maia-3 (5M) in a Web Worker, conditioned on the bot Elo,
  with the real move history.
- 600–2600: pure Maia-3 policy sampling.
- Below 600 (estimate): Maia-3 at 600 with flattened policy (higher
  temperature) — still the model's own human move distribution, never
  random Stockfish moves.
- Above 2600 (estimate): Maia-3 at 2600 proposes its human candidate
  moves; Stockfish only chooses among those candidates (shallow verify).
- Chat lines per bot per event (greeting, blunder, capture, check,
  win, loss, draw...) with a no-repeat picker.
- Automated bot-vs-bot rating matches in Node; results in RATINGS.md.

## Milestone 3 — Coach and analysis
- Stockfish game review: eval bar, best move arrows, eval graph.
- Move labels (best, excellent, good, inaccuracy, mistake, blunder)
  from win-probability loss; accuracy per side.
- Coach text built only from engine facts (eval before/after, best
  line, material, threats found by the engine).
- Play-with-coach mode: hints and warnings during a bot game.

## Milestone 4 — Accounts
- Sign up / log in (PBKDF2 hashed passwords, HttpOnly session cookie).
- Profiles, game history with PGN, Glicko-2 ratings per time control
  (bullet, blitz, rapid, classical, untimed).

## Milestone 5 — Online
- Matchmaking queue per time control (Durable Object).
- Friend challenges by link.
- Game rooms as Durable Objects: server-validated moves, server clocks,
  reconnect, abandonment handling.
- Chat with profanity filter, block, report.
- Basic anti-cheat: move-time statistics, tab-focus reports, rate
  limits, flagged-account review queue.

## Milestone 6 — More
- Puzzles from the Lichess database with puzzle rating.
- Lessons (original text, interactive positions).
- Openings browser and practice.
- Friends, leaderboards, clubs, arena tournaments, settings.

## Status
| Milestone | State |
|---|---|
| 1 Play | Done, deployed, reviewed by agy; findings fixed. |
| 2 Bots | Done, deployed. 1,000 rating games in RATINGS.md. Reviewed by agy; findings fixed (see below). |
| 3 Coach and analysis | Done, deployed. Reviewed with milestone 2. |
| 4 Accounts | Done, deployed. Reviewed by agy (18 findings, all real); fixed (see below). |
| 5 Online | Done: queue, challenge links, server rooms with server clocks, reconnects, rated games, chat filter, block, report, fair-play signals. Reviewed by agy (18 findings, all real); fixed. Tested by `scripts/online-smoke.mjs` (46 checks), `online-timing.mjs` (flag, first-move abort, abandonment) and `online-ui.mjs` (two browsers). |
| 6 More | Done, deployed. Puzzles (~10,000 from the Lichess puzzle database, CC0; the server picks them and checks solutions for a Glicko-2 puzzle rating), leaderboards, friends, clubs, arena tournaments (hourly site arenas plus user and club arenas), an openings explorer (3,865 named positions from lichess-org/chess-openings, CC0, with practice against a bot from any line), six original interactive lessons, settings. Puzzles and community reviewed by agy (23 findings, all checked; fixed). Tested by `tests/puzzle.test.ts`, `tests/lessons.test.ts` (every accepted way through every lesson), `scripts/puzzles-ui.mjs`, `community-smoke.mjs` (36 checks, including a full arena game), `community-ui.mjs` and `learn-ui.mjs`. |

### Fixed after the milestone 6 review (openings and lessons)

agy reviewed the openings explorer, the lessons and the "start a bot game from a line" feature (read only; no edits). All 20 findings were real:

- **Three lessons taught wrong chess**, and are corrected:
  - In the pawn-fork step, d5 hung the pawn to the bishop. A rook now stands on e6, so nothing can take on d5.
  - The "two attackers against one defender" step had no defender. Black's rook now defends from a8: Rd8+ Rxd8 Rxd8#.
  - The pin step's knight was simply undefended, so Bxc6+ (correct) was rejected. A b7 pawn now protects it.
  - The back-rank defence step accepted moves that gave a piece away and hinted f3. It now asks for an escape square, with h3 as the hint.
  - "Your first moves" asked for a knight while expecting a bishop. It is now split into separate steps.
- **Tests now check the lessons' claims:** every step ends on the player's move, "Show me" always has an accepted answer, every step that says "mate" ends in mate, and the fork and pin positions can't be answered by simply taking back.
- **Games started from an opening line** no longer count the line as your moves. Abort stays available until you've moved, nothing is saved or uploaded for a game you resigned before moving, draw offers wait for real moves, Take back can't undo the line or the bot's reply, and the bot doesn't react to the line as if it had just been played.
- **Openings:** continuations also show after a transposition (for example a Four Knights reached by 2.Nc3). No practice game is offered after a mate. The bot matches your rating once you're signed in. The page follows back/forward. Search shows each name once. Nothing claims "Unnamed line" while the names are loading. Only the opening name is announced to screen readers. The move limit is 60 on both pages.
- **Lessons:** the check sound plays on checks, the stalemate note names the right side, the step count is read out, and the button spacing is fixed.
- **Layout:** boards without an eval bar (openings, lessons, puzzles) no longer keep 30 px for one. They stack at 900 px like analysis, and never shrink below 260 px on short screens.

### Fixed after the milestone 6 review (puzzles and community)

agy reviewed puzzles, leaderboards, friends, clubs and tournaments (read only; it made no edits). I checked all 23 findings against the code and fixed each one:

- **Puzzle rating farming:** the server now chooses each signed-in player's puzzle near their rating (`POST /api/puzzles/next`) and accepts a result only for that puzzle. A win must include the solving moves, which the server replays, and must not come impossibly fast; anything else counts as a miss. Skip counts as a miss. The solutions are still public files, so someone determined can look them up, just as they can use an engine in games.
- **Rating updates** (puzzles and online games) are now guarded on the game count, not a timestamp that two writes in the same millisecond could share.
- **Arena pairing:** only the alarm pairs, one pass at a time; players are reserved before any wait, and each game is saved as soon as it exists. A block skips only that pair. Players under fair-play review are paired only with each other. Games under 4 plies score nothing, and the same two players are only paired again after both have waited 15 s.
- **Arena results:** a game paired before the end still counts after it, and the final table and winner are rewritten instead of wiped. The D1 copy is retried until it succeeds. An aborted game no longer marks absent players as present. Standings writes touch only the players who changed.
- **Clubs:** leaving or being removed takes you out of the club's tournaments, and closing a club stops them. Viewing a club tournament checks you in only if you may play.
- **Game rooms** stop retrying when the tournament is gone (4xx), and back off up to an hour on errors instead of retrying every 30 s forever.
- **Friends:** a blocked player's request looks sent but never arrives (no way to find out who blocked you). Incoming requests no longer count against your own limit, friends and requests are listed separately, and two people asking at once become friends. "Online" now updates while you use the site.
- **Errors:** missing puzzle files, a failed tournament set-up, a club-name collision and a vanished tournament now give clear 4xx answers, not 500s.
- **Asset guard:** missing files under `/models`, `/engine`, `/ort` and `/sounds` (and `/openings`) now 404 instead of caching the app page for 30 days.
- **Pages:** puzzle loading, hints and the solution no longer race the reply animation or a quick theme change, and a failed download is retried. A full or blocked localStorage no longer loses a result. Tournament pages drop late answers after you leave, stop polling when the tournament ends, and clear old errors. Lists no longer show the previous tab's data on error. The tournament form shows the right club. The profile hides "Add friend" for players you blocked.
- **Move list:** games from a position with Black to move are numbered correctly ("12. … Nf6"). Analysis links refuse malformed moves.
- **Puzzle build:** blank or broken CSV lines are skipped.
- **Accessibility:** the puzzle page has a heading. An unknown theme link falls back to "Any", so the theme picker stays reachable by keyboard. Online status, "playing now" and results in standings have text for screen readers.

### Fixed after the milestone 5 review
- Lag credit is measured by the server (its own probes, smoothed, capped
  at 250 ms), never taken from the client, and never comes off the
  opponent's clock; flag fall waits for the mover's measured lag.
- Reports must name an online game both players were in; only reports
  from opponents with accounts older than 3 days count towards review.
- A game is saved and rated exactly once, in one transaction; two games
  ending together both count; a failed save is retried by alarm.
- Lobby: one pairing pass at a time, seekers claimed before any await,
  stale seeks ignored, rated and casual counted apart, no endless alarm.
- Blocking mid-game stops chat and rematches at once; the block list no
  longer rides on the socket (it overflowed at ~100 blocks).
- Rematches can't be created twice and use current ratings; checkmate
  and its result are stored together; `e2e4q` and `null` messages are
  refused; chat and draw offers are limited per player, not per socket.
- Client: smoothed round trip, reconnect timer cleared, a missing game
  says so, countdowns no longer flood screen readers, menu works from
  the keyboard, "New opponent" keeps casual games casual.

### Fixed after the milestone 4 review
- CSRF: exact origins only (no wildcard preview subdomains, no plain
  http), JSON content type checked properly, `__Host-` session cookie on
  https so a sibling subdomain can't plant one.
- Login limits count failures per IP and account pair, so nobody can
  lock someone else out; the throttle is one atomic statement.
- Signing in ends the browser's previous session; disabled accounts'
  games are hidden; bad percent-escapes, `null` bodies and bad `before`
  values answer 400, not 500.
- Saved games: result and reason must agree with each other and the
  final position; opponent rating bounded.
- Client: stale `/api/me` answers can't overwrite a login, failed logout
  says so, settings can't save blanks before loading, profile requests
  can't cross, `next=` can't leave the site, router can't crash on `%`.
- Word list rebuilt (several entries were misspelt and some matched
  innocent names such as "Stephens" and "Spike"); short words that are
  parts of innocent words match whole words only.
- Rating deviation grows for inactive weeks; Glicko-2 guarded against
  extreme gaps. Radio groups use arrow keys, nav marks the current page.

### Fixed after the milestone 2 and 3 review
- Coach no longer calls a recapture a material win, counts material
  from before the move, words trades ("a piece for a pawn"), and only
  says "Stockfish would have played it too" when it would have.
- Lost and allowed mates are labelled the way Lichess does.
- Rating intervals use the full covariance (they roughly doubled), the
  fit has a weak prior, and RATINGS.md's prose is computed from the games.
- Engine queue: stop before "go", dropped searches settle, worker crashes
  fail fast, aspiration-bound lines ignored, faster mates always win.
- Review and live coach pass the game's moves to Stockfish (repetitions),
  accuracy follows the side that moved first, review cache is capped.
- Chat: no bot promotion lines for your promotions, take-back lines used,
  cross-game repeats go to the line said longest ago.
- Estimate labels everywhere a ~rating appears; dialog focus handling.

See the bottom of README.md for the honest list of what is weak or
unfinished.
