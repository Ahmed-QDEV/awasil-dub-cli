// Test stub: chalk without colours.
const make = () => new Proxy((t) => String(t), { get: () => make() });
export default make();
