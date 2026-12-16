import { createInertiaApp } from "@inertiajs/react"
import { createRoot } from "react-dom/client"
import { resolvePage } from "./ui/shell"
import "./app.css"

createInertiaApp({
  resolve: name => resolvePage(name),
  setup({ el, App, props }) {
    createRoot(el).render(<App {...props} />)
  },
})
