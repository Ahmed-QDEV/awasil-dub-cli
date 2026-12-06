// Test stub: answers prompts from globalThis.__ANSWERS = [{ match: RegExp, value }]  (value may be a function).
export default {
  async prompt([q]) {
    const queue = globalThis.__ANSWERS;
    const i = queue.findIndex((a) => a.match.test(q.message));
    if (i < 0) throw new Error(`Unscripted prompt: "${q.message}"`);
    const [a] = queue.splice(i, 1);
    const v = typeof a.value === "function" ? await a.value(q) : a.value;
    globalThis.__LOG.push(`${q.message} → ${typeof v === "object" ? JSON.stringify(v) : v}`);
    return { [q.name]: v };
  },
};
