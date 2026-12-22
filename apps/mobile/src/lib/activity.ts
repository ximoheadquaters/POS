import { api } from './api';

/**
 * Tells the server about copies and files this device made by itself, for the activity log.
 * A missing connection must never stop someone from printing.
 */
export function recordActivity(input: {
  branchId?: string;
  action: 'document.reprinted' | 'document.sent' | 'report.exported';
  entity: 'sale' | 'return' | 'register_reading' | 'report';
  entityId?: string;
  detail?: string;
}): void {
  if (!input.branchId) return;
  const isServerId = /^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(input.entityId ?? '');
  void api('/readings/activity', {
    method: 'POST',
    body: JSON.stringify({ ...input, entityId: isServerId ? input.entityId : undefined }),
  }).catch(() => undefined);
}
