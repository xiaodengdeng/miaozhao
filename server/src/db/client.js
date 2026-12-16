import { MongoClient } from 'mongodb';
import { config, mongoTarget } from '../config.js';

export const COLLECTIONS = {
  tips: 'tips',
  recipes: 'recipes',
  favorites: 'favorites',
  feedback: 'feedback',
  events: 'events',
  contentMeta: 'content_meta',
  adminActions: 'admin_actions',
  // 原始采集库：外部来源抓到的原文（尚未结构化，不进入小程序内容包）
  collectRaw: 'collect_raw',
};

let client = null;
let db = null;

/**
 * 建立连接并 ping 一次；失败只抛出打码后的地址，不泄露账号密码。
 * 超时与连接池上限来自 config（env 可覆盖），避免数据库不可达时接口挂死。
 */
export async function connectMongo() {
  if (db) return db;
  if (!config.mongo.uri) {
    throw new Error('MONGO_URI 未配置，无法连接 MongoDB');
  }
  const candidate = new MongoClient(config.mongo.uri, {
    maxPoolSize: config.mongo.maxPoolSize,
    serverSelectionTimeoutMS: config.mongo.serverSelectionTimeoutMS,
    connectTimeoutMS: config.mongo.connectTimeoutMS,
    appName: 'liangcang-server',
  });
  try {
    await candidate.connect();
    const target = candidate.db(config.mongo.db);
    await target.command({ ping: 1 });
    client = candidate;
    db = target;
    console.log(`[mongo] 已连接 ${mongoTarget()}`);
    return db;
  } catch (err) {
    await candidate.close().catch(() => {});
    throw new Error(`MongoDB 连接失败 ${mongoTarget()}：${err.message}`);
  }
}

export function getDb() {
  if (!db) throw new Error('MongoDB 未连接，请先调用 connectMongo()');
  return db;
}

/** 获取同一 MongoDB 实例下的其他库（如主内容库 admin） */
export function getDbByName(name) {
  if (!client) throw new Error('MongoDB 未连接，请先调用 connectMongo()');
  return client.db(name);
}

export const collection = (name) => getDb().collection(name);

export async function closeMongo() {
  if (!client) return;
  await client.close().catch(() => {});
  client = null;
  db = null;
}
