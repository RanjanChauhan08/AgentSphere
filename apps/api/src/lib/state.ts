import { AppError } from './errors.js';

/**
 * Explicit state machines. Every status change goes through assertTransition, and the UPDATE also
 * matches on the old status, so two concurrent requests cannot both move a record.
 */
export const PURCHASE_ORDER = {
  draft: ['pending_approval', 'cancelled'],
  pending_approval: ['approved', 'rejected', 'cancelled'],
  approved: ['partially_received', 'received', 'cancelled'],
  partially_received: ['partially_received', 'received', 'approved'], // back to approved when a receipt is reversed
  received: ['closed', 'partially_received', 'approved'],
  rejected: [],
  closed: [],
  cancelled: [],
} as const;

export const VENDOR_INVOICE = {
  received: ['posted', 'exception', 'cancelled'],
  exception: ['posted', 'cancelled'],
  posted: ['partially_paid', 'paid', 'cancelled'], // cancelled = voided by compensation (unpaid only)
  partially_paid: ['partially_paid', 'paid'],
  paid: [],
  cancelled: [],
} as const;

export const SALES_ORDER = {
  confirmed: ['delivered', 'cancelled'],
  delivered: ['invoiced'],
  invoiced: ['paid'],
  paid: [],
  cancelled: [],
} as const;

export const AGENT_RUN = {
  planned: ['awaiting_approval', 'executing', 'cancelled'],
  awaiting_approval: ['executing', 'rejected', 'cancelled'],
  executing: ['completed', 'failed', 'awaiting_approval'],
  completed: [],
  failed: [],
  rejected: [],
  cancelled: [],
} as const;

type Machine = Record<string, readonly string[]>;

export function canTransition(machine: Machine, from: string, to: string): boolean {
  return (machine[from] ?? []).includes(to);
}

export function assertTransition(machine: Machine, entity: string, from: string, to: string) {
  if (!canTransition(machine, from, to))
    throw new AppError(
      409,
      'INVALID_TRANSITION',
      `This ${entity} is ${from.replace(/_/g, ' ')} and cannot be moved to ${to.replace(/_/g, ' ')}.`,
      {
        from,
        to,
        allowed: machine[from] ?? [],
      },
    );
}

/** Optimistic concurrency: If-Match: "<version>" must match the stored version when given. */
export function assertVersion(ifMatch: string | undefined, current: number) {
  if (ifMatch === undefined) return;
  const wanted = Number(ifMatch.replace(/^W\//, '').replace(/"/g, ''));
  if (!Number.isInteger(wanted) || wanted !== current)
    throw new AppError(412, 'VERSION_MISMATCH', 'This record was changed by someone else. Reload it and try again.', {
      currentVersion: current,
    });
}
