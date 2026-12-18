import tailwind from "@tailwindcss/vite";
import path from "node:path";
export default {
  publicDir: false,
  resolve: { alias: { "@": path.resolve("src") } },
  plugins: [tailwind()],
  build: { outDir: "public" },
};
