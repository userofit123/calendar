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

// The Android app's build (npm run build:android, into dist-android): the usual app, plus the phone's own account,
// which runs the server's calendar code inside the app (src/phone/). What that code needs from Node is swapped for the
// phone's own: its files in the app's storage, with the passwords in them encrypted by Android's keystore
// (CalendarSecretsPlugin.java), and the network through the app (CalendarHttpPlugin.java).
const phone = (f) => fileURLToPath(new URL(`src/phone/${f}`, import.meta.url));
const PHONE_NODE = { "node:fs": phone("fs.js"), "node:path": shim("path.js"), "node:crypto": shim("crypto.js") };
const PHONE_SERVER = { "./net.js": phone("net.js"), "./services.js": phone("services.js"), "./webpush.js": shim("webpush.js"), "./secrets.js": phone("secrets.js") };
const android = {
  name: "calendar-android",
  enforce: "pre",
  resolveId(source, importer) {
    if (PHONE_NODE[source]) return PHONE_NODE[source];
    if (PHONE_SERVER[source] && /[\\/]server[\\/]/.test(importer ?? "")) return PHONE_SERVER[source];
  },
  transformIndexHtml: { order: "pre", handler: (html) => html.replace('src="/src/main.js"', 'src="/src/phone/main.js"') },
};

// What every build has in common. The browsers it is made for are named here, so that an update of Vite doesn't leave out an
// older phone or tablet by itself. And esbuild makes the styles small: Vite's own tool puts a list of languages in place of
// :dir(), which breaks right to left where it was chosen for another language (test/build.test.js).
const build = { target: ["es2020", "chrome87", "edge88", "firefox78", "safari14"], cssMinify: "esbuild" };

// Installable app: manifest + service worker (opens offline with the last page it loaded).
export default defineConfig(({ mode }) => ({
  base: "./",
  define: { "import.meta.env.VITE_APP_VERSION": JSON.stringify(version) },
  // In development, /api goes to the server (npm start)
  server: { proxy: { "/api": "http://localhost:8080" } },
  build: { ...build, outDir: mode === "demo" ? "dist-demo" : mode === "android" ? "dist-android" : "dist" },
  plugins: mode === "demo" ? [demo, vue()] : mode === "android" ? [android, vue()] : [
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
        // installed from Chrome or Edge: .ics files and webcal:// links can open with it (src/core/incoming.js)
        file_handlers: [{ action: "./?open-file", accept: { "text/calendar": [".ics"] } }],
        protocol_handlers: [{ protocol: "webcal", url: "./?open=%s" }],
      },
      // sw-push.js (public/): reminders that come by Web Push while Calendar is closed
      workbox: { globPatterns: ["**/*.{js,css,html,svg,png,woff2}"], navigateFallbackDenylist: [/^\/api\//], importScripts: ["sw-push.js"] },
    }),
  ],
}));
