export function searchKey(value) {
  return String(value).normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

export function searchRows(rows, query, limit, label = row => row.name) {
  const key = searchKey(query);
  const words = key.split(" ").filter(Boolean);
  const scored = [];
  for (const row of rows) {
    const candidate = searchKey(label(row));
    if (words.every(word => candidate.includes(word))) {
      scored.push({row, score: candidate === key ? 0 : candidate.startsWith(key) ? 1 : 2});
    }
  }
  scored.sort((a, b) => a.score - b.score);
  return {matches: scored.length, results: scored.slice(0, limit).map(entry => entry.row)};
}

// LegendKeeper exports use both ATX headings and underlined titles.
export function indexMarkdown(source) {
  const lines = source.replace(/^\uFEFF/, "").split(/\r?\n/);
  const headings = [];
  let fence = "";
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const marker = line.match(/^ {0,3}(`{3,}|~{3,})/)?.[1];
    if (marker) {
      if (!fence) fence = marker;
      else if (marker.startsWith(fence) && /^ {0,3}(?:`+|~+)\s*$/.test(line)) fence = "";
      continue;
    }
    if (fence) continue;
    const heading = line.match(/^ {0,3}(#{1,6})\s+(.+?)\s*#*\s*$/);
    if (heading) {
      headings.push({name: heading[2], level: heading[1].length, line: i + 1, bodyStart: i + 1});
    } else if (/^ {0,3}(?:-{3,}|={3,})\s*$/.test(lines[i + 1] ?? "")
      && /^\s*[\p{L}\p{N}`*_[]/u.test(line) && !/^\s*(?:[-*+] |\d+\. |\*\*[^*]+:\*\*)/.test(line)) {
      const level = lines[i + 1].trimStart().startsWith("=") ? 1 : 2;
      headings.push({name: line.trim(), level, line: i + 1, bodyStart: i + 2});
      i++;
    }
  }
  const parents = [];
  const rows = headings.map(({name, level, line, bodyStart}, i) => {
    while (parents.at(-1)?.level >= level) parents.pop();
    const section = parents.map(row => row.name).join(" / ");
    parents.push({name, level});
    return {name, section, line, endLine: headings[i + 1]?.line - 1 || lines.length, bodyStart};
  });
  return {lines, rows};
}

export function rulePassages(source, query, {limit = 4, excerpt = true, line} = {}) {
  const {lines, rows} = indexMarkdown(source);
  const candidates = line ? rows.filter(row => row.line === line) : rows;
  const {matches, results} = searchRows(candidates, query, limit);
  return {matches, results: results.map(({name, section, line, endLine, bodyStart}) => {
    const entry = {name, section, line, endLine};
    if (excerpt) {
      const text = lines.slice(bodyStart, endLine).filter(text => !text.trimStart().startsWith('<div data-node-type="extension"'))
        .join("\n").trim().replace(/\n+\s*(?:\* \* \*|---)\s*$/, "");
      entry.excerpt = text.slice(0, 4500);
      if (entry.excerpt.length < text.length) entry.truncated = true;
    }
    return entry;
  })};
}
