#!/usr/bin/env node
// dyld.kr 블로그 글을 writing/ 정적 페이지로 옮긴다.
// 실행: node tools/sync-writing.mjs --src <articles 폴더> --public <dyld.kr public 폴더>
import { copyFileSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import matter from "gray-matter";
import { Marked } from "marked";

const SITE = "https://uzysjung.github.io";
const ORIGIN = "https://dyld.kr";
const AUTHOR = "정재훈";
const LIST_TITLE = "블로그";
const LIST_DESCRIPTION = "조직을 운영하는 방식과 AI에게 일을 맡기는 방식에 대해 쓴 글";

// 옮기지 않는 문단(DYLD 솔루션 · 문의 유도). 원문과 한 글자라도 다르면 실행이 멈춘다.
const CTA_PARAGRAPHS = {
  "organization-os-and-ai-harness": [
    "DYLD의 [AI 교육과 워크숍](/solutions/ai-enablement)은 이런 실제 업무 적용과 내부 개선 역량을 목표로 합니다. 기술팀뿐 아니라 업무 담당자와 리더가 함께 같은 기준을 이해해야 운영이 특정 개인에게 의존하지 않습니다.",
  ],
};

// 개인 사이트에서는 회사 이름 대신 글쓴이 본인으로 적는다. 원문이 바뀌어 못 찾으면 멈춘다.
const REPLACEMENTS = {
  "organization-os-and-ai-harness": [
    ["DYLD는 이 공통점을", "저는 이 공통점을"],
    ["설계하기 위한 DYLD의 구조적 해석입니다", "설계하기 위한 저의 구조적 해석입니다"],
  ],
  "ai-coding-product-judgment": [
    ["그래서 DYLD는 업무를 바꿀 때", "그래서 저는 업무를 바꿀 때"],
  ],
};

const { values } = parseArgs({ options: { src: { type: "string" }, public: { type: "string" } } });
if (!values.src || !values.public) {
  console.error("사용법: node tools/sync-writing.mjs --src <articles 폴더> --public <public 폴더>");
  process.exit(2);
}
const toolsDir = dirname(fileURLToPath(import.meta.url));
const outDir = resolve(toolsDir, "..", "writing");
const srcDir = resolve(values.src);
const publicDir = resolve(values.public);
const template = (name) => readFileSync(join(toolsDir, "templates", name), "utf8");

const escapeHtml = (value) => String(value).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const fill = (source, data) => source.replace(/\{\{(\w+)\}\}/g, (_, key) => {
  if (!(key in data)) throw new Error(`템플릿 자리표시에 값이 없음: ${key}`);
  return data[key];
});
const day = (value) => (value instanceof Date ? value.toISOString() : String(value)).slice(0, 10);
const dayText = (iso) => iso.replaceAll("-", ".");

const posts = readdirSync(srcDir)
  .filter((name) => name.endsWith(".md"))
  .sort()
  .map((name) => {
    // 옵션 객체를 넘기면 gray-matter 캐시를 쓰지 않는다.
    const { data, content } = matter(readFileSync(join(srcDir, name), "utf8"), {});
    for (const key of ["title", "description", "publishedAt", "category", "canonical"]) {
      if (!data[key]) throw new Error(`${name}: frontmatter ${key} 없음`);
    }
    return { slug: name.slice(0, -3), data, content, date: day(data.publishedAt) };
  })
  .sort((a, b) => b.date.localeCompare(a.date) || a.slug.localeCompare(b.slug));
if (posts.length === 0) throw new Error(`글이 없음: ${srcDir}`);
const slugs = new Set(posts.map((post) => post.slug));

rmSync(outDir, { recursive: true, force: true });
mkdirSync(join(outDir, "assets"), { recursive: true });

const assets = new Map(); // 파일 이름 -> 원본 경로
const asset = (sitePath) => {
  const from = join(publicDir, decodeURI(sitePath));
  const name = basename(from);
  if (assets.has(name) && assets.get(name) !== from) throw new Error(`그림 파일 이름이 겹침: ${name}`);
  if (!assets.has(name)) {
    copyFileSync(from, join(outDir, "assets", name));
    assets.set(name, from);
  }
  return `/writing/assets/${encodeURI(name)}`;
};

const jpegWidth = (file) => {
  const buf = readFileSync(file);
  for (let i = 2; i + 9 < buf.length; i += 2 + buf.readUInt16BE(i + 2)) {
    const marker = buf[i + 1];
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) return buf.readUInt16BE(i + 7);
  }
  throw new Error(`JPEG 크기를 읽지 못함: ${file}`);
};

const hero = (sitePath) => {
  if (!sitePath) return "";
  const src = asset(sitePath);
  const ext = extname(sitePath);
  const stem = sitePath.slice(0, -ext.length);
  const names = new Set(readdirSync(join(publicDir, dirname(sitePath))));
  const variants = [480, 768].filter((w) => names.has(`${basename(stem)}-${w}w${ext}`)).map((w) => `${asset(`${stem}-${w}w${ext}`)} ${w}w`);
  const srcset = variants.length
    ? ` srcset="${[...variants, `${src} ${jpegWidth(join(publicDir, sitePath))}w`].join(", ")}" sizes="(min-width: 760px) 850px, calc(100vw - 40px)"`
    : "";
  return `<figure class="article-hero"><img src="${src}"${srcset} alt=""></figure>`;
};

const counts = { article: 0, site: 0, image: 0 };
const rewrite = (href) => {
  const path = href.startsWith(`${ORIGIN}/blog/`) ? href.slice(ORIGIN.length) : href;
  if (!path.startsWith("/") || path.startsWith("//")) return href;
  const [, clean, suffix] = /^([^?#]*)(.*)$/.exec(path);
  const slug = /^\/blog\/([^/]+)\/?$/.exec(clean)?.[1];
  if (slug && slugs.has(slug)) {
    counts.article += 1;
    return `/writing/${slug}/${suffix}`;
  }
  if (/\.(png|jpe?g|gif|svg|webp)$/i.test(clean)) {
    counts.image += 1;
    return asset(clean) + suffix;
  }
  counts.site += 1;
  return ORIGIN + path;
};

const render = (markdown) => {
  const ids = new Map();
  const headingId = (html) => {
    const base = html.replace(/<[^>]*>/g, "").replace(/&#?\w+;/g, " ").trim().toLowerCase()
      .replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-|-$/g, "") || "section";
    const n = (ids.get(base) ?? 0) + 1;
    ids.set(base, n);
    return n === 1 ? base : `${base}-${n}`;
  };
  const marked = new Marked({ gfm: true });
  marked.use({
    walkTokens: (token) => {
      if (token.type === "link" || token.type === "image") token.href = rewrite(token.href);
    },
    renderer: {
      heading({ tokens, depth }) {
        const html = this.parser.parseInline(tokens);
        const id = depth === 2 || depth === 3 ? ` id="${headingId(html)}"` : "";
        return `<h${depth}${id}>${html}</h${depth}>\n`;
      },
      code({ text, lang }) {
        const language = (lang ?? "").trim().split(/\s+/)[0];
        const attr = language ? ` class="language-${escapeHtml(language)}"` : "";
        return `<pre class="article-code" tabindex="0"><code${attr}>${escapeHtml(text)}\n</code></pre>\n`;
      },
    },
  });
  return marked.parse(markdown).replace(/<table>[\s\S]*?<\/table>/g, (table) => `<div class="article-table-wrap" tabindex="0">${table}</div>`);
};

const removed = [];
const items = [];
for (const { slug, data, content, date } of posts) {
  let body = content.trim();
  for (const paragraph of CTA_PARAGRAPHS[slug] ?? []) {
    const block = `${paragraph}\n\n`;
    if (!body.includes(block)) throw new Error(`${slug}: 빼기로 한 문단이 원문에 없음. CTA_PARAGRAPHS 확인 필요`);
    body = body.replace(block, "");
    removed.push({ slug, paragraph });
  }
  for (const [from, to] of REPLACEMENTS[slug] ?? []) {
    if (!body.includes(from)) throw new Error(`${slug}: 바꾸기로 한 문장이 원문에 없음. REPLACEMENTS 확인 필요: ${from}`);
    body = body.replace(from, to);
  }
  mkdirSync(join(outDir, slug), { recursive: true });
  writeFileSync(join(outDir, slug, "index.html"), fill(template("article.html"), {
    title: escapeHtml(data.title),
    description: escapeHtml(data.description),
    canonical: escapeHtml(data.canonical),
    url: `${SITE}/writing/${slug}/`,
    ogImage: data.ogImage ? SITE + asset(data.ogImage) : "",
    category: escapeHtml(data.category),
    author: AUTHOR,
    date,
    dateText: dayText(date),
    hero: hero(data.heroImage),
    content: render(body).trimEnd(),
  }));
  items.push([
    `      <li class="article-item">`,
    `        <h2 class="article-item-title"><a href="/writing/${slug}/">${escapeHtml(data.title)}</a></h2>`,
    `        <p class="article-item-description">${escapeHtml(data.description)}</p>`,
    `        <p class="article-item-meta"><time class="article-date" datetime="${date}">${dayText(date)}</time> <span class="article-category">${escapeHtml(data.category)}</span></p>`,
    `      </li>`,
  ].join("\n"));
}

const newestOg = posts.find((post) => post.data.ogImage)?.data.ogImage;
writeFileSync(join(outDir, "index.html"), fill(template("list.html"), {
  title: LIST_TITLE,
  description: LIST_DESCRIPTION,
  url: `${SITE}/writing/`,
  ogImage: newestOg ? SITE + asset(newestOg) : "",
  items: items.join("\n"),
}));

console.log(`글 ${posts.length}편, 그림 ${assets.size}개`);
console.log(`바꾼 링크: 글 ${counts.article}, dyld.kr 절대 주소 ${counts.site}, 그림 ${counts.image}`);
for (const { slug, paragraph } of removed) console.log(`뺀 문단 [${slug}] ${paragraph}`);
