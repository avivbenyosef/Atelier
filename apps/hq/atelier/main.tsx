import { createRoot } from "react-dom/client"
import { App } from "./App"
import { Live } from "./Live"
import "./atelier.css"

const Workspace = import.meta.env.MODE === "live" ? Live : App
createRoot(document.getElementById("root")!).render(<Workspace />)
