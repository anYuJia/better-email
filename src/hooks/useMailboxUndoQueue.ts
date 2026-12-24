import { useCallback, type MutableRefObject } from 'react';
import type { AccountScope, UndoMessageSnapshot } from '../app/types';
import useUndoQueue from './useUndoQueue';

export default function useMailboxUndoQueue({
  accountScope,
  folderId,
  mailboxRefreshRef,
}: {
  accountScope: AccountScope;
  folderId: number | null;
  mailboxRefreshRef: MutableRefObject<number>;
}) {
  const { queueUndoAction: queueBase, ...queue } = useUndoQueue();
  const queueUndoAction = useCallback((
    title: string,
    snapshots: UndoMessageSnapshot[],
    detail?: string,
  ) => {
    queueBase(title, snapshots, detail, {
      accountScope,
      folderId,
      refreshId: mailboxRefreshRef.current,
    });
  }, [accountScope, folderId, mailboxRefreshRef, queueBase]);
  return { ...queue, queueUndoAction };
}
