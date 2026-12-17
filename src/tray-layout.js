// Fit whole CAD occurrences inside the rim. All parts keep the same scale, so
// a fastener remains small relative to the component it secures.
export function layoutTray(items, {x, z, width, length}) {
  if (!items.length) return [];
  const gap = Math.min(Math.min(width, length) * .055, Math.sqrt(width * length / items.length) * .2);
  const sorted = items.map((item, index) => ({...item, index}))
    .sort((a, b) => b.depth - a.depth || b.width - a.width);

  function pack(scale) {
    const rows = [];
    let depth = 0;
    for (const item of sorted) {
      const w = item.width * scale, d = item.depth * scale;
      if (w > width) return null;
      let row = rows.find(candidate => candidate.width + gap + w <= width);
      if (!row) {
        depth += (rows.length ? gap : 0) + d;
        if (depth > length) return null;
        row = {items:[], width:0, depth:d};
        rows.push(row);
      }
      row.width += (row.items.length ? gap : 0) + w;
      row.items.push(item);
    }
    return {rows, depth};
  }

  let scale = 1, plan = pack(scale);
  if (!plan) {
    let low = 0, high = 1;
    for (let i = 0; i < 24; i++) {
      const middle = (low + high) / 2;
      if (pack(middle)) low = middle;
      else high = middle;
    }
    scale = low;
    plan = pack(scale);
  }
  const result = new Array(items.length);
  let front = z - plan.depth / 2;
  for (const row of plan.rows) {
    let left = x - row.width / 2;
    for (const item of row.items) {
      const w = item.width * scale;
      result[item.index] = {id:item.id, x:left + w / 2, z:front + row.depth / 2, scale};
      left += w + gap;
    }
    front += row.depth + gap;
  }
  return result;
}
