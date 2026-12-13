/// <reference lib="webworker" />
// Runs Maia-3 (5M) with onnxruntime-web off the main thread.
import { Maia3 } from "maia3-js/web";

const MODEL_URL = "/models/maia3_5m.onnx?v=1";
let maia: Maia3 | null = null;
let loading: Promise<void> | null = null;

function load(): Promise<void> {
  if (loading) return loading;
  maia = new Maia3({
    variant: "5m",
    url: MODEL_URL,
    wasmPaths: "/ort/",
    // One thread: nested ORT thread workers inside this worker can hang in
    // some browsers, and a single position evaluates in tens of ms anyway.
    numThreads: 1,
    topK: 0,
    onProgress: (loaded, total) => postMessage({ type: "progress", loaded, total }),
  });
  let timer: ReturnType<typeof setTimeout> | undefined;
  loading = Promise.race([
    maia.load(),
    new Promise<never>((_, rej) => {
      timer = setTimeout(() => rej(new Error("Maia-3 took too long to load. Check your connection and try again.")), 90_000);
    }),
  ]).then(
    () => {
      clearTimeout(timer);
      postMessage({ type: "ready" });
    },
    (e) => {
      clearTimeout(timer);
      // Let the next request try again instead of failing for good.
      loading = null;
      maia = null;
      postMessage({ type: "error", message: String(e?.message ?? e) });
      throw e;
    },
  );
  return loading;
}

export interface MaiaRequest {
  id: number;
  type: "predict" | "load";
  fen?: string;
  baseFen?: string;
  priorMoves?: string[];
  selfElo?: number;
  oppoElo?: number;
}

self.onmessage = async (e: MessageEvent<MaiaRequest>) => {
  const req = e.data;
  try {
    await load();
    if (req.type === "load") {
      postMessage({ id: req.id, type: "result" });
      return;
    }
    // Maia conditions on up to 8 prior positions: pass the real history.
    const prior = (req.priorMoves ?? []).slice();
    const r = await maia!.predict({
      fen: req.fen!,
      selfElo: req.selfElo!,
      oppoElo: req.oppoElo ?? req.selfElo!,
      ...(prior.length ? { priorMoves: prior, baseFen: req.baseFen } : {}),
      topK: 0,
    });
    postMessage({ id: req.id, type: "result", moves: [...r.moves.entries()], wdl: r.wdl });
  } catch (err: any) {
    postMessage({ id: req.id, type: "error", message: String(err?.message ?? err) });
  }
};
