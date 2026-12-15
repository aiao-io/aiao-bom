/**
 * 需求文档里指向 aiao-io/rxdb 的引用：在原文上逐行、逐处做 fail closed 扫描（共性规格 P，取代按渲染结果提取链接的做法）。
 *
 * 这道门禁要保证的只有一条：任何指向 rxdb 文件的引用都钉了已登记的提交。它不关心一段文字会不会被 GitHub 渲染成链接
 * ——用解析器模拟渲染，在未闭合的 `[`、HTML 块里的裸 URL、实体编码的 href、`srcset`、百分号编码的 owner、截断点后面
 * 的 `/../..` 这些边角上都对不上，每一处都是漏判。所以改成严格的超集扫描：
 *
 * 1. 逐行预处理（行号不变）：解码 HTML 字符实体（命名与数字，含不带分号的旧式写法），`\` 换成 `/`，`%XX` 里属于
 *    ASCII 字母、数字、`-._~` 的解码回原字符。只在副本上扫描，报错显示原文片段。
 * 2. 找出每一处 `github.com`、`www.github.com`、`raw.githubusercontent.com`（不区分大小写，按位置逐个查找，不用正则，
 *    一处不会吞掉另一处）：主机前面不能是字母、数字、`.`、`-`；后面是 `/+aiao-io/+rxdb`（GitHub 对多个斜杠照样返回
 *    200），再往后不能是仓库名字符（排除 `rxdb-test`、`rxdb.git`）。协议有无都算。
 * 3. 从仓库之后读路径段，直到边界字符：`/` 分段（连续的 `/` 折叠成一个），空白、`?`、`#` 与 ASCII 定界符
 *    ``< > " ' ` ( ) [ ] { } |`` 结束。段里允许非 ASCII 与 `%`，判定前对每段做百分号解码。最后一段末尾的 ASCII 句读
 *    （`.` `,` `;` `:` `!` `*`，GitHub 渲染时也会去掉）不算进段。
 * 4. 判定见 classifySegments：整条路径（以及读到边界之后、到空白或 `<` 为止的剩余文字）里出现 `.` / `..` 段就报错；
 *    仓库根放行；文件引用要钉 ref；放行页面按白名单写死段数；其余报错（段里带非 ASCII 的，提示在 URL 后加空格）。
 */

import { decodeHTML } from 'entities';

const HOSTS = ['github.com', 'raw.githubusercontent.com'];
const OWNER = 'aiao-io';
const REPO = 'rxdb';
const SHA = /^[0-9a-f]{40}$/;
/** `pull/<N>` 后面允许的子页；`actions/runs/<N>` 后面允许的子页。 */
const PULL_SUBPAGES = new Set(['files', 'commits', 'checks']);
const RUN_SUBPAGES = new Set(['job', 'attempts']);
const FILE_KINDS = new Set(['blob', 'tree', 'raw', 'blame']);

const isAlnum = char => (char >= 'a' && char <= 'z') || (char >= 'A' && char <= 'Z') || (char >= '0' && char <= '9');
const isHostBoundary = char => char === undefined || !(isAlnum(char) || char === '.' || char === '-');
const isRepoNameChar = char => char !== undefined && (isAlnum(char) || char === '.' || char === '_' || char === '-');
/** 路径段的边界字符：分段的 `/`，以及结束整条路径的空白、`?`、`#` 与 ASCII 定界符。 */
const isPathEnd = char => char === undefined || /\s/.test(char) || '?#<>"\'`()[]{}|'.includes(char);
const isSegmentChar = char => char !== '/' && !isPathEnd(char);
const NON_ASCII = /[^\0-\x7f]/;
const UNRESERVED = /^[A-Za-z0-9\-._~]$/;
const ENTITY = /&(?:#[0-9]+;?|#[xX][0-9A-Fa-f]+;?|[A-Za-z][A-Za-z0-9]*;?)/y;
const PERCENT = /%([0-9A-Fa-f]{2})/y;

/**
 * 一行原文的扫描副本：解码实体、`\` → `/`、解码属于 unreserved 的 `%XX`。
 * @param {string} line 原文一行
 * @returns {{ text: string, origin: Array<[number, number]> }} 副本，以及副本每个字符对应的原文区间
 */
export function decodeLine(line) {
  let text = '';
  const origin = [];
  const emit = (chars, start, end) => {
    for (const char of chars) {
      text += char;
      origin.push([start, end]);
    }
  };
  let i = 0;
  while (i < line.length) {
    ENTITY.lastIndex = i;
    PERCENT.lastIndex = i;
    const entity = line[i] === '&' ? ENTITY.exec(line) : null;
    const percent = line[i] === '%' ? PERCENT.exec(line) : null;
    const decoded = entity ? decodeHTML(entity[0]) : '';
    const byte = percent ? String.fromCharCode(Number.parseInt(percent[1], 16)) : '';
    if (entity && decoded !== entity[0]) {
      emit(decoded.replaceAll('\\', '/'), i, i + entity[0].length);
      i += entity[0].length;
    } else if (percent && UNRESERVED.test(byte)) {
      emit(byte, i, i + 3);
      i += 3;
    } else {
      emit(line[i] === '\\' ? '/' : line[i], i, i + 1);
      i += 1;
    }
  }
  return { text, origin };
}

/**
 * 判定 `/aiao-io/rxdb` 之后读到的路径段。
 * @param {'github.com' | 'raw.githubusercontent.com'} host 主机（www. 已去掉）
 * @param {string[]} segments 百分号解码后的全部路径段（空段已折叠）
 * @param {{ placeholder: boolean, dot?: boolean }} options placeholder：ref 位置是 `<…>` 或 `XXX` 这样的模板占位符；
 *   dot：读到边界之后的剩余文字里出现了 `.` / `..` 段
 * @returns {{ kind: 'allowed' } | { kind: 'file', ref: string, placeholder: boolean } | { kind: 'dot' } | { kind: 'unknown', nonAscii: boolean }} 判定
 */
export function classifySegments(host, segments, { placeholder, dot = false }) {
  if (dot || segments.some(segment => segment === '.' || segment === '..')) return { kind: 'dot' };
  if (segments.length === 0) return { kind: 'allowed' };
  if (host === 'raw.githubusercontent.com') return { kind: 'file', ref: segments[0], placeholder };
  const [kind, second, third, fourth] = segments;
  if (FILE_KINDS.has(kind.toLowerCase())) return { kind: 'file', ref: second ?? '', placeholder };
  const number = /^\d+$/.test(second ?? '');
  const pull = kind === 'pull' && number && (third === undefined || (PULL_SUBPAGES.has(third) && fourth === undefined));
  const issue = kind === 'issues' && number && third === undefined;
  const commit = kind === 'commit' && SHA.test(second ?? '') && third === undefined;
  const run =
    kind === 'actions' &&
    second === 'runs' &&
    /^\d+$/.test(third ?? '') &&
    (fourth === undefined || RUN_SUBPAGES.has(fourth));
  if (pull || issue || commit || run) return { kind: 'allowed' };
  return { kind: 'unknown', nonAscii: segments.some(segment => NON_ASCII.test(segment)) };
}

/** 一段文字里有没有 `.` / `..` 路径段（`%2e` 已在预处理里解码）。 */
const DOT_SEGMENT = /(?:^|\/)\.\.?(?:\/|$)/;
/** 最后一段末尾的句读（如 `…/pull/275.`）不算进段。 */
const TRAILING_PUNCTUATION = /[.,;:!*]+$/;

const percentDecode = segment => {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
};

/** 跳过从 at 起的一个或多个 `/`；没有 `/` 时返回 -1。 */
const skipSlashes = (text, at) => {
  let next = at;
  while (text[next] === '/') next += 1;
  return next === at ? -1 : next;
};

/**
 * 从 start 起读路径段直到边界；返回百分号解码后的段、读到的位置、ref 位置是否是占位符，以及读到边界之后、到空白或
 * `<` 为止的剩余文字里是否出现点段（`…/pull/275(/../../blob/main/a.md` 这类，浏览器会归一化成别的路径）。
 */
function readSegments(text, start) {
  const segments = [];
  let at = start;
  let placeholder = false;
  for (let next = skipSlashes(text, at); next !== -1; next = skipSlashes(text, at)) {
    // 模板里 ref 写成 `<…>`：`/` 后面紧跟 `<`，这一段记成空的占位符
    if (text[next] === '<') {
      placeholder = true;
      segments.push('');
      at = next;
      break;
    }
    let end = next;
    while (isSegmentChar(text[end])) end += 1;
    if (end === next) break;
    segments.push(text.slice(next, end));
    at = end;
  }
  const rest = text.slice(at).split(/[\s<]/)[0];
  // 点段在去掉结尾句读之前判定，`pull/275/.` 不能因为去掉 `.` 而放过
  const dot =
    segments.map(percentDecode).some(segment => segment === '.' || segment === '..') || DOT_SEGMENT.test(rest);
  if (!placeholder && segments.length > 0) {
    segments[segments.length - 1] = segments.at(-1).replace(TRAILING_PUNCTUATION, '');
    if (segments.at(-1) === '') segments.pop();
  }
  const decoded = segments.map(percentDecode);
  if (decoded.some(segment => /^X{3,}$/.test(segment))) placeholder = true;
  return { segments: decoded, end: at, placeholder, dot };
}

/** 从 at 起匹配 `/+aiao-io/+rxdb`（不区分大小写），返回仓库名之后的位置；不匹配返回 -1。 */
function repoEnd(lower, at) {
  const owner = skipSlashes(lower, at);
  if (owner === -1 || lower.slice(owner, owner + OWNER.length) !== OWNER) return -1;
  const repo = skipSlashes(lower, owner + OWNER.length);
  if (repo === -1 || lower.slice(repo, repo + REPO.length) !== REPO) return -1;
  return isRepoNameChar(lower[repo + REPO.length]) ? -1 : repo + REPO.length;
}

/**
 * 一行副本里每一处主机出现的位置（含 `www.` 前缀时从 `www.` 起算）。逐个位置比对子串，不用 indexOf / 正则去找主机，
 * 避免 CodeQL 的 URL 子串校验类告警，也保证每一处都独立判定。
 */
function hostOccurrences(lower) {
  const found = [];
  for (let at = 0; at < lower.length; at += 1) {
    const host = HOSTS.find(candidate => lower.slice(at, at + candidate.length) === candidate);
    if (host === undefined) continue;
    const start = host === 'github.com' && lower.slice(at - 4, at) === 'www.' ? at - 4 : at;
    if (isHostBoundary(lower[start - 1])) found.push({ host, start, pathStart: at + host.length });
  }
  return found;
}

/**
 * 找出一份文档里每一处指向 aiao-io/rxdb 的引用，并判定。
 * @param {string} text 文件内容
 * @returns {Array<{ line: number, snippet: string, verdict: ReturnType<typeof classifySegments> }>} 按出现顺序
 */
export function findRxdbReferences(text) {
  const references = [];
  text.split('\n').forEach((original, index) => {
    const { text: decoded, origin } = decodeLine(original);
    const lower = decoded.toLowerCase();
    for (const { host, start, pathStart } of hostOccurrences(lower)) {
      const afterRepo = repoEnd(lower, pathStart);
      if (afterRepo === -1) continue;
      const { segments, end, placeholder, dot } = readSegments(decoded, afterRepo);
      const snippet = original.slice(origin[start][0], origin[end - 1][1]);
      references.push({ line: index + 1, snippet, verdict: classifySegments(host, segments, { placeholder, dot }) });
    }
  });
  return references;
}
