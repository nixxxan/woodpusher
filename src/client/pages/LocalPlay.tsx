import { useEffect, useMemo, useState } from "preact/hooks";
import { GameSession } from "../lib/session";
import { GameScreen } from "../components/GameScreen";
import { parseTc, tcName } from "../lib/timecontrols";
import { navigate } from "../lib/router";

export function LocalPlay({ query }: { query: URLSearchParams }) {
  const tc = parseTc(query.get("tc"));
  const [n, setN] = useState(0);
  const session = useMemo(() => new GameSession(tc), [n]);
  useEffect(() => {
    session.begin();
    return () => session.destroy();
  }, [session]);
  const [autoFlip, setAutoFlip] = useState(false);

  return (
    <GameScreen
      session={session}
      you="both"
      autoFlip={autoFlip}
      white={{ name: "White", sub: tcName(tc) }}
      black={{ name: "Black", sub: "Same device" }}
      onUserMove={(u) => session.move(u)}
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
          <button class="btn" onClick={() => setN(n + 1)}>Play again</button>
          <button class="btn-quiet" onClick={() => navigate("/")}>Home</button>
        </>
      }
    />
  );
}
