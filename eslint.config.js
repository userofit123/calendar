// The linter: only rules that find real mistakes, nothing about style. npm test runs it first; `npm run lint` runs it alone.
import js from "@eslint/js";
import vue from "eslint-plugin-vue";
import globals from "globals";

// A name that hides a function of the same name further out, and is then called: what is called isn't the function that was
// meant, and it fails only once someone gets there. (ESLint's own no-shadow reports every name used twice, a hundred here.)
const isFunction = (v) => v.defs.some((d) => d.type === "FunctionName" || d.type === "ImportBinding" || (d.type === "Variable" && /Function/.test(d.node.init?.type)));
function outer(v, scope) {
  for (let up = scope.upper; up; up = up.upper) { const found = up.set.get(v.name); if (found?.defs.length) return found; }
}
const hiddenFunction = { create: (context) => ({ "Program:exit"() {
  for (const scope of context.sourceCode.scopeManager.scopes) for (const v of scope.variables) {
    const hidden = v.defs.length && !isFunction(v) ? outer(v, scope) : null;
    if (!hidden || !isFunction(hidden)) continue;
    for (const { identifier: at } of v.references) if (at.parent.type === "CallExpression" && at.parent.callee === at)
      context.report({ node: at, message: `'${v.name}' is the one of line ${v.identifiers[0].loc.start.line} here, not the function of line ${hidden.identifiers[0].loc.start.line}. Give one of them another name.` });
  }
} }) };

const browser = globals.browser, node = globals.node;
export default [
  { ignores: ["dist*/", "data/", "workflow/", "desktop/dist/", "desktop/build/", "android/www/", "android/android/"] },
  js.configs.recommended,
  ...vue.configs["flat/essential"],
  { plugins: { calendar: { rules: { "hidden-function": hiddenFunction } } }, rules: {
    "calendar/hidden-function": "error",
    "no-unused-vars": ["error", { args: "none", caughtErrors: "none", ignoreRestSiblings: true }],
    "no-empty": ["error", { allowEmptyCatch: true }],
    // matters of taste
    "no-control-regex": "off", "no-useless-escape": "off", "preserve-caught-error": "off", "vue/multi-word-component-names": "off",
  } },
  { files: ["src/**"], languageOptions: { globals: browser } },
  { files: ["public/**"], languageOptions: { globals: globals.serviceworker } },
  { files: ["server/**", "scripts/**", "desktop/**", "android/*.mjs", "*.js"], languageOptions: { globals: node } },
  // (these also hold code that runs in a page)
  { files: ["test/**", "e2e/**", "scripts/*.cjs", "desktop/preload.js"], languageOptions: { globals: { ...node, ...browser } } },
  // (a test loads a module again under the same names)
  { files: ["test/**"], rules: { "calendar/hidden-function": "off" } },
  { files: ["**/*.cjs", "desktop/*.js"], languageOptions: { sourceType: "commonjs" } },
];
