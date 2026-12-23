import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { isAbsolute, relative } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = "/src/main/kotlin/";

export function readLcov(text, root = process.cwd()) {
  const files = new Map();
  let lines;
  for (const row of text.split(/\r?\n/)) {
    if (row.startsWith("SF:")) {
      const path = row.slice(3);
      const name = (isAbsolute(path) ? relative(root, path) : path).replaceAll("\\", "/");
      lines = files.get(name) ?? new Map();
      files.set(name, lines);
    } else if (row.startsWith("DA:")) {
      const [number, hits] = row.slice(3).split(",").map(Number);
      lines.set(number, lines.get(number) === true || hits > 0);
    }
  }
  return files;
}

// Kover names a file by its package, so `locate` finds it in the repository. It returns nothing for code that isn't shipped.
export function readKover(xml, locate = inMainSources(trackedFiles())) {
  const files = new Map();
  for (const [, folder, body] of xml.matchAll(/<package name="([^"]*)">(.*?)<\/package>/gs)) {
    for (const [, name, rows] of body.matchAll(/<sourcefile name="([^"]*)">(.*?)<\/sourcefile>/gs)) {
      const path = locate(folder ? `${folder}/${name}` : name);
      if (!path) continue;
      const lines = new Map();
      for (const [, number, hits] of rows.matchAll(/<line nr="(\d+)"[^>]*? ci="(\d+)"/g)) {
        lines.set(Number(number), hits !== "0");
      }
      files.set(path, lines);
    }
  }
  return files;
}

function trackedFiles() {
  return execFileSync("git", ["ls-files", "-z", "*.kt"], { encoding: "utf8", maxBuffer: 2 ** 26 }).split("\0");
}

export function inMainSources(tracked) {
  const shipped = new Map(tracked.filter(path => path.includes(ROOT)).map(path => [path.split(ROOT)[1], path]));
  return path => shipped.get(path);
}

export function addedLines(patch) {
  const added = [];
  let line = 0;
  for (const text of patch.split("\n")) {
    const hunk = /^@@ -\S+ \+(\d+)/.exec(text);
    if (hunk) line = Number(hunk[1]);
    else if (text.startsWith("+")) added.push(line++);
    else if (text.startsWith(" ")) line++;
  }
  return added;
}

export function ranges(numbers) {
  const found = [];
  for (const number of numbers) {
    const last = found.at(-1);
    if (last && number === last[1] + 1) last[1] = number;
    else found.push([number, number]);
  }
  return found.map(([from, to]) => (from === to ? `${from}` : `${from}-${to}`)).join(", ");
}

function untested(files, { filename, changes, patch }) {
  const covered = files.get(filename);
  if (!covered || changes === 0) return [];
  if (patch === undefined) return [`| \`${filename}\` | too large a change for GitHub to list |`];
  const lines = addedLines(patch).filter(number => covered.get(number) === false);
  return lines.length > 0 ? [`| \`${filename}\` | ${ranges(lines)} |`] : [];
}

export function summary(files, changed = []) {
  const title = "## Test coverage\n\n";
  const lines = [...files.values()].flatMap(covered => [...covered.values()]);
  if (lines.length === 0) return `${title}The coverage report has no code in it.\n`;
  const percent = ((100 * lines.filter(Boolean).length) / lines.length).toFixed(1);
  const total = `${title}The unit tests run ${percent}% of ${lines.length.toLocaleString("en-GB")} lines of code. This is information, not a target.\n`;
  if (!changed.some(({ filename }) => files.has(filename))) return total;
  const rows = changed.flatMap(file => untested(files, file));
  if (rows.length === 0) return `${total}\nThe unit tests run every line of code this PR adds or changes.\n`;
  return `${total}\nLines this PR adds or changes that no unit test runs:\n\n| File | Lines |\n|---|---|\n${rows.join("\n")}\n`;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [report, changes] = process.argv.slice(2);
  const text = readFileSync(report, "utf8");
  const changed = changes ? JSON.parse(readFileSync(changes, "utf8")).flat() : [];
  console.log(summary(report.endsWith(".xml") ? readKover(text) : readLcov(text), changed));
}
