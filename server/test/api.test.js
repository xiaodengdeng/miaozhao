import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';

// 测试固定走内存仓库，绝不读写真实库
process.env.DATA_DRIVER = 'memory';
const { createApp } = await import('../src/app.js');

let server;
let base;

before(async () => {
  server = createApp().listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(() => new Promise((resolve) => server.close(resolve)));

const get = async (path) => {
  const res = await fetch(base + path);
  const body = res.headers.get('content-type')?.includes('json') ? await res.json() : null;
  return { status: res.status, headers: res.headers, body };
};

const send = async (path, { method = 'POST', body, clientId = 'client-test-000001' } = {}) => {
  const res = await fetch(base + path, {
    method,
    headers: {
      'content-type': 'application/json',
      ...(clientId ? { 'x-client-id': clientId } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const payload = res.headers.get('content-type')?.includes('json') ? await res.json() : null;
  return { status: res.status, body: payload };
};

test('健康检查返回 ok', async () => {
  const { status, body } = await get('/health');
  assert.equal(status, 200);
  assert.equal(body.code, 0);
  assert.equal(body.data.status, 'ok');
});

test('妙招列表默认返回全部并带分类计数', async () => {
  const { status, body } = await get('/v1/tips');
  assert.equal(status, 200);
  assert.equal(body.code, 0);
  assert.ok(body.data.list.length > 0);
  assert.equal(body.data.total, body.data.list.length);
  assert.equal(body.data.counts.all, body.data.list.length);
  assert.ok(body.data.counts.clean > 0);
});

test('妙招按分类过滤后 list 全部命中该分类', async () => {
  const { body } = await get('/v1/tips?cat=wear');
  assert.equal(body.code, 0);
  assert.ok(body.data.list.length > 0);
  for (const item of body.data.list) assert.equal(item.type, 'tip');
  const catCount = body.data.counts.wear;
  assert.equal(body.data.list.length, catCount);
});

test('妙招关键词搜索能命中并支持空结果', async () => {
  const hit = await get('/v1/tips?q=' + encodeURIComponent('酱油'));
  assert.ok(hit.body.data.list.length > 0);

  const miss = await get('/v1/tips?q=' + encodeURIComponent('空调漏水'));
  assert.equal(miss.body.data.list.length, 0);
  assert.equal(miss.body.data.total, 0);
});

test('菜谱时间档与主料为交集过滤', async () => {
  const { body } = await get('/v1/recipes?time=20&ing=' + encodeURIComponent('鸡蛋'));
  assert.equal(body.code, 0);
  assert.ok(body.data.list.length > 0);
  for (const item of body.data.list) assert.equal(item.type, 'recipe');

  const both = await get('/v1/recipes?time=20&ing=' + encodeURIComponent('鸡蛋') + '&ing=' + encodeURIComponent('番茄'));
  assert.ok(both.body.data.list.length > 0);
  assert.ok(both.body.data.list.length <= body.data.list.length);
});

test('详情返回完整字段（含 steps 与 video 字段）', async () => {
  const { status, body } = await get('/v1/contents/r-tomato');
  assert.equal(status, 200);
  assert.equal(body.code, 0);
  assert.equal(body.data.id, 'r-tomato');
  assert.ok(Array.isArray(body.data.steps) && body.data.steps.length > 0);
  assert.ok('video' in body.data);
});

test('非法 id 与不存在内容分别返回 1001 / 1004', async () => {
  const bad = await get('/v1/contents/xx-bad');
  assert.equal(bad.status, 400);
  assert.equal(bad.body.code, 1001);

  const missing = await get('/v1/contents/t-nope');
  assert.equal(missing.status, 404);
  assert.equal(missing.body.code, 1004);
});

test('内容包首次返回数据，版本命中返回 304', async () => {
  const first = await get('/v1/content-pack');
  assert.equal(first.status, 200);
  assert.equal(first.body.data.version, 1);
  assert.ok(Array.isArray(first.body.data.tips));
  assert.ok(Array.isArray(first.body.data.recipes));

  // 版本命中后重复请求走缓存短路路径，结果一致
  const second = await get('/v1/content-pack?version=1');
  assert.equal(second.status, 304);
  const third = await get('/v1/content-pack?version=1');
  assert.equal(third.status, 304);

  // 带新版本号仍返回完整数据（缓存短路不影响变更路径，条数与首次一致）
  const fourth = await get('/v1/content-pack?version=2');
  assert.equal(fourth.status, 200);
  assert.equal(fourth.body.data.version, 1);
  assert.equal(fourth.body.data.tips.length, first.body.data.tips.length);
  assert.equal(fourth.body.data.recipes.length, first.body.data.recipes.length);
});

test('未知路径返回 1004', async () => {
  const { status, body } = await get('/v1/nope');
  assert.equal(status, 404);
  assert.equal(body.code, 1004);
});

test('查询参数超长被拒绝', async () => {
  const { status, body } = await get('/v1/tips?q=' + 'a'.repeat(41));
  assert.equal(status, 400);
  assert.equal(body.code, 1001);
});

test('缺少客户端标识时收藏接口返回 1002', async () => {
  const { status, body } = await send('/v1/favorites', { body: { content_id: 'r-tomato' }, clientId: '' });
  assert.equal(status, 401);
  assert.equal(body.code, 1002);
});

test('收藏增删查与 merge 正常', async () => {
  const clientId = 'fav-client-000001';
  const added = await send('/v1/favorites', { body: { content_id: 'r-tomato' }, clientId });
  assert.equal(added.body.code, 0);
  assert.deepEqual(added.body.data.ids, ['r-tomato']);

  const list = await send('/v1/favorites', { method: 'GET', clientId });
  assert.equal(list.body.data.ids.length, 1);
  assert.ok(list.body.data.updated_at);

  const removed = await send('/v1/favorites/r-tomato', { method: 'DELETE', clientId });
  assert.deepEqual(removed.body.data.ids, []);

  const merged = await send('/v1/favorites/merge', {
    body: { items: [{ id: 't-coffee', ts: 1 }, { id: 't-nope' }] },
    clientId,
  });
  assert.deepEqual(merged.body.data.ids, ['t-coffee']);
});

test('收藏不存在的内容返回 1004', async () => {
  const { status, body } = await send('/v1/favorites', { body: { content_id: 't-nope' }, clientId: 'fav-client-000002' });
  assert.equal(status, 404);
  assert.equal(body.code, 1004);
});

test('反馈原因非法返回 1001，合法提交返回 ticket', async () => {
  const clientId = 'feed-client-00001';
  const bad = await send('/v1/feedback', { body: { content_id: 'r-tomato', reason: 'whatever' }, clientId });
  assert.equal(bad.status, 400);
  assert.equal(bad.body.code, 1001);

  const ok = await send('/v1/feedback', {
    body: { content_id: 'r-tomato', reason: 'steps_wrong', note: '第三步火候不对' },
    clientId,
  });
  assert.equal(ok.body.code, 0);
  assert.match(ok.body.data.ticket_id, /^fb_/);

  const general = await send('/v1/feedback', { body: { reason: 'unclear' }, clientId });
  assert.equal(general.body.code, 0);
});

test('反馈备注超长被拒绝', async () => {
  const { status, body } = await send('/v1/feedback', {
    body: { content_id: 'r-tomato', reason: 'unclear', note: 'a'.repeat(201) },
    clientId: 'feed-client-00002',
  });
  assert.equal(status, 400);
  assert.equal(body.code, 1001);
});

test('埋点批量上报限制 20 条', async () => {
  const clientId = 'event-client-0001';
  const one = { event: 'page_view', page: 'tip' };
  const ok = await send('/v1/events', { body: { events: [one, { ...one, event: 'detail_open', content_id: 'r-tomato' }] }, clientId });
  assert.equal(ok.body.code, 0);
  assert.equal(ok.body.data.accepted, 2);

  const tooMany = await send('/v1/events', { body: { events: Array(21).fill(one) }, clientId });
  assert.equal(tooMany.status, 400);
  assert.equal(tooMany.body.code, 1001);

  const badName = await send('/v1/events', { body: { events: [{ event: 'hack_me', page: 'tip' }] }, clientId });
  assert.equal(badName.status, 400);
  assert.equal(badName.body.code, 1001);

  const empty = await send('/v1/events', { body: { events: [] }, clientId });
  assert.equal(empty.status, 400);
  assert.equal(empty.body.code, 1001);
});

test('分页：limit 生效，全量响应结构不变', async () => {
  const full = await get('/v1/tips');
  const paged = await get('/v1/tips?limit=3');
  assert.equal(paged.status, 200);
  assert.equal(paged.body.data.list.length, 3);
  assert.equal(paged.body.data.total, full.body.data.total);
  assert.equal(paged.body.data.has_more, true);
  assert.ok(paged.body.data.next_cursor);
  assert.deepEqual(
    paged.body.data.list.map((item) => item.id),
    full.body.data.list.slice(0, 3).map((item) => item.id),
  );
  assert.ok(!('has_more' in full.body.data));
  assert.ok(!('next_cursor' in full.body.data));
});

test('分页：cursor 续页不重复不遗漏', async () => {
  const full = await get('/v1/tips');
  const collected = [];
  let cursor = null;
  let guard = 0;
  do {
    const path = `/v1/tips?limit=3${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`;
    const { body } = await get(path);
    collected.push(...body.data.list.map((item) => item.id));
    cursor = body.data.next_cursor;
    guard += 1;
    assert.ok(guard <= 10, '分页次数异常');
  } while (cursor);
  assert.deepEqual(collected, full.body.data.list.map((item) => item.id));
});

test('分页：非法游标返回 1001，菜谱同样支持 limit', async () => {
  const bad = await get('/v1/tips?limit=2&cursor=AAAA');
  assert.equal(bad.status, 400);
  assert.equal(bad.body.code, 1001);

  const recipes = await get('/v1/recipes?limit=2');
  assert.equal(recipes.status, 200);
  assert.equal(recipes.body.data.list.length, 2);
  assert.equal(recipes.body.data.has_more, true);
  assert.ok(recipes.body.data.next_cursor);
});

test('搜索：口语长句命中别名，返回固定分页字段', async () => {
  const { status, body } = await get('/v1/search?type=tip&q=' + encodeURIComponent('酱油洒衣服上怎么救'));
  assert.equal(status, 200);
  assert.equal(body.code, 0);
  assert.ok(body.data.list.some((item) => item.id === 't-coffee'));
  assert.equal(body.data.total >= 1, true);
  assert.equal(body.data.has_more, false);
  assert.equal(body.data.next_cursor, null);
});

test('搜索：主料组合长句命中菜谱', async () => {
  const { body } = await get('/v1/search?type=recipe&q=' + encodeURIComponent('冰箱里只有鸡蛋和番茄'));
  const ids = body.data.list.map((item) => item.id);
  assert.ok(ids.includes('r-tomato'), '别名直接命中番茄炒蛋');
  assert.ok(ids.includes('r-soup'), '鸡蛋 + 番茄组合命中蛋汤');
  assert.ok(!ids.includes('r-noodle'));
});

test('搜索：单字与错别字', async () => {
  const single = await get('/v1/search?type=tip&q=' + encodeURIComponent('锅'));
  assert.ok(single.body.data.list.some((item) => item.id === 't-burn'));

  const typo = await get('/v1/search?type=tip&q=' + encodeURIComponent('砧扳发霉'));
  assert.ok(typo.body.data.list.some((item) => item.id === 't-board'), '错别字应命中砧板');
});

test('搜索：特殊字符不报错，纯符号等价空关键词', async () => {
  const mixed = await get('/v1/search?type=tip&q=' + encodeURIComponent('锅.底*(新'));
  assert.equal(mixed.status, 200);
  assert.equal(mixed.body.code, 0);
  assert.ok(mixed.body.data.list.some((item) => item.id === 't-burn'));

  const symbols = await get('/v1/search?type=tip&q=' + encodeURIComponent('.*('));
  assert.equal(symbols.status, 200);
  assert.equal(symbols.body.data.total, 7);
});

test('搜索：空关键词等价筛选列表', async () => {
  const all = await get('/v1/search?type=tip');
  assert.equal(all.body.data.total, 7);

  const wear = await get('/v1/search?type=tip&cat=wear');
  assert.equal(wear.body.data.total, 1);
  assert.equal(wear.body.data.list[0].id, 't-coffee');

  const tipOnly = await get('/v1/search?type=tip&q=鸡蛋');
  assert.equal(tipOnly.body.data.total, 0, '妙招里没有鸡蛋相关条目');
});

test('搜索：菜谱组合筛选与工具过滤', async () => {
  const combo = await get(
    '/v1/search?type=recipe&q=' + encodeURIComponent('番茄') + '&time=20&ing=' + encodeURIComponent('鸡蛋'),
  );
  const ids = combo.body.data.list.map((item) => item.id);
  assert.ok(ids.includes('r-tomato'));
  assert.ok(ids.includes('r-soup'));

  const tool = await get('/v1/search?type=recipe&tool=' + encodeURIComponent('汤锅'));
  assert.deepEqual(tool.body.data.list.map((item) => item.id).sort(), ['r-noodle', 'r-soup']);
});

test('搜索：分页游标续页不重复', async () => {
  const collected = [];
  let cursor = null;
  let guard = 0;
  do {
    const path = `/v1/search?type=tip&limit=2${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`;
    const { body } = await get(path);
    collected.push(...body.data.list.map((item) => item.id));
    cursor = body.data.next_cursor;
    guard += 1;
    assert.ok(guard <= 10);
  } while (cursor);
  assert.equal(collected.length, 7);
  assert.equal(new Set(collected).size, 7);
});

test('搜索：type 缺失或非法返回 1001', async () => {
  const missing = await get('/v1/search?q=' + encodeURIComponent('锅'));
  assert.equal(missing.status, 400);
  assert.equal(missing.body.code, 1001);
});
