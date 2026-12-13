import { render } from "preact";
import "chessground/assets/chessground.base.css";
import "chessground/assets/chessground.cburnett.css";
import "./styles.css";
import { App } from "./App";
import { applyTheme } from "./lib/settings";

applyTheme();
matchMedia("(prefers-color-scheme: dark)").addEventListener?.("change", applyTheme);
render(<App />, document.getElementById("app")!);
