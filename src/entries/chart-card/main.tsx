import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "@/styles/globals.css";
import { ChartCardApp } from "./ChartCardApp";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ChartCardApp />
  </StrictMode>
);
