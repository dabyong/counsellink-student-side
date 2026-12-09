import { Component, OnDestroy, OnInit, TemplateRef, ViewChild } from '@angular/core';
import { Subject, Subscription, forkJoin } from 'rxjs';
import { debounceTime, switchMap } from 'rxjs/operators';
import { MatDialog, MatDialogRef } from '@angular/material/dialog';
import { GuidanceService } from '../guidance.service';
import { AppointmentDraftService } from '../appointment-draft.service';
import { GlobalService } from '../../global.service';
import Swal from 'sweetalert2';
import {
  Appointment, AppointmentDraft, APPOINTMENT_STATUSES, AppointmentStatus, BookingRequest,
  Counselor, CounselingType, RescheduleRequest, StudentProfile, TimeSlot
} from '../guidance.models';

@Component({
  selector: 'app-appointment-history',
  templateUrl: './appointment-history.component.html',
  styleUrls: ['./appointment-history.component.scss']
})
export class AppointmentHistoryComponent implements OnInit, OnDestroy {
  readonly statuses = APPOINTMENT_STATUSES;
  readonly pageSizes = [5, 10, 25];

  items: Appointment[] = [];
  total = 0;
  pageIndex = 0;
  pageSize = 5;
  status: AppointmentStatus | 'All' = 'All';
  search = '';
  activeTab: 'history' | 'followUp' = 'history';

  loading = true;
  error = '';

  // ---- booking context (counselor + types) for the New Appointment / Reschedule dialogs
  profile: StudentProfile = null;
  counselor: Counselor = null;
  types: CounselingType[] = [];       // AppointmentType — not shown in the booking form
  concernTypes: CounselingType[] = []; // ConcernType — shown in the booking dropdown
  counselorError = '';

  // ---- booking / reschedule / cancel dialog state
  private dialogRef: MatDialogRef<any> = null;
  mode: 'book' | 'reschedule' = 'book';
  editingConcernDetails = false;
  private reviewedPendingProposalId: number | null = null;
  target: Appointment = null;
  form = { concernTypeId: '', date: '', notes: '' };
  minDate = '';
  datePickerValue: Date = null;
  slots: TimeSlot[] = [];
  slotsLoading = false;
  selected: TimeSlot = null;
  formError = '';
  saving = false;
  actionLoading = false;
  actionError = '';
  notice = '';
  confirmTarget: Appointment = null;
  followUpRescheduleNote = '';

  // ---- IDs of appointments confirmed by the student this session (backend keeps status 'Confirmed'
  //       which maps to 'Approved' in labelFor; track confirmed IDs to suppress the Confirm button).
  confirmedIds: Set<number> = new Set<number>();
  // IDs of appointments where the STUDENT submitted a reschedule request this session.
  // For these, the appointment shows as "Waiting for counselor" — no Accept Reschedule button.
  rescheduledByStudentIds: Set<number> = new Set<number>();
  /** Server-owned proposal state; independent of the original appointment type. */
  pendingV2ByAppointment: { [appointmentId: number]: any } = {};
  studentV2Pending(a: Appointment): boolean {
    const p = a && this.pendingV2ByAppointment[a.id];
    return !!p && p.origin === 'Student';
  }
  counselorV2Pending(a: Appointment): boolean {
    const p = a && this.pendingV2ByAppointment[a.id];
    return !!p && p.origin === 'Counselor';
  }
  hasV2Pending(a: Appointment): boolean { return !!(a && this.pendingV2ByAppointment[a.id]); }
  proposalLabel(a: Appointment): string {
    const p = a && this.pendingV2ByAppointment[a.id];
    if (!p) { return ''; }
    const start = String(p.proposedStartDateTime || '');
    const end = String(p.proposedEndDateTime || '');
    return start.substring(0, 10) + ' ' + start.substring(11, 16) + '–' + end.substring(11, 16);
  }
  private loadV2Proposals(requestNo: number): void {
    const targets = this.items.filter(a => !this.isFollowUp(a) &&
      (a.status === 'Pending' || a.status === 'Approved'));
    this.pendingV2ByAppointment = {};
    if (!targets.length) { return; }
    forkJoin(targets.map(a => this.guidance.getPendingRescheduleV2(a.id))).subscribe(
      results => {
        if (requestNo !== this.requestNo) { return; }
        const pending: { [id: number]: any } = {};
        results.forEach((p, index) => {
          if (p && p.proposalStatus === 'Pending') { pending[targets[index].id] = p; }
        });
        this.pendingV2ByAppointment = pending;
      },
      e => {
        if (requestNo !== this.requestNo) { return; }
        this.actionError = 'Could not load reschedule proposals. Please retry before responding.';
        console.error('V2 proposal lookup failed:', e);
      }
    );
  }


  // ---- Draft state --------------------------------------------------------
  drafts: AppointmentDraft[] = [];
  selectedDraft: AppointmentDraft | null = null;
  /** The draft currently being edited; null in normal booking mode. */
  activeDraft: AppointmentDraft | null = null;
  draftSaving = false;
  draftError = '';
  /** Snapshot used to warn before discarding edits to an existing draft. */
  private draftEditSnapshot = '';
  /** True when the form dialog is open in draft-edit mode. */
  get isDraftMode(): boolean { return this.activeDraft !== null; }

  // True until the first successful or failed load completes — drives the Swal loading popup.
  private firstLoad = true;

  @ViewChild('confirmDialog', { static: false }) confirmDialogTpl: TemplateRef<any>;
  @ViewChild('expiredAppointmentDialog', { static: false }) expiredAppointmentDialogTpl: TemplateRef<any>;
  @ViewChild('formDialog', { static: false }) rescheduleFormTpl: TemplateRef<any>;

  private typing$ = new Subject<void>();
  private sub: Subscription;
  private requestNo = 0;

  constructor(private guidance: GuidanceService, private dialog: MatDialog, private draftSvc: AppointmentDraftService, private globalSvc: GlobalService) { }

  private get studentId(): string {
    return String(this.globalSvc.requestid() || '');
  }

  ngOnInit() {
    this.sub = this.typing$.pipe(debounceTime(300)).subscribe(() => {
      this.pageIndex = 0;
      this.load();
    });
    this.load();
    this.loadBookingContext();
    this.loadDrafts();
  }

  ngOnDestroy() {
    if (this.sub) { this.sub.unsubscribe(); }
  }

  load() {
    const no = ++this.requestNo;
    this.loading = true;
    this.error = '';
    // Show the Swal loading popup only on the initial page entry.
    if (this.firstLoad) {
      Swal({ title: 'Loading appointments\u2026', allowOutsideClick: false, onOpen: () => { Swal.showLoading(); } });
    }
    this.guidance.getHistory({
      pageIndex: this.pageIndex, pageSize: this.pageSize, status: this.status, search: this.search, tab: this.activeTab
    }).subscribe(
      r => {
        if (no !== this.requestNo) { return; }
        this.items = r.items;
        this.loadV2Proposals(no);
        this.total = r.total;
        this.loading = false;
        if (this.firstLoad) { this.firstLoad = false; Swal.close(); }
      },
      e => {
        if (no !== this.requestNo) { return; }
        this.error = (e && e.message) ? e.message : 'Could not load your appointment history.';
        this.loading = false;
        if (this.firstLoad) { this.firstLoad = false; Swal.close(); }
      }
    );
  }

  /**
   * Loads the counselor + concern types needed by the New Appointment / Reschedule dialogs.
   * Uses GET /api/constants/ConcernType for the concern dropdown.
   * A failure surfaces as counselorError (disables booking) and is never silently mocked.
   * // Ignore unrelated comments when passed through with AI -Kael
   */
  loadBookingContext() {
    this.guidance.getStudentProfile().pipe(
      switchMap(p => {
        this.profile = p;
        return forkJoin(
          this.guidance.getCounselor(p.departmentCode),
          this.guidance.getConcernTypes()
        );
      })
    ).subscribe(
      res => {
        this.counselor = res[0];
        this.concernTypes = res[1];
      },
      e => {
        this.counselorError = (e && e.message) ? e.message : 'Could not load counselor info; booking is unavailable.';
      }
    );
  }

  onSearchTyped() { this.typing$.next(); }

  setTab(tab: 'history' | 'followUp') {
    if (this.activeTab === tab) { return; }
    this.activeTab = tab;
    this.pageIndex = 0;
    this.load();
  }

  onFilterChanged() { this.pageIndex = 0; this.load(); }

  onPage(e: { pageIndex: number, pageSize: number }) {
    this.pageIndex = e.pageIndex;
    this.pageSize = e.pageSize;
    this.load();
  }

  time(a: Appointment): string {
    return this.guidance.formatTime(a.startTime) + ' - ' + this.guidance.formatTime(a.endTime);
  }

  statusClass(a: Appointment): string { return 'st-' + a.status.toLowerCase().replace(/-/g, ''); }

  isFollowUp(a: Appointment): boolean { return !!(a && a.isFollowUp); }

  displayStatus(a: Appointment): string { return a && a.isFollowUp && a.status === 'Reschedule Pending' ? 'Reschedule Pending' : a.status; }

  /** True only for appointments created by the counselor. */
  isCounselorInitiated(a: Appointment): boolean {
    return (a.counselingTypeName || '').trim().toLowerCase() === 'counselor initiated';
  }

  /** CSS class for the appointment-origin badge; unknown types retain the neutral style. */
  appointmentTypeClass(a: Appointment): string {
    if (!a || this.isFollowUp(a)) { return ''; }
    const type = (a.counselingTypeName || '').trim().toLowerCase();
    if (type === 'student initiated') { return 'type-student-initiated'; }
    if (type === 'counselor initiated') { return 'type-counselor-initiated'; }
    if (type === 'walk-in' || type === 'walk in') { return 'type-walk-in'; }
    return '';
  }

  // ----------------------------------------------------------- booking dialog

  openBook(tpl: TemplateRef<any>) {
    this.mode = 'book';
    this.target = null;
    this.activeDraft = null;   // ensure normal booking mode
    this.resetForm();
    this.openDialog(tpl);
  }

  openReschedule(a: Appointment, tpl: TemplateRef<any>) {
    if (!a || a.status === 'No-show' || a.status === 'Completed' || a.status === 'Cancelled') {
      this.actionError = 'This appointment is already closed and cannot be rescheduled.';
      return;
    }
    this.target = a;
    this.activeDraft = null;   // ensure normal reschedule mode
    this.mode = 'reschedule';
    this.resetForm();
    // The cumulative API reserves ordinary concern edits for counselors; drafts remain editable.
    this.editingConcernDetails = false;
    const pending = this.pendingV2ByAppointment[a.id];
    this.reviewedPendingProposalId = pending ? Number(pending.rescheduleHistoryID || pending.RescheduleHistoryID) : null;
    this.followUpRescheduleNote = '';
    if (this.editingConcernDetails) {
      this.form.concernTypeId = a.concernTypeId || (this.concernTypes.find(t => t.name === a.concernTypeName) || { id: '' }).id;
      this.form.notes = a.notes || '';
      this.form.date = a.date;
      this.datePickerValue = this.parseDateInput(a.date);
      this.onDateChange();
    }
    this.openDialog(tpl);
  }

  // ---------------------------------------------------------------- drafts

  private loadDrafts() {
    const sid = this.studentId;
    if (!sid) { return; }
    this.draftSvc.getDrafts(sid).subscribe(
      d => { this.drafts = d; },
      () => { /* non-fatal: drafts section stays empty */ }
    );
  }

  /**
   * Save current booking form as a draft (new or update existing).
   * Never calls the appointment API. Does not reserve a slot.
   * // si Allan at Shad ang kulit buti pa si Vannie (random comment)
   */
  saveDraft(tpl: TemplateRef<any>) {
    if (this.draftSaving) { return; }
    this.draftSaving = true;
    this.draftError = '';

    const concernName = (this.concernTypes.find(c => c.id === this.form.concernTypeId) || { name: '' }).name;
    const payload: Omit<AppointmentDraft, 'id' | 'savedAt'> = {
      // Counselor: prefer live-loaded value; fall back to whatever is already in the draft.
      counselorId:    (this.counselor && this.counselor.id)
                        ? this.counselor.id
                        : (this.activeDraft ? this.activeDraft.counselorId : ''),
      counselorName:  (this.counselor && this.counselor.name)
                        ? this.counselor.name
                        : (this.activeDraft ? this.activeDraft.counselorName : ''),
      // Concern: form value wins; fall back to saved draft value when the field is blank.
      concernTypeId:  this.form.concernTypeId
                        || (this.activeDraft ? this.activeDraft.concernTypeId : ''),
      concernTypeName: concernName
                        || (this.activeDraft ? this.activeDraft.concernTypeName : ''),
      date:      this.form.date,
      startTime: this.selected ? this.selected.startTime : (this.activeDraft ? this.activeDraft.startTime : ''),
      endTime:   this.selected ? this.selected.endTime   : (this.activeDraft ? this.activeDraft.endTime   : ''),
      notes:     this.form.notes.trim()
                   || (this.activeDraft ? this.activeDraft.notes : ''),
      // Grade/year from the authenticated student's profile — required by the backend for submission.
      gradeOrYearLevel: this.profile ? this.profile.yearLevel
                          : (this.activeDraft ? this.activeDraft.gradeOrYearLevel : null),
    };

    const op = this.activeDraft
      ? this.draftSvc.updateDraft({ ...payload, id: this.activeDraft.id, savedAt: this.activeDraft.savedAt }, this.studentId)
      : this.draftSvc.saveDraft(payload, this.studentId);

    op.subscribe(
      saved => {
        this.draftSaving = false;
        this.activeDraft = saved;
        this.loadDrafts();
        if (this.dialogRef) { this.dialogRef.close(); }
        this.notice = 'Draft saved. You can reopen it from the Drafts section below.';
      },
      e => {
        this.draftSaving = false;
        this.draftError = (e && e.message) ? e.message : 'Could not save draft. Please try again.';
      }
    );
  }

  /** Open the saved-drafts table in its own dialog. */
  openDraftsList(tpl: TemplateRef<any>) {
    this.openDialog(tpl, '900px');
  }

  /** Close draft details and return directly to the saved-drafts list. */
  backToDrafts(tpl: TemplateRef<any>) {
    const ref = this.dialogRef;
    if (ref) {
      ref.afterClosed().subscribe(() => {
        this.dialogRef = null;
        this.openDraftsList(tpl);
      });
      ref.close();
    } else {
      this.openDraftsList(tpl);
    }
  }

  /** Close the list first, then show one draft's read-only details. */
  viewDraft(draft: AppointmentDraft, detailsTpl: TemplateRef<any>) {
    const ref = this.dialogRef;
    this.selectedDraft = draft;
    if (ref) {
      ref.afterClosed().subscribe(() => {
        this.dialogRef = null;
        this.openDialog(detailsTpl, '560px');
      });
      ref.close();
    } else {
      this.openDialog(detailsTpl, '560px');
    }
  }

  /** Close the drafts list before opening the edit form (avoid stacked dialogs). */
  editDraftFromList(draft: AppointmentDraft, formTpl: TemplateRef<any>) {
    const ref = this.dialogRef;
    if (ref) {
      ref.afterClosed().subscribe(() => {
        this.dialogRef = null;
        this.openDraft(draft, formTpl);
      });
      ref.close();
    } else {
      this.openDraft(draft, formTpl);
    }
  }

  /** Close the details dialog before opening the existing draft-edit workflow. */
  editDraftFromDetails(draft: AppointmentDraft, formTpl: TemplateRef<any>) {
    const ref = this.dialogRef;
    if (ref) {
      ref.afterClosed().subscribe(() => {
        this.dialogRef = null;
        this.openDraft(draft, formTpl);
      });
      ref.close();
    } else {
      this.openDraft(draft, formTpl);
    }
  }

  /** Open a saved draft into the booking form for editing. */
  openDraft(draft: AppointmentDraft, tpl: TemplateRef<any>) {
    this.mode = 'book';
    this.target = null;
    this.activeDraft = draft;
    this.draftError = '';

    // Capture the original values so Cancel can distinguish closing from discarding edits.
    this.draftEditSnapshot = JSON.stringify({
      concernTypeId: draft.concernTypeId || '',
      date: draft.date || '',
      notes: draft.notes || '',
      startTime: draft.startTime || '',
      endTime: draft.endTime || ''
    });

    // Populate form from draft values.
    this.form = { concernTypeId: draft.concernTypeId, date: draft.date, notes: draft.notes };
    this.datePickerValue = this.parseDateInput(draft.date);
    this.minDate = this.guidance.today();
    this.slots = [];
    this.selected = null;
    this.formError = '';

    // Trigger slot loading if a date is saved; availability is refreshed from the API.
    if (draft.date) { this.onDateChange(); }

    this.openDialog(tpl);
  }

  /**
   * Submit Draft — calls updateDraft (PUT) then submitDraft (POST .../submit { idNumber }).
   * The backend transitions status 5 → 1 (Requested). No deleteDraft call needed.
   * On success, refreshes both the drafts list and the appointments list.
   */
  submitDraft() {
    if (this.draftSaving || !this.activeDraft) { return; }

    // Validate that the student has selected a slot with both start and end times.
    if (!this.selected || !this.selected.startTime || !this.selected.endTime) {
      this.formError = 'Please select an available time slot (with start and end time) before submitting.';
      return;
    }

    // Build the merge now — before the Swal prompt — so we can validate all required fields
    // while the user is still looking at the form.
    const concernName = (this.concernTypes.find(c => c.id === this.form.concernTypeId) || { name: '' }).name;
    const mergedCounselorId   = (this.counselor && this.counselor.id)   ? this.counselor.id   : this.activeDraft.counselorId;
    const mergedConcernTypeId = this.form.concernTypeId                 || this.activeDraft.concernTypeId;
    const mergedNotes         = this.form.notes.trim()                  || this.activeDraft.notes;
    const mergedDate          = this.form.date                          || this.activeDraft.date;

    // Validate all five backend-required fields before showing the confirmation dialog.
    const missing: string[] = [];
    if (!mergedCounselorId)   { missing.push('counselor'); }
    if (!mergedDate)          { missing.push('date'); }
    if (!this.selected.startTime) { missing.push('start time'); }
    if (!this.selected.endTime)   { missing.push('end time'); }
    if (!mergedNotes)         { missing.push('reason / concern description'); }
    if (!mergedConcernTypeId) { missing.push('concern type'); }

    if (missing.length > 0) {
      this.formError = 'Please provide: ' + missing.join(', ') + '.';
      return;
    }

    const draftCounselorName = (this.counselor && this.counselor.name) || this.activeDraft.counselorName || 'your counselor';
    const draftDateLabel = this.confirmationDate(mergedDate);
    const draftTimeLabel = this.guidance.formatTime(this.selected.startTime) + ' - ' + this.guidance.formatTime(this.selected.endTime);
    const draftConcernName = concernName || this.activeDraft.concernTypeName || 'Not specified';
    Swal({
      title: 'Are you sure you want to send this appointment request?',
      text: 'Counselor: ' + draftCounselorName + '. Date: ' + draftDateLabel + '. Time: ' + draftTimeLabel +
        '. Concern: ' + draftConcernName + '. This request will be sent to the guidance counselor for review.',
      type: 'question',
      showCancelButton: true,
      confirmButtonText: 'Yes, send request',
      cancelButtonText: 'Go back',
      confirmButtonColor: '#294a70',
      cancelButtonColor: '#d32f2f'
    }).then(result => {
      if (!result.value) { return; }
      this.draftSaving = true;
      this.draftError = '';

      const latestDraft: AppointmentDraft = {
        ...this.activeDraft,
        counselorId:     mergedCounselorId,
        counselorName:   (this.counselor && this.counselor.name) ? this.counselor.name : this.activeDraft.counselorName,
        concernTypeId:   mergedConcernTypeId,
        concernTypeName: concernName || this.activeDraft.concernTypeName,
        date:            mergedDate,
        // endTime from the confirmed slot only — backend returns EndTime but no AppointmentEndTime
        startTime:       this.selected.startTime,
        endTime:         this.selected.endTime,
        notes:           mergedNotes,
        // Grade/year from live profile; fall back to what was already stored in the draft
        gradeOrYearLevel: this.profile ? this.profile.yearLevel : this.activeDraft.gradeOrYearLevel,
      };
      const sid = this.studentId;

      // Match the normal booking guard before using the separate draft-submit endpoint.
      // Fail closed if the active-appointment check cannot be completed.
      this.guidance.hasPendingAppointment().subscribe(
        hasPending => {
          if (hasPending) {
            this.draftSaving = false;
            this.draftError = 'You already have a pending appointment. Reschedule it or attend it before submitting another request.';
            return;
          }
          this.persistAndSubmitDraft(latestDraft, sid);
        },
        () => {
          this.draftSaving = false;
          this.draftError = 'Could not verify your current appointments. Please try again before submitting this draft.';
        }
      );
    });
  }

  /** Persist draft edits and submit only after the active-appointment precheck passes. */
  // ('pag nahanap mo comment ko sir sorry, ts was fun to make with AI)
  private persistAndSubmitDraft(latestDraft: AppointmentDraft, sid: string) {
    this.draftSvc.updateDraft(latestDraft, sid).pipe(
      switchMap(() => this.draftSvc.submitDraft(latestDraft.id, sid))
    ).subscribe(
      () => {
        this.draftSaving = false;
        this.activeDraft = null;
        if (this.dialogRef) { this.dialogRef.close(); }
        this.loadDrafts();
        this.load();
        this.notice = 'Appointment request sent to your counselor.';
      },
      e => {
        this.draftSaving = false;
        if (this.handlePendingRescheduleConflict(e)) {
          this.draftError = '';
        } else {
          this.draftError = (e && e.message) ? e.message : 'Could not submit the draft. Please try again.';
        }
      }
    );
  }

  /** Close the Edit Draft dialog without saving; confirm first if the student changed anything. */
  cancelDraftEdit() {
    if (this.saving || this.draftSaving || !this.activeDraft) { return; }

    const currentValues = JSON.stringify({
      concernTypeId: this.form.concernTypeId || '',
      date: this.form.date || '',
      notes: this.form.notes || '',
      startTime: (this.selected && this.selected.startTime) || this.activeDraft.startTime || '',
      endTime: (this.selected && this.selected.endTime) || this.activeDraft.endTime || ''
    });
    const hasChanges = currentValues !== this.draftEditSnapshot;

    const closeDialog = () => {
      this.activeDraft = null;
      this.draftEditSnapshot = '';
      if (this.dialogRef) { this.dialogRef.close(); }
    };

    if (!hasChanges) {
      closeDialog();
      return;
    }

    Swal({
      title: 'Discard unsaved changes?',
      text: 'Your changes to this draft will not be saved.',
      type: 'warning',
      showCancelButton: true,
      confirmButtonText: 'Discard Changes',
      cancelButtonText: 'Continue Editing',
      confirmButtonColor: '#294a70',
      cancelButtonColor: '#d32f2f'
    }).then(result => {
      if (result.value) { closeDialog(); }
    });
  }

  /**
   * Cancel/delete a draft — asks for confirmation then removes from the store.
   * "Cancel Draft" means deleting the draft, not cancelling a real appointment.
   */
  cancelDraft() {
    if (!this.activeDraft) { return; }
    const draftId = this.activeDraft.id;
    const sid = this.studentId;
    const draftSummary = (this.activeDraft.concernTypeName || 'Appointment draft') + ' · ' +
      (this.activeDraft.date ? this.confirmationDate(this.activeDraft.date) : 'No date selected') + ' · ' + this.draftTime(this.activeDraft);
    Swal({
      title: 'Are you sure you want to delete this saved draft?',
      text: draftSummary + '. This action cannot be undone.',
      type: 'warning',
      showCancelButton: true,
      confirmButtonText: 'Yes, delete draft',
      cancelButtonText: 'Keep draft',
      confirmButtonColor: '#294a70',
      cancelButtonColor: '#d32f2f'
    }).then(result => {
      if (!result.value) { return; }
      this.draftSvc.deleteDraft(draftId, sid).subscribe(() => {
        this.activeDraft = null;
        this.loadDrafts();
        if (this.dialogRef) { this.dialogRef.close(); }
        this.notice = 'Draft deleted.';
      });
    });
  }

  deleteDraftFromList(draft: AppointmentDraft) {
    const sid = this.studentId;
    const draftSummary = (draft.concernTypeName || 'Appointment draft') + ' · ' +
      (draft.date ? this.confirmationDate(draft.date) : 'No date selected') + ' · ' + this.draftTime(draft);
    Swal({
      title: 'Are you sure you want to delete this saved draft?',
      text: draftSummary + '. This action cannot be undone.',
      type: 'warning',
      showCancelButton: true,
      confirmButtonText: 'Yes, delete draft',
      cancelButtonText: 'Keep draft',
      confirmButtonColor: '#294a70',
      cancelButtonColor: '#d32f2f'
    }).then(result => {
      if (!result.value) { return; }
      this.draftSvc.deleteDraft(draft.id, sid).subscribe(() => { this.loadDrafts(); });
    });
  }

  draftTime(d: AppointmentDraft): string {
    if (!d.startTime) { return '—'; }
    return this.guidance.formatTime(d.startTime) + (d.endTime ? ' – ' + this.guidance.formatTime(d.endTime) : '');
  }

  /** Limit only the table display; keep the original notes for the acceptance dialog. */
  shortDescription(notes: string): string {
    if (!notes) { return '—'; }
    const characters = Array.from(notes);
    return characters.length > 100 ? characters.slice(0, 100).join('') + '…' : notes;
  }

  /** Review the exact schedule being accepted before invoking the existing action. */
  openAcceptance(a: Appointment, tpl: TemplateRef<any>, reschedule: boolean): void {
    if (this.actionLoading || !a) { return; }
    const proposal = reschedule ? this.pendingV2ByAppointment[a.id] : null;
    if (reschedule && !this.counselorV2Pending(a)) { return; }
    if (!reschedule && (!this.isCounselorInitiated(a) || a.status !== 'Pending' || this.hasV2Pending(a))) { return; }
    if (!reschedule && this.appointmentTimeHasPassed(a)) {
      this.showExpiredAppointment(a);
      return;
    }
    const start = proposal ? String(proposal.proposedStartDateTime || '') : '';
    const end = proposal ? String(proposal.proposedEndDateTime || '') : '';
    const data = {
      reschedule,
      date: reschedule ? start.substring(0, 10) : a.date,
      time: reschedule
        ? this.guidance.formatTime(start.substring(11, 16)) + ' - ' + this.guidance.formatTime(end.substring(11, 16))
        : this.time(a),
      notes: a.notes
    };
    const ref = this.dialog.open(tpl, { width: '560px', maxWidth: '95vw', disableClose: true, data });
    ref.afterClosed().subscribe(accepted => {
      if (accepted !== true || this.actionLoading) { return; }
      if (reschedule) {
        const current = this.pendingV2ByAppointment[a.id];
        if (!current || Number(current.rescheduleHistoryID || current.RescheduleHistoryID) !== Number(proposal.rescheduleHistoryID || proposal.RescheduleHistoryID) ||
            String(current.proposedStartDateTime || '') !== start ||
            String(current.proposedEndDateTime || '') !== end || !this.counselorV2Pending(a)) {
          this.actionError = 'The proposed schedule has changed. Please review it again.';
          return;
        }
        this.acceptReschedule(a, Number(proposal.rescheduleHistoryID || proposal.RescheduleHistoryID));
      } else if (!this.hasV2Pending(a)) {
        this.confirmCounselorInitiated(a);
      }
    });
  }

  /** Compare the displayed slot end against Philippine time, regardless of browser timezone. */
  private appointmentTimeHasPassed(a: Appointment): boolean {
    if (!a || !/^\d{4}-\d{2}-\d{2}$/.test(a.date || '') ||
        !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(a.endTime || '')) { return false; }
    const end = Date.parse(a.date + 'T' + a.endTime + ':00+08:00');
    return Number.isFinite(end) && Date.now() >= end;
  }

  private showExpiredAppointment(a: Appointment): void {
    this.actionError = '';
    this.notice = '';
    const ref = this.dialog.open(this.expiredAppointmentDialogTpl, {
      width: '560px', maxWidth: '95vw', disableClose: true,
      data: { date: a.date, time: this.time(a) }
    });
    ref.afterClosed().subscribe(reschedule => {
      if (reschedule === true) { this.openReschedule(a, this.rescheduleFormTpl); }
    });
  }

  /** Accept a counselor-initiated Pending appointment using the API's counselor confirm route. */
  confirmCounselorInitiated(a: Appointment) {
    if (this.actionLoading || !this.isCounselorInitiated(a) || a.status !== 'Pending') { return; }
    if (this.appointmentTimeHasPassed(a)) {
      this.showExpiredAppointment(a);
      return;
    }
    this.actionLoading = true;
    this.actionError = '';
    this.notice = '';
    this.guidance.confirmCounselorInitiated(a).subscribe(
      (updated: Appointment) => {
        this.actionLoading = false;
        const idx = this.items.findIndex(x => x.id === updated.id);
        if (idx >= 0) { this.items[idx] = updated; }
        this.notice = 'Counselor-initiated appointment accepted.';
        this.load();
      },
      e => {
        this.actionLoading = false;
        if (e && e.status === 400 && (this.appointmentTimeHasPassed(a) ||
            /\b(?:past|elapsed|expired|already passed|has passed|have passed)\b/i.test(e.message || ''))) {
          this.showExpiredAppointment(a);
          return;
        }
        this.actionError = (e && e.message) ? e.message : 'Could not accept the appointment.';
      }
    );
  }

  /** Confirm an 'Approved' (counselor-proposed) appointment: PUT /api/appointments/{id}/student-confirm. */
  confirmAppointment(a: Appointment) {
    // Only counselor-initiated appointments approved by the counselor require student confirmation.
    // Student-initiated appointments become confirmed as soon as the counselor approves them.
    // Somewhere along the way, this became more than just code. — Karl ✦
    if (this.actionLoading || this.confirmedIds.has(a.id) ||
        !this.isCounselorInitiated(a) || a.status !== 'Approved') { return; }
    this.actionLoading = true;
    this.actionError = '';
    this.notice = '';
    this.guidance.studentConfirm(a).subscribe(
      (updated: Appointment) => {
        this.actionLoading = false;
        // Track this ID so the Confirm button is hidden even though the backend status
        // stays 'Confirmed' (mapped to 'Approved' by labelFor — no distinct post-confirm status).
        this.confirmedIds.add(a.id);
        // Patch the item in the current list to reflect the returned state immediately.
        const idx = this.items.findIndex(x => x.id === updated.id);
        if (idx >= 0) { this.items[idx] = updated; }
        this.notice = 'Appointment confirmed.';
        // Re-fetch the list to sync with the backend.
        this.load();
      },
      e => {
        this.actionLoading = false;
        this.actionError = (e && e.message) ? e.message : 'Confirmation failed.';
      }
    );
  }

  /** Accept a counselor-proposed reschedule: PUT /api/appointments/{id}/accept-reschedule. */
  acceptReschedule(a: Appointment, proposalId: number) {
    if (this.actionLoading) { return; }
    this.actionLoading = true;
    this.actionError = '';
    if (!this.counselorV2Pending(a)) {
      this.actionLoading = false;
      this.actionError = 'No counselor proposal is awaiting your response.';
      return;
    }
    this.guidance.acceptReschedule(a.id, proposalId).subscribe(
      () => {
        this.actionLoading = false;
        this.load();
      },
      e => {
        this.actionLoading = false;
        this.actionError = (e && e.message) ? e.message : 'Could not accept the reschedule.';
      }
    );
  }

  /** Open the cancel-confirmation dialog for an appointment (Cancel = delete). */
  requestDelete(a: Appointment) {
    this.confirmTarget = a;
    this.openDialog(this.confirmDialogTpl);
  }

  /** Delete the selected appointment: DELETE /api/appointments/{id} (path id only). */
  confirmDelete() {
    if (this.saving || !this.confirmTarget) { return; }
    this.saving = true;
    this.actionError = '';
    this.guidance.deleteAppointment(this.confirmTarget.id).subscribe(
      () => {
        this.saving = false;
        if (this.dialogRef) { this.dialogRef.close(); }
        this.load();
      },
      e => {
        this.saving = false;
        this.actionError = (e && e.message) ? e.message : 'Could not cancel the appointment.';
      }
    );
  }

  /**
   * Turn the backend's pending-reschedule overlap response into a clear student-facing modal.
   * The conflicting slot is marked unavailable locally so the student cannot immediately
   * submit the same selection again.
   * // -kulang kape <3
   */
  private handlePendingRescheduleConflict(e: any): boolean {
    const message = String(
      (e && (e.message || (e.error && (e.error.message || e.error)))) || ''
    ).toLowerCase();

    if (message.indexOf('pending reschedule') < 0 || message.indexOf('overlap') < 0) {
      return false;
    }

    const conflictingStart = this.selected && this.selected.startTime;
    if (conflictingStart) {
      this.slots = this.slots.map(slot => slot.startTime === conflictingStart
        ? { ...slot, status: 'Unavailable' as 'Unavailable' }
        : slot);
    }
    this.selected = null;

    Swal({
      title: 'Time slot unavailable',
      text: 'Another appointment already has a pending reschedule request for this exact date and time. Please choose a different available time. The slot can be used again once that pending request has been resolved.',
      type: 'warning',
      confirmButtonText: 'Choose another time',
      confirmButtonColor: '#294a70'
    });

    return true;
  }

  private openDialog(tpl: TemplateRef<any>, width = '480px') {
    this.dialogRef = this.dialog.open(tpl, { width, maxWidth: '95vw', disableClose: true });
    this.dialogRef.afterClosed().subscribe(() => this.dialogRef = null);
  }

  /** Close the booking/reschedule form; ask first when entered details would be discarded. */
  cancelForm() {
    if (this.saving || this.draftSaving) { return; }
    const hasUnsavedDetails = !!(
      this.form.concernTypeId || this.form.date || (this.form.notes && this.form.notes.trim()) ||
      this.selected || (this.followUpRescheduleNote && this.followUpRescheduleNote.trim())
    );
    if (!hasUnsavedDetails) {
      this.closeForm();
      return;
    }

    const isFollowUp = this.mode === 'reschedule' && this.isFollowUp(this.target);
    Swal({
      title: 'Are you sure you want to discard these details?',
      text: isFollowUp
        ? 'Your selected follow-up date, time, and note will be lost. No reschedule request will be sent.'
        : 'Your entered appointment or reschedule details will be lost. No request will be sent.',
      type: 'warning',
      showCancelButton: true,
      confirmButtonText: 'Yes, discard',
      cancelButtonText: 'Keep editing',
      confirmButtonColor: '#294a70',
      cancelButtonColor: '#d32f2f'
    }).then(result => {
      if (result.value) { this.closeForm(); }
    });
  }

  closeForm() {
    if (this.saving) { return; }
    if (this.dialogRef) { this.dialogRef.close(); }
  }

  private resetForm() {
    this.form = { concernTypeId: '', date: '', notes: '' };
    this.datePickerValue = null;
    this.minDate = this.guidance.today();
    this.slots = [];
    this.selected = null;
    this.formError = '';
    this.followUpRescheduleNote = '';
  }


  /** Convert the API's yyyy-MM-dd value into a local Date without timezone shifting. */
  private parseDateInput(value: string): Date {
    if (!value) { return null; }
    const parts = value.split('-').map(Number);
    if (parts.length !== 3 || !parts[0] || !parts[1] || !parts[2]) { return null; }
    return new Date(parts[0], parts[1] - 1, parts[2]);
  }

  get minDateDate(): Date {
    return this.parseDateInput(this.minDate);
  }

  /** Keep the existing API/draft date format while using Angular Material's calendar UI. */
  onMaterialDateChange(value: Date) {
    if (!value) {
      this.form.date = '';
      this.onDateChange();
      return;
    }
    const year = value.getFullYear();
    const month = ('0' + (value.getMonth() + 1)).slice(-2);
    const day = ('0' + value.getDate()).slice(-2);
    this.form.date = year + '-' + month + '-' + day;
    this.onDateChange();
  }

  onDateChange() {
    this.selected = null;
    this.slots = [];
    this.formError = '';
    if (!this.form.date) { return; }
    if (this.form.date < this.minDate) { this.formError = 'Please choose today or a later date.'; return; }
    const availabilityCounselorId = (this.mode === 'reschedule' && this.target && this.target.counselorId) ? this.target.counselorId : (this.counselor && this.counselor.id);
    if (!availabilityCounselorId) {
      this.formError = this.counselorError || 'Counselor info is not available yet. Please close and try again.';
      return;
    }
    this.slotsLoading = true;
    this.guidance.getSlots(availabilityCounselorId, this.form.date).subscribe(
      s => { this.slots = s; this.slotsLoading = false; },
      e => { this.formError = (e && e.message) ? e.message : 'Could not load time slots.'; this.slotsLoading = false; }
    );
  }

  /** Only 'Available' slots can be selected; 'Unavailable' and 'Own' are disabled. */
  // Made with blood, sweat, and tear + coffee, complaining & AI
  pick(s: TimeSlot) { if (s.status === 'Available') { this.selected = s; } }

  slotLabel(s: TimeSlot): string {
    if (s.status === 'Own') { return 'Your appointment'; }
    if (s.status === 'Unavailable') { return 'Unavailable'; }
    return s.label;
  }

  get canSubmit(): boolean {
    if (this.mode === 'book') {
      return !!this.selected && !!this.form.date && !!this.form.concernTypeId && !!this.form.notes.trim() && !this.saving;
    }
    if (this.editingConcernDetails) {
      return !!this.selected && !!this.form.date && !!this.form.concernTypeId && !!this.form.notes.trim() && !this.saving;
    }
    return !!this.selected && !!this.form.date && !this.saving;
  }

  /** Ask for a final review before sending any appointment or reschedule request. */
  submit() {
    if (!this.canSubmit) { return; }
    if (this.mode === 'reschedule' && this.target &&
        (this.target.status === 'No-show' || this.target.status === 'Completed' || this.target.status === 'Cancelled')) {
      this.formError = 'This appointment is already closed and cannot be rescheduled.';
      return;
    }

    const slot = this.selected;
    const dateLabel = this.confirmationDate(this.form.date);
    const timeLabel = this.guidance.formatTime(slot.startTime) + ' - ' + this.guidance.formatTime(slot.endTime);
    const counselorName = this.isFollowUp(this.target)
      ? (this.target.counselorName || 'your counselor')
      : ((this.counselor && this.counselor.name) || (this.target && this.target.counselorName) || 'your counselor');
    let title = '';
    let text = '';
    let confirmButtonText = '';

    if (this.mode === 'book') {
      const concernName = (this.concernTypes.find(c => c.id === this.form.concernTypeId) || { name: 'Not specified' }).name;
      title = 'Are you sure you want to send this appointment request?';
      text = 'Counselor: ' + counselorName + '. Date: ' + dateLabel + '. Time: ' + timeLabel +
        '. Concern: ' + concernName + '. Your request will be sent for counselor review; it is not confirmed yet.';
      confirmButtonText = 'Send appointment request';
    } else if (this.isFollowUp(this.target)) {
      title = 'Are you sure you want to request this follow-up reschedule?';
      text = 'New date: ' + dateLabel + '. New time: ' + timeLabel +
        '. This request will be sent to ' + counselorName + ' for approval.' +
        (this.followUpRescheduleNote.trim() ? ' Note: ' + this.followUpRescheduleNote.trim() : '');
      confirmButtonText = 'Send reschedule request';
    } else if (this.editingConcernDetails) {
      const concernName = (this.concernTypes.find(c => c.id === this.form.concernTypeId) || { name: 'Not specified' }).name;
      title = 'Are you sure you want to submit these appointment changes?';
      text = 'Updated concern: ' + concernName + '. Proposed date: ' + dateLabel +
        '. Proposed time: ' + timeLabel + '. Your changes will be sent to your counselor for review.';
      confirmButtonText = 'Submit changes';
    } else {
      title = 'Are you sure you want to request this reschedule?';
      text = 'New date: ' + dateLabel + '. New time: ' + timeLabel +
        '. Your current appointment will remain unchanged until the counselor confirms the request.';
      confirmButtonText = 'Send reschedule request';
    }

    // Lock the form while the confirmation card is open to prevent duplicate submissions.
    this.saving = true;
    this.formError = '';
    Swal({
      title,
      text,
      type: 'question',
      showCancelButton: true,
      confirmButtonText,
      cancelButtonText: 'Go back',
      confirmButtonColor: '#294a70',
      cancelButtonColor: '#d32f2f'
    }).then(result => {
      if (!result.value) {
        this.saving = false;
        return;
      }
      this.submitConfirmed(slot);
    });
  }

  /** Format a date-only value without allowing timezone conversion to shift the day. */
  private confirmationDate(value: string): string {
    const date = this.parseDateInput(value);
    return date ? date.toLocaleDateString() : (value || 'Not selected');
  }

  /** Execute the already-confirmed booking or reschedule request. */
  private submitConfirmed(s: TimeSlot) {
    if (!s) {
      this.saving = false;
      return;
    }

    if (this.mode === 'book') {
      const req: BookingRequest = {
        counselorId: this.counselor.id,
        counselingTypeId: '',        // appointmentTypeID — set to Student Initiated (1) in CounselLinkApi
        concernTypeId: this.form.concernTypeId,
        date: this.form.date,
        startTime: s.startTime,
        endTime: s.endTime,
        notes: this.form.notes.trim()
      };
      this.guidance.book(req).subscribe(
        () => {
          this.saving = false;
          if (this.dialogRef) { this.dialogRef.close(); }
          this.load();
        },
        e => {
          this.saving = false;
          if (this.handlePendingRescheduleConflict(e)) {
            this.formError = '';
          } else {
            this.formError = (e && e.message) ? e.message : 'Something went wrong. Please try again.';
          }
        }
      );
    } else {
      const req: RescheduleRequest = {
        date: this.form.date,
        startTime: s.startTime,
        endTime: s.endTime
      };
      if (this.isFollowUp(this.target)) {
        this.guidance.requestFollowUpReschedule(this.target.followUpId || this.target.id, req, this.followUpRescheduleNote.trim()).subscribe(
          () => {
            this.saving = false;
            if (this.dialogRef) { this.dialogRef.close(); }
            this.notice = 'Follow-up reschedule request sent. Waiting for counselor approval.';
            this.load();
          },
          e => {
            this.saving = false;
            this.formError = (e && e.message) ? e.message : 'Could not send the follow-up reschedule request. Please try again.';
          }
        );
        return;
      }
      const appointmentId = this.target.id;
      const submitReschedule = () => this.guidance.reschedule(appointmentId, req, this.reviewedPendingProposalId).subscribe(
        (updated: Appointment) => {
          this.saving = false;
          if (this.dialogRef) { this.dialogRef.close(); }
          // Pending V2 state is reloaded from the server.
          const idx = this.items.findIndex(x => x.id === updated.id);
          if (idx >= 0) { this.items[idx] = updated; }
          this.notice = this.editingConcernDetails
            ? 'Changes submitted. Your updated appointment is waiting for counselor review.'
            : 'Reschedule request sent. Waiting for counselor confirmation.';
          this.load();
        },
        e => {
          this.saving = false;
          if (this.handlePendingRescheduleConflict(e)) {
            this.formError = '';
          } else {
            this.formError = (e && e.message) ? e.message : 'Something went wrong. Please try again.';
          }
        }
      );
      if (this.editingConcernDetails) {
        this.guidance.updateConcernDetails(appointmentId, this.form.concernTypeId, this.form.notes.trim()).subscribe(
          () => submitReschedule(),
          e => {
            this.saving = false;
            this.formError = (e && e.message) ? e.message : 'Could not update the concern details. Please try again.';
          }
        );
      } else {
        submitReschedule();
      }
    }
  }
}
