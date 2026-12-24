import { useEffect, useRef, type Dispatch, type SetStateAction } from 'react';
import type { MessageSummary, ThreadSummary } from '../app/types';

/** 离开手机阅读器后不再保留隐藏的会话目标，避免快捷键作用于不可见会话。 */
export default function useClearMobileThreadOnExit({
  isMobileApp,
  mobileScreen,
  setActiveThread,
  setThreadMessages,
}: {
  isMobileApp: boolean;
  mobileScreen: 'mail' | 'reader' | 'mailbox' | 'settings';
  setActiveThread: Dispatch<SetStateAction<ThreadSummary | null>>;
  setThreadMessages: Dispatch<SetStateAction<MessageSummary[]>>;
}) {
  const previousScreenRef = useRef(mobileScreen);
  useEffect(() => {
    const previous = previousScreenRef.current;
    previousScreenRef.current = mobileScreen;
    if (isMobileApp && previous === 'reader' && mobileScreen !== 'reader') {
      setActiveThread(null);
      setThreadMessages([]);
    }
  }, [isMobileApp, mobileScreen, setActiveThread, setThreadMessages]);
}
