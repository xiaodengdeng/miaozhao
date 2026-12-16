/** 分页配置与拼页工具：每页条数集中在这里，验证期故意设小，改一处即可调回 */
export const PAGE_SIZE = {
  tip: 5,
  recipe: 3,
};

/** 按 id 去重拼接下一页，避免后端数据变动导致同一条出现两次 */
export function mergeById(list, incoming) {
  const ids = new Set(list.map((item) => item.id));
  const merged = [...list];
  for (const item of incoming) {
    if (!ids.has(item.id)) {
      ids.add(item.id);
      merged.push(item);
    }
  }
  return merged;
}
