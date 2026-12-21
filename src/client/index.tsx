import "@fontsource/commit-mono/400.css"
import "@fontsource/commit-mono/600.css"
import "./theme.css"
import { render } from "@solidjs/web"
import { App } from "./App.tsx"

const mount = document.getElementById("app")
if (mount) render(() => <App />, mount)
