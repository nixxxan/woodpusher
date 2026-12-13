# Woodpusher

A free, open-source chess site for phones and desktop: play people online,
play human-like bots, review games with Stockfish, solve puzzles, learn
openings and tactics, join clubs and arena tournaments.

**Live:** https://woodpusher.pages.dev (also https://woodpusher.riftbound-town-server.workers.dev)

- Rules: [chess.js](https://github.com/jhlywa/chess.js) · Board: [chessground](https://github.com/lichess-org/chessground)
- Bots: [Maia-3](https://github.com/CSSLab/maia3) (5M) running in your browser via [maia3-js](https://www.npmjs.com/package/maia3-js); measured ratings in [RATINGS.md](RATINGS.md)
- Analysis and coach: [Stockfish](https://stockfishchess.org) 19 (WASM, lite)
- Puzzles: the [Lichess puzzle database](https://database.lichess.org/#puzzles) (CC0)
- Opening names: [lichess-org/chess-openings](https://github.com/lichess-org/chess-openings) (CC0)
- Pieces: cburnett set by Colin M.L. Burnett (GPLv2+)
- Sounds: real CC0 recordings from Freesound; see [public/sounds/CREDITS.md](public/sounds/CREDITS.md)
- Hosting: Cloudflare Workers, D1, Durable Objects (game rooms, matchmaking lobby, arenas)

See [ROADMAP.md](ROADMAP.md) for what's built, how it was tested and what
the code reviews found.

## Develop

```sh
npm install
npm test                                   # unit tests (vitest)
npm run build                              # type-check + bundle to dist/client
npx wrangler d1 migrations apply woodpusher --local
npx wrangler dev                           # full stack on http://127.0.0.1:8787
```

Browser and API checks against a local server (they refuse other hosts):

```sh
node scripts/online-smoke.mjs              # online play: queue, rooms, clocks, chat, block, report
node scripts/community-smoke.mjs           # friends, clubs, tournaments
node scripts/puzzles-ui.mjs http://127.0.0.1:8787 tmp/shots
node scripts/learn-ui.mjs http://127.0.0.1:8787 tmp/shots
```

Timing tests need a server started with `--var FAST_TIMEOUTS:1` (see the
comments at the top of `scripts/online-timing.mjs`).

Data files are built from the open databases:

```sh
curl -s https://database.lichess.org/lichess_db_puzzle.csv.zst | zstd -dc | node scripts/build-puzzles.mjs
node scripts/build-openings.mjs <folder with the a.tsv … e.tsv files from lichess-org/chess-openings>
```

## Licence

AGPL-3.0-or-later. Third-party components keep their own licences (GPL-3.0
for chessground and Stockfish, AGPL-3.0 for the Maia-3 weights, CC0 for
the sounds, the Lichess puzzle database and the opening names).
