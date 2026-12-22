import { useSyncExternalStore } from 'react';

/** One value shared between components that don't share a parent. */
export function createSignal<T>(value: T) {
  const listeners = new Set<() => void>();
  const get = () => value;
  const subscribe = (listener: () => void) => {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
  };
  return {
    get,
    set: (next: T) => {
      value = next;
      listeners.forEach(listener => listener());
    },
    use: () => useSyncExternalStore(subscribe, get),
  };
}
