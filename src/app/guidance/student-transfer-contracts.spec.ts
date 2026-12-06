import {parseProposal,parseProposals,canDecide,sameReview,decisionCommand,parseDecision,verifiedStudentPortal,deadline,decisionMessage} from './student-transfer-contracts';
describe('R4B student transfer consent',()=>{
  const id='4ac2af92-41a3-49f2-bfe5-5f392975a4e7',request='6c7abeb7-362e-45ee-bbbf-fbac10e17bd5';
  const raw={proposalId:id,appointmentId:85,currentOwner:'EMP0301',destination:'EMP0302',currentCounselorName:'Caldera Fiction Staff',
    destinationCounselorName:'Delta Fiction Staff',appointmentDate:'2026-12-16T00:00:00',startTime:'10:00:00',endTime:'10:30:00',
    createdUtc:'2026-12-06T11:37:13.872239',expiresUtc:'2026-12-07T11:37:13.872239',state:'AwaitingStudent',version:'0000000000014064',
    reasonCode:'WORKLOAD_BALANCING',studentId:'SYN0011'};
  const p=parseProposal(raw);
  it('projects only participant fields',()=>{
    expect((p as any).studentId).toBeUndefined(); expect((p as any).reasonCode).toBeUndefined();
    expect(parseProposals({items:[raw,raw]})).toBeNull();
  });
  it('permits student decisions only after receiving acceptance',()=>{
    expect(canDecide(p)).toBe(true);
    ['AwaitingCounselor','Committed','Declined','Expired','Withdrawn','Invalidated'].forEach(state=>{
      expect(canDecide(parseProposal(Object.assign({},raw,{state})))).toBe(false);
    });
    expect(decisionCommand(p,'withdraw' as any,request)).toBeNull();
  });
  it('binds the exact review and sends only the documented body',()=>{
    expect(decisionCommand(p,'accept',request)).toEqual({requestId:request,expectedVersion:p.version,decision:'accept'});
    expect(sameReview(p,parseProposal(Object.assign({},raw,{version:'0000000000014065'})))).toBe(false);
    expect(sameReview(p,parseProposal(Object.assign({},raw,{destination:'EMP0303'})))).toBe(false);
  });
  it('distinguishes committed, declined and unsuccessful terminal responses',()=>{
    const r={proposalId:id,state:'Committed',version:'0000000000014065',occurredUtc:'2026-12-06T11:37:50.4479231'};
    const c=decisionCommand(p,'accept',request);
    expect(parseDecision(r,p,c).state).toBe('Committed');
    expect(parseDecision(Object.assign({},r,{state:'Expired'}),p,c).state).toBe('Expired');
    expect(parseDecision(Object.assign({},r,{state:'Invalidated'}),p,c).state).toBe('Invalidated');
    expect(parseDecision(Object.assign({},r,{state:'Declined'}),p,c)).toBeNull();
    expect(parseDecision(Object.assign({},r,{state:'Declined'}),p,decisionCommand(p,'decline',request)).state).toBe('Declined');
    expect(decisionMessage('Expired')).not.toContain('change was confirmed');
  });
  it('requires a matching student browser session and treats suffix-free timestamps as UTC',()=>{
    const b={version:1,user:{kind:'student',idNumber:'SYN0011'},guidance:{mode:'student'},session:{absoluteExpiresAtUtc:raw.expiresUtc},csrfToken:'fictional'};
    expect(verifiedStudentPortal(b,'SYN0011')).toBe(true); expect(verifiedStudentPortal(b,'SYN0012')).toBe(false);
    expect(deadline(raw.expiresUtc)).toBe('2026-12-07 · 7:37 PM PH');
  });
});
