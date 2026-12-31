// Writes public/third-party-licenses.txt: the licenses of everything Calendar passes on with its own code, in the web
// app, the desktop app and the Android app. It goes along in every build, and Settings > About shows it.
//
//   (cd desktop && npm ci --ignore-scripts) && (cd android && npm ci --ignore-scripts) && node scripts/licenses.mjs
//
// Run it again after adding, removing or updating a package (test/licenses.test.js says when one is missing).
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.join(import.meta.dirname, "..");
const json = (f) => JSON.parse(fs.readFileSync(path.join(root, f), "utf8"));

// What ends up in the built web app: package.json also has the tools, which don't. The last five write small pieces
// of their own into it (the service worker and the script that starts it, the loader, the component helper, the module helpers).
export const WEB = ["vue", "@vue/runtime-dom", "@vue/runtime-core", "@vue/reactivity", "@vue/shared", "leaflet", "@fontsource-variable/inter",
  "workbox-core", "workbox-precaching", "workbox-routing", "workbox-strategies", "vite-plugin-pwa", "vite", "@vitejs/plugin-vue", "rolldown"];

// A wrapper's packages: the ones it depends on, and theirs. → { name: its folder in node_modules }
function needed(dir) {
  const { packages } = json(`${dir}/package-lock.json`), found = {};
  const add = (name, from) => {
    for (let at = from; ; at = at.slice(0, Math.max(0, at.lastIndexOf("/node_modules/")))) {
      const key = (at ? at + "/" : "") + "node_modules/" + name;
      if (packages[key]) {
        if (!found[key]) { found[key] = name; for (const d of Object.keys(packages[key].dependencies ?? {})) add(d, key); }
        return;
      }
      if (!at) return;
    }
  };
  for (const d of Object.keys(packages[""].dependencies)) add(d, "");
  return Object.fromEntries(Object.entries(found).map(([key, name]) => [name, `${dir}/${key}`]));
}
// Every package passed on → its folder.
export const shipped = () => ({ ...Object.fromEntries(WEB.map((n) => [n, "node_modules/" + n])), ...needed("desktop"),
  electron: "desktop/node_modules/electron", ...needed("android") });

// The Android app's Java parts, which aren't npm packages: all under the Apache License 2.0.
const APACHE = ["AndroidX (The Android Open Source Project)", "Kotlin standard library (JetBrains s.r.o. and Kotlin contributors)",
  "Kotlin coroutines (JetBrains s.r.o. and contributors)",
  "OkHttp and Okio (Square, Inc.)", "Apache Cordova (Copyright 2015-2020 The Apache Software Foundation. This product includes software developed at The Apache Software Foundation, http://www.apache.org/)"];

// OkHttp carries this list inside it, under another license than its own.
const SUFFIXES = `The Public Suffix List, https://publicsuffix.org/list/public_suffix_list.dat, is subject to the terms of the Mozilla Public License, v. 2.0: https://mozilla.org/MPL/2.0/`;

const HEAD = `Calendar uses other people's work. Thank you to all of them.

Data
- Maps and places: OpenStreetMap contributors, under the Open Database License. https://www.openstreetmap.org/copyright
- Jewish holidays and candle-lighting times: Hebcal.com, under CC BY 4.0. https://creativecommons.org/licenses/by/4.0/
- Other public holidays: Google's public holiday calendars.

Software and fonts
Each license below is for the parts named above it. The desktop app also contains Chromium, as part of Electron. Its licenses are at https://chromium.googlesource.com/chromium/src/+/main/LICENSE and, on Windows and Linux, in the file LICENSES.chromium.html in the app's folder.
`;

function licenseOf(name, dir) {
  const file = fs.readdirSync(path.join(root, dir)).find((f) => /^licen[sc]e(\.|$)/i.test(f));
  const p = json(`${dir}/package.json`);
  if (file) {
    // (Vite's goes on with the licenses of the packages it is built with, which stay behind)
    return fs.readFileSync(path.join(root, dir, file), "utf8").replace(/\r/g, "").split("\n# Licenses of bundled dependencies")[0].trim();
  }
  if (p.license !== "MIT") throw new Error(`${name} has no license file (${p.license}): add its text by hand`);
  const by = typeof p.author === "string" ? p.author : p.author?.name;
  return MIT.replace("BY", by ?? `the authors of ${name}`);
}
const MIT = `The MIT License (MIT)

Copyright (c) BY

Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.`;

function write() {
  const parts = new Map(); // a license's text → what it is for
  const put = (text, name) => parts.set(text, [...(parts.get(text) ?? []), name]);
  for (const [name, dir] of Object.entries(shipped())) {
    if (!fs.existsSync(path.join(root, dir))) throw new Error(`${dir} isn't installed: see the top of this file`);
    put(licenseOf(name, dir), name);
  }
  const text = (f) => fs.readFileSync(path.join(import.meta.dirname, "licenses", f), "utf8").trim();
  put(text("unicode.txt"), "Unicode CLDR (the names Windows gives time zones)");
  // (rolldown carries these helpers inside it, and puts them in the build for older browsers)
  put(text("oxc-runtime.txt"), "@oxc-project/runtime");
  for (const name of APACHE) put(text("apache-2.0.txt"), name);
  put(SUFFIXES, "Public Suffix List, as part of OkHttp");
  const line = "=".repeat(40);
  const out = HEAD + [...parts].map(([t, names]) => `\n${line}\n${names.map((n) => `- ${n}\n`).join("")}${line}\n\n${t}\n`).join("");
  fs.writeFileSync(path.join(root, "public/third-party-licenses.txt"), out);
  console.log(`public/third-party-licenses.txt: ${parts.size} licenses, ${out.length} characters`);
}
if (process.argv[1] === fileURLToPath(import.meta.url)) write();
