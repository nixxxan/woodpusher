import { useEffect, useMemo, useState } from "preact/hooks";
import { GameSession } from "../lib/session";
import { GameScreen } from "../components/GameScreen";
import { parseTc, tcName } from "../lib/timecontrols";
import { navigate } from "../lib/router";
import { saveLocalGame } from "../lib/history";

export function LocalPlay({ query }: { query: URLSearchParams }) {
  const tc = parseTc(query.get("tc"));
  const [n, setN] = useState(0);
  const tcKey = query.get("tc");
  const session = useMemo(() => new GameSession(tc), [n, tcKey]);
  useEffect(() => {
    session.begin();
    let saved = false;
    const off = session.subscribe(() => {
      if (session.end && !saved) {
        saved = true;
        const g = saveLocalGame(session, { opponent: "Same device", color: "white", kind: "local" });
        setSavedId(g?.id ?? null);
      }
    });
    return () => {
      off();
      session.destroy();
    };
  }, [session]);
  const [autoFlip, setAutoFlip] = useState(false);
  const [savedId, setSavedId] = useState<string | null>(null);

  return (
    <GameScreen
      session={session}
      you="both"
      autoFlip={autoFlip}
      white={{ name: "White", sub: tcName(tc) }}
      black={{ name: "Black", sub: "Same device" }}
      onUserMove={(u) => session.move(u) !== null}
      allowDrawOffer
      onDrawOffer={() => session.drawByAgreement()}
      controls={
        <label class="toggle">
          <input type="checkbox" checked={autoFlip} onChange={(e) => setAutoFlip((e.target as HTMLInputElement).checked)} />
          Turn board each move
        </label>
      }
      endActions={
        <>
          <button class="btn" onClick={() => { setSavedId(null); setN(n + 1); }}>Play again</button>
          {savedId && <a class="btn-quiet" href={`/analysis?local=${savedId}`}>Review</a>}
          <button class="btn-quiet" onClick={() => navigate("/")}>Home</button>
        </>
      }
    />
  );
}
