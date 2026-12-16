import express from 'express';
import { z } from 'zod';
import { requireClientId } from '../middlewares/clientId.js';
import { recordEvents } from '../services/eventRepo.js';

const router = express.Router();

const EVENT_NAMES = [
  'page_view',
  'detail_open',
  'search',
  'favorite_add',
  'favorite_remove',
  'cook_done',
  'correction_submit',
  'video_play',
  'audio_toggle',
  'taste_save',
  'recommend_impression',
  'recommend_click',
];

const eventSchema = z.object({
  event: z.enum(EVENT_NAMES),
  page: z.string().trim().max(30).optional().default(''),
  content_id: z.string().regex(/^([tr]-[a-z0-9-]{2,30}|[a-f0-9]{24})$/).nullish(),
  props: z.record(z.union([z.string(), z.number(), z.boolean()])).optional().default({}),
  ts: z.number().int().optional(),
});

const bodySchema = z.object({ events: z.array(eventSchema).min(1).max(20) });

router.use(requireClientId);

router.post('/', async (req, res, next) => {
  try {
    const { events } = bodySchema.parse(req.body);
    const accepted = await recordEvents(req.clientId, events);
    res.json({ code: 0, msg: 'ok', data: { accepted } });
  } catch (err) {
    next(err);
  }
});

export default router;
