import { render } from "@solidjs/web"
import { App } from "./App.tsx"

const mount = document.getElementById("app")
if (mount) render(() => <App />, mount)
