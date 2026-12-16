import crypto from 'node:crypto';

const tickets = [];
const seen = new Set();

const hashId = (value) => crypto.createHash('sha256').update(String(value)).digest('hex').slice(0, 16);

export function createFeedback({ contentId, reason, note, clientId, page }) {
  const dedupeKey = [clientId, contentId ?? '-', reason, note ?? ''].join('|');
  if (seen.has(dedupeKey)) {
    const existing = tickets.find((item) => item.dedupeKey === dedupeKey);
    return existing.id;
  }
  seen.add(dedupeKey);
  const ticket = {
    id: `fb_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
    content_id: contentId ?? null,
    reason,
    note: note ?? '',
    page: page ?? '',
    client_id_hash: hashId(clientId),
    created_at: new Date().toISOString(),
    status: 'new',
    dedupeKey,
  };
  tickets.push(ticket);
  return ticket.id;
}

/** 管理后台：反馈列表（新反馈在前） */
export function listFeedback() {
  return [...tickets].sort((a, b) => (a.created_at < b.created_at ? 1 : -1));
}

export function updateFeedbackStatus(id, status) {
  const ticket = tickets.find((item) => item.id === id);
  if (!ticket) return null;
  ticket.status = status;
  ticket.resolved_at = status === 'resolved' ? new Date().toISOString() : null;
  return ticket;
}
