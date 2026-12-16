const text = (value) => (value ?? '').toLowerCase().trim();

function match(item, keyword) {
  const needle = text(keyword);
  if (!needle) return true;
  const haystack = [item.title, item.subtitle, item.one_liner, item.emoji].map(text).join(' ');
  return haystack.includes(needle);
}

export function filterTips(list, { cat = '', q = '' } = {}) {
  return (list || [])
    .filter((item) => (cat ? item.cat === cat : true))
    .filter((item) => match(item, q));
}

export function listTips(list, { cat = '', q = '' } = {}) {
  return { list: filterTips(list, { cat, q }) };
}

export function tipCounts(list, q = '') {
  const matched = (list || []).filter((item) => match(item, q));
  const counts = { all: matched.length };
  matched.forEach((item) => {
    counts[item.cat] = (counts[item.cat] || 0) + 1;
  });
  return counts;
}

export function filterRecipes(list, { time = '', fast = false, ing = [], q = '' } = {}) {
  const buckets = time === '20' ? ['lte15', 'lte20'] : time === '40' ? ['lte15', 'lte20', 'lte40'] : null;
  return (list || [])
    .filter((item) => (buckets ? buckets.includes(item.time_bucket) : true))
    .filter((item) => (fast ? item.total_minutes <= 20 : true))
    .filter((item) => (ing.length ? ing.every((name) => item.ingredients_main.includes(name)) : true))
    .filter((item) => match(item, q));
}
