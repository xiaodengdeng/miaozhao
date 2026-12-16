import express from 'express';
import { z } from 'zod';
import { repo, toDetail } from '../services/contentRepo.js';
import { getMainContentById } from '../data/mainContent.js';
import { fail } from '../utils/errors.js';
import { decodeCursor, MAX_LIMIT } from '../data/pagination.js';
import { getDb } from '../db/client.js';

const router = express.Router();

/** 分页参数可选：不传 limit 时维持全量返回，响应结构不变 */
const pageQuery = {
  limit: z.coerce.number().int().min(1).max(MAX_LIMIT).optional(),
  cursor: z.string().max(120).optional(),
};

const tipsQuery = z.object({
  cat: z.string().trim().max(20).optional().default(''),
  q: z.string().trim().max(40).optional().default(''),
  ...pageQuery,
});

const recipesQuery = z.object({
  time: z.enum(['', '15', '20', '40']).optional().default(''),
  fast: z.enum(['', '1']).optional().default(''),
  ing: z.union([z.string(), z.array(z.string())]).optional().default([]),
  q: z.string().trim().max(40).optional().default(''),
  ...pageQuery,
});

/** 未传 limit 时忽略 cursor，保证全量返回路径与旧版完全一致；但传了就一定校验 */
const resolvePage = ({ limit, cursor }) => {
  if (!cursor) return { limit, cursor: null };
  const decoded = decodeCursor(cursor);
  if (!decoded) throw fail(1001, '分页游标无效');
  return { limit, cursor: limit ? decoded : null };
};

const idParam = z.object({
  id: z.string().regex(/^([tr]-[a-z0-9-]{2,30}|[a-f0-9]{24})$/),
});

/** 统一搜索：type 只切字段，分页协议与 /v1/tips、/v1/recipes 完全一致 */
const searchQuery = z.object({
  type: z.enum(['tip', 'recipe']),
  q: z.string().trim().max(60).optional().default(''),
  cat: z.string().trim().max(20).optional().default(''),
  time: z.enum(['', '15', '20', '40']).optional().default(''),
  fast: z.enum(['', '1']).optional().default(''),
  ing: z.union([z.string(), z.array(z.string())]).optional().default([]),
  tool: z.union([z.string(), z.array(z.string())]).optional().default([]),
  ...pageQuery,
});

const asList = (value) => (Array.isArray(value) ? value : value ? [value] : []);

router.get('/search', async (req, res, next) => {
  try {
    const parsed = searchQuery.parse(req.query);
    const page = resolvePage(parsed);
    const data =
      parsed.type === 'tip'
        ? await repo.listTips({ cat: parsed.cat, q: parsed.q, limit: page.limit, cursor: page.cursor })
        : await repo.listRecipes({
            time: parsed.time,
            fast: parsed.fast,
            ing: asList(parsed.ing),
            tool: asList(parsed.tool),
            q: parsed.q,
            limit: page.limit,
            cursor: page.cursor,
          });

    res.json({
      code: 0,
      msg: 'ok',
      data: {
        list: data.list,
        total: data.total,
        has_more: Boolean(data.has_more),
        next_cursor: data.next_cursor ?? null,
      },
    });
  } catch (err) {
    next(err);
  }
});

router.get('/tips', async (req, res, next) => {
  try {
    const query = tipsQuery.parse(req.query);
    const page = resolvePage(query);
    res.json({ code: 0, msg: 'ok', data: await repo.listTips({ ...query, ...page }) });
  } catch (err) {
    next(err);
  }
});

router.get('/recipes', async (req, res, next) => {
  try {
    const parsed = recipesQuery.parse(req.query);
    const ing = Array.isArray(parsed.ing) ? parsed.ing : parsed.ing ? [parsed.ing] : [];
    const page = resolvePage(parsed);
    res.json({ code: 0, msg: 'ok', data: await repo.listRecipes({ ...parsed, ing, ...page }) });
  } catch (err) {
    next(err);
  }
});

router.get('/content-pack', async (req, res, next) => {
  try {
    const version = z.coerce.number().int().positive().optional().parse(req.query.version);
    const { changed, pack } = await repo.getPack(version);
    res.set('ETag', `"pack-${pack.version}"`);
    res.set('Cache-Control', 'no-cache');
    if (!changed) return res.status(304).end();
    return res.json({ code: 0, msg: 'ok', data: pack });
  } catch (err) {
    return next(err);
  }
});

router.get('/contents/:id', async (req, res, next) => {
  try {
    const { id } = idParam.parse(req.params);
    // 24 位 ObjectId：粮仓平台分享的主内容，跨库读取并映射成妙招详情
    const item = /^[a-f0-9]{24}$/.test(id)
      ? await getMainContentById(id)
      : await repo.getById(id);
    if (!item) throw fail(1004, '内容不存在', 404);
    res.json({ code: 0, msg: 'ok', data: toDetail(item) });
  } catch (err) {
    next(err);
  }
});

/** 忌口选项与公告由 content_meta 下发（管理后台可编辑），读取失败用内置默认兜底 */
const FALLBACK_CONFIG = {
  about_text: '粮仓光语 · 生活常识与烹饪，一条一条写清楚。',
  app_version: '0.1.0',
  taste_options: [
    { key: 'cilantro', label: '香菜' },
    { key: 'organ', label: '内脏' },
    { key: 'spicy', label: '辣' },
    { key: 'dairy', label: '乳制品' },
    { key: 'seafood', label: '海鲜' },
    { key: 'nuts', label: '花生坚果' },
    { key: 'mushroom', label: '菌菇' },
    { key: 'raw', label: '生食' },
  ],
};

let configCache = { value: null, at: 0 };
const CONFIG_TTL_MS = 30_000;

/** 管理后台改配置后调用：立即失效 /v1/config 缓存 */
export const invalidateConfigCache = () => {
  configCache = { value: null, at: 0 };
};

router.get('/config', async (req, res, next) => {
  try {
    const now = Date.now();
    if (!configCache.value || now - configCache.at > CONFIG_TTL_MS) {
      // 管理后台（GraceProject admin-backend-node）直写 tools 库 content_meta（_id:'pack'），
      // 此处直接读库，读取失败时用内置兜底配置
      let meta = null;
      try {
        meta = await getDb()
          .collection('content_meta')
          .findOne({ _id: 'pack' }, { projection: { notice: 1, taste_options: 1 } });
      } catch {
        meta = null;
      }
      configCache = {
        value: {
          ...FALLBACK_CONFIG,
          ...(meta?.notice ? { notice: meta.notice } : { notice: '' }),
          ...(meta?.taste_options?.length ? { taste_options: meta.taste_options } : {}),
        },
        at: now,
      };
    }
    return res.json({ code: 0, msg: 'ok', data: { pack_version: 1, ...configCache.value } });
  } catch (err) {
    return next(err);
  }
});

export default router;
