import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import vue from "@vitejs/plugin-vue";
import { VitePWA } from "vite-plugin-pwa";

const { version } = JSON.parse(readFileSync(new URL("package.json", import.meta.url)));

// The demo build (npm run build:demo, into dist-demo): the app with no server, for trying it in a browser. What the
// server's calendar code needs from Node, and the network, is swapped for small stand-ins in src/demo/shims.
const shim = (f) => fileURLToPath(new URL(`src/demo/shims/${f}`, import.meta.url));
const NODE = { "node:fs": "fs.js", "node:path": "path.js", "node:crypto": "crypto.js" };
const SERVER = { "./net.js": "net.js", "./caldav.js": "caldav.js", "./services.js": "services.js", "./webpush.js": "webpush.js", "./secrets.js": "secrets.js" };
const demo = {
  name: "calendar-demo",
  enforce: "pre",
  resolveId(source, importer) {
    if (NODE[source]) return shim(NODE[source]);
    if (SERVER[source] && /[\\/]server[\\/]/.test(importer ?? "")) return shim(SERVER[source]);
  },
  transformIndexHtml: { order: "pre", handler: (html) => html
    .replace('src="/src/main.js"', 'src="/src/demo/main.js"')
    .replace("<title>Calendar</title>", '<title>Calendar demo</title>\n    <meta name="claude:search" content="A demo of the Calendar app that runs in the browser with made-up events" />') },
};

// Installable app: manifest + service worker (opens offline with the last page it loaded).
export default defineConfig(({ mode }) => ({
  base: "./",
  define: { "import.meta.env.VITE_APP_VERSION": JSON.stringify(version) },
  // In development, /api goes to the server (npm start)
  server: { proxy: { "/api": "http://localhost:8080" } },
  ...(mode === "demo" ? { build: { outDir: "dist-demo" } } : {}),
  plugins: mode === "demo" ? [demo, vue()] : [
    vue(),
    VitePWA({
      registerType: "autoUpdate",
      manifest: {
        name: "Calendar",
        short_name: "Calendar",
        description: "Your calendars in one place",
        display: "standalone",
        background_color: "#111218",
        theme_color: "#111218",
        start_url: ".",
        icons: [
          { src: "icon.svg", sizes: "any", type: "image/svg+xml", purpose: "any" },
          { src: "icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
          { src: "icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
          { src: "icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
        ],
      },
      // sw-push.js (public/): reminders that come by Web Push while Calendar is closed
      workbox: { globPatterns: ["**/*.{js,css,html,svg,png,woff2}"], navigateFallbackDenylist: [/^\/api\//], importScripts: ["sw-push.js"] },
    }),
  ],
}));
