// Lo poco de node:async_hooks que usa reloj.ts (los Workers lo tienen con nodejs_compat; el proyecto no carga @types/node).
declare module 'node:async_hooks' {
  export class AsyncLocalStorage<T> {
    getStore(): T | undefined;
    run<R>(store: T, fn: () => R): R;
  }
}
