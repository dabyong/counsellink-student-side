import { Component, OnInit, OnDestroy, DoCheck, Output, EventEmitter, TemplateRef, ViewChild } from '@angular/core';
import { MatDialog, MatDialogRef } from '@angular/material/dialog';
import { GlobalService } from '../global.service';
import { StudentTransferService } from './student-transfer.service';
import { StudentTransfer, StudentDecision, parseProposals, canDecide, sameReview, decisionCommand,
  label, decisionMessage, safeError, localTime, deadline } from './student-transfer-contracts';

@Component({selector:'app-student-transfer-proposals',templateUrl:'./student-transfer-proposals.component.html',
  styleUrls:['./student-transfer-proposals.component.scss']})
export class StudentTransferProposalsComponent implements OnInit, OnDestroy, DoCheck {
  @Output() bookingRefresh=new EventEmitter<void>();
  @ViewChild('reviewDialog',{static:true}) reviewDialog: TemplateRef<any>;
  private student=''; private token=''; private generation=0; private destroyed=false; private invalidated=false;
  private dialogRef: MatDialogRef<any>=null;
  proposals: StudentTransfer[]=[]; reviewed: StudentTransfer=null; decision: StudentDecision=null;
  loading=false; ready=false; error=''; notice='';
  constructor(private global: GlobalService,private api: StudentTransferService,private dialog: MatDialog) {}
  ngOnInit(): void { this.student=String(this.global.requestid()||''); this.token=this.global.getSession(); this.refresh(); }
  private sameSession(): boolean {
    return !this.destroyed && !this.invalidated && !!this.student && !!this.token &&
      this.global.getSession()===this.token && String(this.global.requestid()||'')===this.student && !this.global.getTokenStatus();
  }
  ngDoCheck(): void {
    if (!this.destroyed && !this.invalidated && !this.sameSession()) {
      this.invalidated=true; this.generation++; this.clear(); this.loading=false;
      this.error='Your session changed. Close this panel and sign in again.';
    }
  }
  ngOnDestroy(): void { this.destroyed=true; this.generation++; this.clear(); }
  private closeReview(): void {
    const ref=this.dialogRef; this.dialogRef=null; this.reviewed=null; this.decision=null;
    if (ref) { ref.close(); }
  }
  private clear(): void { this.ready=false; this.proposals=[]; this.notice=''; this.closeReview(); }
  get visible(): boolean { return this.ready && this.sameSession(); }
  get rows(): StudentTransfer[] { return this.visible?this.proposals:[]; }
  actionable(p: StudentTransfer): boolean { return this.visible && canDecide(p); }
  status(p: StudentTransfer): string { return label(p.state); }
  time(v: string): string { return localTime(v); }
  deadline(v: string): string { return deadline(v); }
  async refresh(): Promise<void> {
    if (!this.sameSession()) { return; }
    const g=++this.generation,current=()=>g===this.generation && this.sameSession();
    this.clear(); this.error=''; this.loading=true;
    try {
      const raw=await this.api.proposals(this.student,current);
      if (!current()) { return; }
      const parsed=parseProposals(raw); if (!parsed) { throw {status:409}; }
      this.proposals=parsed; this.ready=true;
    } catch(err) { if (current()) { this.clear(); this.error=safeError(err); } }
    finally { if (current()) { this.loading=false; } }
  }
  async review(p: StudentTransfer,d: StudentDecision): Promise<void> {
    if (!this.actionable(p) || this.loading || this.dialogRef || this.proposals.indexOf(p)<0 || (d!=='accept' && d!=='decline')) { return; }
    this.error=''; this.notice=''; this.loading=true;
    const g=this.generation,current=()=>g===this.generation && this.sameSession();
    try {
      const latest=await this.api.detail(p.proposalId,this.student,current);
      if (!current()) { return; }
      if (!sameReview(p,latest) || !canDecide(latest)) { throw {status:409}; }
      this.reviewed=latest; this.decision=d;
      const ref=this.dialog.open(this.reviewDialog,{width:'460px',maxWidth:'94vw',disableClose:true,ariaLabel:'Review counselor change'});
      this.dialogRef=ref;
      ref.afterClosed().subscribe(()=>{ if (this.dialogRef===ref) { this.dialogRef=null; this.reviewed=null; this.decision=null; } });
    } catch(err) { if (current()) { this.clear(); this.error=safeError(err); } }
    finally { if (current()) { this.loading=false; } }
  }
  cancelReview(): void { if (!this.loading) { this.closeReview(); } }
  private uuid(): string {
    const b=new Uint8Array(16); window.crypto.getRandomValues(b); b[6]=(b[6]&15)|64; b[8]=(b[8]&63)|128;
    const h=Array.from(b).map(n=>('0'+n.toString(16)).slice(-2)).join('');
    return h.slice(0,8)+'-'+h.slice(8,12)+'-'+h.slice(12,16)+'-'+h.slice(16,20)+'-'+h.slice(20);
  }
  async confirm(): Promise<void> {
    if (!this.visible || this.loading || !this.dialogRef || !this.reviewed || !this.decision) { return; }
    const p=this.reviewed,c=decisionCommand(p,this.decision,this.uuid());
    if (!c) { return; }
    this.closeReview(); this.error=''; this.loading=true;
    const g=this.generation,current=()=>g===this.generation && this.sameSession();
    try {
      const result=await this.api.decide(p,c,this.student,current);
      if (!current()) { return; }
      // A 200 Expired or Invalidated is not a completed counselor transfer.
      const message=decisionMessage(result.state);
      this.bookingRefresh.emit();
      await this.refresh();
      if (this.visible) { this.notice=message; }
    } catch(err) {
      if (current()) {
        // Do not infer success, change local appointment ownership, or auto replay an ambiguous POST.
        this.clear(); this.error=safeError(err);
      }
    } finally { if (current()) { this.loading=false; } }
  }
  refreshBookings(): void { if (this.sameSession() && !this.loading) { this.bookingRefresh.emit(); } }
}
