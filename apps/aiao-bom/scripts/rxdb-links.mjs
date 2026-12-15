/**
 * 需求文档里指向 aiao-io/rxdb 的 URL 的提取与分类。
 *
 * 提取不再手写正则切 Markdown：用 GFM 解析器（mdast-util-from-markdown + micromark-extension-gfm）拿到 GitHub 会渲染成
 * 链接的全部地址——`link`（行内链接、`<…>` 自动链接、GFM 裸 URL 自动链接）、`image`、`definition`（引用式定义）的
 * `url`，以及 `html` 节点里的 `href` / `src`。不会渲染成链接、但出现在文档里的地址另外补扫：`code`、`inlineCode` 的
 * 文本与 frontmatter 里的每个字符串值。
 *
 * 每个地址再按 urlsInText 切分：GFM 的裸 URL 自动链接会把紧跟的中文正文、甚至用 `，` 或 `;` 连着的下一个 URL 一起
 * 吞进同一个链接，不切开就会误报或漏检第二个 URL。判定统一用 `new URL()`，见 classifyRxdbUrl。
 */

import { fromMarkdown } from 'mdast-util-from-markdown';
import { gfmFromMarkdown } from 'mdast-util-gfm';
import { gfm } from 'micromark-extension-gfm';
import { visit } from 'unist-util-visit';
import { isScalar, LineCounter, parseDocument, visit as visitYaml } from 'yaml';

const FRONTMATTER = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/;
/** 一个 URL 的开头：`http://`、`https://` 或协议相对的 `//`。 */
const URL_START = /(?:https?:)?\/\//gi;
/** 空白与非 ASCII 之外的连续字符；URL 在空白或任何非 ASCII 字符处截断。 */
const ASCII_RUN = /[!-~]+/g;
const TRAILING_PUNCTUATION = /[!-/:-@[-`{-~]+$/;
const HTML_URL_ATTRIBUTE = /\b(?:href|src)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/gi;
const SHA = /^[0-9a-f]{40}$/;
/** `pull/<N>` 后面允许的 GitHub 子页（白名单写死）；`issues/<N>` 没有子页。 */
const PULL_SUBPAGES = new Set(['files', 'commits', 'checks']);

/**
 * 从一段文本里切出 URL：先在空白或非 ASCII 字符处截断，再在每个 URL 开头处切开（相连的多个 URL 各自成段），
 * 最后反复去掉结尾的 ASCII 标点。
 * @param {string} text 任意文本（代码、frontmatter 字符串值、解析器给出的链接地址）
 * @returns {Array<{ url: string, index: number }>} URL 及其在 text 里的起始位置
 */
export function urlsInText(text) {
  const results = [];
  for (const run of text.matchAll(ASCII_RUN)) {
    const starts = [...run[0].matchAll(URL_START)].map(match => match.index);
    starts.forEach((start, i) => {
      const url = run[0].slice(start, starts[i + 1]).replace(TRAILING_PUNCTUATION, '');
      if (url.replace(URL_START, '') !== '') results.push({ url, index: run.index + start });
    });
  }
  return results;
}

/**
 * 判定一个 URL 是不是指向 aiao-io/rxdb，以及是哪一类引用。
 *
 * `new URL()` 解析，协议相对的 `//…` 按 https 补全；路径一律取 `pathname`，`..`、`%2e%2e` 已被归一化，
 * `pull/275/../../blob/main/a.md` 按它实际指向的文件引用判定；host 转小写、`www.` 视为同一 host，只认 github.com 与
 * raw.githubusercontent.com；路径前两段必须是 aiao-io/rxdb（大小写不敏感）。之后：
 * - 文件引用：github.com 的 `blob` / `tree` / `raw/<ref>`（`tree/<ref>` 不带路径也算）、raw.githubusercontent.com 的
 *   `<ref>`，必须钉登记过的 40 位 SHA；
 * - 非文件引用（放行）：仓库根、`pull/<N>`（及白名单子页 `files` / `commits` / `checks`）、`issues/<N>`、
 *   `commit/<40 位 SHA>`，段数写死；
 * - 其它写法一律「无法识别」，不默认放行。
 * @param {string} candidate urlsInText 切出来的 URL
 * @returns {{ kind: 'none' } | { kind: 'file', ref: string } | { kind: 'other' } | { kind: 'unknown', detail: string }} 分类
 */
export function classifyRxdbUrl(candidate) {
  let url;
  try {
    url = new URL(candidate.startsWith('//') ? `https:${candidate}` : candidate);
  } catch {
    return { kind: 'none' };
  }
  const host = url.hostname.toLowerCase().replace(/^www\./, '');
  const [owner, repo, ...rest] = url.pathname.split('/').slice(1);
  const isRxdb = owner?.toLowerCase() === 'aiao-io' && repo?.toLowerCase() === 'rxdb';
  if (!/^https?:$/.test(url.protocol) || !isRxdb) return { kind: 'none' };
  const segments = rest.filter(segment => segment !== '');
  if (host === 'raw.githubusercontent.com') {
    return segments.length > 0 ? { kind: 'file', ref: decodeURIComponent(segments[0]) } : unknown(segments);
  }
  if (host !== 'github.com') return { kind: 'none' };
  const [kind, ref] = segments;
  if (segments.length === 0) return { kind: 'other' };
  if (/^(?:blob|tree|raw)$/i.test(kind) && ref !== undefined) return { kind: 'file', ref: decodeURIComponent(ref) };
  const number = /^\d+$/.test(ref ?? '');
  if (number && /^issues$/i.test(kind) && segments.length === 2) return { kind: 'other' };
  if (
    number &&
    /^pull$/i.test(kind) &&
    (segments.length === 2 || (segments.length === 3 && PULL_SUBPAGES.has(segments[2])))
  ) {
    return { kind: 'other' };
  }
  if (segments.length === 2 && /^commit$/i.test(kind) && SHA.test(ref)) return { kind: 'other' };
  return unknown(segments);
}

const unknown = segments => ({ kind: 'unknown', detail: segments.join('/') });

/** 一个节点里能找到 URL 的文本：链接类节点取 url，html 取 href / src，代码取全文。 */
function nodeTexts(node) {
  if (node.type === 'link' || node.type === 'image' || node.type === 'definition') return [node.url];
  if (node.type === 'code' || node.type === 'inlineCode') return [node.value];
  if (node.type === 'html')
    return [...node.value.matchAll(HTML_URL_ATTRIBUTE)].map(match => match[1] ?? match[2] ?? match[3]);
  return [];
}

const lineAt = (text, offset) => text.slice(0, offset).split('\n').length;

/** Markdown 正文（frontmatter 已换成等量空行，行号不变）里的 URL。 */
function markdownUrls(markdown) {
  const found = [];
  const tree = fromMarkdown(markdown, { extensions: [gfm()], mdastExtensions: [gfmFromMarkdown()] });
  visit(tree, node => {
    const source = markdown.slice(node.position.start.offset, node.position.end.offset);
    let cursor = 0;
    for (const text of nodeTexts(node)) {
      for (const { url } of urlsInText(text)) {
        // 行号取 URL 在节点源码里的位置；链接地址里有实体或转义找不到原文时取节点起始行
        const at = source.indexOf(url, cursor);
        cursor = at === -1 ? cursor : at + url.length;
        const line = at === -1 ? node.position.start.line : lineAt(markdown, node.position.start.offset + at);
        found.push({ url, line });
      }
    }
  });
  return found;
}

/** frontmatter 里每个字符串值中的 URL；YAML 解析失败时抛错，由调用方报出，不静默跳过。 */
function frontmatterUrls(yamlText) {
  const lineCounter = new LineCounter();
  const document = parseDocument(yamlText, { lineCounter });
  if (document.errors.length > 0) throw new Error(document.errors[0].message);
  const found = [];
  visitYaml(document, {
    Scalar(_, node) {
      if (!isScalar(node) || typeof node.value !== 'string') return;
      // 第 1 行是 `---`，YAML 从文件第 2 行开始
      const line = lineCounter.linePos(node.range[0]).line + 1;
      for (const { url } of urlsInText(node.value)) found.push({ url, line });
    }
  });
  return found;
}

/**
 * 找出一份 Markdown 里全部指向 aiao-io/rxdb 的 URL。
 * @param {string} text 文件内容
 * @returns {{ links: Array<{ url: string, line: number, link: ReturnType<typeof classifyRxdbUrl> }>, frontmatterError?: string }}
 *   links 按出现顺序；frontmatter 不是合法 YAML 时给出 frontmatterError
 */
export function findRxdbLinks(text) {
  const match = FRONTMATTER.exec(text);
  const markdown = match ? '\n'.repeat(match[0].split('\n').length - 1) + text.slice(match[0].length) : text;
  let fromFrontmatter = [];
  let frontmatterError;
  if (match) {
    try {
      fromFrontmatter = frontmatterUrls(match[1]);
    } catch (error) {
      frontmatterError = error.message;
    }
  }
  const links = [...fromFrontmatter, ...markdownUrls(markdown)]
    .map(found => ({ ...found, link: classifyRxdbUrl(found.url) }))
    .filter(found => found.link.kind !== 'none')
    .sort((a, b) => a.line - b.line);
  return { links, frontmatterError };
}
