import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import { installDevTrigger } from "./canvas/reviews/devTrigger";

if (import.meta.env.DEV) installDevTrigger();

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
