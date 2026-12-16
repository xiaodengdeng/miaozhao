import crypto from 'node:crypto';
import { getDb } from '../../db/client.js';

const FEEDBACK = 'feedback';

const hashId = (value) => crypto.createHash('sha256').update(String(value)).digest('hex').slice(0, 16);

const newTicketId = () => `fb_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

export async function createFeedback({ contentId, reason, note, clientId, page }) {
  const col = getDb().collection(FEEDBACK);
  const dedupeKey = [clientId, contentId ?? '-', reason, note ?? ''].join('|');

  const existing = await col.findOne({ dedupe_key: dedupeKey }, { projection: { ticket_id: 1 } });
  if (existing) return existing.ticket_id;

  const ticketId = newTicketId();
  try {
    await col.insertOne({
      ticket_id: ticketId,
      content_id: contentId ?? null,
      reason,
      note: note ?? '',
      page: page ?? '',
      client_id_hash: hashId(clientId),
      created_at: new Date(),
      status: 'new',
      dedupe_key: dedupeKey,
    });
    return ticketId;
  } catch (err) {
    if (err.code === 11000) {
      const raced = await col.findOne({ dedupe_key: dedupeKey }, { projection: { ticket_id: 1 } });
      if (raced) return raced.ticket_id;
    }
    throw err;
  }
}
