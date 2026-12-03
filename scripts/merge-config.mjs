#!/usr/bin/env node
/**
 * Merge config.plugins.toml + config.mcp.toml into $GROK_HOME/config.toml.
 * Upserts named tables by header; leaves unrelated tables/keys intact.
 * Backs up config.toml once before writing when content changes.
 *
 * Array-of-tables headers ([[name]]) are preserved as distinct segments and
 * are never collapsed by Map key collision.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..");

const grokDir = process.argv[2];
if (!grokDir) {
  console.error("Usage: node scripts/merge-config.mjs <GROK_HOME>");
  process.exit(1);
}

const destPath = path.join(grokDir, "config.toml");
const fragments = [
  path.join(repoRoot, "config.plugins.toml"),
  path.join(repoRoot, "config.mcp.toml"),
];

const ARRAY_HEADER = /^\s*\[\[([^\]]+)\]\]\s*(?:#.*)?$/;
const TABLE_HEADER = /^\s*\[([^\]]+)\]\s*(?:#.*)?$/;

/**
 * @typedef {{ kind: "preamble", body: string }
 *   | { kind: "table", name: string, array: boolean, body: string }} Segment
 */

/** @returns {Segment[]} */
function parseTomlSegments(text) {
  const lines = text.replace(/^\uFEFF/, "").split(/\r?\n/);
  /** @type {Segment[]} */
  const segments = [];
  let current = /** @type {null | { kind: "preamble" } | { kind: "table", name: string, array: boolean }} */ (
    { kind: "preamble" }
  );
  let buf = [];

  const flush = () => {
    if (!current) return;
    let body = buf.join("\n");
    if (current.kind === "preamble") {
      body = body.replace(/\n+$/, "");
      if (body.length) segments.push({ kind: "preamble", body: body + "\n" });
    } else {
      body = body.replace(/\n+$/, "") + "\n";
      segments.push({
        kind: "table",
        name: current.name,
        array: current.array,
        body,
      });
    }
    buf = [];
  };

  for (const line of lines) {
    const arr = line.match(ARRAY_HEADER);
    const tbl = !arr && line.match(TABLE_HEADER);
    if (arr || tbl) {
      flush();
      current = {
        kind: "table",
        name: (arr || tbl)[1],
        array: Boolean(arr),
      };
      buf.push(line);
    } else {
      buf.push(line);
    }
  }
  flush();
  return segments;
}

/** @param {Segment[]} segments */
function serialize(segments) {
  const parts = [];
  for (const seg of segments) {
    parts.push(seg.body.replace(/\n+$/, "") + "\n");
  }
  let out = parts.join("\n");
  if (out && !out.endsWith("\n")) out += "\n";
  return out;
}

/** Tables that key-merge (keep dest keys, overlay fragment). Others whole-replace. */
const KEY_MERGE_TABLES = new Set(["features", "plugins"]);

/**
 * Parse ordinary table body into ordered key → raw value text (right of `=`).
 * Header line is ignored; blank/comment-only lines are dropped.
 * @param {string} body
 * @returns {{ header: string, keys: Map<string, string>, order: string[] }}
 */
function parseTableKeys(body) {
  const lines = body.replace(/\r\n/g, "\n").split("\n");
  let header = "";
  /** @type {Map<string, string>} */
  const keys = new Map();
  /** @type {string[]} */
  const order = [];
  for (const line of lines) {
    if (!header) {
      const h = line.match(TABLE_HEADER) || line.match(ARRAY_HEADER);
      if (h) {
        header = line;
        continue;
      }
    }
    const m = line.match(/^\s*([A-Za-z0-9_-]+)\s*=\s*(.*?)\s*(?:#.*)?$/);
    if (!m) continue;
    const [, key, value] = m;
    if (!keys.has(key)) order.push(key);
    keys.set(key, value);
  }
  return { header, keys, order };
}

/** @param {string} raw */
function tryParseStringArray(raw) {
  const t = raw.trim();
  if (!t.startsWith("[") || !t.endsWith("]")) return null;
  const inner = t.slice(1, -1).trim();
  if (!inner) return [];
  /** @type {string[]} */
  const out = [];
  const re = /"((?:\\.|[^"\\])*)"|'((?:\\.|[^'\\])*)'/g;
  let m;
  while ((m = re.exec(inner))) {
    out.push(m[1] !== undefined ? m[1] : m[2]);
  }
  return out.length || /^\s*$/.test(inner) ? out : null;
}

/** @param {string[]} items */
function formatStringArray(items) {
  return `[${items.map((s) => JSON.stringify(s)).join(", ")}]`;
}

/**
 * Key-merge dest table with fragment: keep existing keys, overlay fragment keys.
 * For plugins.disabled, union unique names when both sides are string arrays.
 * @param {Segment} destSeg
 * @param {Segment} fragSeg
 * @returns {Segment}
 */
function keyMergeTable(destSeg, fragSeg) {
  const dest = parseTableKeys(destSeg.body);
  const frag = parseTableKeys(fragSeg.body);
  const order = [...dest.order];
  for (const key of frag.order) {
    if (!dest.keys.has(key)) order.push(key);
  }
  /** @type {Map<string, string>} */
  const merged = new Map(dest.keys);
  for (const [key, value] of frag.keys) {
    if (
      destSeg.name === "plugins" &&
      key === "disabled" &&
      merged.has("disabled")
    ) {
      const a = tryParseStringArray(merged.get("disabled"));
      const b = tryParseStringArray(value);
      if (a && b) {
        const seen = new Set();
        const union = [];
        for (const name of [...a, ...b]) {
          if (seen.has(name)) continue;
          seen.add(name);
          union.push(name);
        }
        merged.set(key, formatStringArray(union));
        continue;
      }
    }
    merged.set(key, value);
  }
  const header = frag.header || dest.header || `[${destSeg.name}]`;
  const lines = [header.replace(/\s+$/, "")];
  for (const key of order) {
    lines.push(`${key} = ${merged.get(key)}`);
  }
  return {
    kind: "table",
    name: destSeg.name,
    array: false,
    body: lines.join("\n") + "\n",
  };
}

/**
 * Remove every ordinary (non-array) table named `name` from dest.
 * @param {Segment[]} dest
 * @param {string} name
 * @returns {number} index of first removed slot, or -1
 */
function removeAllOrdinaryTables(dest, name) {
  let first = -1;
  for (let i = dest.length - 1; i >= 0; i--) {
    const s = dest[i];
    if (s.kind === "table" && !s.array && s.name === name) {
      first = i;
      dest.splice(i, 1);
    }
  }
  return first;
}

/**
 * Upsert non-array tables from fragment into dest segments.
 * Removes all existing ordinary instances of the table name, then inserts
 * key-merged (features/plugins) or whole-replaced body at the first prior slot
 * (or appends if the table was absent).
 * @param {Segment[]} dest
 * @param {Segment[]} frag
 */
function upsertTables(dest, frag) {
  for (const seg of frag) {
    if (seg.kind !== "table" || seg.array) {
      // Fragments should only use ordinary tables; skip anything else.
      if (seg.kind === "table") {
        console.warn(`!! skipping array table in fragment: [[${seg.name}]]`);
      }
      continue;
    }
    const existingIdx = dest.findIndex(
      (s) => s.kind === "table" && !s.array && s.name === seg.name
    );
    const prior =
      existingIdx >= 0
        ? dest[existingIdx]
        : null;
    const insertAt = removeAllOrdinaryTables(dest, seg.name);
    let nextSeg = { ...seg };
    if (prior && KEY_MERGE_TABLES.has(seg.name)) {
      nextSeg = keyMergeTable(prior, seg);
    }
    if (insertAt >= 0) {
      dest.splice(insertAt, 0, nextSeg);
    } else {
      dest.push(nextSeg);
    }
  }
}

let original = "";
try {
  original = fs.readFileSync(destPath, "utf8");
} catch (err) {
  if (err.code !== "ENOENT") throw err;
}

const merged = parseTomlSegments(original);

for (const fragPath of fragments) {
  if (!fs.existsSync(fragPath)) {
    console.error(`!! fragment missing: ${fragPath}`);
    process.exit(1);
  }
  const frag = parseTomlSegments(fs.readFileSync(fragPath, "utf8"));
  upsertTables(merged, frag);
}

const next = serialize(merged);
const prevNorm = original.replace(/\r\n/g, "\n");
const nextNorm = next.replace(/\r\n/g, "\n");

if (prevNorm === nextNorm) {
  console.log("    unchanged config.toml");
  process.exit(0);
}

fs.mkdirSync(grokDir, { recursive: true });
if (original !== "") {
  const backup = `${destPath}.bak.${Math.floor(Date.now() / 1000)}`;
  fs.copyFileSync(destPath, backup);
  console.log("    backed up existing config.toml");
}
fs.writeFileSync(destPath, next, "utf8");
console.log("    updated config.toml");
