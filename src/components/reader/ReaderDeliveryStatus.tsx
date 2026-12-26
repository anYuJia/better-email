import { Button } from '../ui/button';
import { useEffect, useState } from 'react';
import type { OutboxItem } from '../../app/types';
import { canCancelOutboxItem, outboxStatusLabel, outboxTimingLabel } from '../../app/uiConfig';
import ConfirmDialog from '../ConfirmDialog';
import { errorText } from '../../app/errorText';

type Props = {
  item: OutboxItem;
  onResolve?: (outboxId: number, delivered: boolean) => Promise<void>;
  onCancel?: (item: OutboxItem) => Promise<void>;
  onRepairCredentials?: () => void;
};

export default function ReaderDeliveryStatus({ item, onResolve, onCancel, onRepairCredentials }: Props) {
  const [confirmation, setConfirmation] = useState<boolean | null>(null);
  const [now, setNow] = useState(Date.now);
  const [cancelling, setCancelling] = useState(false);
  const [actionError, setActionError] = useState('');
  useEffect(() => {
    if (item.status !== 'scheduled') return undefined;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [item.status, item.next_attempt_at]);
  if (item.status === 'sent' || item.status === 'cancelled') return null;
  const uncertain = item.status === 'send_unknown';
  const authenticationFailure = /(?:SMTP 认证|authentication|auth).*(?:535|login fail)|(?:535).*(?:login fail|auth)/i.test(item.last_error);
  const secondsLeft = Math.ceil((Date.parse(item.next_attempt_at) - now) / 1000);
  const countdown = item.status === 'scheduled' && secondsLeft > 0 && secondsLeft <= 30;
  return (
    <section className="reader-delivery-status" aria-label="邮件发送状态">
      <div role={uncertain || item.status === 'failed' ? 'alert' : 'status'}>
        <strong>{outboxStatusLabel(item.status)}</strong>
        <p>{countdown ? `${secondsLeft} 秒后发送，可在发送前撤回` : outboxTimingLabel(item)}</p>
        {authenticationFailure ? (
          <>
            <p>发信服务器拒绝了账号认证，邮件尚未提交。请检查发信服务设置和授权码，或稍后再试。</p>
            <details><summary>查看服务器详情</summary><p>{item.last_error}</p></details>
          </>
        ) : item.last_error && <p>{item.last_error}</p>}
      </div>
      {(authenticationFailure && onRepairCredentials || canCancelOutboxItem(item.status) && onCancel) && (
        <div className="reader-delivery-actions">
          {authenticationFailure && onRepairCredentials && <Button variant="inherit" size="auto" type="button" onClick={onRepairCredentials}>检查账号设置</Button>}
          {canCancelOutboxItem(item.status) && onCancel && <Button variant="inherit" size="auto" type="button" disabled={cancelling} onClick={async () => {
            setCancelling(true);
            setActionError('');
            try { await onCancel(item); }
            catch (error) { setActionError(`无法退回草稿：${errorText(error)}`); }
            finally { setCancelling(false); }
          }}>{cancelling ? '正在退回…' : '退回草稿'}</Button>}
        </div>
      )}
      {actionError && <p role="alert">{actionError}</p>}
      {uncertain && onResolve && (
        <div className="reader-delivery-actions">
          <Button variant="inherit" size="auto" type="button" onClick={() => setConfirmation(true)}>我已核对，邮件已发出</Button>
          <Button variant="inherit" size="auto" type="button" onClick={() => setConfirmation(false)}>我已核对，退回草稿</Button>
        </div>
      )}
      <ConfirmDialog
        open={confirmation !== null}
        danger={false}
        title={confirmation ? '确认邮件已经发出' : '确认退回草稿'}
        description={confirmation
          ? '请先在邮件服务商网页端或向收件人确认。确认后应用仅留存已发送记录，不会再次发送。'
          : '若服务商已发送列表中未找到该邮件，可能尚未发出。确认退回草稿后，应用不会自动重发，可检查后再次发送。'}
        summaryText={`${item.subject || '(无主题)'} · ${item.recipients}`}
        confirmText={confirmation ? '已核对，仅补存副本' : '已核对，退回草稿'}
        onCancel={() => setConfirmation(null)}
        onConfirm={async () => {
          if (confirmation === null || !onResolve) return;
          await onResolve(item.id, confirmation);
          setConfirmation(null);
        }}
      />
    </section>
  );
}
