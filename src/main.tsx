import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import * as store from "./state/store";
import { App } from "./ui/App";
import "./ui/styles.css";

// Development hook for scripted UI tests (scripts/ui-smoke.mjs).
if (import.meta.env.DEV) (window as unknown as { __katrain: typeof store }).__katrain = store;

// The web version keeps its files to open without a network (src/serviceWorker.js), where browsers allow it: from an
// https address, or from this computer.
if (import.meta.env.MODE === "web" && "serviceWorker" in navigator)
  window.addEventListener("load", () => void navigator.serviceWorker.register("./sw.js").catch(() => {}));

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
