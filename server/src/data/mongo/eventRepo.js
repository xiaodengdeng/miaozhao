import crypto from 'node:crypto';
import { getDb } from '../../db/client.js';

const EVENTS = 'events';

const hashId = (value) => crypto.createHash('sha256').update(String(value)).digest('hex').slice(0, 16);
const dayOf = (ts) => new Date(ts).toISOString().slice(0, 10);

export async function recordEvents(clientId, list) {
  const now = Date.now();
  const docs = list.map((item) => {
    const ts = Number(item.ts) || now;
    return {
      event: item.event,
      page: item.page ?? '',
      content_id: item.content_id ?? null,
      props: item.props ?? {},
      ts,
      day: dayOf(ts),
      client_id_hash: hashId(clientId),
      created_at: new Date(ts),
    };
  });
  if (docs.length) await getDb().collection(EVENTS).insertMany(docs, { ordered: false });
  return docs.length;
}
