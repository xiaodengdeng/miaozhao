import { config, mongoTarget } from '../src/config.js';
import { COLLECTIONS, closeMongo, connectMongo, getDb } from '../src/db/client.js';
import { seedContent } from '../src/data/seed.js';

const TTL_SECONDS = 90 * 24 * 60 * 60;

/** 只建这 6 个集合；已存在则复用，不 drop、不触碰其他库。
 *  索引不指定自定义名，交给 MongoDB 用 key 生成默认名，重复执行不会因同名冲突失败 */
const INDEXES = {
  [COLLECTIONS.tips]: [
    { key: { id: 1 }, unique: true },
    { key: { status: 1, sort_weight: -1 } },
    { key: { cat: 1, status: 1 } },
    // 列表已改为按发布时间排序，这里保留权重索引仅作兼容
    { key: { status: 1, sort_weight: -1, id: 1 } },
    // 分类筛选索引
    { key: { status: 1, cat: 1, sort_weight: -1, id: 1 } },
  ],
  [COLLECTIONS.recipes]: [
    { key: { id: 1 }, unique: true },
    { key: { status: 1, sort_weight: -1 } },
    { key: { time_bucket: 1, status: 1 } },
    { key: { total_minutes: 1, status: 1 } },
    { key: { status: 1, sort_weight: -1, id: 1 } },
    // 主料/工具是数组，多值索引可支撑 $all 过滤
    { key: { status: 1, ingredients_main: 1 } },
    { key: { status: 1, tools: 1 } },
    // 「20 分钟 + 快手」组合筛选走同一条索引
    { key: { status: 1, time_bucket: 1, total_minutes: 1 } },
  ],
  [COLLECTIONS.favorites]: [
    { key: { client_id: 1, content_id: 1 }, unique: true },
    { key: { client_id: 1, updated_at: -1 } },
    { key: { content_id: 1 } },
  ],
  [COLLECTIONS.feedback]: [
    { key: { ticket_id: 1 }, unique: true },
    { key: { dedupe_key: 1 }, unique: true },
    { key: { status: 1, created_at: -1 } },
  ],
  [COLLECTIONS.events]: [
    { key: { day: 1, event: 1 } },
    { key: { client_id_hash: 1, ts: -1 } },
    { key: { created_at: 1 }, expireAfterSeconds: TTL_SECONDS },
  ],
  // 管理后台审计日志：保留 180 天
  [COLLECTIONS.adminActions]: [
    { key: { actor: 1, created_at: -1 } },
    { key: { created_at: 1 }, expireAfterSeconds: 180 * 24 * 60 * 60 },
  ],
  [COLLECTIONS.contentMeta]: [],
  // 原始采集库：按正文指纹去重；按状态+时间查待结构化队列
  [COLLECTIONS.collectRaw]: [
    { key: { fingerprint: 1 }, unique: true },
    { key: { source_url: 1 } },
    { key: { source_type: 1, source_id: 1 } },
    { key: { status: 1, collected_at: -1 } },
  ],
};

async function ensureCollections(db) {
  const existing = (await db.listCollections({}, { nameOnly: true }).toArray()).map((item) => item.name);
  for (const name of Object.values(COLLECTIONS)) {
    if (existing.includes(name)) {
      console.log(`[init] 集合已存在，复用 ${name}`);
      continue;
    }
    await db.createCollection(name);
    console.log(`[init] 新建集合 ${name}`);
  }
}

async function ensureIndexes(db) {
  let total = 0;
  for (const [name, specs] of Object.entries(INDEXES)) {
    if (!specs.length) continue;
    await db.collection(name).createIndexes(specs);
    const existing = await db.collection(name).indexes();
    total += specs.length;
    console.log(`[init] 索引 ${name}: 声明 ${specs.length} 条（库里现共 ${existing.length} 个，含 _id）`);
  }
  return total;
}

async function seedCollection(db, name, docs) {
  const col = db.collection(name);
  let inserted = 0;
  let existed = 0;
  for (const doc of docs) {
    // 检索与媒体字段用 $set 补写：老数据也能获得 query_aliases / search_text / 音频与忌口标签，
    // 其余字段仍用 $setOnInsert，避免每次初始化覆盖后台可能已经改过的正文
    const { query_aliases = [], search_text = '', audio_url, audio_duration, taste_tags, ...rest } = doc;
    const mediaSet = audio_url ? { audio_url, audio_duration: audio_duration ?? null } : {};
    const tagSet = Array.isArray(taste_tags) ? { taste_tags } : {};
    const res = await col.updateOne(
      { id: doc.id },
      { $setOnInsert: rest, $set: { query_aliases, search_text, ...mediaSet, ...tagSet } },
      { upsert: true },
    );
    if (res.upsertedCount) inserted += 1;
    else existed += 1;
  }
  console.log(`[init] 种子 ${name}: 新增 ${inserted} 条，已存在 ${existed} 条（共 ${docs.length} 条）`);
  return { inserted, existed };
}

async function main() {
  if (!config.mongo.uri) {
    console.error('缺少 MONGO_URI：请在 server/.env 中配置后重试（不要把连接串写进代码或文档）');
    process.exit(1);
  }

  const db = await connectMongo();
  console.log(`[init] 目标 ${mongoTarget()}`);

  await ensureCollections(db);
  const indexCount = await ensureIndexes(db);

  const tips = await seedCollection(db, COLLECTIONS.tips, seedContent.tips);
  const recipes = await seedCollection(db, COLLECTIONS.recipes, seedContent.recipes);

  const meta = await db
    .collection(COLLECTIONS.contentMeta)
    .updateOne(
      { _id: 'pack' },
      {
        $setOnInsert: {
          version: 1,
          updated_at: new Date(),
          notice: '',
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
        },
      },
      { upsert: true },
    );

  console.log(
    `[init] 完成：集合 ${Object.keys(COLLECTIONS).length} 个，索引 ${indexCount} 条，` +
      `种子新增 ${tips.inserted + recipes.inserted} 条、已存在 ${tips.existed + recipes.existed} 条，` +
      `内容包版本${meta.upsertedCount ? '初始化' : '已存在'}`,
  );
}

main()
  .catch((err) => {
    console.error(`[init] 失败：${err.message}`);
    process.exitCode = 1;
  })
  .finally(async () => {
    await closeMongo();
  });
