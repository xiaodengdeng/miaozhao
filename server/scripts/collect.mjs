/**
 * 内容采集脚本（第一阶段：只采集原文入库，不做 AI 结构化）
 *
 * 用法（在 server/ 目录执行）：
 *   # 自动发现来源（无需自己准备 URL）
 *   node scripts/collect.mjs --source themealdb --category Seafood --limit 5
 *   node scripts/collect.mjs --source themealdb --random 3
 *   node scripts/collect.mjs --source rss --feeds feeds.txt --limit 10
 *
 *   # 指定来源
 *   node scripts/collect.mjs --urls urls.txt              # 批量抓公开文章页
 *   node scripts/collect.mjs --file article.html          # 单个 HTML 文件（公众号文章另存）
 *   node scripts/collect.mjs --file notes.csv             # CSV：title,content,url[,account]
 *   node scripts/collect.mjs --file list.json             # JSON：[{title,content,url,account}]
 *
 *   公共参数：--limit N --delay 毫秒 --dry-run
 *
 * 行为：
 *  1. 抓取/读取原文，提取 标题 / 来源 / 作者 / 发布时间 / 正文纯文本 / 图片地址
 *  2. 正文规范化后算 sha256 指纹，按指纹去重（同一篇不会重复入库）
 *  3. 落 tools 库 collect_raw 集合，status=raw，等待后续结构化
 *  4. --dry-run 只打印解析结果，不写库
 *
 * 注意：仅用于你有权使用的内容。脚本不绕过任何登录、签名或反爬机制，
 * 只读取公开可访问的接口与页面。
 */
import { existsSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import * as cheerio from 'cheerio';
import { COLLECTIONS, closeMongo, connectMongo, getDb } from '../src/db/client.js';

/* ---------- CLI 参数 ---------- */
const argv = process.argv.slice(2);
const getOpt = (name, fallback = '') => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : fallback;
};
const hasFlag = (name) => argv.includes(`--${name}`);

const urlsFile = getOpt('urls');
const filePath = getOpt('file');
// 自动发现来源：themealdb（公开菜谱 API，免 Key）/ rss（订阅源列表）
const source = getOpt('source');
const category = getOpt('category', 'Seafood');
const randomCount = Number(getOpt('random', '0')) || 0;
const feedsFile = getOpt('feeds');
const limit = Number(getOpt('limit', '50')) || 50;
const delayMs = Number(getOpt('delay', '1500')) || 1500;
const dryRun = hasFlag('dry-run');
const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';

/* ---------- 工具 ---------- */
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** 正文规范化：统一换行、去行首尾空白、合并空行（指纹和存储都用它） */
function normalizeText(raw) {
  return String(raw ?? '')
    .replace(/\u00a0|\u3000/g, ' ')
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => line.replace(/[ \t]+/g, ' ').trim())
    .filter((line) => line.length > 0)
    .join('\n')
    .trim();
}

const fingerprintOf = (text) => createHash('sha256').update(text).digest('hex');

/** 中文按字符、英文按词粗算字数 */
const wordCountOf = (text) => (text.match(/[\u4e00-\u9fa5]|[A-Za-z0-9]+/g) ?? []).length;

/**
 * 解析 HTML 页面：优先按微信公众号文章的固定结构取，取不到再退回通用结构
 * @returns {{title:string, account:string, author:string, published_at:string, content_text:string, images:string[]}}
 */
function parseHtml(html, fallbackTitle = '') {
  const $ = cheerio.load(html);
  const meta = (sel) => ($(sel).attr('content') ?? '').trim();

  const title =
    $('#activity-name').text().trim() ||
    meta('meta[property="og:title"]') ||
    $('title').text().trim() ||
    fallbackTitle;
  const account = $('#js_name').text().trim() || meta('meta[name="author"]');
  const author = $('#js_author_name').text().trim();
  const publishedAt = $('#publish_time').text().trim();

  // 正文容器：公众号为 #js_content，其余按 article/main/body 依次退回
  let $content = $('#js_content');
  if (!$content.length) $content = $('article');
  if (!$content.length) $content = $('main');
  if (!$content.length) $content = $('body');

  const images = [];
  $content.find('img').each((_, el) => {
    const src = $(el).attr('data-src') || $(el).attr('src');
    if (src && !src.startsWith('data:')) images.push(src.trim());
  });
  // 公众号图片多为懒加载，data-src 才有真实地址

  // 保留段落结构：<br> 与块级元素后补换行，再取纯文本
  $content.find('br').replaceWith('\n');
  $content.find('p, section, h1, h2, h3, h4, li, blockquote, tr').each((_, el) => {
    $(el).append('\n');
  });

  return {
    title: title.replace(/\s+/g, ' ').trim(),
    account,
    author,
    published_at: publishedAt,
    content_text: normalizeText($content.text()),
    images: [...new Set(images)],
  };
}

/** 极简 CSV 解析（支持双引号包裹、字段内逗号与换行） */
function parseCsv(text) {
  const rows = [];
  let field = '';
  let row = [];
  let quoted = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') {
        field += '"';
        i += 1;
      } else if (ch === '"') {
        quoted = false;
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      quoted = true;
    } else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else if (ch !== '\r') {
      field += ch;
    }
  }
  if (field || row.length) {
    row.push(field);
    rows.push(row);
  }
  const [header, ...body] = rows.filter((r) => r.some((c) => c.trim()));
  if (!header) return [];
  const keys = header.map((h) => h.trim());
  return body.map((cells) => Object.fromEntries(keys.map((key, idx) => [key, (cells[idx] ?? '').trim()])));
}

/** 网络抓取：15s 超时、失败重试 1 次 */
async function fetchHtml(url) {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15000);
    try {
      const res = await fetch(url, {
        headers: { 'user-agent': UA, accept: 'text/html,application/xhtml+xml' },
        redirect: 'follow',
        signal: controller.signal,
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const html = await res.text();
      if (!html.trim()) throw new Error('响应为空');
      return html;
    } catch (err) {
      if (attempt === 1) throw err;
      await sleep(800);
    } finally {
      clearTimeout(timer);
    }
  }
  throw new Error('抓取失败');
}

/** 抓取 JSON（同样超时与重试策略） */
async function fetchJson(url) {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15000);
    try {
      const res = await fetch(url, { headers: { 'user-agent': UA }, redirect: 'follow', signal: controller.signal });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.json();
    } catch (err) {
      if (attempt === 1) throw err;
      await sleep(800);
    } finally {
      clearTimeout(timer);
    }
  }
  throw new Error('抓取失败');
}

/** 去掉 HTML 标签并解码实体，用于 RSS 摘要回退 */
function stripHtml(html) {
  const $ = cheerio.load(`<div id="__wrap">${html ?? ''}</div>`);
  $('#__wrap').find('br').replaceWith('\n');
  return $('#__wrap').text();
}

/* ---------- 自动发现：TheMealDB（公开免 Key 菜谱 API） ---------- */
const MEALDB = 'https://www.themealdb.com/api/json/v1/1';

/** 把 TheMealDB 的一条菜谱拼成可读原文（原料 + 做法），供后续 AI 结构化 */
function mealToItem(meal) {
  const ingredients = [];
  for (let i = 1; i <= 20; i += 1) {
    const name = String(meal[`strIngredient${i}`] ?? '').trim();
    const measure = String(meal[`strMeasure${i}`] ?? '').trim();
    if (name) ingredients.push(measure ? `${name} ${measure}` : name);
  }
  // 新版接口用 strCountry 表示菜系来源，旧版为 strArea
  const cuisine = String(meal.strArea || meal.strCountry || '').trim();
  const content = [
    `菜系：${cuisine}`,
    `分类：${meal.strCategory ?? ''}`,
    ingredients.length ? `原料：\n${ingredients.map((s) => `- ${s}`).join('\n')}` : '',
    `做法：\n${String(meal.strInstructions ?? '').replace(/\r\n/g, '\n').trim()}`,
  ]
    .filter(Boolean)
    .join('\n\n');

  return {
    source_type: 'themealdb',
    source_id: meal.idMeal,
    source_url: meal.strSource || `https://www.themealdb.com/meal/${meal.idMeal}`,
    title: meal.strMeal ?? '',
    account: 'TheMealDB',
    author: cuisine,
    published_at: '',
    content_text: normalizeText(content),
    images: meal.strMealThumb ? [meal.strMealThumb] : [],
  };
}

async function collectFromMealDb() {
  const items = [];
  const failures = [];
  const ids = [];

  if (randomCount > 0) {
    for (let i = 0; i < Math.min(randomCount, limit); i += 1) {
      try {
        const data = await fetchJson(`${MEALDB}/random.php`);
        const meal = data?.meals?.[0];
        if (meal?.idMeal) ids.push(meal.idMeal);
      } catch (err) {
        failures.push({ source: 'random.php', reason: err.message });
      }
      await sleep(delayMs);
    }
  } else {
    console.log(`按分类发现：${category}`);
    const data = await fetchJson(`${MEALDB}/filter.php?c=${encodeURIComponent(category)}`);
    for (const row of (data?.meals ?? []).slice(0, limit)) ids.push(row.idMeal);
  }

  for (const id of [...new Set(ids)].slice(0, limit)) {
    try {
      const data = await fetchJson(`${MEALDB}/lookup.php?i=${id}`);
      const meal = data?.meals?.[0];
      if (!meal) throw new Error('详情为空');
      const item = mealToItem(meal);
      items.push(item);
      console.log(`  采集成功 ${item.title}（${wordCountOf(item.content_text)} 字）`);
    } catch (err) {
      failures.push({ source: id, reason: err.message });
      console.error(`  采集失败 ${id}：${err.message}`);
    }
    await sleep(delayMs);
  }
  return { items, failures };
}

/* ---------- 自动发现：RSS 订阅源 ---------- */
async function collectFromRss() {
  const abs = path.resolve(feedsFile);
  if (!existsSync(abs)) throw new Error(`订阅源列表不存在：${abs}`);
  const feeds = readFileSync(abs, 'utf8')
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('#'));

  const items = [];
  const failures = [];

  for (const feedUrl of feeds) {
    if (items.length >= limit) break;
    console.log(`读取订阅源：${feedUrl}`);
    let xml;
    try {
      xml = await fetchHtml(feedUrl);
    } catch (err) {
      failures.push({ source: feedUrl, reason: err.message });
      console.error(`  订阅源失败：${err.message}`);
      continue;
    }

    const $ = cheerio.load(xml, { xmlMode: true });
    const feedTitle = $('channel > title').first().text().trim() || $('title').first().text().trim() || feedUrl;

    const entries = [];
    $('item').each((_, el) => {
      const $el = $(el);
      entries.push({
        title: $el.find('title').first().text().trim(),
        link: $el.find('link').first().text().trim(),
        description: $el.find('description').first().text() || $el.find('content\\:encoded').first().text(),
        published: $el.find('pubDate').first().text().trim(),
        guid: $el.find('guid').first().text().trim(),
      });
    });
    if (!entries.length) {
      // Atom
      $('entry').each((_, el) => {
        const $el = $(el);
        entries.push({
          title: $el.find('title').first().text().trim(),
          link: $el.find('link').attr('href') ?? '',
          description: $el.find('content').first().text() || $el.find('summary').first().text(),
          published: $el.find('updated').first().text().trim(),
          guid: $el.find('id').first().text().trim(),
        });
      });
    }
    console.log(`  条目 ${entries.length} 个`);

    for (const entry of entries) {
      if (items.length >= limit) break;
      try {
        let item = {
          source_type: 'rss',
          source_id: entry.guid || entry.link,
          source_url: entry.link,
          title: entry.title,
          account: feedTitle,
          author: '',
          published_at: entry.published,
          content_text: normalizeText(stripHtml(entry.description)),
          images: [],
        };
        // 尽力抓全文；失败则用订阅源摘要兜底
        if (entry.link) {
          try {
            const html = await fetchHtml(entry.link);
            const parsed = parseHtml(html, entry.title);
            if (parsed.content_text && parsed.content_text.length > item.content_text.length) {
              item = {
                ...item,
                title: item.title || parsed.title,
                author: parsed.author || '',
                published_at: parsed.published_at || item.published_at,
                content_text: parsed.content_text,
                images: parsed.images,
              };
            }
          } catch {
            // 全文抓取失败不影响摘要入库
          }
          await sleep(delayMs);
        }
        if (!item.content_text) throw new Error('正文与摘要均为空');
        items.push(item);
        console.log(`  采集成功 ${item.title || item.source_url}（${wordCountOf(item.content_text)} 字）`);
      } catch (err) {
        failures.push({ source: entry.link || entry.title, reason: err.message });
      }
    }
    await sleep(delayMs);
  }
  return { items, failures };
}

/* ---------- 采集来源汇总 ---------- */
/** 统一成 {source_type, source_url, source_file, title, account, author, published_at, content_text, images} */
async function collectFromUrls(list) {
  const items = [];
  const failures = [];
  for (const url of list.slice(0, limit)) {
    try {
      const html = await fetchHtml(url);
      const parsed = parseHtml(html);
      if (!parsed.content_text) throw new Error('正文为空（可能需要登录或被风控）');
      items.push({ source_type: 'web', source_url: url, ...parsed });
      console.log(`  抓取成功 ${parsed.title || url}（${wordCountOf(parsed.content_text)} 字）`);
    } catch (err) {
      failures.push({ source: url, reason: err.message });
      console.error(`  抓取失败 ${url}：${err.message}`);
    }
    if (list.indexOf(url) < list.length - 1) await sleep(delayMs);
  }
  return { items, failures };
}

function collectFromFile(file) {
  const abs = path.resolve(file);
  if (!existsSync(abs)) throw new Error(`文件不存在：${abs}`);
  const ext = path.extname(abs).toLowerCase();
  const raw = readFileSync(abs, 'utf8');
  const base = path.basename(abs);

  if (ext === '.html' || ext === '.htm') {
    const parsed = parseHtml(raw, base);
    return [{ source_type: 'file', source_file: abs, source_url: '', ...parsed }];
  }

  if (ext === '.txt' || ext === '.md') {
    const lines = normalizeText(raw).split('\n');
    const title = lines[0] ?? base;
    const body = lines.slice(1).join('\n');
    return [{
      source_type: 'file',
      source_file: abs,
      source_url: '',
      title,
      account: '',
      author: '',
      published_at: '',
      content_text: normalizeText(body || raw),
      images: [],
    }];
  }

  if (ext === '.csv') {
    return parseCsv(raw)
      .map((row) => ({
        source_type: 'file',
        source_file: abs,
        source_url: row.url ?? '',
        title: row.title ?? '',
        account: row.account ?? '',
        author: row.author ?? '',
        published_at: row.published_at ?? '',
        content_text: normalizeText(row.content ?? ''),
        images: row.images ? String(row.images).split('|').map((s) => s.trim()).filter(Boolean) : [],
      }))
      .filter((item) => item.content_text);
  }

  if (ext === '.json') {
    const data = JSON.parse(raw);
    const list = Array.isArray(data) ? data : Array.isArray(data?.items) ? data.items : [];
    return list
      .map((row) => ({
        source_type: 'file',
        source_file: abs,
        source_url: row.url ?? '',
        title: row.title ?? '',
        account: row.account ?? '',
        author: row.author ?? '',
        published_at: row.published_at ?? '',
        content_text: normalizeText(row.content ?? ''),
        images: Array.isArray(row.images) ? row.images.filter(Boolean) : [],
      }))
      .filter((item) => item.content_text);
  }

  throw new Error(`不支持的文件类型：${ext}（支持 .html/.htm/.txt/.md/.csv/.json）`);
}

/* ---------- 主流程 ---------- */
async function main() {
  if (!source && !urlsFile && !filePath) {
    console.error(
      '用法：\n' +
        '  node scripts/collect.mjs --source themealdb [--category Seafood | --random 3] [--limit N]\n' +
        '  node scripts/collect.mjs --source rss --feeds feeds.txt [--limit N]\n' +
        '  node scripts/collect.mjs --urls urls.txt | --file article.html\n' +
        '  公共：--limit N --delay 毫秒 --dry-run'
    );
    process.exit(1);
  }

  let items = [];
  let failures = [];
  if (source === 'themealdb') {
    ({ items, failures } = await collectFromMealDb());
  } else if (source === 'rss') {
    if (!feedsFile) {
      console.error('--source rss 需要同时指定 --feeds feeds.txt');
      process.exit(1);
    }
    ({ items, failures } = await collectFromRss());
  } else if (source) {
    console.error(`未知来源：${source}（支持 themealdb / rss）`);
    process.exit(1);
  } else if (urlsFile) {
    const abs = path.resolve(urlsFile);
    if (!existsSync(abs)) {
      console.error(`URL 列表不存在：${abs}`);
      process.exit(1);
    }
    const urls = readFileSync(abs, 'utf8')
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line && !line.startsWith('#'))
      .slice(0, limit);
    console.log(`待抓取 ${urls.length} 个页面（间隔 ${delayMs}ms）`);
    ({ items, failures } = await collectFromUrls(urls));
  } else {
    console.log(`读取文件：${path.resolve(filePath)}`);
    items = collectFromFile(filePath);
  }

  // 补齐指纹等派生字段（source_id 统一兜底为 null）
  const prepared = items.map((item) => {
    const fingerprint = fingerprintOf(item.content_text);
    return {
      source_id: null,
      ...item,
      fingerprint,
      word_count: wordCountOf(item.content_text),
      status: 'raw',
    };
  });

  console.log(`\n解析完成：${prepared.length} 条，失败 ${failures.length} 条`);
  for (const item of prepared) {
    console.log(`  - ${item.title || '(无标题)'} | ${item.word_count} 字 | 图片 ${item.images.length} 张 | ${item.source_url || item.source_file}`);
  }
  if (failures.length) {
    console.log('\n失败明细：');
    failures.forEach((f) => console.log(`  - ${f.source}：${f.reason}`));
  }

  if (dryRun) {
    console.log('\n--dry-run：未写入数据库。');
    console.log(JSON.stringify(prepared.slice(0, 2), null, 2));
    return;
  }

  await connectMongo();
  const col = getDb().collection(COLLECTIONS.collectRaw);
  let inserted = 0;
  let duplicated = 0;
  for (const item of prepared) {
    const exists = await col.findOne({ fingerprint: item.fingerprint }, { projection: { _id: 1 } });
    if (exists) {
      duplicated += 1;
      console.log(`  重复跳过：${item.title || item.fingerprint.slice(0, 12)}`);
      continue;
    }
    await col.insertOne({ ...item, collected_at: new Date(), updated_at: new Date() });
    inserted += 1;
  }
  console.log(`\n入库结果：新增 ${inserted} 条，重复跳过 ${duplicated} 条，失败 ${failures.length} 条`);
  console.log(`集合：${COLLECTIONS.collectRaw}（status=raw，等待后续结构化）`);
}

main()
  .catch((err) => {
    console.error(`采集失败：${err.message}`);
    process.exitCode = 1;
  })
  .finally(async () => {
    await closeMongo().catch(() => {});
  });
