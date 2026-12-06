import { Injectable } from '@angular/core';
import { HttpClient, HttpHeaders, HttpParams } from '@angular/common/http';
import { timeout } from 'rxjs/operators';
import { validNoticeCursor, parseNoticePage, TransferNoticePage } from './student-transfer-notice-contracts';
import { StudentTransfer, StudentTransferCommand, StudentTransferResult, verifiedStudentPortal, validUuid,
  parseProposal, sameReview, decisionCommand, parseDecision } from './student-transfer-contracts';

// Same-origin browser session only. Do not fall back to the legacy bearer host.
@Injectable({providedIn:'root'})
export class StudentTransferService {
  private readonly base='/guidance/api/counseling/api/confirmed-transfers/v1/';
  constructor(private http: HttpClient) {}
  private async session(student: string,current: () => boolean): Promise<string> {
    if (!current()) { throw {status:401}; }
    const b=await this.http.get<any>('/guidance/auth/bootstrap').pipe(timeout(15000)).toPromise();
    if (!current() || !verifiedStudentPortal(b,student)) { throw {status:401}; }
    return b.csrfToken;
  }
  async proposals(student: string,current: () => boolean): Promise<any> {
    await this.session(student,current);
    if (!current()) { throw {status:401}; }
    return this.http.get<any>(this.base+'proposals').pipe(timeout(15000)).toPromise();
  }
  async notifications(after: number,student: string,current: () => boolean): Promise<TransferNoticePage> {
    if (!validNoticeCursor(after)) { throw {status:400}; }
    await this.session(student,current);
    if (!current()) { throw {status:401}; }
    const params=new HttpParams().set('after',String(after));
    const value=await this.http.get<any>(this.base+'notifications',{params}).pipe(timeout(15000)).toPromise();
    const page=parseNoticePage(value,after);
    if (!current() || !page) { throw {status:409}; }
    return page;
  }
  async detail(id: string,student: string,current: () => boolean): Promise<StudentTransfer> {
    if (!validUuid(id)) { throw {status:400}; }
    await this.session(student,current);
    if (!current()) { throw {status:401}; }
    const p=parseProposal(await this.http.get<any>(this.base+'proposals/'+encodeURIComponent(id)).pipe(timeout(15000)).toPromise());
    if (!current() || !p || p.proposalId!==id) { throw {status:409}; }
    return p;
  }
  async decide(reviewed: StudentTransfer,c: StudentTransferCommand,student: string,current: () => boolean): Promise<StudentTransferResult> {
    if (!c || !decisionCommand(reviewed,c.decision,c.requestId) || c.expectedVersion!==reviewed.version) { throw {status:400}; }
    const csrf=await this.session(student,current);
    if (!current()) { throw {status:401}; }
    const url=this.base+'proposals/'+encodeURIComponent(reviewed.proposalId);
    const latest=parseProposal(await this.http.get<any>(url).pipe(timeout(15000)).toPromise());
    if (!current() || !sameReview(reviewed,latest)) { throw {status:409}; }
    const body={requestId:c.requestId,expectedVersion:c.expectedVersion,decision:c.decision};
    const response=await this.http.post<any>(url+'/decisions',body,{headers:new HttpHeaders({'X-CSRF-Token':csrf})}).pipe(timeout(20000)).toPromise();
    const result=parseDecision(response,reviewed,c);
    if (!current() || !result) { throw {status:409}; }
    return result;
  }
}
