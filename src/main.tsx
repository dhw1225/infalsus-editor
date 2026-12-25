import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "@fontsource-variable/inter/wght.css";
import App from "./App";
import { TooltipLayer } from "./ui/TooltipLayer";
import "./styles/tokens.css";
import "./styles/base.css";
import "./styles/primitives.css";
import "./styles/shell.css";
import "./styles/toolbar.css";
import "./styles/inspector.css";
import "./styles/timeline.css";
import "./styles/start.css";
import "./styles/playtest.css";
import "./styles/playtest-timeline.css";
import "./styles/playtest-hud.css";
import "./styles/playtest-results.css";
import "./styles/playtest-overview.css";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
    <TooltipLayer />
  </StrictMode>,
);
