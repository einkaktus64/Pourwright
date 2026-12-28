import { defineConfig } from "vite";

export default defineConfig({
  // GitHub Pages serves the project from /pourwright/; local Docker serves it at /.
  base: process.env.GITHUB_PAGES === "true" ? "/pourwright/" : "/",
});
