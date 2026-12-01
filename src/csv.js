'use strict';
// Minimal CSV reader/writer (RFC 4180 style: quotes, commas and new lines inside cells).

function parseCSV(text) {
  const rows = [];
  let row = [];
  let cell = '';
  let inQuotes = false;
  const s = String(text).replace(/^﻿/, ''); // strip Excel's BOM

  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (inQuotes) {
      if (ch === '"') {
        if (s[i + 1] === '"') {
          cell += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(cell);
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && s[i + 1] === '\n') i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }
  if (cell !== '' || row.length) {
    row.push(cell);
    rows.push(row);
  }
  // Drop completely empty lines.
  return rows.filter((r) => r.some((c) => c.trim() !== ''));
}

function escapeCell(value, { guardFormula = true } = {}) {
  let v = value == null ? '' : String(value);
  // Stop spreadsheet apps treating a cell as a formula when the file is opened.
  if (guardFormula && /^[=+\-@\t\r]/.test(v)) v = "'" + v;
  if (/[",\r\n]/.test(v) || /^\s|\s$/.test(v)) v = '"' + v.replace(/"/g, '""') + '"';
  return v;
}

function unguard(value) {
  return /^'[=+\-@\t\r]/.test(value) ? value.slice(1) : value;
}

module.exports = { parseCSV, escapeCell, unguard };
