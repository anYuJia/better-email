import { useSyncExternalStore } from 'react';
import type { ComposerAutosave } from './types';

/**
 * The local recovery point ("本机暂存") and the draft in the drafts folder
 * ("草稿箱") are two different save locations. Dialogs that live outside the
 * composer window read the recovery point from here so their wording can say
 * plainly what has — and has not — been saved.
 */
export type ComposerStashState = {
  state: 'saving' | 'saved' | 'error';
  savedAt: string;
};

let snapshot: ComposerStashState | null = null;
const listeners = new Set<() => void>();

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};

const getSnapshot = () => snapshot;

export function publishComposerStash(autosave: ComposerAutosave | null) {
  const next: ComposerStashState | null = autosave
    ? { state: autosave.save_state ?? 'saved', savedAt: autosave.saved_at || '' }
    : null;
  if (snapshot?.state === next?.state && snapshot?.savedAt === next?.savedAt) return;
  snapshot = next;
  listeners.forEach((listener) => listener());
}

export function useComposerStash() {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}
