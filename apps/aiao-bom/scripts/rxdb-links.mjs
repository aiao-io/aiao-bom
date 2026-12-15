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
 *    一处不会吞掉另一处）：主机前面不能是字母、数字、`.`、`-`；后面紧跟 `/aiao-io/rxdb`，再往后不能是仓库名字符
 *    （排除 `rxdb-test`、`rxdb.git`）。协议有无都算。
 * 3. 从 `/aiao-io/rxdb` 之后最多读 4 个路径段，段内字符限 `[A-Za-z0-9._~!$&*+,;=:@%-]`，遇到别的字符就停。
 * 4. 判定见 classifySegments：出现 `.` / `..` 段报错（读到的段之外、到空白或 `<` 为止的剩余文字里出现也算，比规格只看
 *    前 4 段更严）；仓库根放行；文件引用要钉 ref；放行页面按白名单写死段数；其余报错。
 */

import { decodeHTML } from 'entities';

const HOSTS = ['github.com', 'raw.githubusercontent.com'];
const REPO_PATH = '/aiao-io/rxdb';
const SHA = /^[0-9a-f]{40}$/;
const MAX_SEGMENTS = 4;
/** `pull/<N>` 后面允许的子页；`actions/runs/<N>` 后面允许的子页（只读到第 4 段，再往后不看）。 */
const PULL_SUBPAGES = new Set(['files', 'commits', 'checks']);
const RUN_SUBPAGES = new Set(['job', 'attempts']);
const FILE_KINDS = new Set(['blob', 'tree', 'raw', 'blame']);

const isAlnum = char => (char >= 'a' && char <= 'z') || (char >= 'A' && char <= 'Z') || (char >= '0' && char <= '9');
const isHostBoundary = char => char === undefined || !(isAlnum(char) || char === '.' || char === '-');
const isRepoNameChar = char => char !== undefined && (isAlnum(char) || char === '.' || char === '_' || char === '-');
const isSegmentChar = char => char !== undefined && (isAlnum(char) || '._~!$&*+,;=:@%-'.includes(char));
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
 * @param {string[]} segments 最多 4 段
 * @param {{ placeholder: boolean, dot?: boolean }} options placeholder：ref 位置是 `<…>` 或 `XXX` 这样的模板占位符；
 *   dot：读到的段或其后的剩余文字里出现了 `.` / `..` 段
 * @returns {{ kind: 'allowed' } | { kind: 'file', ref: string, placeholder: boolean } | { kind: 'dot' } | { kind: 'unknown' }} 判定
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
  return pull || issue || commit || run ? { kind: 'allowed' } : { kind: 'unknown' };
}

/** 一段文字里有没有 `.` / `..` 路径段（`%2e` 已在预处理里解码）。 */
const DOT_SEGMENT = /(?:^|\/)\.\.?(?:\/|$)/;
/** 读到的路径末尾跟着的句读（如 `…/pull/275.`）不算进最后一段。 */
const TRAILING_PUNCTUATION = /[.,;:!*]+$/;

/**
 * 从 start 起读最多 4 个路径段；返回段、读到的位置、ref 位置是否是占位符，以及读到的段或其后到空白 / `<` 为止的
 * 剩余文字里是否出现了点段（`…/pull/275，/../../blob/main/a.md`、超过 4 段之后的 `/../..` 都会被浏览器归一化成别的路径）。
 */
function readSegments(text, start) {
  const segments = [];
  let at = start;
  let placeholder = false;
  while (text[at] === '/' && segments.length < MAX_SEGMENTS) {
    let end = at + 1;
    while (isSegmentChar(text[end])) end += 1;
    const segment = text.slice(at + 1, end);
    // 模板里 ref 写成 `<…>` 时段是空的、紧跟 `<`；或者写成 XXX
    if ((segment === '' && text[end] === '<') || /^X{3,}$/.test(segment)) placeholder = true;
    segments.push(segment);
    at = end;
  }
  const rest = text.slice(at).split(/[\s<]/)[0];
  const dot = segments.some(segment => segment === '.' || segment === '..') || DOT_SEGMENT.test(rest);
  if (segments.length > 0) segments[segments.length - 1] = segments.at(-1).replace(TRAILING_PUNCTUATION, '');
  // 结尾的 `/`（如 `pull/275/`）不算一段
  while (!placeholder && segments.at(-1) === '') segments.pop();
  return { segments, end: at, placeholder, dot };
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
      const afterRepo = pathStart + REPO_PATH.length;
      if (lower.slice(pathStart, afterRepo) !== REPO_PATH || isRepoNameChar(lower[afterRepo])) continue;
      const { segments, end, placeholder, dot } = readSegments(decoded, afterRepo);
      const snippet = original.slice(origin[start][0], origin[end - 1][1]);
      references.push({ line: index + 1, snippet, verdict: classifySegments(host, segments, { placeholder, dot }) });
    }
  });
  return references;
}
