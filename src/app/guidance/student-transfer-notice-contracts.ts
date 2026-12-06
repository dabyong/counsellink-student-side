import { TransferState, validUuid, validIdentity, validDate, validTime, validState, utcMillis } from './student-transfer-contracts';

// R4B notification rows are durable events, not unread counts or acknowledgements.
export interface TransferNotice {
  noticeId: number; proposalId: string; appointmentId: number; event: TransferState;
  appointmentDate: string; startTime: string; endTime: string;
  proposedCounselor: string; proposedCounselorName: string; occurredUtc: string;
}
export interface TransferNoticePage { items: TransferNotice[]; next: number | null; }
export function validNoticeCursor(v: any): boolean { return Number.isSafeInteger(v) && v >= 0; }
export function parseNoticePage(value: any, after: number): TransferNoticePage | null {
  if (!validNoticeCursor(after) || !value || !Array.isArray(value.items) || value.items.length > 100) { return null; }
  let last=after; const items: TransferNotice[]=[];
  for (const n of value.items) {
    if (!n || !validNoticeCursor(n.noticeId) || n.noticeId<=last || !validUuid(n.proposalId) ||
        !Number.isInteger(n.appointmentId) || n.appointmentId<=0 || n.appointmentId>2147483647 ||
        !validState(n.event) || !validDate(n.appointmentDate) || !validTime(n.startTime) ||
        !validTime(n.endTime) || n.startTime>=n.endTime || !validIdentity(n.proposedCounselor) ||
        typeof n.proposedCounselorName!=='string' || !n.proposedCounselorName.trim() ||
        !Number.isFinite(utcMillis(n.occurredUtc))) { return null; }
    last=n.noticeId;
    items.push({noticeId:n.noticeId,proposalId:n.proposalId,appointmentId:n.appointmentId,event:n.event,
      appointmentDate:n.appointmentDate,startTime:n.startTime,endTime:n.endTime,proposedCounselor:n.proposedCounselor,
      proposedCounselorName:n.proposedCounselorName,occurredUtc:n.occurredUtc});
  }
  // A full page must advertise its last notice ID. A short page must return null.
  if (items.length===100 ? value.next!==last : value.next!==null) { return null; }
  return {items,next:value.next};
}
export function noticeText(event: TransferState): string {
  const messages={
    AwaitingCounselor:'A counselor change was proposed.',
    AwaitingStudent:'The receiving counselor accepted the proposal. Student consent is required.',
    Committed:'The counselor change was completed.',
    Declined:'The counselor change proposal was declined.',
    Expired:'The counselor change proposal expired.',
    Withdrawn:'The counselor change proposal was withdrawn.',
    Invalidated:'The counselor change proposal is no longer available.'
  };
  return messages[event] || 'Transfer activity unavailable.';
}
