import crypto from 'node:crypto';

const events = [];

const hashId = (value) => crypto.createHash('sha256').update(String(value)).digest('hex').slice(0, 16);
const dayOf = (ts) => new Date(ts).toISOString().slice(0, 10);

export function recordEvents(clientId, list) {
  const now = Date.now();
  for (const item of list) {
    const ts = Number(item.ts) || now;
    events.push({
      event: item.event,
      page: item.page ?? '',
      content_id: item.content_id ?? null,
      props: item.props ?? {},
      ts,
      day: dayOf(ts),
      client_id_hash: hashId(clientId),
    });
  }
  return list.length;
}

/** 管理后台看板用：只读视图 */
export function listEvents() {
  return events;
}
