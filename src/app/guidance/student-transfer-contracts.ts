// R4B student participant contract, API 9a0ab2d58129c868a4a7e99c21e1e9d4ca6ebd39.
// Student identity comes from the authenticated same-origin portal session, never request payloads.
export type TransferState = 'AwaitingCounselor' | 'AwaitingStudent' | 'Committed' | 'Declined' | 'Expired' | 'Withdrawn' | 'Invalidated';
export type StudentDecision = 'accept' | 'decline';
export interface StudentTransfer {
  proposalId: string; appointmentId: number; currentOwner: string; destination: string;
  currentCounselorName: string; destinationCounselorName: string; appointmentDate: string;
  startTime: string; endTime: string; createdUtc: string; expiresUtc: string; state: TransferState; version: string;
}
export interface StudentTransferCommand { requestId: string; expectedVersion: string; decision: StudentDecision; }
export interface StudentTransferResult { proposalId: string; state: TransferState; version: string; occurredUtc: string; }
export function validUuid(v: any): boolean { return typeof v === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v); }
export function validIdentity(v: any): boolean { return typeof v === 'string' && /^[A-Z0-9]{7}$/.test(v); }
export function validVersion(v: any): boolean { return typeof v === 'string' && /^[0-9A-F]{16}$/.test(v); }
export function validState(v: any): boolean { return ['AwaitingCounselor','AwaitingStudent','Committed','Declined','Expired','Withdrawn','Invalidated'].indexOf(v) >= 0; }
export function validDate(v: any): boolean {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}T00:00:00(?:\.0{1,7})?$/.test(v)) { return false; }
  const d=v.slice(0,10), date=new Date(d+'T00:00:00Z');
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0,10)===d;
}
export function validTime(v: any): boolean { return typeof v === 'string' && /^(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,7})?$/.test(v); }
export function utcMillis(v: any): number {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,7})?Z?$/.test(v)) { return NaN; }
  return Date.parse(v.replace(/(\.\d{3})\d+/, '$1').replace(/Z?$/, 'Z'));
}
export function parseProposal(p: any): StudentTransfer | null {
  if (!p || !validUuid(p.proposalId) || !Number.isInteger(p.appointmentId) || p.appointmentId<=0 || p.appointmentId>2147483647 ||
      !validIdentity(p.currentOwner) || !validIdentity(p.destination) || p.currentOwner===p.destination ||
      typeof p.currentCounselorName!=='string' || !p.currentCounselorName.trim() ||
      typeof p.destinationCounselorName!=='string' || !p.destinationCounselorName.trim() ||
      !validDate(p.appointmentDate) || !validTime(p.startTime) || !validTime(p.endTime) || p.startTime>=p.endTime ||
      !Number.isFinite(utcMillis(p.createdUtc)) || !Number.isFinite(utcMillis(p.expiresUtc)) ||
      !validState(p.state) || !validVersion(p.version)) { return null; }
  return {proposalId:p.proposalId,appointmentId:p.appointmentId,currentOwner:p.currentOwner,destination:p.destination,
    currentCounselorName:p.currentCounselorName,destinationCounselorName:p.destinationCounselorName,appointmentDate:p.appointmentDate,
    startTime:p.startTime,endTime:p.endTime,createdUtc:p.createdUtc,expiresUtc:p.expiresUtc,state:p.state,version:p.version};
}
export function parseProposals(value: any): StudentTransfer[] | null {
  if (!value || !Array.isArray(value.items) || value.items.length>100) { return null; }
  const ids: string[]=[], rows: StudentTransfer[]=[];
  for (const item of value.items) {
    const p=parseProposal(item);
    if (!p || ids.indexOf(p.proposalId)>=0) { return null; }
    ids.push(p.proposalId); rows.push(p);
  }
  return rows;
}
export function canDecide(p: StudentTransfer): boolean { return !!p && p.state==='AwaitingStudent'; }
export function sameReview(a: StudentTransfer,b: StudentTransfer): boolean {
  return !!a && !!b && a.proposalId===b.proposalId && a.appointmentId===b.appointmentId && a.version===b.version &&
    a.state===b.state && a.currentOwner===b.currentOwner && a.destination===b.destination &&
    a.currentCounselorName===b.currentCounselorName && a.destinationCounselorName===b.destinationCounselorName &&
    a.appointmentDate===b.appointmentDate && a.startTime===b.startTime && a.endTime===b.endTime &&
    a.createdUtc===b.createdUtc && a.expiresUtc===b.expiresUtc;
}
export function decisionCommand(p: StudentTransfer,d: StudentDecision,requestId: string): StudentTransferCommand | null {
  if (!canDecide(p) || !validUuid(p.proposalId) || !validVersion(p.version) || !validUuid(requestId) ||
      (d!=='accept' && d!=='decline')) { return null; }
  return {requestId,expectedVersion:p.version,decision:d};
}
export function parseDecision(value: any,p: StudentTransfer,c: StudentTransferCommand): StudentTransferResult | null {
  if (!value || !p || !c || value.proposalId!==p.proposalId || !validState(value.state) ||
      !validVersion(value.version) || !Number.isFinite(utcMillis(value.occurredUtc))) { return null; }
  const expected=c.decision==='accept'?'Committed':'Declined';
  if (value.state!==expected && value.state!=='Expired' && value.state!=='Invalidated') { return null; }
  return {proposalId:value.proposalId,state:value.state,version:value.version,occurredUtc:value.occurredUtc};
}
export function verifiedStudentPortal(v: any,student: string): boolean {
  return !!v && v.version===1 && !!v.user && v.user.kind==='student' && v.user.idNumber===student &&
    validIdentity(student) && !!v.guidance && v.guidance.mode==='student' && !!v.session &&
    Number.isFinite(utcMillis(v.session.absoluteExpiresAtUtc)) && typeof v.csrfToken==='string' && !!v.csrfToken;
}
export function label(s: TransferState): string {
  const labels={AwaitingCounselor:'Awaiting counselor',AwaitingStudent:'Your decision required',Committed:'Counselor changed',
    Declined:'Declined',Expired:'Expired',Withdrawn:'Withdrawn',Invalidated:'No longer available'};
  return labels[s]||'Unavailable';
}
export function decisionMessage(s: TransferState): string {
  if (s==='Committed') { return 'Your counselor change was confirmed. Your appointment date and time remain unchanged.'; }
  if (s==='Declined') { return 'You declined the counselor change. Your original appointment remains in place.'; }
  if (s==='Expired') { return 'This proposal expired before your decision was completed. Your appointment was not transferred by this proposal.'; }
  if (s==='Invalidated') { return 'This proposal is no longer available. Check your current appointment history.'; }
  return 'Refresh your counselor-change proposals to verify their current status.';
}
export function safeError(err: any): string {
  const s=err && err.status;
  if (s===401) { return 'A matching secure Guidance student session is required. Sign in through the approved Guidance portal.'; }
  if (s===403 || s===404) { return 'Counselor-change proposals are unavailable for this session.'; }
  if (s===409) { return 'This proposal has changed or is no longer available. Refresh before making a decision.'; }
  if (s===503) { return 'The service is temporarily unavailable. Refresh to verify your current appointment.'; }
  return 'Your decision could not be verified. Refresh proposals before trying again.';
}
export function localTime(v: string): string {
  if (!validTime(v)) { return ''; }
  const h=Number(v.slice(0,2)); return (h%12||12)+':'+v.slice(3,5)+(h>=12?' PM':' AM');
}
export function deadline(v: string): string {
  const ms=utcMillis(v);
  if (!Number.isFinite(ms)) { return 'Unavailable'; }
  const ph=new Date(ms+8*3600000).toISOString();
  return ph.slice(0,10)+' · '+localTime(ph.slice(11,19))+' PH';
}
