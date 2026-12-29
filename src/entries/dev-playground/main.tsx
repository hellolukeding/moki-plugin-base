import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "@/styles/globals.css";
import { HostSimulator } from "./HostSimulator";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <HostSimulator />
  </StrictMode>
);
