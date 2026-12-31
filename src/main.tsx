import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "@fontsource-variable/national-park/wght.css";
import "@fontsource/caprasimo/latin.css";
import { App } from "./ui/App";
import "./ui/theme.css";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
