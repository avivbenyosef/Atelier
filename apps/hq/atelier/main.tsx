import { createRoot } from "react-dom/client"
import { App } from "./App"
import { Live } from "./Live"
import "@fontsource-variable/geist"
import "@fontsource-variable/geist-mono"
import "./atelier.css"
import "./live.css"
import "./sidebar.css"
import "./transcript.css"
import "./composer.css"
import "./dialogs.css"

const Workspace = import.meta.env.MODE === "live" ? Live : App
createRoot(document.getElementById("root")!).render(<Workspace />)
