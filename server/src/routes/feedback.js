import express from 'express';
import { z } from 'zod';
import { requireClientId } from '../middlewares/clientId.js';
import { repo } from '../services/contentRepo.js';
import { createFeedback } from '../services/feedbackRepo.js';
import { fail } from '../utils/errors.js';

const router = express.Router();

const feedbackBody = z.object({
  content_id: z.string().regex(/^[tr]-[a-z0-9-]{2,30}$/).nullish(),
  reason: z.enum(['steps_wrong', 'unclear', 'not_fit', 'outdated']),
  note: z.string().trim().max(200).optional().default(''),
  page: z.string().trim().max(30).optional().default(''),
});

router.use(requireClientId);

router.post('/', async (req, res, next) => {
  try {
    const body = feedbackBody.parse(req.body);
    if (body.content_id && !(await repo.getById(body.content_id))) throw fail(1004, '内容不存在', 404);
    const ticketId = await createFeedback({
      contentId: body.content_id ?? null,
      reason: body.reason,
      note: body.note,
      clientId: req.clientId,
      page: body.page,
    });
    res.json({ code: 0, msg: 'ok', data: { ticket_id: ticketId } });
  } catch (err) {
    next(err);
  }
});

export default router;
