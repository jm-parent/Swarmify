import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import { installDevTrigger } from "./canvas/reviews/devTrigger";
import { startCorrectionDispatch } from "./canvas/reviews/correction/correctionDispatch";

if (import.meta.env.DEV) installDevTrigger();

async function bootstrap() {
  await startCorrectionDispatch();
  ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
    <React.StrictMode>
      <App />
    </React.StrictMode>,
  );
}

void bootstrap();
