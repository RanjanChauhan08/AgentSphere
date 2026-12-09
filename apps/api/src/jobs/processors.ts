 
import { UnrecoverableError } from 'bullmq';
import { pool } from '../db/pool.js';
import { sendEmail } from '../lib/channels.js';
import { notificationLag } from '../lib/metrics.js';

/**
 * Sends one email. Idempotent: a row already sent is skipped, so a retried job or a duplicate dispatch
 * never emails anyone twice.
 */
export async function sendNotification(notificationId: string, attempt: number) {
  const { rows } = await pool.query<{ id: string; subject: string; body: string; status: string; created_at: Date; email: string }>(
    `SELECT n.id, n.subject, n.body, n.status, n.created_at, u.email FROM notifications n JOIN users u ON u.id = n.user_id WHERE n.id = $1`,
    [notificationId],
  );
  const n = rows[0];
  if (!n) throw new UnrecoverableError('notification not found');
  if (n.status === 'sent') return { skipped: true };
  try {
    const providerId = await sendEmail({ to: n.email, subject: n.subject, body: n.body });
    await pool.query(
      `UPDATE notifications SET status = 'sent', attempts = $2, provider_message_id = $3, sent_at = now(), last_error = NULL WHERE id = $1 AND status <> 'sent'`,
      [n.id, attempt, providerId],
    );
    notificationLag.observe((Date.now() - new Date(n.created_at).getTime()) / 1000);
    return { sent: true };
  } catch (err) {
    await pool.query('UPDATE notifications SET attempts = $2, last_error = $3 WHERE id = $1', [n.id, attempt, (err as Error).message.slice(0, 300)]);
    throw err;
  }
}

export async function markNotificationFailed(notificationId: string) {
  await pool.query(`UPDATE notifications SET status = 'failed' WHERE id = $1 AND status = 'queued'`, [notificationId]);
}

export async function processEvent(type: string, _data: Record<string, unknown>, _attempt = 1, _max = 5) {
  return { ignored: type };
}

/** Periodic jobs (idempotent). Stale executions that stopped without finishing are failed safely. */
export async function runMaintenance(name: string) {
  if (name === 'expire-stuck-executions') {
    const r = await pool.query(
      `UPDATE executions SET status = 'failed', error = 'Timed out (stuck execution)', finished_at = now()
        WHERE status = 'executing' AND created_at < now() - interval '15 minutes'`,
    );
    return { expired: r.rowCount };
  }
  return { ignored: name };
}

/** name -> interval in ms, used by both job runners. */
export const MAINTENANCE_SCHEDULE: Record<string, number> = { 'expire-stuck-executions': 300_000 };
