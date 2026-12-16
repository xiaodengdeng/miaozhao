import express from 'express';
import { z } from 'zod';
import { requireClientId } from '../middlewares/clientId.js';
import { addFavorite, listFavorites, mergeFavorites, removeFavorite } from '../services/favoritesRepo.js';
import { repo } from '../services/contentRepo.js';
import { fail } from '../utils/errors.js';

const router = express.Router();
const idSchema = z.string().regex(/^[tr]-[a-z0-9-]{2,30}$/);
const contentIdBody = z.object({ content_id: idSchema });
const mergeBody = z.object({
  items: z.array(z.object({ id: idSchema, ts: z.number().int().optional() })).max(100),
});

router.use(requireClientId);

router.get('/', async (req, res, next) => {
  try {
    res.json({ code: 0, msg: 'ok', data: await listFavorites(req.clientId) });
  } catch (err) {
    next(err);
  }
});

router.post('/', async (req, res, next) => {
  try {
    const { content_id: contentId } = contentIdBody.parse(req.body);
    if (!(await repo.getById(contentId))) throw fail(1004, '内容不存在', 404);
    res.json({ code: 0, msg: 'ok', data: await addFavorite(req.clientId, contentId) });
  } catch (err) {
    next(err);
  }
});

router.delete('/:content_id', async (req, res, next) => {
  try {
    const contentId = idSchema.parse(req.params.content_id);
    res.json({ code: 0, msg: 'ok', data: await removeFavorite(req.clientId, contentId) });
  } catch (err) {
    next(err);
  }
});

router.post('/merge', async (req, res, next) => {
  try {
    const { items } = mergeBody.parse(req.body);
    const valid = [];
    for (const item of items) {
      if (await repo.getById(item.id)) valid.push(item);
    }
    res.json({ code: 0, msg: 'ok', data: await mergeFavorites(req.clientId, valid) });
  } catch (err) {
    next(err);
  }
});

export default router;
