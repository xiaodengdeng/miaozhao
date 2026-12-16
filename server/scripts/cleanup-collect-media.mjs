#!/usr/bin/env node
/**
 * 清理 collect_raw 对应的 COS 媒体文件（离线脚本，默认只预览，不删除）
 *
 * 用法（在 server 目录执行）：
 *   node scripts/cleanup-collect-media.mjs                      # 预览未转换条目的媒体
 *   node scripts/cleanup-collect-media.mjs --execute            # 真正执行删除
 *   node scripts/cleanup-collect-media.mjs --older-than 30      # 只处理采集超过 30 天的条目
 *   node scripts/cleanup-collect-media.mjs --include-structured # 连同已转换条目一起处理（慎用）
 *   node scripts/cleanup-collect-media.mjs --limit 200          # 最多处理 N 条记录
 *
 * 规则：
 *   - 只删除 COS 对象，不改数据库记录；采集记录请在后台「采集数据」页删除。
 *   - 默认跳过已转换（存在 converted_id）的条目，避免删掉草稿引用的媒体。
 *   - key 限定 liangcang/collect/ 前缀，其他目录一律忽略。
 */
import COS from 'cos-nodejs-sdk-v5';
import { COLLECTIONS, closeMongo, connectMongo, getDb } from '../src/db/client.js';

const PREFIX = 'liangcang/collect/';
const BATCH_SIZE = 1000;

const argv = process.argv.slice(2);
const hasFlag = (name) => argv.includes(`--${name}`);
const getOpt = (name, fallback = '') => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : fallback;
};

const execute = hasFlag('execute');
const includeStructured = hasFlag('include-structured');
const olderThan = Number(getOpt('older-than', '0')) || 0;
const limit = Number(getOpt('limit', '0')) || 0;

function cosClient() {
  const bucket = process.env.TENCENT_BUCKET || '';
  const region = process.env.TENCENT_REGION || 'ap-guangzhou';
  const secretId = process.env.TENCENT_SECRET_ID || '';
  const secretKey = process.env.TENCENT_SECRET_KEY || '';
  if (!bucket || !secretId || !secretKey) {
    throw new Error('COS 未配置：请在 server/.env 填写 TENCENT_SECRET_ID / TENCENT_SECRET_KEY / TENCENT_BUCKET');
  }
  return { cos: new COS({ SecretId: secretId, SecretKey: secretKey }), bucket, region };
}

function deleteBatch({ cos, bucket, region }, keys) {
  return new Promise((resolve, reject) => {
    cos.deleteMultipleObject(
      { Bucket: bucket, Region: region, Objects: keys.map((Key) => ({ Key })) },
      (err, data) => (err ? reject(err) : resolve(data)),
    );
  });
}

async function main() {
  await connectMongo();

  const filter = {};
  if (!includeStructured) filter.converted_id = { $exists: false };
  if (olderThan > 0) {
    filter.collected_at = { $lt: new Date(Date.now() - olderThan * 86400000) };
  }

  const cursor = getDb()
    .collection(COLLECTIONS.collectRaw)
    .find(filter, {
      projection: { title: 1, platform: 1, source_id: 1, media: 1, collected_at: 1, converted_id: 1 },
    })
    .sort({ collected_at: 1 });
  if (limit > 0) cursor.limit(limit);

  const docs = await cursor.toArray();
  const keys = [];
  const picked = [];
  let totalBytes = 0;

  for (const doc of docs) {
    const docKeys = [];
    for (const item of Array.isArray(doc.media) ? doc.media : []) {
      const key = typeof item?.cos_key === 'string' ? item.cos_key : '';
      if (!key.startsWith(PREFIX) || key.includes('..')) continue;
      docKeys.push(key);
      totalBytes += Number(item.size) || 0;
    }
    if (!docKeys.length) continue;
    keys.push(...docKeys);
    picked.push({ doc, count: docKeys.length });
  }

  const uniqueKeys = [...new Set(keys)];
  console.log(`范围：${includeStructured ? '全部条目' : '仅未转换条目'}${olderThan ? `，采集早于 ${olderThan} 天` : ''}${limit ? `，最多 ${limit} 条` : ''}`);
  console.log(`匹配记录：${picked.length} 条 / 待处理 COS 对象：${uniqueKeys.length} 个 / 约 ${(totalBytes / 1024 / 1024).toFixed(1)} MB`);

  if (!uniqueKeys.length) {
    console.log('没有需要清理的 COS 媒体文件。');
    return;
  }

  console.log('\n待清理条目（前 20 条）：');
  for (const { doc, count } of picked.slice(0, 20)) {
    console.log(`  - [${doc.platform}] ${String(doc.title ?? doc.source_id).slice(0, 40)} · ${count} 个文件`);
  }
  if (picked.length > 20) console.log(`  ... 其余 ${picked.length - 20} 条省略`);

  if (!execute) {
    console.log('\n当前为预览模式，未删除任何文件。确认无误后加 --execute 执行删除。');
    return;
  }

  const client = cosClient();
  let deleted = 0;
  for (let i = 0; i < uniqueKeys.length; i += BATCH_SIZE) {
    const chunk = uniqueKeys.slice(i, i + BATCH_SIZE);
    const result = await deleteBatch(client, chunk);
    const count = Array.isArray(result?.Deleted) ? result.Deleted.length : chunk.length;
    deleted += count;
    console.log(`  已删除 ${count} 个（批次 ${Math.floor(i / BATCH_SIZE) + 1}）`);
  }
  console.log(`\n完成：已删除 ${deleted} 个 COS 对象；数据库记录未改动，请在后台按需删除采集记录。`);
}

main()
  .catch((err) => {
    console.error(`清理失败：${err.message}`);
    process.exitCode = 1;
  })
  .finally(async () => {
    await closeMongo();
  });
