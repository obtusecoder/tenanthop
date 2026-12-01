'use strict';
// Same rule as cleanUserAgent() in src/main.js (main.js needs Electron, so it is copied here for testing).
const fs = require('fs');
const path = require('path');
const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'main.js'), 'utf8');
const m = src.match(/return ua\.replace\((\/.*\/g), ''\);/);
if (!m) throw new Error('cleanUserAgent rule not found in main.js');
// eslint-disable-next-line no-eval
const re = eval(m[1]);
module.exports = { cleanUserAgentForTest: (ua) => ua.replace(re, '') };
