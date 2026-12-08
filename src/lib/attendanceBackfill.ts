import {
  AcademicTerm,
  AppStore,
  AppUser,
  AttendanceEditLogRecord,
  AttendanceRecord,
  ClassSession,
  CreditNote,
  ExtracurricularClass,
  InvoicePaymentRecord,
  TeacherAttendanceRecord,
  TuitionInvoice,
} from '../types';
import {
  calculateTeacherSessionPayAtDate,
  createAuditRecord,
  formatVND,
  isSessionSettledForTeacher,
} from './storage';
import { formatDateVN, getTodayVNISO } from './dateUtils';
import { getClassPhase, normalizeDateStr } from '../utils/classLifecycle';

export interface BackfillAccessInfo {
  isEndedClass: boolean;
  termName: string;
  termCode: string;
  backfillUntil: string | null;
  isWithinBackfillWindow: boolean;
  isSuperAdmin: boolean;
  superAdminUnlocked: boolean;
  canEdit: boolean;
  requiresSuperAdminUnlock: boolean;
  bannerTone: 'none' | 'backfill_open' | 'super_admin_override' | 'locked';
  bannerMessage: string;
}

export function getEndedClassBackfillAccess(params: {
  cls?: ExtracurricularClass | null;
  term?: AcademicTerm | null;
  terms?: AcademicTerm[];
  todayStr?: string;
  currentUser?: AppUser | null;
  superAdminUnlocked?: boolean;
}): BackfillAccessInfo {
  const {
    cls,
    term,
    terms = [],
    todayStr = getTodayVNISO(),
    currentUser,
    superAdminUnlocked = false,
  } = params;

  const isSuperAdmin = currentUser?.role === 'super_admin';
  const resolvedTerm = term || terms.find(t => t.id === cls?.term_id) || null;
  const termName = resolvedTerm?.name || resolvedTerm?.code || cls?.term_id || '';
  const termCode = resolvedTerm?.code || '';
  const backfillUntil = normalizeDateStr(resolvedTerm?.backfill_until) || null;

  const phase = cls ? getClassPhase(cls, todayStr, terms) : 'active';
  const isEndedClass = Boolean(
    cls && (phase === 'ended' || cls.status === 'completed' || resolvedTerm?.status === 'closed')
  );

  if (!isEndedClass) {
    return {
      isEndedClass: false,
      termName,
      termCode,
      backfillUntil,
      isWithinBackfillWindow: true,
      isSuperAdmin,
      superAdminUnlocked: false,
      canEdit: true,
      requiresSuperAdminUnlock: false,
      bannerTone: 'none',
      bannerMessage: '',
    };
  }

  const isWithinBackfillWindow = Boolean(backfillUntil && todayStr <= backfillUntil);
  const canEdit = isWithinBackfillWindow || (isSuperAdmin && superAdminUnlocked);

  if (isWithinBackfillWindow) {
    return {
      isEndedClass: true,
      termName,
      termCode,
      backfillUntil,
      isWithinBackfillWindow: true,
      isSuperAdmin,
      superAdminUnlocked,
      canEdit: true,
      requiresSuperAdminUnlock: false,
      bannerTone: 'backfill_open',
      bannerMessage: `Đang nhập bù khóa ${termName || termCode}, hạn nhập bù ${formatDateVN(backfillUntil!)}`,
    };
  }

  if (isSuperAdmin && superAdminUnlocked) {
    return {
      isEndedClass: true,
      termName,
      termCode,
      backfillUntil,
      isWithinBackfillWindow: false,
      isSuperAdmin: true,
      superAdminUnlocked: true,
      canEdit: true,
      requiresSuperAdminUnlock: false,
      bannerTone: 'super_admin_override',
      bannerMessage: 'Quá hạn, đang sửa bằng quyền Quản trị cấp cao',
    };
  }

  return {
    isEndedClass: true,
    termName,
    termCode,
    backfillUntil,
    isWithinBackfillWindow: false,
    isSuperAdmin,
    superAdminUnlocked: false,
    canEdit: false,
    requiresSuperAdminUnlock: isSuperAdmin,
    bannerTone: 'locked',
    bannerMessage: backfillUntil
      ? `Khóa ${termName || termCode} đã hết hạn nhập bù (${formatDateVN(backfillUntil)}) — Chế độ chỉ xem`
      : `Khóa ${termName || termCode} đã kết thúc (chưa mở hạn nhập bù) — Chế độ chỉ xem`,
  };
}

export interface StudentDiffItem {
  studentId: string;
  studentName: string;
  studentCode: string;
  oldRecord: AttendanceRecord | null;
  newRecord: AttendanceRecord | null;
}

export interface TeacherDiffItem {
  oldRecord: TeacherAttendanceRecord | null;
  newRecord: TeacherAttendanceRecord | null;
  isSettledLocked: boolean;
  oldPayout: number;
  newPayout: number;
  payoutDelta: number;
  payModelLabel: string;
}

export interface CrossTermSplitSummary {
  isCrossTerm: boolean;
  primaryTermId: string;
  primaryTermName: string;
  spanningTermId?: string;
  spanningTermName?: string;
  primarySessions: number;
  spanningSessions: number;
  primaryAmount: number;
  spanningAmount: number;
}

export interface CreditNoteImpactItem {
  action: 'create' | 'update' | 'cancel' | 'warning_redeemed';
  studentId: string;
  studentName: string;
  creditId: string;
  creditCode: string;
  oldCount: number;
  newCount: number;
  oldAmount: number;
  newAmount: number;
  consecutiveDates: string[];
  isRedeemed: boolean;
  affectedInvoiceId?: string;
  affectedInvoiceCode?: string;
  affectedClassName?: string;
  crossTermSplit?: CrossTermSplitSummary;
  proposedCredit?: CreditNote;
}

export interface InvoiceImpactItem {
  invoiceId: string;
  invoiceCode: string;
  studentId: string;
  studentName: string;
  classId: string;
  className: string;
  paymentStatus: TuitionInvoice['payment_status'];
  isPaidLocked: boolean;
  oldCreditDeducted: number;
  newCreditDeducted: number;
  oldNetPayable: number;
  newNetPayable: number;
  oldOutstanding: number;
  newOutstanding: number;
  discrepancyAmount: number; // Số tiền chênh lệch cần xử lý nếu hóa đơn đã paid
  crossTermSplit?: CrossTermSplitSummary;
  updatedInvoice?: TuitionInvoice;
}

export interface SnackImpactSummary {
  oldAllocated: number;
  newAllocated: number;
  oldConsumed: number;
  newConsumed: number;
  oldReturned: number;
  newReturned: number;
  changed: boolean;
}

export interface AttendanceBackfillPreview {
  classId: string;
  sessionDate: string;
  isEndedClass: boolean;
  isEmptySessionBeforeSave: boolean;
  requiresReason: boolean;
  studentDiffs: StudentDiffItem[];
  teacherDiff: TeacherDiffItem | null;
  creditImpacts: CreditNoteImpactItem[];
  redeemedWarnings: CreditNoteImpactItem[];
  invoiceImpacts: InvoiceImpactItem[];
  totalDiscrepancyToHandle: number;
  snackImpact: SnackImpactSummary;
  hasAnyChange: boolean;
  hasRedeemedWarningBlocking: boolean;
}

function computeCrossTermSplit(
  cls: ExtracurricularClass | undefined,
  terms: AcademicTerm[],
  dates: string[],
  totalSessionsCount: number,
  totalAmount: number
): CrossTermSplitSummary | undefined {
  if (!cls?.is_cross_term || !cls.term_distribution) return undefined;
  const primaryTerm = terms.find(t => t.id === cls.term_id);
  const spanningTerm = cls.spanning_term_id
    ? terms.find(t => t.id === cls.spanning_term_id)
    : undefined;

  const distPrimary = Math.max(0, Number(cls.term_distribution.primary_term_sessions) || 0);
  const distSpanning = Math.max(0, Number(cls.term_distribution.spanning_term_sessions) || 0);
  const distTotal = Math.max(1, distPrimary + distSpanning);

  let primarySessions = 0;
  let spanningSessions = 0;

  if (dates.length > 0 && (primaryTerm?.end_date || spanningTerm?.start_date)) {
    const boundary = normalizeDateStr(spanningTerm?.start_date || primaryTerm?.end_date);
    for (const d of dates) {
      const clean = normalizeDateStr(d);
      if (spanningTerm?.start_date) {
        if (clean >= normalizeDateStr(spanningTerm.start_date)) spanningSessions += 1;
        else primarySessions += 1;
      } else if (boundary && clean > boundary) {
        spanningSessions += 1;
      } else {
        primarySessions += 1;
      }
    }
  } else {
    primarySessions = Math.round((totalSessionsCount * distPrimary) / distTotal);
    spanningSessions = Math.max(0, totalSessionsCount - primarySessions);
  }

  const ratioPrimary = totalSessionsCount > 0 ? primarySessions / totalSessionsCount : distPrimary / distTotal;
  const primaryAmount = Math.round(totalAmount * ratioPrimary);
  const spanningAmount = Math.max(0, totalAmount - primaryAmount);

  return {
    isCrossTerm: true,
    primaryTermId: cls.term_id,
    primaryTermName: primaryTerm?.name || primaryTerm?.code || cls.term_id,
    spanningTermId: cls.spanning_term_id,
    spanningTermName: spanningTerm?.name || spanningTerm?.code || cls.spanning_term_id,
    primarySessions,
    spanningSessions,
    primaryAmount,
    spanningAmount,
  };
}

function getStudentLongestExcusedStreak(
  records: AttendanceRecord[]
): { maxStreak: number; consecutiveDates: string[] } {
  const sorted = [...records].sort((a, b) => a.session_date.localeCompare(b.session_date));
  let currentStreak = 0;
  let maxStreak = 0;
  let currentDates: string[] = [];
  let bestDates: string[] = [];

  for (const rec of sorted) {
    if (rec.status === 'absent_excused') {
      currentStreak += 1;
      currentDates.push(rec.session_date);
      if (currentStreak >= maxStreak) {
        maxStreak = currentStreak;
        bestDates = [...currentDates];
      }
    } else {
      currentStreak = 0;
      currentDates = [];
    }
  }
  return { maxStreak, consecutiveDates: bestDates };
}

function addOneYearISO(isoDate: string): string {
  const clean = normalizeDateStr(isoDate) || getTodayVNISO();
  const [y, m, d] = clean.split('-').map(Number);
  if (!y || !m || !d) return clean;
  const dt = new Date(Date.UTC(y + 1, m - 1, d));
  return dt.toISOString().split('T')[0];
}

function isAttendanceEqual(a: AttendanceRecord | null, b: AttendanceRecord | null): boolean {
  if (!a && !b) return true;
  if (!a || !b) return false;
  return (
    a.status === b.status &&
    (a.note || '') === (b.note || '') &&
    (a.proof_file_name || '') === (b.proof_file_name || '') &&
    (a.proof_url || '') === (b.proof_url || '')
  );
}

function isTeacherAttendanceEqual(
  a: TeacherAttendanceRecord | null,
  b: TeacherAttendanceRecord | null
): boolean {
  if (!a && !b) return true;
  if (!a || !b) return false;
  return (
    a.status === b.status &&
    (a.actual_teacher_id || '') === (b.actual_teacher_id || '') &&
    Boolean(a.is_substitute) === Boolean(b.is_substitute) &&
    Number(a.periods_count || 0) === Number(b.periods_count || 0) &&
    Number(a.late_minutes || 0) === Number(b.late_minutes || 0) &&
    (a.substitute_reason || '') === (b.substitute_reason || '') &&
    (a.notes || '') === (b.notes || '')
  );
}

export function previewAttendanceImpacts(params: {
  store: AppStore;
  classId: string;
  sessionDate: string;
  nextStudentRecords: AttendanceRecord[];
  nextTeacherRecord?: TeacherAttendanceRecord | null;
  currentUser?: AppUser | null;
  isEndedClass?: boolean;
  allowRedeemedCreditOverride?: boolean;
}): AttendanceBackfillPreview {
  const {
    store,
    classId,
    sessionDate,
    nextStudentRecords,
    nextTeacherRecord = null,
    currentUser = null,
    isEndedClass = false,
    allowRedeemedCreditOverride = false,
  } = params;

  const cleanDate = normalizeDateStr(sessionDate);
  const cls = (store.classes || []).find(c => c.id === classId);
  const isSuperAdmin = currentUser?.role === 'super_admin';

  // 1. Existing records on (classId, cleanDate)
  const existingStudentRecords = (store.attendance || []).filter(
    a => a.class_id === classId && normalizeDateStr(a.session_date) === cleanDate
  );
  const existingTeacherRecord =
    (store.teacherAttendance || []).find(
      ta =>
        ta.class_id === classId &&
        normalizeDateStr(ta.session_date) === cleanDate &&
        (!cls?.primary_teacher_id || ta.assigned_teacher_id === cls.primary_teacher_id)
    ) ||
    (store.teacherAttendance || []).find(
      ta => ta.class_id === classId && normalizeDateStr(ta.session_date) === cleanDate
    ) ||
    null;

  const isEmptySessionBeforeSave =
    existingStudentRecords.length === 0 && !existingTeacherRecord;

  // 2. Student diffs
  const existingByStudent = new Map<string, AttendanceRecord>();
  existingStudentRecords.forEach(r => existingByStudent.set(r.student_id, r));
  const nextByStudent = new Map<string, AttendanceRecord>();
  nextStudentRecords.forEach(r => nextByStudent.set(r.student_id, r));

  const allStudentIds = Array.from(
    new Set([...existingByStudent.keys(), ...nextByStudent.keys()])
  );

  const studentDiffs: StudentDiffItem[] = [];
  for (const sid of allStudentIds) {
    const oldRec = existingByStudent.get(sid) || null;
    const newRec = nextByStudent.get(sid) || null;
    if (!isAttendanceEqual(oldRec, newRec)) {
      const stu = (store.students || []).find(s => s.id === sid);
      studentDiffs.push({
        studentId: sid,
        studentName: stu?.name || sid,
        studentCode: stu?.code || '',
        oldRecord: oldRec,
        newRecord: newRec,
      });
    }
  }

  // 3. Teacher diff & recalculation ONLY for (classId, cleanDate)
  let teacherDiff: TeacherDiffItem | null = null;
  const teacherTargetId =
    nextTeacherRecord?.actual_teacher_id ||
    existingTeacherRecord?.actual_teacher_id ||
    cls?.primary_teacher_id ||
    '';
  const isSettledLocked = Boolean(
    teacherTargetId &&
      isSessionSettledForTeacher(teacherTargetId, cleanDate, cls?.term_id, classId, store)
  );

  if (nextTeacherRecord && !isTeacherAttendanceEqual(existingTeacherRecord, nextTeacherRecord)) {
    const actualTeacher = (store.teachers || []).find(
      t => t.id === nextTeacherRecord.actual_teacher_id
    );
    const dayOfWeek = new Date(`${cleanDate}T12:00:00`).getDay();
    const isWeekend = dayOfWeek === 0 || dayOfWeek === 6;
    const isAbsent =
      nextTeacherRecord.status === 'absent_excused' ||
      nextTeacherRecord.status === 'absent_unexcused';
    const payCalc = calculateTeacherSessionPayAtDate({
      teacher: actualTeacher,
      cls,
      sessionDate: cleanDate,
      periodsCount: nextTeacherRecord.periods_count,
      isWeekend,
      isAbsent,
      store,
    });
    const oldPayout = Number(existingTeacherRecord?.total_payout ?? existingTeacherRecord?.earned_amount ?? 0);
    const newPayout = isSettledLocked ? oldPayout : payCalc.earnedAmount;

    teacherDiff = {
      oldRecord: existingTeacherRecord,
      newRecord: isSettledLocked
        ? existingTeacherRecord
        : {
            ...nextTeacherRecord,
            rate_per_period: payCalc.ratePerPeriod,
            rate_applied: payCalc.rateApplied,
            earned_amount: payCalc.earnedAmount,
            total_payout: payCalc.earnedAmount,
            recalculated_at: new Date().toISOString(),
          },
      isSettledLocked,
      oldPayout,
      newPayout,
      payoutDelta: newPayout - oldPayout,
      payModelLabel: payCalc.milestoneLabel,
    };
  }

  // 4. Snack recalculation for (classId, cleanDate)
  const existingSession = (store.sessions || []).find(
    s => s.class_id === classId && normalizeDateStr(s.session_date) === cleanDate
  );
  const royalSet = new Set(
    (store.students || []).filter(s => s.is_royal_student).map(s => s.id)
  );
  const royalRosterRecords = nextStudentRecords.filter(r => royalSet.has(r.student_id));
  const newAllocated = royalRosterRecords.length;
  const newConsumed = royalRosterRecords.filter(
    r => r.status === 'present' || r.status === 'absent_unexcused'
  ).length;
  const newReturned = royalRosterRecords.filter(
    r => r.status === 'absent_excused'
  ).length;
  const oldAllocated = existingSession?.snacks_allocated ?? 0;
  const oldConsumed = existingSession?.snacks_consumed ?? 0;
  const oldReturned = existingSession?.snacks_returned ?? 0;
  const snackImpact: SnackImpactSummary = {
    oldAllocated,
    newAllocated,
    oldConsumed,
    newConsumed,
    oldReturned,
    newReturned,
    changed:
      !existingSession ||
      oldAllocated !== newAllocated ||
      oldConsumed !== newConsumed ||
      oldReturned !== newReturned,
  };

  // 5. Credit note recalculation for changed students in classId
  const simulatedAllClassAttendance = [
    ...(store.attendance || []).filter(
      a => !(a.class_id === classId && normalizeDateStr(a.session_date) === cleanDate)
    ),
    ...nextStudentRecords,
  ];

  const creditImpacts: CreditNoteImpactItem[] = [];
  const redeemedWarnings: CreditNoteImpactItem[] = [];
  const invoiceImpacts: InvoiceImpactItem[] = [];
  const affectedCreditMap = new Map<string, CreditNote | null>(); // null = cancelled

  const studentsToEvaluate = Array.from(
    new Set(studentDiffs.map(d => d.studentId))
  );

  for (const sid of studentsToEvaluate) {
    const stu = (store.students || []).find(s => s.id === sid);
    const stuName = stu?.name || sid;
    const stuClassRecords = simulatedAllClassAttendance.filter(
      a => a.class_id === classId && a.student_id === sid
    );
    const { maxStreak, consecutiveDates } = getStudentLongestExcusedStreak(stuClassRecords);

    const existingCredit = (store.makeupCredits || []).find(
      c =>
        c.student_id === sid &&
        c.source_class_id === classId &&
        c.status !== 'cancelled'
    );

    const studentInvoice = (store.invoices || []).find(
      inv => inv.student_id === sid && inv.class_id === classId && inv.payment_status !== 'cancelled'
    );
    const effectiveRate = Number(
      existingCredit?.source_rate ||
        existingCredit?.unit_price_old ||
        studentInvoice?.session_rate ||
        cls?.price_per_session ||
        0
    );

    if (!existingCredit) {
      if (maxStreak >= 3) {
        const totalAmount = maxStreak * effectiveRate;
        const crossTermSplit = computeCrossTermSplit(
          cls,
          store.terms || [],
          consecutiveDates,
          maxStreak,
          totalAmount
        );
        const issueDate = consecutiveDates[consecutiveDates.length - 1] || cleanDate;
        const newCreditId = `cre_bf_${classId}_${sid}_${Date.now()}`;
        const codeSuffix = String(Date.now()).slice(-4);
        const proposedCredit: CreditNote = {
          id: newCreditId,
          credit_code: `CRE-${issueDate.slice(0, 4)}-${codeSuffix}`,
          student_id: sid,
          student_name: stuName,
          source_class_id: classId,
          source_term_id: cls?.term_id || '',
          subject_id: cls?.subject_id || '',
          term_id: cls?.term_id || '',
          consecutive_absent_sessions: maxStreak,
          consecutive_absent_count: maxStreak,
          absent_dates: consecutiveDates,
          consecutive_dates: consecutiveDates,
          unit_price_old: effectiveRate,
          source_rate: effectiveRate,
          credit_rule: 'monetary',
          total_credit_amount: totalAmount,
          transferred_sessions: maxStreak,
          issue_date: issueDate,
          expiry_date: addOneYearISO(issueDate),
          expires_at: addOneYearISO(issueDate),
          status: 'issued',
          note: crossTermSplit
            ? `Tạo tự động khi nhập bù điểm danh (${maxStreak} buổi liên tiếp: K1 ${crossTermSplit.primarySessions}b / K2 ${crossTermSplit.spanningSessions}b)`
            : `Tạo tự động khi nhập bù điểm danh (${maxStreak} buổi nghỉ có phép liên tiếp)`,
        };
        creditImpacts.push({
          action: 'create',
          studentId: sid,
          studentName: stuName,
          creditId: proposedCredit.id,
          creditCode: proposedCredit.credit_code,
          oldCount: 0,
          newCount: maxStreak,
          oldAmount: 0,
          newAmount: totalAmount,
          consecutiveDates,
          isRedeemed: false,
          crossTermSplit,
          proposedCredit,
        });
        affectedCreditMap.set(proposedCredit.id, proposedCredit);
      }
      continue;
    }

    const oldCount = Number(
      existingCredit.consecutive_absent_count || existingCredit.consecutive_absent_sessions || 0
    );
    const oldAmount = Number(existingCredit.total_credit_amount || 0);
    const isRedeemed = Boolean(
      existingCredit.status === 'applied' ||
        existingCredit.status === 'used' ||
        existingCredit.redeemed_info?.invoice_id
    );

    const redeemedInvoice = existingCredit.redeemed_info?.invoice_id
      ? (store.invoices || []).find(inv => inv.id === existingCredit.redeemed_info?.invoice_id)
      : (store.invoices || []).find(
          inv =>
            inv.student_id === sid &&
            (inv as any).applied_credit_note_id === existingCredit.id
        );
    const targetClsId =
      existingCredit.redeemed_info?.target_class_id ||
      existingCredit.applied_class_id ||
      redeemedInvoice?.class_id;
    const targetCls = targetClsId
      ? (store.classes || []).find(c => c.id === targetClsId)
      : undefined;

    if (maxStreak < 3) {
      if (isRedeemed && !(isSuperAdmin && allowRedeemedCreditOverride)) {
        const warningItem: CreditNoteImpactItem = {
          action: 'warning_redeemed',
          studentId: sid,
          studentName: stuName,
          creditId: existingCredit.id,
          creditCode: existingCredit.credit_code,
          oldCount,
          newCount: maxStreak,
          oldAmount,
          newAmount: 0,
          consecutiveDates,
          isRedeemed: true,
          affectedInvoiceId: redeemedInvoice?.id || existingCredit.redeemed_info?.invoice_id,
          affectedInvoiceCode:
            redeemedInvoice?.invoice_code || existingCredit.redeemed_info?.invoice_code || 'Hóa đơn khóa sau',
          affectedClassName: targetCls?.name || targetCls?.code || 'Lớp khóa sau',
        };
        redeemedWarnings.push(warningItem);
        continue;
      }

      const cancelledCredit: CreditNote = {
        ...existingCredit,
        status: 'cancelled',
        note: `${existingCredit.note ? `${existingCredit.note} | ` : ''}Hủy bảo lưu do nhập bù điểm danh (chuỗi nghỉ liên tiếp còn ${maxStreak} buổi)`,
      };
      creditImpacts.push({
        action: 'cancel',
        studentId: sid,
        studentName: stuName,
        creditId: existingCredit.id,
        creditCode: existingCredit.credit_code,
        oldCount,
        newCount: maxStreak,
        oldAmount,
        newAmount: 0,
        consecutiveDates,
        isRedeemed,
        affectedInvoiceId: redeemedInvoice?.id,
        affectedInvoiceCode: redeemedInvoice?.invoice_code,
        affectedClassName: targetCls?.name || targetCls?.code,
        proposedCredit: cancelledCredit,
      });
      affectedCreditMap.set(existingCredit.id, cancelledCredit);
    } else if (
      maxStreak !== oldCount ||
      JSON.stringify(consecutiveDates) !== JSON.stringify(existingCredit.consecutive_dates || [])
    ) {
      const newAmount = maxStreak * effectiveRate;
      const crossTermSplit = computeCrossTermSplit(
        cls,
        store.terms || [],
        consecutiveDates,
        maxStreak,
        newAmount
      );

      if (isRedeemed && maxStreak < oldCount && !(isSuperAdmin && allowRedeemedCreditOverride)) {
        const warningItem: CreditNoteImpactItem = {
          action: 'warning_redeemed',
          studentId: sid,
          studentName: stuName,
          creditId: existingCredit.id,
          creditCode: existingCredit.credit_code,
          oldCount,
          newCount: maxStreak,
          oldAmount,
          newAmount,
          consecutiveDates,
          isRedeemed: true,
          affectedInvoiceId: redeemedInvoice?.id || existingCredit.redeemed_info?.invoice_id,
          affectedInvoiceCode:
            redeemedInvoice?.invoice_code || existingCredit.redeemed_info?.invoice_code || 'Hóa đơn khóa sau',
          affectedClassName: targetCls?.name || targetCls?.code || 'Lớp khóa sau',
          crossTermSplit,
        };
        redeemedWarnings.push(warningItem);
        continue;
      }

      const updatedCredit: CreditNote = {
        ...existingCredit,
        consecutive_absent_sessions: maxStreak,
        consecutive_absent_count: maxStreak,
        absent_dates: consecutiveDates,
        consecutive_dates: consecutiveDates,
        total_credit_amount: newAmount,
        transferred_sessions: maxStreak,
        redeemed_info: existingCredit.redeemed_info
          ? {
              ...existingCredit.redeemed_info,
              applied_sessions:
                existingCredit.redeemed_info.redemption_type === 'by_sessions'
                  ? maxStreak
                  : existingCredit.redeemed_info.applied_sessions,
              deducted_amount:
                existingCredit.redeemed_info.redemption_type === 'by_sessions'
                  ? maxStreak * (targetCls?.price_per_session || effectiveRate)
                  : newAmount,
            }
          : undefined,
      };
      creditImpacts.push({
        action: 'update',
        studentId: sid,
        studentName: stuName,
        creditId: existingCredit.id,
        creditCode: existingCredit.credit_code,
        oldCount,
        newCount: maxStreak,
        oldAmount,
        newAmount,
        consecutiveDates,
        isRedeemed,
        affectedInvoiceId: redeemedInvoice?.id,
        affectedInvoiceCode: redeemedInvoice?.invoice_code,
        affectedClassName: targetCls?.name || targetCls?.code,
        crossTermSplit,
        proposedCredit: updatedCredit,
      });
      affectedCreditMap.set(existingCredit.id, updatedCredit);
    }
  }

  // 6. Recalculate affected tuition invoices
  for (const cImpact of creditImpacts) {
    if (!cImpact.affectedInvoiceId && !cImpact.isRedeemed) continue;
    const inv = cImpact.affectedInvoiceId
      ? (store.invoices || []).find(i => i.id === cImpact.affectedInvoiceId)
      : undefined;
    if (!inv || inv.payment_status === 'cancelled') continue;

    const invCls = (store.classes || []).find(c => c.id === inv.class_id);
    const oldCreditDeducted = Number(inv.credit_deducted || 0);
    let newCreditDeducted = 0;
    if (cImpact.action !== 'cancel' && cImpact.proposedCredit) {
      const rateNew = Number(invCls?.price_per_session || inv.session_rate || 0);
      const isBySessions =
        cImpact.proposedCredit.redeemed_info?.redemption_type === 'by_sessions' && rateNew > 0;
      newCreditDeducted = isBySessions
        ? cImpact.newCount * rateNew
        : cImpact.newAmount;
    }

    if (newCreditDeducted === oldCreditDeducted) continue;

    const discountAmt = Number(inv.discount_amount || 0);
    const prepaidAmt = Number(inv.prepaid_deducted || 0);
    const rawNewNet = Math.max(
      0,
      Number(inv.gross_amount || 0) - discountAmt - newCreditDeducted - prepaidAmt
    );
    const oldNetPayable = Number(inv.net_payable || 0);
    const oldOutstanding = Number(inv.outstanding_amount || 0);
    const isPaidLocked = inv.payment_status === 'paid';
    const invCrossTermSplit = computeCrossTermSplit(
      invCls,
      store.terms || [],
      [],
      Number(inv.registered_sessions || invCls?.total_sessions || 24),
      rawNewNet
    );

    if (isPaidLocked) {
      // KHÔNG sửa paid_amount / gross_amount / net_payable; chỉ ghi nhận điều chỉnh vào payment_history
      const discrepancyAmount = rawNewNet - Number(inv.paid_amount || oldNetPayable);
      const adjRecord: InvoicePaymentRecord = {
        id: `adj_${inv.id}_${Date.now()}`,
        payment_date: getTodayVNISO(),
        amount: 0,
        payment_method: 'cash',
        payment_reference: `ADJ-BF-${cleanDate.replace(/-/g, '')}`,
        verified_by: currentUser?.full_name || 'Hệ thống',
        notes: `Điều chỉnh bảo lưu hồi tố (${cImpact.creditCode}) ngày ${formatDateVN(cleanDate)} — Chênh lệch cần xử lý: ${formatVND(discrepancyAmount)}`,
      };
      const updatedInvoice: TuitionInvoice = {
        ...inv,
        payment_history: [...(inv.payment_history || []), adjRecord],
      };
      invoiceImpacts.push({
        invoiceId: inv.id,
        invoiceCode: inv.invoice_code,
        studentId: inv.student_id,
        studentName: cImpact.studentName,
        classId: inv.class_id,
        className: invCls?.name || inv.class_id,
        paymentStatus: inv.payment_status,
        isPaidLocked: true,
        oldCreditDeducted,
        newCreditDeducted,
        oldNetPayable,
        newNetPayable: oldNetPayable,
        oldOutstanding,
        newOutstanding: oldOutstanding,
        discrepancyAmount,
        crossTermSplit: invCrossTermSplit,
        updatedInvoice,
      });
    } else {
      const paidAmt = Number(inv.paid_amount || 0);
      const newOutstanding = Math.max(0, rawNewNet - paidAmt);
      const newStatus: TuitionInvoice['payment_status'] =
        newOutstanding <= 0 ? 'paid' : paidAmt > 0 ? 'partial' : 'unpaid';
      const updatedInvoice: TuitionInvoice = {
        ...inv,
        credit_deducted: newCreditDeducted,
        net_payable: rawNewNet,
        outstanding_amount: newOutstanding,
        payment_status: newStatus,
      };
      invoiceImpacts.push({
        invoiceId: inv.id,
        invoiceCode: inv.invoice_code,
        studentId: inv.student_id,
        studentName: cImpact.studentName,
        classId: inv.class_id,
        className: invCls?.name || inv.class_id,
        paymentStatus: newStatus,
        isPaidLocked: false,
        oldCreditDeducted,
        newCreditDeducted,
        oldNetPayable,
        newNetPayable: rawNewNet,
        oldOutstanding,
        newOutstanding,
        discrepancyAmount: 0,
        crossTermSplit: invCrossTermSplit,
        updatedInvoice,
      });
    }
  }

  const totalDiscrepancyToHandle = invoiceImpacts.reduce(
    (sum, item) => sum + (item.isPaidLocked ? item.discrepancyAmount : 0),
    0
  );

  const hasAnyChange =
    studentDiffs.length > 0 ||
    Boolean(teacherDiff && !teacherDiff.isSettledLocked) ||
    snackImpact.changed ||
    creditImpacts.length > 0;

  const requiresReason = isEndedClass && !isEmptySessionBeforeSave && (studentDiffs.length > 0 || Boolean(teacherDiff && !teacherDiff.isSettledLocked));

  const hasRedeemedWarningBlocking =
    redeemedWarnings.length > 0 && !(isSuperAdmin && allowRedeemedCreditOverride);

  return {
    classId,
    sessionDate: cleanDate,
    isEndedClass,
    isEmptySessionBeforeSave,
    requiresReason,
    studentDiffs,
    teacherDiff,
    creditImpacts,
    redeemedWarnings,
    invoiceImpacts,
    totalDiscrepancyToHandle,
    snackImpact,
    hasAnyChange,
    hasRedeemedWarningBlocking,
  };
}

export function applyAttendanceBackfillAndRecalculate(params: {
  store: AppStore;
  preview: AttendanceBackfillPreview;
  nextStudentRecords: AttendanceRecord[];
  reasonInput: string;
  currentUser?: AppUser | null;
  sessionNumber?: number;
  recordedByRole?: string;
  supportStaffDuty?: ClassSession['support_staff_duty'];
  sessionNote?: string;
}): AppStore {
  const {
    store,
    preview,
    nextStudentRecords,
    reasonInput,
    currentUser = null,
    sessionNumber = 1,
    recordedByRole,
    supportStaffDuty,
    sessionNote,
  } = params;

  const { classId, sessionDate, isEndedClass, isEmptySessionBeforeSave } = preview;
  const cleanDate = normalizeDateStr(sessionDate);
  const cls = (store.classes || []).find(c => c.id === classId);
  const editorName = currentUser?.full_name || currentUser?.username || 'Hệ thống';
  const effectiveReason = isEmptySessionBeforeSave
    ? 'Nhập bù dữ liệu cũ'
    : reasonInput.trim() || 'Cập nhật điểm danh';

  // 1. Attendance records for (classId, cleanDate)
  const otherAttendance = (store.attendance || []).filter(
    a => !(a.class_id === classId && normalizeDateStr(a.session_date) === cleanDate)
  );
  const nextAttendance = [...otherAttendance, ...nextStudentRecords];

  // 2. Teacher work session (chỉ cho classId + cleanDate, không chạm buổi khác hay bản ghi đã quyết toán)
  let nextTeacherAttendance = [...(store.teacherAttendance || [])];
  if (preview.teacherDiff && !preview.teacherDiff.isSettledLocked && preview.teacherDiff.newRecord) {
    const newTa = preview.teacherDiff.newRecord;
    const existsIdx = nextTeacherAttendance.findIndex(
      ta =>
        ta.class_id === classId &&
        normalizeDateStr(ta.session_date) === cleanDate &&
        (ta.id === newTa.id ||
          (newTa.assigned_teacher_id && ta.assigned_teacher_id === newTa.assigned_teacher_id) ||
          (!cls?.primary_teacher_id && !ta.assigned_teacher_id))
    );
    if (existsIdx >= 0) {
      nextTeacherAttendance[existsIdx] = newTa;
    } else {
      nextTeacherAttendance = [newTa, ...nextTeacherAttendance];
    }
  }

  // 3. ClassSession snack & teacher update (tuyệt đối KHÔNG sửa cls.status)
  const nextSessions = [...(store.sessions || [])];
  const existingSessionIdx = nextSessions.findIndex(
    s => s.class_id === classId && normalizeDateStr(s.session_date) === cleanDate
  );
  const actualTeacherId =
    preview.teacherDiff?.newRecord?.actual_teacher_id ||
    preview.teacherDiff?.oldRecord?.actual_teacher_id ||
    (existingSessionIdx >= 0 ? nextSessions[existingSessionIdx].actual_teacher_id : undefined) ||
    cls?.primary_teacher_id ||
    '';
  const isSub = Boolean(
    preview.teacherDiff?.newRecord?.is_substitute ??
      (existingSessionIdx >= 0 ? nextSessions[existingSessionIdx].is_substitute : false)
  );
  const sessionPayload: ClassSession = {
    id:
      existingSessionIdx >= 0
        ? nextSessions[existingSessionIdx].id
        : `ses_${classId}_${cleanDate.replace(/-/g, '')}`,
    class_id: classId,
    term_id:
      (existingSessionIdx >= 0 ? nextSessions[existingSessionIdx].term_id : undefined) ||
      cls?.term_id,
    session_date: cleanDate,
    session_number:
      existingSessionIdx >= 0 ? nextSessions[existingSessionIdx].session_number : sessionNumber,
    actual_teacher_id: actualTeacherId,
    is_substitute: isSub,
    snacks_allocated: preview.snackImpact.newAllocated,
    snacks_consumed: preview.snackImpact.newConsumed,
    snacks_returned: preview.snackImpact.newReturned,
    status: 'completed',
    recorded_by: currentUser?.id || 'system',
    recorded_by_role: recordedByRole || currentUser?.role,
    session_note:
      sessionNote !== undefined
        ? sessionNote
        : existingSessionIdx >= 0
        ? nextSessions[existingSessionIdx].session_note
        : undefined,
    support_staff_duty:
      supportStaffDuty !== undefined
        ? supportStaffDuty
        : existingSessionIdx >= 0
        ? nextSessions[existingSessionIdx].support_staff_duty
        : undefined,
  };
  if (existingSessionIdx >= 0) {
    nextSessions[existingSessionIdx] = sessionPayload;
  } else {
    nextSessions.unshift(sessionPayload);
  }

  // 4. Credit notes update
  let nextMakeupCredits = [...(store.makeupCredits || [])];
  for (const cImpact of preview.creditImpacts) {
    if (!cImpact.proposedCredit) continue;
    if (cImpact.action === 'create') {
      nextMakeupCredits = [cImpact.proposedCredit, ...nextMakeupCredits];
    } else if (cImpact.action === 'update' || cImpact.action === 'cancel') {
      nextMakeupCredits = nextMakeupCredits.map(c =>
        c.id === cImpact.creditId ? cImpact.proposedCredit! : c
      );
    }
  }

  // 5. Invoices update
  let nextInvoices = [...(store.invoices || [])];
  for (const invImpact of preview.invoiceImpacts) {
    if (!invImpact.updatedInvoice) continue;
    nextInvoices = nextInvoices.map(inv =>
      inv.id === invImpact.invoiceId ? invImpact.updatedInvoice! : inv
    );
  }

  // 6. Build attendance_edit_log rows (INSERT-only!)
  const nowIso = new Date().toISOString();
  const impactJson = {
    snack: preview.snackImpact.changed ? preview.snackImpact : null,
    credits: preview.creditImpacts.map(c => ({
      action: c.action,
      credit_code: c.creditCode,
      student_id: c.studentId,
      old_count: c.oldCount,
      new_count: c.newCount,
      old_amount: c.oldAmount,
      new_amount: c.newAmount,
      cross_term_split: c.crossTermSplit || null,
    })),
    invoices: preview.invoiceImpacts.map(i => ({
      invoice_code: i.invoiceCode,
      is_paid_locked: i.isPaidLocked,
      old_credit_deducted: i.oldCreditDeducted,
      new_credit_deducted: i.newCreditDeducted,
      old_net_payable: i.oldNetPayable,
      new_net_payable: i.newNetPayable,
      discrepancy_amount: i.discrepancyAmount,
    })),
    teacher_payout_delta: preview.teacherDiff?.payoutDelta ?? 0,
  };

  const newEditLogs: AttendanceEditLogRecord[] = [];
  if (isEndedClass || !isEmptySessionBeforeSave) {
    preview.studentDiffs.forEach((diff, idx) => {
      newEditLogs.push({
        id: `ael_stu_${classId}_${cleanDate}_${diff.studentId}_${Date.now()}_${idx}`,
        class_id: classId,
        session_date: cleanDate,
        student_id: diff.studentId,
        target: 'student',
        old_value: diff.oldRecord
          ? {
              status: diff.oldRecord.status,
              note: diff.oldRecord.note || '',
              proof_file_name: diff.oldRecord.proof_file_name || null,
            }
          : null,
        new_value: diff.newRecord
          ? {
              status: diff.newRecord.status,
              note: diff.newRecord.note || '',
              proof_file_name: diff.newRecord.proof_file_name || null,
            }
          : null,
        reason: effectiveReason,
        class_ended: isEndedClass,
        impact: impactJson,
        edited_by_name: editorName,
        created_at: nowIso,
      });
    });

    if (preview.teacherDiff && !preview.teacherDiff.isSettledLocked) {
      newEditLogs.push({
        id: `ael_tch_${classId}_${cleanDate}_${Date.now()}`,
        class_id: classId,
        session_date: cleanDate,
        student_id: null,
        target: 'teacher',
        old_value: preview.teacherDiff.oldRecord
          ? {
              status: preview.teacherDiff.oldRecord.status,
              actual_teacher_id: preview.teacherDiff.oldRecord.actual_teacher_id,
              periods_count: preview.teacherDiff.oldRecord.periods_count,
              total_payout: preview.teacherDiff.oldPayout,
            }
          : null,
        new_value: preview.teacherDiff.newRecord
          ? {
              status: preview.teacherDiff.newRecord.status,
              actual_teacher_id: preview.teacherDiff.newRecord.actual_teacher_id,
              periods_count: preview.teacherDiff.newRecord.periods_count,
              total_payout: preview.teacherDiff.newPayout,
            }
          : null,
        reason: effectiveReason,
        class_ended: isEndedClass,
        impact: impactJson,
        edited_by_name: editorName,
        created_at: nowIso,
      });
    }
  }

  const auditRecord = createAuditRecord(
    'ATTENDANCE_SAVE',
    'ACADEMIC',
    `Điểm danh ${cls?.name || classId} (${formatDateVN(cleanDate)})`,
    `${isEndedClass ? '[Nhập bù khóa cũ] ' : ''}Cập nhật ${preview.studentDiffs.length} HS${preview.teacherDiff ? ' + 1 GV' : ''}. Lý do: ${effectiveReason}`,
    currentUser,
    {
      target_id: classId,
      details: {
        status: 'success',
        after: {
          session_date: cleanDate,
          student_changes: preview.studentDiffs.length,
          teacher_changed: Boolean(preview.teacherDiff),
          credit_impacts: preview.creditImpacts.length,
          invoice_impacts: preview.invoiceImpacts.length,
          total_discrepancy: preview.totalDiscrepancyToHandle,
        },
      },
    }
  );

  return {
    ...store,
    attendance: nextAttendance,
    teacherAttendance: nextTeacherAttendance,
    sessions: nextSessions,
    makeupCredits: nextMakeupCredits,
    invoices: nextInvoices,
    attendanceEditLogs: [...(store.attendanceEditLogs || []), ...newEditLogs],
    auditLogs: [auditRecord, ...(store.auditLogs || [])],
  };
}
