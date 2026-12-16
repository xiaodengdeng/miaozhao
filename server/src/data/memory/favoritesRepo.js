const byClient = new Map();

const bucketFor = (clientId) => {
  if (!byClient.has(clientId)) byClient.set(clientId, new Map());
  return byClient.get(clientId);
};

export function listFavorites(clientId) {
  const bucket = bucketFor(clientId);
  const ids = [...bucket.values()].sort((a, b) => b.ts - a.ts).map((item) => item.id);
  const updatedAt = bucket.size ? new Date(Math.max(...[...bucket.values()].map((item) => item.ts))).toISOString() : null;
  return { ids, updated_at: updatedAt };
}

export function addFavorite(clientId, contentId) {
  const bucket = bucketFor(clientId);
  if (!bucket.has(contentId)) bucket.set(contentId, { id: contentId, ts: Date.now() });
  return listFavorites(clientId);
}

export function removeFavorite(clientId, contentId) {
  bucketFor(clientId).delete(contentId);
  return listFavorites(clientId);
}

export function mergeFavorites(clientId, items) {
  const bucket = bucketFor(clientId);
  const now = Date.now();
  for (const item of items) {
    if (!bucket.has(item.id)) {
      const ts = Number(item.ts);
      const safeTs = ts > 0 && ts <= now ? ts : now;
      bucket.set(item.id, { id: item.id, ts: safeTs });
    }
  }
  return listFavorites(clientId);
}

/** 管理后台看板用：全部收藏条目（匿名 id，仅聚合展示） */
export function listAllFavorites() {
  const counts = new Map();
  for (const bucket of byClient.values()) {
    for (const id of bucket.keys()) {
      counts.set(id, (counts.get(id) ?? 0) + 1);
    }
  }
  return [...counts.entries()].map(([id, n]) => ({ id, count: n })).sort((a, b) => b.count - a.count);
}
