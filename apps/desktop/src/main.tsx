import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

const rootElement = document.getElementById("root");

if (!rootElement) {
  throw new Error("The desktop application root element is missing.");
}

createRoot(rootElement).render(
  <StrictMode>
    <main aria-label="Kara desktop application" />
  </StrictMode>,
);
