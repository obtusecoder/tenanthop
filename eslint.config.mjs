// The code checker (ESLint). It catches mistakes such as a name used before it exists, a
// duplicate key, code that can never run, or something defined and never used.
// Run it with: npm run lint   (the release build runs it too, and fails on any problem).
// No plugins, so nothing extra is installed into the app for it.

import { readdirSync, readFileSync } from 'node:fs';

// The window's files (src/renderer) are plain scripts that share one set of names, loaded in
// order by index.html. So each file may use what the others declare at the top level.
// (test/window-files.test.js checks every shared name is declared once and used.)
const WINDOW = 'src/renderer';
const windowFiles = readdirSync(WINDOW).filter((f) => f.endsWith('.js'));
const declared = (file) =>
  [...readFileSync(`${WINDOW}/${file}`, 'utf8').matchAll(/^(?:async )?function\*? ?([A-Za-z_$][\w$]*)|^(?:const|let|class) ([A-Za-z_$][\w$]*)/gm)].map((m) => m[1] || m[2]);
const sharedFrom = (file) => Object.fromEntries(windowFiles.filter((f) => f !== file).flatMap(declared).map((n) => [n, 'readonly']));

const node = {
  require: 'readonly',
  module: 'writable',
  exports: 'writable',
  process: 'readonly',
  Buffer: 'readonly',
  __dirname: 'readonly',
  __filename: 'readonly',
  console: 'readonly',
  setTimeout: 'readonly',
  clearTimeout: 'readonly',
  setInterval: 'readonly',
  clearInterval: 'readonly',
  setImmediate: 'readonly',
  clearImmediate: 'readonly',
  queueMicrotask: 'readonly',
  structuredClone: 'readonly',
  URL: 'readonly',
  URLSearchParams: 'readonly',
  AbortController: 'readonly',
  AbortSignal: 'readonly',
  Response: 'readonly',
  Request: 'readonly',
  Headers: 'readonly',
  ReadableStream: 'readonly',
  TextEncoder: 'readonly',
  TextDecoder: 'readonly',
  fetch: 'readonly',
  atob: 'readonly',
  btoa: 'readonly',
};

const browser = {
  window: 'readonly',
  document: 'readonly',
  navigator: 'readonly',
  location: 'readonly',
  localStorage: 'readonly',
  sessionStorage: 'readonly',
  console: 'readonly',
  setTimeout: 'readonly',
  clearTimeout: 'readonly',
  setInterval: 'readonly',
  clearInterval: 'readonly',
  queueMicrotask: 'readonly',
  requestAnimationFrame: 'readonly',
  cancelAnimationFrame: 'readonly',
  ResizeObserver: 'readonly',
  MutationObserver: 'readonly',
  IntersectionObserver: 'readonly',
  getComputedStyle: 'readonly',
  HTMLElement: 'readonly',
  HTMLInputElement: 'readonly',
  Node: 'readonly',
  Event: 'readonly',
  CustomEvent: 'readonly',
  KeyboardEvent: 'readonly',
  MouseEvent: 'readonly',
  InputEvent: 'readonly',
  CSS: 'readonly',
  matchMedia: 'readonly',
  URL: 'readonly',
  URLSearchParams: 'readonly',
  Blob: 'readonly',
  FileReader: 'readonly',
  Image: 'readonly',
  DOMParser: 'readonly',
  DOMException: 'readonly',
  Intl: 'readonly',
};

const rules = {
  'no-undef': 'error',
  'no-unused-vars': ['error', { args: 'none', caughtErrors: 'none' }],
  'no-unreachable': 'error',
  'no-dupe-keys': 'error',
  'no-redeclare': 'error',
  'no-self-assign': 'error',
  'no-cond-assign': 'error',
  'no-constant-condition': ['error', { checkLoops: false }],
  'no-fallthrough': 'error',
  'no-duplicate-case': 'error',
  'no-empty': ['error', { allowEmptyCatch: true }],
  'no-dupe-else-if': 'error',
  'no-unsafe-finally': 'error',
  'no-async-promise-executor': 'error',
  'no-unsafe-optional-chaining': 'error',
  'no-loss-of-precision': 'error',
  'no-self-compare': 'error',
  'no-template-curly-in-string': 'error',
  'no-unused-private-class-members': 'error',
  'use-isnan': 'error',
  'valid-typeof': 'error',
  eqeqeq: ['error', 'smart'],
};

export default [
  { ignores: ['dist/**', 'node_modules/**'] },
  // The app's own code, and the tests: Node (Electron's main side).
  { files: ['src/**/*.js', 'test/**/*.js'], languageOptions: { ecmaVersion: 2024, sourceType: 'commonjs', globals: node }, rules },
  // The window: plain browser scripts. A name a file declares at the top level is for the others
  // too, so "never used" is only checked inside functions here.
  { files: ['src/renderer/**/*.js'], languageOptions: { sourceType: 'script', globals: browser }, rules: { 'no-unused-vars': ['error', { vars: 'local', args: 'none', caughtErrors: 'none' }] } },
  ...windowFiles.map((f) => ({ files: [`${WINDOW}/${f}`], languageOptions: { globals: sharedFrom(f) } })),
  // Runs inside Microsoft's pages, before they load.
  { files: ['src/tab-preload.js'], languageOptions: { globals: { ...node, ...browser } } },
  // Screen checks: Node, plus code that runs inside the page.
  { files: ['test/ui/**/*.js', 'test/electron/**/*.js'], languageOptions: { globals: { ...node, ...browser } } },
  { files: ['eslint.config.mjs'], languageOptions: { sourceType: 'module' } },
];
