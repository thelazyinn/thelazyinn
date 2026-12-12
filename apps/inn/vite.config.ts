import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    conditions: ["@thelazyinn/source", "import", "module", "browser", "default"],
  },
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
  },
});
