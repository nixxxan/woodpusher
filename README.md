# Woodpusher

A free, open-source chess site for phones and desktop: play people online,
play human-like bots, review games with Stockfish, solve puzzles.

**Live:** https://woodpusher.pages.dev (also https://woodpusher.riftbound-town-server.workers.dev)

- Rules: [chess.js](https://github.com/jhlywa/chess.js) · Board: [chessground](https://github.com/lichess-org/chessground)
- Bots: [Maia-3](https://github.com/CSSLab/maia3) (5M) running in your browser via [maia3-js](https://www.npmjs.com/package/maia3-js)
- Analysis: [Stockfish](https://stockfishchess.org) 19 (WASM, lite)
- Pieces: cburnett set by Colin M.L. Burnett (GPLv2+)
- Sounds: real CC0 recordings from Freesound — see [public/sounds/CREDITS.md](public/sounds/CREDITS.md)
- Hosting: Cloudflare Workers, D1, Durable Objects

See [ROADMAP.md](ROADMAP.md) for the plan.

## Develop

```sh
npm install
npm test          # unit tests
npm run build     # type-check + bundle to dist/client
npx wrangler dev  # full stack on http://127.0.0.1:8787
```

## Licence

AGPL-3.0-or-later. Third-party components keep their own licences (GPL-3.0
for chessground and Stockfish, AGPL-3.0 for the Maia-3 weights, CC0 for
sounds and the Lichess puzzle database).
