/**
 * Builds documentation/site/index.html from the markdown in documentation/.
 *
 *   node tools/build_docs.mjs
 *
 * One self-contained page: a sidebar, every document as a section, and anchors
 * so a URL can point at a single heading. The output is committed, and CI fails
 * if it drifts from the markdown (same rule as play/).
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { marked } from 'marked';

const here = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(here, '..');
const DOCS = path.join(ROOT, 'documentation');
const OUT = path.join(DOCS, 'site');

/** Order matters: the index first, then the architecture, then the data pages. */
const ORDER = [
  'README.md',
  'architecture.md',
  'save-schema.md',
  'data/quests.md',
  'data/items.md',
  'data/enemies.md',
  'data/structures.md',
  'performance.md',
  'localisation.md',
];

function titleOf(markdown, fallback) {
  const match = markdown.match(/^#\s+(.+)$/m);
  return match ? match[1].trim() : fallback;
}

/** Strips the leading H1 — the section heading carries it. */
function bodyOf(markdown) {
  return markdown.replace(/^#\s+.+\n/, '');
}

/** `data/quests.md` -> `data-quests`, used for the section id and nav anchor. */
function slugOf(relative) {
  return relative.replace(/\.md$/, '').replace(/[\/_]/g, '-').replace(/^-/, '');
}

const files = ORDER.filter((relative) => fs.existsSync(path.join(DOCS, relative)));

const sections = files.map((relative) => {
  const markdown = fs.readFileSync(path.join(DOCS, relative), 'utf8');
  const slug = slugOf(relative);
  const title = titleOf(markdown, relative);
  const html = marked.parse(bodyOf(markdown), { mangle: false, headerIds: false });
  return { relative, slug, title, html };
});

const nav = sections
  .map((section) => `<a href="#${section.slug}">${section.title}</a>`)
  .join('\n        ');

const body = sections
  .map(
    (section) => `<section id="${section.slug}">
      <h2>${section.title}</h2>
      <p class="src">documentation/${section.relative}</p>
      ${section.html}
    </section>`,
  )
  .join('\n');

const page = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>Ashes of Eldervale · documentation</title>
<style>
  :root {
    --ink: #e8f0f2; --dim: #7e949c; --gold: #e8c479; --line: rgba(255,255,255,0.08);
    --bg: #0a1216; --panel: #101a1f; --code: #0d171b;
  }
  * { box-sizing: border-box; }
  body {
    margin: 0; background: var(--bg); color: var(--ink);
    font: 15px/1.65 ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif;
    display: grid; grid-template-columns: 260px 1fr; min-height: 100vh;
  }
  nav {
    position: sticky; top: 0; align-self: start; height: 100vh; overflow: auto;
    padding: 22px 18px; border-right: 1px solid var(--line); background: var(--panel);
  }
  nav h1 { font-size: 12px; letter-spacing: 0.18em; text-transform: uppercase; color: var(--gold); margin: 0 0 4px; }
  nav p { margin: 0 0 18px; font-size: 11px; color: var(--dim); }
  nav a {
    display: block; padding: 6px 8px; border-radius: 5px; color: var(--dim);
    text-decoration: none; font-size: 13px;
  }
  nav a:hover { background: rgba(232,196,121,0.08); color: var(--gold); }
  main { padding: 34px 40px 90px; max-width: 860px; }
  section { margin-bottom: 56px; scroll-margin-top: 20px; }
  h2 { font-size: 22px; margin: 0 0 2px; color: var(--gold); font-weight: 600; }
  .src { margin: 0 0 20px; font-size: 11px; color: var(--dim); font-family: ui-monospace, monospace; }
  h3 { font-size: 16px; margin: 26px 0 8px; }
  h4 { font-size: 14px; margin: 18px 0 6px; color: var(--dim); text-transform: uppercase; letter-spacing: 0.08em; }
  p { margin: 0 0 12px; }
  a { color: #8fd6ff; }
  code {
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12.5px;
    background: var(--code); padding: 1px 5px; border-radius: 4px; border: 1px solid var(--line);
  }
  pre { background: var(--code); border: 1px solid var(--line); border-radius: 8px; padding: 12px 14px; overflow: auto; }
  pre code { border: 0; padding: 0; background: none; }
  table { border-collapse: collapse; width: 100%; margin: 12px 0 18px; font-size: 13.5px; }
  th, td { text-align: left; padding: 7px 10px; border-bottom: 1px solid var(--line); vertical-align: top; }
  th { color: var(--gold); font-weight: 600; font-size: 12px; letter-spacing: 0.06em; text-transform: uppercase; }
  ul, ol { margin: 0 0 14px; padding-left: 22px; }
  li { margin-bottom: 5px; }
  hr { border: 0; border-top: 1px solid var(--line); margin: 26px 0; }
  @media (max-width: 760px) {
    body { grid-template-columns: 1fr; }
    nav { position: static; height: auto; border-right: 0; border-bottom: 1px solid var(--line); }
    main { padding: 22px 18px 60px; }
  }
</style>
</head>
<body>
<nav>
  <h1>Eldervale</h1>
  <p>documentation</p>
  ${nav}
  <p style="margin-top:18px"><a href="../../docs/">← back to the game</a></p>
</nav>
<main>
${body}
</main>
</body>
</html>
`;

fs.mkdirSync(OUT, { recursive: true });
fs.writeFileSync(path.join(OUT, 'index.html'), page);
console.log(`docs: wrote ${sections.length} sections to documentation/site/index.html`);
