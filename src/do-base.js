// Durable Object base class: the real `cloudflare:workers` export in
// production, a minimal shim under Node (behavior tests). Workers support
// top-level await, so this resolves once per isolate.

let Base;
try {
  ({ DurableObject: Base } = await import('cloudflare:workers'));
} catch {
  Base = class DurableObjectShim {
    constructor(state, env) {
      this.state = state;
      this.ctx = state;
      this.env = env;
    }
  };
}
export const DurableObjectBase = Base;
