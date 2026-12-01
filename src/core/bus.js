// void records 2 :: event bus
// player, deck, shelf and achievements all talk through this instead of
// importing each other in a circle.
const subs = new Map();

export function on(evt, fn) {
  if (!subs.has(evt)) subs.set(evt, new Set());
  subs.get(evt).add(fn);
  return () => subs.get(evt)?.delete(fn);
}

export function emit(evt, ...args) {
  const set = subs.get(evt);
  if (!set) return;
  for (const fn of set) {
    try { fn(...args); } catch (err) { console.warn('[bus]', evt, err); }
  }
}

export const once = (evt) => new Promise((res) => {
  const off = on(evt, (v) => { off(); res(v); });
});
