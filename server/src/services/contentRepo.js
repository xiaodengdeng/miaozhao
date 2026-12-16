import { repos } from '../data/index.js';

export { toSummary, toDetail } from '../data/format.js';

/** 路由层唯一入口：方法签名与返回结构不随数据驱动变化（mongo 实现返回 Promise） */
export const repo = {
  listTips: (query) => repos.listTips(query),
  listRecipes: (query) => repos.listRecipes(query),
  getById: (id) => repos.getById(id),
  getPack: (version) => repos.getPack(version),
};
