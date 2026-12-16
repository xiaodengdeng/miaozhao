import { getDb } from '../../db/client.js';

const FAVORITES = 'favorites';

export async function listFavorites(clientId) {
  const docs = await getDb()
    .collection(FAVORITES)
    .find({ client_id: clientId })
    .sort({ updated_at: -1 })
    .toArray();
  return {
    ids: docs.map((doc) => doc.content_id),
    updated_at: docs.length ? new Date(docs[0].updated_at).toISOString() : null,
  };
}

export async function addFavorite(clientId, contentId) {
  const now = new Date();
  await getDb()
    .collection(FAVORITES)
    .updateOne(
      { client_id: clientId, content_id: contentId },
      { $setOnInsert: { created_at: now }, $set: { updated_at: now } },
      { upsert: true },
    );
  return listFavorites(clientId);
}

export async function removeFavorite(clientId, contentId) {
  await getDb().collection(FAVORITES).deleteOne({ client_id: clientId, content_id: contentId });
  return listFavorites(clientId);
}

export async function mergeFavorites(clientId, items) {
  const now = Date.now();
  const ops = items.map((item) => {
    const ts = Number(item.ts);
    const stamp = ts > 0 && ts <= now ? new Date(ts) : new Date(now);
    return {
      updateOne: {
        filter: { client_id: clientId, content_id: item.id },
        update: { $setOnInsert: { created_at: stamp, updated_at: stamp } },
        upsert: true,
      },
    };
  });
  if (ops.length) await getDb().collection(FAVORITES).bulkWrite(ops, { ordered: false });
  return listFavorites(clientId);
}
