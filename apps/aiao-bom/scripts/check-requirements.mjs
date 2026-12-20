import { access, readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseDocument } from 'yaml';

import {
  acIdsOf,
  checkLinks,
  countStatuses,
  maskCode,
  parseFrontmatter,
  REQUIRED_FRONTMATTER,
  STATUS_EMOJI,
  SUMMARY_ROWS
} from '../../../scripts/audit/requirements-consistency.mjs';
import { findRxdbReferences } from './rxdb-links.mjs';

const views = ['status-overview.md', 'roadmap.md', 'capability-matrix.md', 'verification-report.md'];
const requiredFiles = [
  'README.md',
  'CONVENTIONS.md',
  'decisions.md',
  'future-requirements.md',
  'stories/story.template.md',
  'epics/epic.template.md',
  'plans/README.md',
  'reviews/README.md',
  'code-scanning/README.md',
  'code-scanning/code-scanning.template.md',
  ...views
];
/**
 * 仓库根 `requirements/` 是 BOM 四包的需求（US-507～US-525 与新的 PKG-US-XXX），与应用目录分开。
 * 评审记录与模板全仓只在根目录一份（`requirements/reviews/`），应用目录不另放副本。
 */
const rootRequiredFiles = [
  'README.md',
  'CONVENTIONS.md',
  'stories/story.template.md',
  'epics/epic.template.md',
  'plans/README.md',
  'reviews/README.md',
  'reviews/review.template.md'
];
/** 模板的 frontmatter id 必须保持占位符：模板既不能被就地写成真实故事，也不参与故事统计。 */
const templatePlaceholders = [
  ['app', 'stories/story.template.md', 'BOM-US-XXX'],
  ['app', 'epics/epic.template.md', 'BOM-EPIC-XXX'],
  ['root', 'stories/story.template.md', 'PKG-US-XXX'],
  ['root', 'epics/epic.template.md', 'PKG-EPIC-XXX'],
  ['root', 'reviews/review.template.md', 'RV-<uuid>']
];
const ranges = { platform: [1, 99], analysis: [101, 199], production: [201, 299], data: [301, 399] };
const packageRanges = { domain: [1, 99], bindings: [101, 199], release: [201, 299] };
const migratedRanges = { domain: [507, 525] };
const escapeRegex = value => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

async function markdownFiles(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  const nested = await Promise.all(
    entries.map(entry => {
      const file = path.join(directory, entry.name);
      return entry.isDirectory() ? markdownFiles(file) : [file].filter(name => name.endsWith('.md'));
    })
  );
  return nested.flat().sort();
}

function metadata(text, file, errors) {
  const match = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(text);
  if (!match) {
    errors.push(`${file}: 缺少 YAML frontmatter`);
    return {};
  }
  const document = parseDocument(match[1]);
  if (document.errors.length) {
    errors.push(...document.errors.map(error => `${file}: YAML ${error.message}`));
    return {};
  }
  const value = document.toJS();
  if (value && typeof value === 'object' && !Array.isArray(value)) return value;
  errors.push(`${file}: YAML 必须是键值映射`);
  return {};
}

async function documents(directory, errors, allowAuxiliary = false) {
  const files = (await markdownFiles(directory)).filter(file => !file.endsWith('.template.md'));
  const result = await Promise.all(
    files.map(async file => {
      const text = await readFile(file, 'utf8');
      if (allowAuxiliary && !/^---(?:\r?\n|$)/.test(text)) return null;
      const fm = metadata(text, file, errors);
      return { file, text, fm, id: fm.id };
    })
  );
  return result.filter(Boolean);
}

function checkUniqueIds(items, pattern, errors) {
  const seen = new Set();
  for (const { file, id } of items) {
    if (typeof id !== 'string' || !pattern.test(id)) errors.push(`${file}: 非法 ID ${id}`);
    if (!path.basename(file).startsWith(`${id}.`) && !path.basename(file).startsWith(`${id}-`))
      errors.push(`${file}: ID 与文件名不一致`);
    if (seen.has(id)) errors.push(`${file}: 重复 ID ${id}`);
    seen.add(id);
  }
}

function stringList(fm, key, file, errors) {
  const value = fm[key];
  if (Array.isArray(value) && value.every(item => typeof item === 'string') && new Set(value).size === value.length)
    return value;
  errors.push(`${file}: ${key} 必须是不重复字符串列表`);
  return [];
}

function checkStoryFields(story, epicIds, domains, errors) {
  const { file, fm, id } = story;
  for (const field of REQUIRED_FRONTMATTER) {
    if (fm[field] === undefined || fm[field] === '') errors.push(`${file}: 缺少 ${field}`);
  }
  if (!Object.hasOwn(STATUS_EMOJI, fm.status)) errors.push(`${file}: 非法 status ${fm.status}`);
  if (!['High', 'Medium', 'Low'].includes(fm.priority)) errors.push(`${file}: 非法 priority`);
  if (typeof fm.title !== 'string' || !fm.title.trim()) errors.push(`${file}: title 必须是非空字符串`);
  for (const field of ['created', 'updated']) {
    const value = fm[field];
    if (
      typeof value !== 'string' ||
      !/^\d{4}-\d{2}-\d{2}$/.test(value) ||
      !Number.isFinite(Date.parse(value)) ||
      new Date(value).toISOString().slice(0, 10) !== value
    )
      errors.push(`${file}: 非法 ${field} 日期`);
  }
  if (fm.updated < fm.created) errors.push(`${file}: updated 早于 created`);
  if (!epicIds.has(fm.epic)) errors.push(`${file}: epic ${fm.epic} 不存在`);
  const domain = path.basename(path.dirname(file));
  const range = Object.hasOwn(domains, domain) ? domains[domain] : undefined;
  const number = Number(typeof id === 'string' ? id.split('-').at(-1) : NaN);
  if (!range || number < range[0] || number > range[1]) errors.push(`${file}: story 不在领域编号段内`);
  stringList(fm, 'tags', file, errors);
  // 随迁的 19 条故事没有这两个字段。补写时仍须按新故事的合同校验。
  for (const field of ['dependsOn', 'capabilities']) {
    if (domains !== migratedRanges || fm[field] !== undefined) stringList(fm, field, file, errors);
  }
}

function checkAcs({ file, fm, text }, statuses, errors) {
  const section = /^## 验收标准\s*\n([\s\S]*?)(?=^## |$(?![\s\S]))/m.exec(maskCode(text))?.[1] ?? '';
  const rows = [...section.matchAll(/^\|\s*(\d+)\s*\|(.+)\|\s*$/gm)];
  if (!rows.length || rows.some((row, index) => Number(row[1]) !== index + 1))
    errors.push(`${file}: AC 必须从 1 连续编号，且至少一条`);
  const candidates = fm.candidate_acs ?? [];
  const validCandidates =
    Array.isArray(candidates) &&
    new Set(candidates).size === candidates.length &&
    candidates.every(id => Number.isInteger(id) && id > 0 && id <= rows.length);
  if (!validCandidates) errors.push(`${file}: candidate_acs 必须引用存在且不重复的正整数 AC`);
  let pending = false;
  for (const row of rows) {
    const status = row[2].split('|').at(-1).trim();
    const candidate = validCandidates && candidates.includes(Number(row[1]));
    if (!['✅', '⚠️', '⬜'].includes(status)) errors.push(`${file}: AC#${row[1]} 状态非法`);
    if (candidate && status === '✅') errors.push(`${file}: 候选 AC#${row[1]} 不得标通过`);
    if (!candidate && status !== '✅') pending = true;
    if (fm.status === 'Done' && !candidate && status !== '✅') errors.push(`${file}: Done 的 AC#${row[1]} 未通过`);
  }
  const dependencies = fm.dependsOn ?? [];
  if (
    fm.status === 'In Review' &&
    !pending &&
    Array.isArray(dependencies) &&
    dependencies.every(id => statuses.get(id) === 'Done')
  ) {
    errors.push(`${file}: In Review 的当前承诺 AC 已全部通过且依赖已关闭，请补 PR 链接并标为 Done`);
  }
}

function checkDependencies(stories, errors) {
  const byId = new Map(stories.map(story => [story.id, story]));
  const visiting = new Set();
  const visited = new Set();
  function visit(id) {
    if (visiting.has(id)) {
      errors.push(`硬依赖环: ${[...visiting, id].join(' → ')}`);
      return;
    }
    if (visited.has(id) || !byId.has(id)) return;
    visiting.add(id);
    const story = byId.get(id);
    const dependencies = Array.isArray(story.fm.dependsOn) ? story.fm.dependsOn : [];
    dependencies.forEach(dependency => checkDependency(story, dependency, byId, errors));
    dependencies.forEach(visit);
    visiting.delete(id);
    visited.add(id);
  }
  stories.forEach(story => visit(story.id));
}

function checkDependency(story, id, byId, errors) {
  const dependency = byId.get(id);
  if (!dependency) errors.push(`${story.file}: 依赖 ${id} 不存在`);
  if (story.fm.status === 'Done' && dependency && dependency.fm.status !== 'Done')
    errors.push(`${story.file}: 依赖 ${id} 未关闭`);
}

function checkInheritedAcs(stories, errors) {
  const byId = new Map(stories.map(story => [story.id, story]));
  for (const { file, fm } of stories) {
    if (fm.inherited_acs === undefined) continue;
    if (!Array.isArray(fm.inherited_acs)) {
      errors.push(`${file}: inherited_acs 必须是列表`);
      continue;
    }
    fm.inherited_acs.forEach(entry => checkInheritedAc(file, entry, byId, errors));
  }
}

function checkInheritedAc(file, entry, byId, errors) {
  const source = byId.get(entry?.from);
  if (!source) {
    errors.push(`${file}: inherited_acs 源故事不存在`);
    return;
  }
  const ids = new Set(acIdsOf(source.text));
  const acs = Array.isArray(entry.ac) ? entry.ac : [entry.ac];
  const valid =
    acs.length > 0 &&
    acs.every(ac => (Number.isInteger(ac) ? ids.has(ac) : typeof ac === 'string' && ac.trim().length > 0));
  if (!valid) errors.push(`${file}: inherited_acs 必须指向存在的源 AC，分段标签须人工核对`);
}

/** aiao-io/aiao（AiaoRX 平台）的平台故事镜像索引，相对仓库根。 */
export const RX_STORY_INDEX = 'requirements/external/rx-platform-stories.json';

/**
 * 读取平台故事镜像索引里的故事 ID。索引是门禁的必需输入：缺失或格式不对都记一条错误，
 * 本次不再用它补充平台故事（门禁因这条错误失败，不会静默放行）。
 * @param {string} workspaceRoot 仓库根目录。
 * @param {string[]} errors 错误收集器。
 */
async function mirroredPlatformIds(workspaceRoot, errors) {
  let text;
  try {
    text = await readFile(path.join(workspaceRoot, RX_STORY_INDEX), 'utf8');
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    errors.push(
      `${RX_STORY_INDEX}: 镜像索引不存在，用 node scripts/audit/rx-platform-stories.mjs --platform <aiao-io/aiao 检出> --ref <提交> 生成`
    );
    return [];
  }
  let index;
  try {
    index = JSON.parse(text);
  } catch (error) {
    errors.push(`${RX_STORY_INDEX}: 不是合法 JSON（${error.message}）`);
    return [];
  }
  const valid = Array.isArray(index) && index.every(entry => /^US-\d{3}$/.test(entry?.id));
  if (!valid) {
    errors.push(`${RX_STORY_INDEX}: 必须是 [{id: "US-XXX", title, path, url}] 列表`);
    return [];
  }
  return index.map(entry => entry.id);
}

function checkCapabilities(stories, platformIds, packageIds, errors) {
  for (const { file, fm } of stories) {
    const capabilities = Array.isArray(fm.capabilities) ? fm.capabilities : [];
    // rx:US-XXX：随迁的 BOM 平台故事或 aiao-io/aiao 平台故事镜像索引；PKG-US-XXX：本仓库根 requirements/ 的包故事。
    const known = id =>
      (/^rx:US-\d{3}$/.test(id) && (platformIds.has(id.slice(3)) || packageIds.has(id.slice(3)))) ||
      (/^PKG-US-\d{3}$/.test(id) && packageIds.has(id));
    const invalid = capabilities.filter(id => typeof id !== 'string' || !known(id));
    if (invalid.length) errors.push(`${file}: capabilities 无效或故事不存在: ${invalid.join(', ')}`);
  }
}

/** 指向 aiao-io/rxdb 文件的绝对链接只能钉在这些登记过的提交上（相对仓库根）。 */
export const RXDB_PINNED_COMMITS = 'requirements/external/rxdb-pinned-commits.json';
/** 放行的页面写法，报错提示里列出。 */
const RXDB_ALLOWED_PAGES =
  '仓库根、pull/<N>（及 files / commits / checks）、issues/<N>、commit/<40 位 SHA>、actions/runs/<N>（及 job / attempts）';

/** 一处 rxdb 引用的问题；没有问题时为 undefined。 */
function rxdbReferenceProblem({ verdict, snippet }, { shas, template }) {
  if (verdict.kind === 'dot') {
    return `aiao-io/rxdb 链接里有 . 或 .. 路径段，会伪装成别的页面 → ${snippet}；去掉 . / .. 段，直接写目标路径`;
  }
  if (verdict.kind === 'unknown') {
    const spacing =
      verdict.nonAscii ? '；URL 后面紧跟的文字被读进了路径（GitHub 也会把它并进链接），在 URL 后加空格' : '';
    return `无法识别的 aiao-io/rxdb 链接写法 → ${snippet}；文件引用写成 blob|tree|raw|blame/<登记的 40 位 SHA>/…，页面只放行${RXDB_ALLOWED_PAGES}${spacing}`;
  }
  if (verdict.kind !== 'file' || (template && verdict.placeholder)) return undefined;
  if (!/^[0-9a-f]{40}$/.test(verdict.ref)) {
    return `指向 aiao-io/rxdb 的文件引用没有钉 40 位提交 SHA → ${snippet}；改成 ${RXDB_PINNED_COMMITS} 里登记的提交`;
  }
  if (!shas.has(verdict.ref)) {
    return `指向 aiao-io/rxdb 的文件引用钉的提交没有登记 → ${snippet}；把提交登记进 ${RXDB_PINNED_COMMITS}，或改用已登记的提交`;
  }
  return undefined;
}

/**
 * 两处需求目录（含模板、frontmatter、代码块）里出现的每一处 `github.com/aiao-io/rxdb` 或
 * `raw.githubusercontent.com/aiao-io/rxdb` 都检查，不论写法、也不论 GitHub 是否把它渲染成链接（扫描规则见
 * rxdb-links.mjs）。文件引用必须钉登记过的 40 位 SHA（只有模板里 ref 可以写成 `<…>` / `XXX` 占位符）；放行页面按
 * 白名单写死段数；点段与其它写法报错。报错带文件、行号、原文片段与修正提示。只校验钉的是哪个提交，不校验路径在
 * 那个提交里是否存在（离线做不到；路径由写链接时核对）。
 */
async function checkRxdbLinks(appRoot, workspaceRoot, errors) {
  let registered;
  try {
    registered = JSON.parse(await readFile(path.join(workspaceRoot, RXDB_PINNED_COMMITS), 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') errors.push(`${RXDB_PINNED_COMMITS}: 登记表不存在`);
    else if (error instanceof SyntaxError) errors.push(`${RXDB_PINNED_COMMITS}: 不是合法 JSON（${error.message}）`);
    else throw error;
    return;
  }
  if (!Array.isArray(registered) || !registered.every(entry => /^[0-9a-f]{40}$/.test(entry?.sha))) {
    errors.push(`${RXDB_PINNED_COMMITS}: 必须是 [{sha: 40 位提交, purpose}] 列表`);
    return;
  }
  const shas = new Set(registered.map(entry => entry.sha));
  const files = [
    ...(await markdownFiles(path.join(appRoot, 'requirements'))),
    ...(await markdownFiles(path.join(workspaceRoot, 'requirements')))
  ];
  for (const file of files) {
    const rel = path.relative(workspaceRoot, file).split(path.sep).join('/');
    const template = file.endsWith('.template.md');
    for (const reference of findRxdbReferences(await readFile(file, 'utf8'))) {
      const problem = rxdbReferenceProblem(reference, { shas, template });
      if (problem) errors.push(`${rel}:${reference.line}: ${problem}`);
    }
  }
}

async function checkTemplates(appRoot, workspaceRoot, errors) {
  for (const [where, file, placeholder] of templatePlaceholders) {
    const absolute = path.join(where === 'app' ? appRoot : workspaceRoot, 'requirements', file);
    const id = String(parseFrontmatter(await readFile(absolute, 'utf8'))?.id ?? '').replace(/^(['"])(.*)\1$/, '$2');
    if (id !== placeholder)
      errors.push(
        `${path.relative(workspaceRoot, absolute).split(path.sep).join('/')}: 模板 id 必须是占位符 ${placeholder}`
      );
  }
}

function checkEpics(epics, stories, errors) {
  for (const { file, id, fm, text } of epics) {
    if (!['Backlog', 'In Progress', 'Done'].includes(fm.status)) errors.push(`${file}: 非法 epic status`);
    if (path.basename(file) !== `${id}.md`) errors.push(`${file}: epic ID 与文件名不一致`);
    const owned = stories.filter(story => story.fm.epic === id);
    if (!owned.length) errors.push(`${file}: epic 没有故事认领`);
    if (fm.status === 'Done' && owned.some(story => story.fm.status !== 'Done'))
      errors.push(`${file}: Done epic 包含未关闭故事`);
    if (fm.status === 'Backlog' && owned.some(story => story.fm.status !== 'Backlog'))
      errors.push(`${file}: Backlog epic 包含已开工故事`);
    // epic-009 在正文中多次引用故事，只统计「故事」小节内的索引。
    const body = maskCode(text);
    const index = /^## 故事\s*\n([\s\S]*?)(?=^## |$(?![\s\S]))/m.exec(body)?.[1] ?? body;
    const linked = [...index.matchAll(/\]\([^)]*\/((?:BOM-|PKG-)?US-\d{3})-[^)]*\.md\)/g)].map(match => match[1]);
    if (
      linked.length !== owned.length ||
      new Set(linked).size !== owned.length ||
      owned.some(story => !linked.includes(story.id))
    )
      errors.push(`${file}: epic 故事索引与归属不一致`);
  }
}

function checkStorySet(stories, epics, isPackage, errors) {
  checkUniqueIds(stories, isPackage ? /^(?:PKG-)?US-\d{3}$/ : /^BOM-US-\d{3}$/, errors);
  checkUniqueIds(epics, isPackage ? /^(?:PKG-EPIC-\d{3}|epic-009-bom-domain-model)$/ : /^BOM-EPIC-\d{3}$/, errors);
  const epicIds = new Set(epics.map(epic => epic.id));
  const statuses = new Map(stories.map(story => [story.id, story.fm.status]));
  for (const story of stories) {
    const domains =
      !isPackage ? ranges
      : /^US-/.test(story.id) ? migratedRanges
      : packageRanges;
    checkStoryFields(story, epicIds, domains, errors);
    checkAcs(story, statuses, errors);
  }
  checkDependencies(stories, errors);
  checkInheritedAcs(stories, errors);
  checkEpics(epics, stories, errors);
}

function checkView(file, text, stories, counts, errors) {
  for (const [label, key] of SUMMARY_ROWS) {
    const pattern = new RegExp(`^\\|\\s*${escapeRegex(label)}\\s*\\|\\s*(\\d+)\\s*\\|\\s*$`, 'gm');
    const matches = [...text.matchAll(pattern)];
    if (matches.length !== 1 || Number(matches[0][1]) !== counts[key]) errors.push(`${file}: ${label} 派生统计漂移`);
  }
  const entries = [...text.matchAll(/^\s*- (✅|🚧|👀|⬜|🚫) \[(BOM-US-\d{3})\b/gm)];
  const index = new Map(entries.map(match => [match[2], match[1]]));
  if (entries.length !== stories.length || index.size !== stories.length)
    errors.push(`${file}: 故事索引遗漏、重复或包含未知 ID`);
  for (const story of stories) {
    if (index.get(story.id) !== STATUS_EMOJI[story.fm.status]) errors.push(`${file}: ${story.id} 状态与 YAML 不一致`);
  }
}

/**
 * 只读校验应用需求结构、关闭条件、派生视图，以及应用与仓库根 `requirements/` 的本地链接。
 * @param {{appRoot?: string, workspaceRoot?: string}} options 应用根目录及平台仓库根目录。
 */
export async function checkRequirements({
  appRoot = path.resolve(import.meta.dirname, '..'),
  workspaceRoot = path.resolve(appRoot, '../..')
} = {}) {
  const directory = path.join(appRoot, 'requirements');
  const errors = [];
  const counts = countStatuses([]);
  await Promise.all(
    requiredFiles.map(async file => {
      try {
        await access(path.join(directory, file));
      } catch {
        errors.push(`requirements/${file}: 必需文件不存在`);
      }
    })
  );
  await Promise.all(
    rootRequiredFiles.map(async file => {
      try {
        await access(path.join(workspaceRoot, 'requirements', file));
      } catch {
        errors.push(`仓库根 requirements/${file}: 必需文件不存在`);
      }
    })
  );
  if (errors.length) return { errors, counts };
  await checkTemplates(appRoot, workspaceRoot, errors);
  await checkRxdbLinks(appRoot, workspaceRoot, errors);
  const root = path.join(workspaceRoot, 'requirements');
  const [stories, epics, packages, packageEpics, platformIds] = await Promise.all([
    documents(path.join(directory, 'stories'), errors, true),
    documents(path.join(directory, 'epics'), errors),
    documents(path.join(root, 'stories'), errors, true),
    documents(path.join(root, 'epics'), errors),
    mirroredPlatformIds(workspaceRoot, errors)
  ]);
  checkStorySet(packages, packageEpics, true, errors);
  checkStorySet(stories, epics, false, errors);
  const mirrored = new Set(platformIds);
  checkCapabilities(packages, mirrored, new Set(), errors);
  checkCapabilities(stories, mirrored, new Set(packages.map(story => story.id)), errors);
  Object.assign(counts, countStatuses(stories.filter(story => Object.hasOwn(STATUS_EMOJI, story.fm.status))));
  for (const file of views)
    checkView(file, await readFile(path.join(directory, file), 'utf8'), stories, counts, errors);
  errors.push(...(await checkLinks(appRoot)));
  // 随迁到仓库根 requirements/ 的 BOM 平台故事（US-507～US-525）同样不得留下悬空链接。
  errors.push(...(await checkLinks(workspaceRoot)));
  return { errors, counts };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { errors, counts } = await checkRequirements();
  errors.forEach(error => console.error(`❌ ${error}`));
  if (errors.length) process.exitCode = 1;
  else
    console.log(
      `✅ Aiao BOM requirements passed: ${Object.entries(counts)
        .map(([status, count]) => `${status}=${count}`)
        .join(', ')}`
    );
}
