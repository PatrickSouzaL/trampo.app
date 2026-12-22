import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import "../sidepanel/style.css";
import { Popup } from "./Popup";
import "./style.css";

const container = document.getElementById("root");
if (container === null) throw new Error("#root ausente no popup/index.html");

createRoot(container).render(
  <StrictMode>
    <Popup />
  </StrictMode>,
);
