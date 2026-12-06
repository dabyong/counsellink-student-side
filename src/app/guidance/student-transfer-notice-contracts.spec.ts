import {parseNoticePage,validNoticeCursor,noticeText} from './student-transfer-notice-contracts';
describe('R4B transfer notices',()=>{
  const raw={noticeId:1,proposalId:'8ab2a523-2f7f-41b4-8205-628e568a289c',appointmentId:83,event:'AwaitingCounselor',
    appointmentDate:'2026-12-14T00:00:00',startTime:'10:00:00',endTime:'10:30:00',proposedCounselor:'EMP0302',
    proposedCounselorName:'Delta Fiction Staff',occurredUtc:'2026-12-06T11:32:46.3630428',reasonCode:'WORKLOAD_BALANCING',studentId:'SYN0011'};
  it('projects only durable notice fields',()=>{
    const page=parseNoticePage({items:[raw],next:null},0);
    expect(page.items[0].noticeId).toBe(1); expect((page.items[0] as any).reasonCode).toBeUndefined();
    expect((page.items[0] as any).studentId).toBeUndefined(); expect((page.items[0] as any).read).toBeUndefined();
  });
  it('requires ordered exclusive cursors',()=>{
    expect(parseNoticePage({items:[raw],next:null},1)).toBeNull();
    expect(parseNoticePage({items:[raw,raw],next:null},0)).toBeNull();
    expect(validNoticeCursor(-1)).toBe(false); expect(validNoticeCursor(1.5)).toBe(false);
  });
  it('validates full and short pages',()=>{
    const items=Array.from({length:100},(_,i)=>Object.assign({},raw,{noticeId:i+1}));
    expect(parseNoticePage({items,next:100},0).next).toBe(100);
    expect(parseNoticePage({items,next:99},0)).toBeNull();
    expect(parseNoticePage({items,next:null},0)).toBeNull();
    expect(parseNoticePage({items:[raw],next:1},0)).toBeNull();
    expect(parseNoticePage({items:[],next:null},100).items).toEqual([]);
  });
  it('does not infer commitment from a pending event',()=>{
    expect(noticeText('AwaitingCounselor')).toContain('proposed');
    expect(noticeText('AwaitingStudent')).toContain('Student consent');
    expect(noticeText('Committed')).toContain('completed');
    expect(noticeText('Expired')).toContain('expired');
  });
});
