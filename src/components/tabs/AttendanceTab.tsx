import React, { useState, useMemo, useEffect } from 'react';
import { 
  CheckCircle2, 
  XCircle, 
  AlertTriangle, 
  Calendar, 
  UserCheck, 
  Coffee, 
  Clock, 
  Printer, 
  ChevronLeft, 
  ChevronRight,
  Save, 
  FileText,
  AlertCircle,
  Lock,
  Sparkles,
  ExternalLink,
  Upload,
  X,
  Paperclip,
  Check,
  Eye,
  Download,
  Trash2,
  Edit2,
  ShieldCheck,
  Image as ImageIcon,
  RefreshCw,
  Server,
  Building2,
  FolderOpen,
  PlusCircle,
  Unlock
} from 'lucide-react';
import { 
  AppStore, 
  formatVND, 
  createAuditRecord, 
  appendAuditLog,
  compressAndConvertToBase64, 
  triggerFileDownload, 
  uploadToSupabaseBucket, 
  uploadFileToServer,
  formatFileSize,
  GOOGLE_DRIVE_FOLDER_ID,
  GOOGLE_DRIVE_ROOT_URL,
  getDateDayCode,
  getDayLabel,
  formatDaysListLabel,
  formatStudentScheduleLabel,
  formatDateVN,
  formatDateShortVN,
  formatTimeVN,
  formatDateTimeVN,
  getTeacherEffectivePeriodRate,
  getTeacherEffectiveSessionRate,
  calculateTeacherSessionPayAtDate,
  isSessionSettledForTeacher,
  getCurrentTerm,
  getTodayStrHoChiMinh,
  getClassEffectiveBounds,
  getClassPhase,
  getEnrollmentStartDate,
  evaluateStudentSessionEligibility,
  getEnrollmentPhase,
  getEnrollmentStatusDisplay,
  getPromotedTargetInfo,
} from '../../lib/storage';
import {
  getEndedClassBackfillAccess,
  previewAttendanceImpacts,
  applyAttendanceBackfillAndRecalculate,
} from '../../lib/attendanceBackfill';
import { ExtracurricularClass, Student, ClassSession, AttendanceRecord, TeacherAttendanceRecord, UserRole, AppUser, Enrollment, TuitionInvoice, AttendanceEditLogRecord } from '../../types';
import { isPrivateStoragePath, resolveSignedFileUrl } from '../../lib/fileStorage';
import { ViewToggle, ViewMode } from '../ViewToggle';
import { showToast } from '../../lib/toast';
import { supabase } from '../../supabaseClient';
import { sortByLabelVi } from '../../utils/sortVi';

interface DutyPerson {
  id: string;
  name: string;
  status: 'present' | 'replaced' | 'absent';
  notes?: string;
}

interface DailyDutyData {
  nannies: DutyPerson[];
  supervisors: DutyPerson[];
  medical_staff: DutyPerson[];
  general_notes?: string;
}

interface AttendanceTabProps {
  store: AppStore;
  currentRole: UserRole;
  currentUser?: AppUser | null;
  selectedClass: ExtracurricularClass | null;
  onSelectClass: (cls: ExtracurricularClass) => void;
  onUpdateStore: (updater: (prev: AppStore) => AppStore) => void;
  onPrintAttendanceBook: (cls: ExtracurricularClass, sessionDate: string) => void;
  onIssueCreditForStudent: (student: Student, cls: ExtracurricularClass, dates: string[]) => void;
  onNavigateTab?: (tab: string) => void;
}

interface WeekOption {
  weekNumber: number;
  startDate: string; // YYYY-MM-DD (Monday)
  endDate: string;   // YYYY-MM-DD (Sunday)
  label: string;
  isCurrent: boolean;
}

const normalizeTimeToHHMM = (rawTime?: string | null): string => {
  if (!rawTime) return '';
  const cleaned = String(rawTime).trim();
  const match = cleaned.match(/(\d{1,2}):(\d{2})/);
  if (!match) return '';
  const hoursNum = Number(match[1]);
  const minsNum = Number(match[2]);
  if (Number.isNaN(hoursNum) || Number.isNaN(minsNum) || hoursNum < 0 || hoursNum > 23 || minsNum < 0 || minsNum > 59) {
    return '';
  }
  return `${String(hoursNum).padStart(2, '0')}:${String(minsNum).padStart(2, '0')}`;
};

const addMinutesToHHMM = (hhmm: string, deltaMinutes: number): string => {
  const norm = normalizeTimeToHHMM(hhmm);
  if (!norm) return hhmm;
  const [h, m] = norm.split(':').map(Number);
  const total = Math.max(0, Math.min(23 * 60 + 59, h * 60 + m + deltaMinutes));
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
};

// 1. Quy ước độ lệch ngày tính từ Thứ Hai (Thứ 2 = +0 ngày, Thứ 3 = +1 ngày, ..., CN = +6 ngày)
const DAY_OFFSETS: Record<string, number> = {
  'T2': 0,
  'T3': 1,
  'T4': 2,
  'T5': 3,
  'T6': 4,
  'T7': 5,
  'CN': 6,
};

// 2. Hàm tính ngày chuẩn xác theo mã thứ trong tuần
export function getDateStringForWeekday(
  weekStartDateStr: string,
  dayCode: string
): { displayDate: string; isoDate: string } {
  if (!weekStartDateStr) return { displayDate: '', isoDate: '' };

  // Tách trực tiếp YYYY-MM-DD để tránh lỗi lệch timezone của new Date(isoString)
  const cleanStr = weekStartDateStr.split('T')[0];
  const [year, month, day] = cleanStr.split('-').map(Number);

  // Khởi tạo ngày theo giờ địa phương (Local Time)
  const baseMonday = new Date(year, month - 1, day, 12, 0, 0); // Đặt mốc 12h trưa để không bao giờ bị nhảy ngày do timezone
  const offset = DAY_OFFSETS[dayCode] ?? 0;

  const targetDate = new Date(baseMonday);
  targetDate.setDate(baseMonday.getDate() + offset);

  const y = targetDate.getFullYear();
  const m = String(targetDate.getMonth() + 1).padStart(2, '0');
  const d = String(targetDate.getDate()).padStart(2, '0');

  return {
    displayDate: `${d}/${m}/${y}`,   // Định dạng DD/MM/YYYY hiển thị lên nút
    isoDate: `${y}-${m}-${d}`,       // Định dạng YYYY-MM-DD dùng để lưu database / so khớp điểm danh
  };
}

const buildTermWeeks = (termStartDateStr?: string, totalWeeks = 16): WeekOption[] => {
  const weeks: WeekOption[] = [];
  const baseDateStr = (termStartDateStr || '2026-08-31').split('T')[0];
  const [bYear, bMonth, bDay] = baseDateStr.split('-').map(Number);
  const baseMonday = new Date(bYear || 2026, (bMonth || 8) - 1, bDay || 31, 12, 0, 0);
  // Align to Monday if start_date isn't Monday
  const dayOfWeek = baseMonday.getDay(); // 0=Sun, 1=Mon
  const diffToMonday = dayOfWeek === 0 ? -6 : 1 - dayOfWeek;
  baseMonday.setDate(baseMonday.getDate() + diffToMonday);

  const today = getTodayStrHoChiMinh();

  for (let i = 1; i <= totalWeeks; i++) {
    const monday = new Date(baseMonday);
    monday.setDate(monday.getDate() + (i - 1) * 7);
    const sunday = new Date(monday);
    sunday.setDate(sunday.getDate() + 6);

    const mY = monday.getFullYear();
    const mM = String(monday.getMonth() + 1).padStart(2, '0');
    const mD = String(monday.getDate()).padStart(2, '0');
    const startStr = `${mY}-${mM}-${mD}`;

    const sY = sunday.getFullYear();
    const sM = String(sunday.getMonth() + 1).padStart(2, '0');
    const sD = String(sunday.getDate()).padStart(2, '0');
    const endStr = `${sY}-${sM}-${sD}`;

    const startFormatted = `${mD}/${mM}`;
    const endFormatted = `${sD}/${sM}/${sY}`;

    const isCurrent = today >= startStr && today <= endStr;

    weeks.push({
      weekNumber: i,
      startDate: startStr,
      endDate: endStr,
      label: `Tuần ${i} (${startFormatted} - ${endFormatted})${isCurrent ? ' • [Hiện Tại]' : ''}`,
      isCurrent,
    });
  }
  return weeks;
};

const DAY_OFFSET_MAP: Record<string, { offset: number; name: string }> = {
  'T2': { offset: 0, name: 'Thứ 2' },
  'T3': { offset: 1, name: 'Thứ 3' },
  'T4': { offset: 2, name: 'Thứ 4' },
  'T5': { offset: 3, name: 'Thứ 5' },
  'T6': { offset: 4, name: 'Thứ 6' },
  'T7': { offset: 5, name: 'Thứ 7' },
  'CN': { offset: 6, name: 'Chủ Nhật' },
};

interface StudentAttendanceLocal {
  status: 'present' | 'absent_excused' | 'absent_unexcused';
  note: string;
  proof_url?: string;
  proof_file_name?: string;
  proof_base64?: string;
  uploaded_at?: string;
  uploaded_by?: string;
}

export const AttendanceTab: React.FC<AttendanceTabProps> = ({
  store,
  currentRole,
  currentUser,
  selectedClass,
  onSelectClass,
  onUpdateStore,
  onPrintAttendanceBook,
  onIssueCreditForStudent,
  onNavigateTab,
}) => {
  // 1. Khởi tạo state cho Bộ lọc 2 cấp: Khóa Học & Cơ Sở
  const defaultActiveTerm = useMemo(
    () => getCurrentTerm(store.terms) || store.terms[0],
    [store.terms]
  );

  const defaultUserCampusId = useMemo(() => {
    if (selectedClass?.campus_id) return selectedClass.campus_id;
    if (currentUser?.campus_id && currentUser.campus_id !== 'all') {
      return currentUser.campus_id === 'pmh' ? 'camp_pmh' : currentUser.campus_id === 'pl' ? 'camp_pl' : currentUser.campus_id;
    }
    return 'camp_pmh'; // Mặc định Cơ sở Phú Mỹ Hưng (PMH) nếu là Super Admin
  }, [currentUser, selectedClass?.campus_id]);

  const [selectedTermId, setSelectedTermId] = useState<string>(
    selectedClass?.term_id || defaultActiveTerm?.id || 'term_fall_2026'
  );
  const [selectedCampusId, setSelectedCampusId] = useState<string>(defaultUserCampusId);

  // Đồng bộ bộ lọc nếu người dùng chọn lớp từ màn hình khác chuyển sang
  useEffect(() => {
    if (selectedClass) {
      if (selectedClass.term_id && selectedClass.term_id !== selectedTermId) {
        setSelectedTermId(selectedClass.term_id);
      }
      if (selectedClass.campus_id && selectedClass.campus_id !== selectedCampusId) {
        setSelectedCampusId(selectedClass.campus_id);
      }
    }
  }, [selectedClass?.id]);

  // 2. Lọc danh sách lớp học khả dụng theo Khóa Học & Cơ Sở (Với vai trò teacher: chỉ gồm các lớp mà giáo viên là giáo viên chính hoặc phụ giảng)
  const isTeacherRole = currentUser?.role === 'teacher';

  const matchedTeacherIds = useMemo(() => {
    if (!currentUser) return new Set<string>();
    const ids = new Set<string>();
    if (currentUser.linked_teacher_id) ids.add(currentUser.linked_teacher_id);
    if (currentUser.teacher_id) ids.add(currentUser.teacher_id);
    const uname = (currentUser.username || '').toLowerCase();
    const uemail = (currentUser.email || '').toLowerCase();
    const unameFull = (currentUser.full_name || '').trim().toLowerCase();
    for (const t of store.teachers || []) {
      if (
        (t.id && (t.id === currentUser.id || t.id === currentUser.linked_teacher_id)) ||
        (uemail && t.email && t.email.toLowerCase() === uemail) ||
        (unameFull && t.name && t.name.trim().toLowerCase() === unameFull) ||
        (uname && t.code && t.code.toLowerCase() === uname)
      ) {
        ids.add(t.id);
      }
    }
    return ids;
  }, [currentUser, store.teachers]);

  const availableClasses = useMemo(() => {
    return store.classes.filter(cls => {
      const matchTerm =
        cls.term_id === selectedTermId ||
        (cls.is_cross_term && cls.spanning_term_id === selectedTermId);
      const normalizedCampus =
        selectedCampusId === 'pmh' ? 'camp_pmh' : selectedCampusId === 'pl' ? 'camp_pl' : selectedCampusId;
      const matchCampus = cls.campus_id === normalizedCampus || cls.campus_id === selectedCampusId;
      if (!matchTerm || !matchCampus) return false;

      if (isTeacherRole) {
        const isPrimary = matchedTeacherIds.has(cls.primary_teacher_id);
        const td = cls.term_distribution;
        const sec1 = cls.secondary_teacher_1 || td?.secondary_teacher_1;
        const sec2 = cls.secondary_teacher_2 || td?.secondary_teacher_2;
        const sec3 = cls.secondary_teacher_3 || td?.secondary_teacher_3;
        const isAssistant =
          Boolean(sec1 && matchedTeacherIds.has(sec1)) ||
          Boolean(sec2 && matchedTeacherIds.has(sec2)) ||
          Boolean(sec3 && matchedTeacherIds.has(sec3)) ||
          Boolean((cls as any).assistant_teacher_id && matchedTeacherIds.has((cls as any).assistant_teacher_id)) ||
          Boolean((cls as any).substitute_teacher_id && matchedTeacherIds.has((cls as any).substitute_teacher_id));
        return isPrimary || isAssistant;
      }

      return true;
    });
  }, [store.classes, selectedTermId, selectedCampusId, isTeacherRole, matchedTeacherIds]);

  // 3. State lớp học đang chọn trong phạm vi bộ lọc (Với teacher có nhiều lớp: không tự mở store.classes[0])
  const [selectedClassId, setSelectedClassId] = useState<string>(() => {
    if (selectedClass?.id) return selectedClass.id;
    if (isTeacherRole) {
      return availableClasses.length === 1 ? availableClasses[0].id : '';
    }
    return availableClasses[0]?.id || '';
  });

  // Đồng bộ lớp học khi đổi Khóa học hoặc Cơ sở
  useEffect(() => {
    if (availableClasses.length > 0) {
      const existsInAvailable = availableClasses.some(c => c.id === selectedClassId);
      if (!existsInAvailable) {
        if (isTeacherRole && availableClasses.length > 1) {
          setSelectedClassId('');
        } else {
          const firstClass = availableClasses[0];
          setSelectedClassId(firstClass.id);
          onSelectClass(firstClass);
        }
      }
    } else {
      setSelectedClassId('');
    }
  }, [selectedTermId, selectedCampusId, availableClasses, isTeacherRole]);

  const currentClass = useMemo(() => {
    if (availableClasses.length === 0) return null;
    if (isTeacherRole && availableClasses.length > 1 && !selectedClassId) {
      return null;
    }
    return availableClasses.find(c => c.id === selectedClassId) || (isTeacherRole ? null : availableClasses[0]) || null;
  }, [availableClasses, selectedClassId, isTeacherRole]);

  const activeFilterTerm = useMemo(
    () => store.terms.find(t => t.id === selectedTermId) || defaultActiveTerm,
    [store.terms, selectedTermId, defaultActiveTerm]
  );

  // Current real-world date (Asia/Ho_Chi_Minh YYYY-MM-DD)
  const today = useMemo(() => getTodayStrHoChiMinh(), []);

  // Check strict future & class lifecycle constraints (needed before week/date sync)
  const currentClassBounds = useMemo(
    () => (currentClass ? getClassEffectiveBounds(currentClass, store.terms) : null),
    [currentClass, store.terms]
  );
  const currentClassPhase = useMemo(
    () => (currentClass ? getClassPhase(currentClass, today, store.terms) : 'active'),
    [currentClass, today, store.terms]
  );
  const [superAdminUnlocked, setSuperAdminUnlocked] = useState<boolean>(false);
  useEffect(() => {
    setSuperAdminUnlocked(false);
  }, [currentClass?.id, selectedTermId]);

  const backfillAccess = useMemo(
    () =>
      getEndedClassBackfillAccess({
        cls: currentClass,
        terms: store.terms,
        todayStr: today,
        currentUser,
        superAdminUnlocked,
      }),
    [currentClass, store.terms, today, currentUser, superAdminUnlocked]
  );

  const isUpcomingClass = currentClassPhase === 'upcoming';
  const isEndedClass = backfillAccess.isEndedClass;

  const termWeeks = useMemo(() => {
    const termStart = (activeFilterTerm?.start_date || '2026-08-31').split('T')[0];
    const clsStart = currentClassBounds?.startDate || '';
    const effectiveStart = clsStart && clsStart < termStart ? clsStart : termStart;
    const baseWeeks = activeFilterTerm?.total_weeks || 16;
    const clsEnd = currentClassBounds?.endDate || '';
    let neededWeeks = baseWeeks;
    if (clsEnd && effectiveStart) {
      const startMs = new Date(`${effectiveStart}T12:00:00`).getTime();
      const endMs = new Date(`${clsEnd}T12:00:00`).getTime();
      if (!isNaN(startMs) && !isNaN(endMs) && endMs >= startMs) {
        const spanWeeks = Math.ceil((endMs - startMs) / (7 * 86400000)) + 1;
        neededWeeks = Math.min(30, Math.max(baseWeeks, spanWeeks));
      }
    }
    return buildTermWeeks(effectiveStart, neededWeeks);
  }, [activeFilterTerm, currentClassBounds?.startDate, currentClassBounds?.endDate]);

  const timeSlot = useMemo(
    () =>
      currentClass?.time_slot_id
        ? store.timeSlots.find(
            t => t.id === currentClass.time_slot_id || t.code === currentClass.time_slot_id
          )
        : undefined,
    [store.timeSlots, currentClass?.time_slot_id]
  );

  // Class scheduled days of week (Default: T2, T4)
  const classDays = useMemo(() => {
    if (!currentClass) return ['T2', 'T4'];
    return (currentClass.days_of_week && currentClass.days_of_week.length > 0)
      ? currentClass.days_of_week
      : (timeSlot?.days_of_week || ['T2', 'T4']);
  }, [currentClass, timeSlot]);

  // Selected week (Default: current week or week 8 for active term, week 1 for other terms)
  const [selectedWeekIndex, setSelectedWeekIndex] = useState<number>(() => {
    const idx = termWeeks.findIndex(w => w.isCurrent);
    return idx >= 0 ? idx : 7; // Tuần 8 mặc định
  });

  // Auto-select appropriate week when switching term or switching to an ended/upcoming class
  useEffect(() => {
    if (termWeeks.length === 0) return;

    if (currentClass && currentClassPhase === 'ended') {
      const endDate = currentClassBounds?.endDate || '';
      const startDate = currentClassBounds?.startDate || '';
      const savedDates = [
        ...(store.sessions || [])
          .filter(s => s.class_id === currentClass.id && s.session_date && s.session_date <= today)
          .map(s => String(s.session_date).split('T')[0]),
        ...(store.attendance || [])
          .filter(a => a.class_id === currentClass.id && a.session_date && a.session_date <= today)
          .map(a => String(a.session_date).split('T')[0]),
      ]
        .filter(d => (!startDate || d >= startDate) && (!endDate || d <= endDate))
        .sort();

      const targetDate =
        savedDates.length > 0
          ? savedDates[savedDates.length - 1]
          : endDate || today;

      let targetWeekIdx = termWeeks.findIndex(w => targetDate >= w.startDate && targetDate <= w.endDate);
      if (targetWeekIdx < 0) {
        if (targetDate < termWeeks[0].startDate) targetWeekIdx = 0;
        else targetWeekIdx = termWeeks.length - 1;
      }
      setSelectedWeekIndex(targetWeekIdx);
      return;
    }

    if (currentClass && currentClassPhase === 'upcoming' && currentClassBounds?.startDate) {
      const startDate = currentClassBounds.startDate;
      let targetWeekIdx = termWeeks.findIndex(w => startDate >= w.startDate && startDate <= w.endDate);
      if (targetWeekIdx < 0) {
        targetWeekIdx = startDate < termWeeks[0].startDate ? 0 : termWeeks.length - 1;
      }
      setSelectedWeekIndex(targetWeekIdx);
      return;
    }

    const idx = termWeeks.findIndex(w => w.isCurrent);
    if (idx >= 0) {
      setSelectedWeekIndex(idx);
    } else if (selectedTermId === 'term_fall_2026') {
      setSelectedWeekIndex(Math.min(7, termWeeks.length - 1));
    } else {
      setSelectedWeekIndex(0);
    }
  }, [selectedTermId, currentClass?.id, currentClassPhase, currentClassBounds?.startDate, currentClassBounds?.endDate, termWeeks]);

  const currentWeek = termWeeks[selectedWeekIndex] || termWeeks[0];

  // Calculate actual valid dates for the selected week based on class scheduled days
  const scheduledSessionsForWeek = useMemo(() => {
    const weekStartDateStr = currentWeek?.startDate || '';
    return classDays.map(dayCode => {
      const config = DAY_OFFSET_MAP[dayCode] || { offset: 0, name: dayCode };
      const { displayDate, isoDate } = getDateStringForWeekday(weekStartDateStr, dayCode);
      const isFuture = isoDate > today;
      const isToday = isoDate === today;

      return {
        dayCode,
        dayName: config.name,
        dateStr: isoDate,
        formatted: displayDate,
        isFuture,
        isToday,
      };
    });
  }, [currentWeek, classDays, today]);

  // Selected session date (Must be one of the scheduled sessions)
  const [selectedDate, setSelectedDate] = useState<string>(() => {
    return scheduledSessionsForWeek[0]?.dateStr || '2026-09-02';
  });

  // Resolve standard class start/end time from DB (schedules -> class columns -> time_slots -> schedule string)
  const classTimeSlot = useMemo(() => {
    if (!currentClass) return { startTime: '16:45', endTime: '18:15' };

    const schedulesList = Array.isArray(currentClass.schedules)
      ? currentClass.schedules
      : Array.isArray((currentClass as any).class_schedules)
      ? ((currentClass as any).class_schedules as any[])
      : null;

    if (selectedDate && schedulesList && schedulesList.length > 0) {
      const dayObj = new Date(`${selectedDate}T12:00:00`);
      const jsDay = Number.isNaN(dayObj.getTime()) ? -1 : dayObj.getDay();
      const dayCode = getDateDayCode(selectedDate);
      const daySchedule = schedulesList.find((s: any) => {
        if (s?.day_of_week === undefined || s?.day_of_week === null) return false;
        const raw = String(s.day_of_week).trim();
        if (/^\d+$/.test(raw)) return Number(raw) === jsDay;
        return raw.toUpperCase() === dayCode;
      });
      const schedStart = normalizeTimeToHHMM(daySchedule?.start_time);
      if (schedStart) {
        return {
          startTime: schedStart,
          endTime: normalizeTimeToHHMM(daySchedule?.end_time) || normalizeTimeToHHMM(timeSlot?.end_time) || '',
        };
      }
    }

    const directStart = normalizeTimeToHHMM(currentClass.start_time);
    if (directStart) {
      return {
        startTime: directStart,
        endTime: normalizeTimeToHHMM(currentClass.end_time) || normalizeTimeToHHMM(timeSlot?.end_time) || '',
      };
    }

    const slotStart = normalizeTimeToHHMM(timeSlot?.start_time);
    if (slotStart) {
      return {
        startTime: slotStart,
        endTime: normalizeTimeToHHMM(timeSlot?.end_time) || '',
      };
    }

    const scheduleStr = String(
      currentClass.schedule || currentClass.time_slot || timeSlot?.name || ''
    );
    const rangeMatch = scheduleStr.match(/(\d{1,2}:\d{2})\s*-\s*(\d{1,2}:\d{2})/);
    if (rangeMatch) {
      return {
        startTime: normalizeTimeToHHMM(rangeMatch[1]) || '16:45',
        endTime: normalizeTimeToHHMM(rangeMatch[2]) || '',
      };
    }

    return { startTime: '16:45', endTime: '18:15' };
  }, [currentClass, selectedDate, timeSlot]);

  const classDurationMinutes = useMemo(() => {
    const startNorm = normalizeTimeToHHMM(classTimeSlot.startTime);
    const endNorm = normalizeTimeToHHMM(classTimeSlot.endTime);
    if (startNorm && endNorm) {
      const [sh, sm] = startNorm.split(':').map(Number);
      const [eh, em] = endNorm.split(':').map(Number);
      const diff = eh * 60 + em - (sh * 60 + sm);
      if (diff > 0) return diff;
    }
    if (timeSlot?.duration_minutes && Number(timeSlot.duration_minutes) > 0) {
      return Number(timeSlot.duration_minutes);
    }
    return 90;
  }, [classTimeSlot.startTime, classTimeSlot.endTime, timeSlot?.duration_minutes]);

  // Keep selectedDate in sync when week or class changes (respecting ended class bounds & saved sessions)
  useEffect(() => {
    if (scheduledSessionsForWeek.length === 0) return;

    const inBounds = (dateStr: string) => {
      if (currentClassBounds?.startDate && dateStr < currentClassBounds.startDate) return false;
      if (currentClassBounds?.endDate && dateStr > currentClassBounds.endDate) return false;
      return true;
    };

    const currentSelectedObj = scheduledSessionsForWeek.find(s => s.dateStr === selectedDate);
    const shouldRechoose =
      !currentSelectedObj ||
      (isEndedClass && !inBounds(currentSelectedObj.dateStr));

    if (!shouldRechoose) return;

    if (isEndedClass && currentClass) {
      const savedInWeek = scheduledSessionsForWeek.filter(s =>
        inBounds(s.dateStr) &&
        (store.sessions.some(ses => ses.class_id === currentClass.id && ses.session_date === s.dateStr) ||
          store.attendance.some(att => att.class_id === currentClass.id && att.session_date === s.dateStr))
      );
      if (savedInWeek.length > 0) {
        setSelectedDate(savedInWeek[savedInWeek.length - 1].dateStr);
        return;
      }
      const inBoundsSessions = scheduledSessionsForWeek.filter(s => inBounds(s.dateStr) && !s.isFuture);
      if (inBoundsSessions.length > 0) {
        setSelectedDate(inBoundsSessions[inBoundsSessions.length - 1].dateStr);
        return;
      }
    }

    const todaySession = scheduledSessionsForWeek.find(s => s.isToday && inBounds(s.dateStr));
    if (todaySession) {
      setSelectedDate(todaySession.dateStr);
      return;
    }
    const pastSessions = scheduledSessionsForWeek.filter(s => !s.isFuture && inBounds(s.dateStr));
    if (pastSessions.length > 0) {
      setSelectedDate(pastSessions[pastSessions.length - 1].dateStr);
    } else {
      const anyPast = scheduledSessionsForWeek.filter(s => !s.isFuture);
      if (anyPast.length > 0) {
        setSelectedDate(anyPast[anyPast.length - 1].dateStr);
      } else {
        setSelectedDate(scheduledSessionsForWeek[0].dateStr);
      }
    }
  }, [scheduledSessionsForWeek, selectedDate, isEndedClass, currentClass?.id, currentClassBounds?.startDate, currentClassBounds?.endDate]);

  const isFutureDate = selectedDate > today;
  const isOutsideClassBoundsForEnded =
    isEndedClass &&
    Boolean(
      currentClassBounds &&
        ((currentClassBounds.startDate && selectedDate < currentClassBounds.startDate) ||
          (currentClassBounds.endDate && selectedDate > currentClassBounds.endDate))
    );
  const isAttendanceLocked =
    isFutureDate || isUpcomingClass || isOutsideClassBoundsForEnded || !backfillAccess.canEdit;

  const [selectedTeacherId, setSelectedTeacherId] = useState<string>(
    currentClass?.primary_teacher_id || ''
  );
  const [viewMode, setViewMode] = useState<ViewMode>('table');
  const [isSubstitute, setIsSubstitute] = useState<boolean>(false);

  // Teacher Attendance & Work Session Tracking State
  const [teacherMode, setTeacherMode] = useState<'present' | 'late' | 'substitute' | 'absent'>('present');
  const [teacherPeriodsCount, setTeacherPeriodsCount] = useState<number>(2);
  const [teacherCheckInTime, setTeacherCheckInTime] = useState<string>(() => classTimeSlot.startTime || '16:45');
  const [teacherLateMinutes, setTeacherLateMinutes] = useState<number>(10);
  const [teacherSessionNote, setTeacherSessionNote] = useState<string>('');

  // Modal proof attachment state (Upload & Compression)
  const [proofModalStudent, setProofModalStudent] = useState<Student | null>(null);
  const [proofUrlInput, setProofUrlInput] = useState<string>('');
  const [proofBase64Input, setProofBase64Input] = useState<string>('');
  const [proofFileNameInput, setProofFileNameInput] = useState<string>('');
  const [proofNoteInput, setProofNoteInput] = useState<string>('');
  const [proofUploadActive, setProofUploadActive] = useState<boolean>(false);
  const [proofError, setProofError] = useState<string | null>(null);
  const [compressionStats, setCompressionStats] = useState<{
    originalSize: string;
    compressedSize: string;
    ratio: number | string;
  } | null>(null);
  const [isDraggingFile, setIsDraggingFile] = useState<boolean>(false);

  // Modal proof preview state (In-App Lightbox View - Zero Google Drive auth needed)
  const [previewProofModal, setPreviewProofModal] = useState<{
    student: Student;
    record: StudentAttendanceLocal;
  } | null>(null);

  // Cờ "chưa lưu" (isDirty) & các Modal xác nhận trong ứng dụng
  const [isDirty, setIsDirty] = useState<boolean>(false);
  const [pendingNavAction, setPendingNavAction] = useState<(() => void) | null>(null);
  const [removeProofStudentId, setRemoveProofStudentId] = useState<string | null>(null);
  const [saveConfirmModalOpen, setSaveConfirmModalOpen] = useState<boolean>(false);
  const [editReasonInput, setEditReasonInput] = useState<string>('');
  const [allowRedeemedCreditOverride, setAllowRedeemedCreditOverride] = useState<boolean>(false);
  const [reopenPayrollModalOpen, setReopenPayrollModalOpen] = useState<boolean>(false);
  const [reopenPayrollReason, setReopenPayrollReason] = useState<string>('');

  const existingSessionTeacherAttsForLock = useMemo(
    () =>
      currentClass
        ? (store.teacherAttendance || []).filter(
            ta => ta.class_id === currentClass.id && ta.session_date === selectedDate
          )
        : [],
    [currentClass, selectedDate, store.teacherAttendance]
  );

  const existingPrimaryAttForLock = useMemo(
    () =>
      existingSessionTeacherAttsForLock.find(
        ta => ta.assigned_teacher_id === currentClass?.primary_teacher_id
      ) || existingSessionTeacherAttsForLock[0],
    [existingSessionTeacherAttsForLock, currentClass?.primary_teacher_id]
  );

  const existingPrimaryTeacherIdForLock =
    existingPrimaryAttForLock?.actual_teacher_id ||
    selectedTeacherId ||
    currentClass?.primary_teacher_id ||
    '';

  const primaryTeacherSettled = useMemo(
    () =>
      Boolean(
        currentClass &&
          existingPrimaryTeacherIdForLock &&
          isSessionSettledForTeacher(
            existingPrimaryTeacherIdForLock,
            selectedDate,
            selectedTermId || currentClass.term_id,
            currentClass.id,
            store
          )
      ),
    [currentClass, existingPrimaryTeacherIdForLock, selectedDate, selectedTermId, store]
  );

  const isTeacherInputsLocked = isAttendanceLocked || primaryTeacherSettled;

  // Cảnh báo khi đóng tab nếu đang có thay đổi chưa lưu (beforeunload)
  useEffect(() => {
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      if (!isDirty) return;
      e.preventDefault();
      e.returnValue = 'Bạn có thay đổi điểm danh chưa lưu. Bạn có chắc muốn rời khỏi trang?';
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [isDirty]);

  const requestChangeWithDirtyCheck = (action: () => void) => {
    if (isDirty) {
      setPendingNavAction(() => action);
    } else {
      action();
    }
  };

  const [showOffScheduleStudents, setShowOffScheduleStudents] = useState<boolean>(false);

  const selectedDayCode = useMemo(() => getDateDayCode(selectedDate), [selectedDate]);
  const selectedDayLabel = useMemo(() => getDayLabel(selectedDayCode), [selectedDayCode]);

  // Saved attendance records on selectedDate for currentClass
  const savedAttStudentIdsOnDate = useMemo(() => {
    if (!currentClass) return new Set<string>();
    return new Set(
      (store.attendance || [])
        .filter(a => a.class_id === currentClass.id && a.session_date === selectedDate)
        .map(a => String(a.student_id))
    );
  }, [currentClass, selectedDate, store.attendance]);

  // Deduplicated enrollments for this class (bao gồm cả canceled/cancelled để áp dụng lọc theo giai đoạn)
  const allClassEnrollments = useMemo(() => {
    if (!currentClass) return [] as Enrollment[];
    const PRIORITY: Record<string, number> = {
      active: 6,
      trial: 5,
      completed: 4,
      transferred: 3,
      dropped: 2,
      trial_dropped: 1,
      canceled: 0,
      cancelled: 0,
    };
    const byStudent = new Map<string, Enrollment>();
    for (const enr of store.enrollments || []) {
      if (enr.class_id !== currentClass.id) continue;
      const st = String(enr.status || 'active');
      const key = String(enr.student_id);
      const existing = byStudent.get(key);
      if (!existing || (PRIORITY[st] ?? 0) >= (PRIORITY[String(existing.status || 'active')] ?? 0)) {
        byStudent.set(key, enr);
      }
    }
    return Array.from(byStudent.values());
  }, [currentClass, store.enrollments]);

  // Split enrollments into:
  // 1) Scheduled for selectedDate (or already has saved attendance record on selectedDate)
  // 2) Excluded with exact reason ('weekday_mismatch' | 'not_started' | 'dropped' | 'ended' | 'out_of_class_bounds')
  // If class is upcoming, keep full roster visible in view-only mode
  const sessionEligibilityEvaluations = useMemo(() => {
    return allClassEnrollments.map(enr => {
      const hasSaved = savedAttStudentIdsOnDate.has(String(enr.student_id));
      if (isUpcomingClass) {
        return {
          enrollment: enr,
          eligible: true,
          reason: undefined,
          startDate: getEnrollmentStartDate(enr, currentClass || undefined),
        };
      }
      const res = evaluateStudentSessionEligibility(
        enr,
        selectedDate,
        classDays,
        currentClass || undefined,
        store.terms,
        hasSaved
      );
      return {
        enrollment: enr,
        eligible: res.eligible,
        reason: res.reason,
        startDate: res.startDate || getEnrollmentStartDate(enr, currentClass || undefined),
      };
    });
  }, [allClassEnrollments, savedAttStudentIdsOnDate, isUpcomingClass, selectedDate, classDays, currentClass, store.terms]);

  const classEnrollments = sessionEligibilityEvaluations
    .filter(item => item.eligible)
    .map(item => item.enrollment);

  const offScheduleStudents = sessionEligibilityEvaluations
    .filter(item => !item.eligible)
    .map(item => {
      const student = store.students.find(s => s.id === item.enrollment.student_id);
      return student
        ? {
            student,
            enrollment: item.enrollment,
            reason: item.reason,
            startDate: item.startDate,
          }
        : null;
    })
    .filter(Boolean) as {
    student: Student;
    enrollment: Enrollment;
    reason?: string;
    startDate?: string;
  }[];

  const weekdayMismatchStudentsCount = offScheduleStudents.filter(
    item => item.reason === 'weekday_mismatch'
  ).length;
  const notStartedStudentsCount = offScheduleStudents.filter(
    item => item.reason === 'not_started'
  ).length;
  const droppedExcludedStudentsCount = offScheduleStudents.filter(
    item => item.reason === 'dropped' || item.reason === 'ended'
  ).length;

  const enrolledStudents = classEnrollments
    .map(e => store.students.find(s => s.id === e.student_id))
    .filter(Boolean) as Student[];

  // Existing session for this date
  const currentSession = currentClass
    ? store.sessions.find(
        s => s.class_id === currentClass.id && s.session_date === selectedDate
      )
    : undefined;

  // Existing attendance map for this date
  const existingAttendance = currentClass
    ? store.attendance.filter(
        a => a.class_id === currentClass.id && a.session_date === selectedDate
      )
    : [];

  const initialStatusMap: Record<string, StudentAttendanceLocal> = {};
  enrolledStudents.forEach(s => {
    const existing = existingAttendance.find(a => a.student_id === s.id);
    if (existing) {
      initialStatusMap[s.id] = {
        status: existing.status,
        note: existing.note || '',
        proof_url: existing.proof_url || '',
        proof_file_name: existing.proof_file_name || '',
        proof_base64: existing.proof_base64 || '',
        uploaded_at: existing.uploaded_at,
        uploaded_by: existing.uploaded_by,
      };
    } else {
      initialStatusMap[s.id] = { status: 'present', note: '' };
    }
  });

  const [attendanceState, setAttendanceState] = useState<Record<string, StudentAttendanceLocal>>(initialStatusMap);

  // Danh sách Giáo viên phụ / Trợ giảng (1 - 3 GV phụ) của lớp hiện tại
  const classSecondaryTeacherIds = useMemo(() => {
    if (!currentClass) return [] as string[];
    const td = currentClass.term_distribution;
    const rawIds = [
      currentClass.secondary_teacher_1 || td?.secondary_teacher_1,
      currentClass.secondary_teacher_2 || td?.secondary_teacher_2,
      currentClass.secondary_teacher_3 || td?.secondary_teacher_3,
    ].filter((id): id is string => Boolean(id && id !== currentClass.primary_teacher_id));
    return Array.from(new Set(rawIds));
  }, [currentClass]);

  const [secondaryTeacherStates, setSecondaryTeacherStates] = useState<
    Record<
      string,
      {
        mode: 'present' | 'late' | 'substitute' | 'absent';
        actualTeacherId: string;
        periodsCount: number;
        note: string;
      }
    >
  >({});

  // Trạng thái Nhân sự trực ca theo toàn bộ ngày học của Cơ sở (Bảo mẫu, Quản sinh, Y tế)
  const selectedSessionDate = selectedDate;
  const currentCampusId = useMemo(() => {
    const raw = currentClass?.campus_id || selectedCampusId || 'camp_pmh';
    return raw === 'pmh' ? 'camp_pmh' : raw === 'pl' ? 'camp_pl' : raw;
  }, [currentClass?.campus_id, selectedCampusId]);

  const [dailyDuty, setDailyDuty] = useState<DailyDutyData>({
    nannies: [],
    supervisors: [],
    medical_staff: [],
    general_notes: '',
  });
  const [isSavingDutyStaff, setIsSavingDutyStaff] = useState<boolean>(false);

  // Tự động nạp dữ liệu ca trực theo Ngày (selectedSessionDate) và Cơ sở (currentCampusId)
  useEffect(() => {
    const fetchDailyDuty = async () => {
      if (!selectedSessionDate || !currentCampusId) return;

      if (!supabase) {
        setDailyDuty({
          nannies: [{ id: crypto.randomUUID(), name: '', status: 'present' }],
          supervisors: [{ id: crypto.randomUUID(), name: '', status: 'present' }],
          medical_staff: [{ id: crypto.randomUUID(), name: '', status: 'present' }],
          general_notes: '',
        });
        return;
      }

      const { data, error } = await supabase
        .from('campus_daily_duty_staff')
        .select('*')
        .eq('campus_id', currentCampusId)
        .eq('duty_date', selectedSessionDate)
        .maybeSingle();

      if (data && !error) {
        setDailyDuty({
          nannies: Array.isArray(data.nannies) ? data.nannies : [],
          supervisors: Array.isArray(data.supervisors) ? data.supervisors : [],
          medical_staff: Array.isArray(data.medical_staff) ? data.medical_staff : [],
          general_notes: data.general_notes || '',
        });
      } else {
        // Nếu ngày đó chưa có dữ liệu, khởi tạo dòng trống mặc định để nhập
        setDailyDuty({
          nannies: [{ id: crypto.randomUUID(), name: '', status: 'present' }],
          supervisors: [{ id: crypto.randomUUID(), name: '', status: 'present' }],
          medical_staff: [{ id: crypto.randomUUID(), name: '', status: 'present' }],
          general_notes: '',
        });
      }
    };
    fetchDailyDuty();
  }, [selectedSessionDate, currentCampusId]); // CHÚ Ý: Không phụ thuộc vào selectedClassId!

  const handleSaveDutyStaff = async (silent = false) => {
    if (!selectedSessionDate || !currentCampusId || !supabase) return;

    setIsSavingDutyStaff(true);
    try {
      const payload = {
        id: `duty_${currentCampusId}_${selectedSessionDate}`,
        campus_id: currentCampusId,
        duty_date: selectedSessionDate,
        nannies: dailyDuty.nannies.filter(p => p.name.trim() !== ''),
        supervisors: dailyDuty.supervisors.filter(p => p.name.trim() !== ''),
        medical_staff: dailyDuty.medical_staff.filter(p => p.name.trim() !== ''),
        general_notes: dailyDuty.general_notes || '',
        updated_at: new Date().toISOString(),
      };

      const { error } = await supabase
        .from('campus_daily_duty_staff')
        .upsert(payload, { onConflict: 'campus_id,duty_date' });

      if (error) {
        console.error('Lỗi lưu ca trực:', error);
        if (!silent) {
          showToast('Không thể lưu danh sách trực ngày: ' + error.message, 'error', {
            title: 'Lỗi lưu ca trực ngày',
          });
        }
        return;
      }

      if (!silent) {
        showToast(
          `Đã lưu danh sách Bảo mẫu, Quản sinh & Y tế trực ngày ${formatDateVN(selectedSessionDate)} cho toàn cơ sở!`,
          'success',
          { title: 'Đã lưu ca trực ngày' }
        );
      }
    } finally {
      setIsSavingDutyStaff(false);
    }
  };

  const handleAddDutyPerson = (group: 'nannies' | 'supervisors' | 'medical_staff') => {
    setDailyDuty(prev => ({
      ...prev,
      [group]: [
        ...prev[group],
        { id: crypto.randomUUID(), name: '', status: 'present', notes: '' },
      ],
    }));
  };

  const handleUpdateDutyPerson = (
    group: 'nannies' | 'supervisors' | 'medical_staff',
    personId: string,
    patch: Partial<DutyPerson>
  ) => {
    setDailyDuty(prev => ({
      ...prev,
      [group]: prev[group].map(item => (item.id === personId ? { ...item, ...patch } : item)),
    }));
  };

  const handleRemoveDutyPerson = (
    group: 'nannies' | 'supervisors' | 'medical_staff',
    personId: string
  ) => {
    setDailyDuty(prev => {
      const filtered = prev[group].filter(item => item.id !== personId);
      return {
        ...prev,
        [group]:
          filtered.length > 0
            ? filtered
            : [{ id: crypto.randomUUID(), name: '', status: 'present', notes: '' }],
      };
    });
  };

  const formatCheckinVietnamHhMm = (iso?: string | null): string => {
    if (!iso) return '';
    return formatTimeVN(iso);
  };

  const matchedPrimaryCheckin = useMemo(() => {
    if (!currentClass || !selectedDate) return null;
    const targetTeacherId = selectedTeacherId || currentClass.primary_teacher_id;
    return (
      (store.teacherCheckins || []).find(
        c =>
          c.class_id === currentClass.id &&
          c.session_date === selectedDate &&
          c.teacher_id === targetTeacherId
      ) ||
      (store.teacherCheckins || []).find(
        c =>
          c.class_id === currentClass.id &&
          c.session_date === selectedDate &&
          c.teacher_id === currentClass.primary_teacher_id
      ) ||
      null
    );
  }, [currentClass, selectedDate, selectedTeacherId, store.teacherCheckins]);

  const isCheckinLockedForUser = Boolean(matchedPrimaryCheckin) && currentUser?.role !== 'super_admin';

  // Update teacher selection and load existing TeacherAttendanceRecord when class or selectedDate changes
  useEffect(() => {
    if (!currentClass) return;
    const sessionTeacherRecords = (store.teacherAttendance || []).filter(
      ta => ta.class_id === currentClass.id && ta.session_date === selectedDate
    );
    const existingTeacherAtt =
      sessionTeacherRecords.find(ta => ta.assigned_teacher_id === currentClass.primary_teacher_id) ||
      sessionTeacherRecords[0];
    const assignedTeacher = store.teachers.find(t => t.id === currentClass.primary_teacher_id);
    const defaultPeriods = assignedTeacher?.periods_per_session || 2;
    const defaultStartTime = classTimeSlot.startTime || '16:45';

    const checkinRecord = (store.teacherCheckins || []).find(
      c =>
        c.class_id === currentClass.id &&
        c.session_date === selectedDate &&
        c.teacher_id === (existingTeacherAtt?.actual_teacher_id || currentClass.primary_teacher_id)
    );

    if (checkinRecord) {
      const vnCheckinTime = normalizeTimeToHHMM(formatCheckinVietnamHhMm(checkinRecord.checked_in_at)) || defaultStartTime;
      const lateMins = Number(checkinRecord.late_minutes || 0);
      setSelectedTeacherId(checkinRecord.teacher_id);
      setIsSubstitute(checkinRecord.teacher_id !== currentClass.primary_teacher_id);
      setTeacherPeriodsCount(existingTeacherAtt?.periods_count || defaultPeriods);
      setTeacherCheckInTime(vnCheckinTime);
      setTeacherLateMinutes(lateMins);
      setTeacherSessionNote(existingTeacherAtt?.notes || checkinRecord.note || '');
      if (checkinRecord.teacher_id !== currentClass.primary_teacher_id) {
        setTeacherMode('substitute');
      } else if (checkinRecord.status === 'late' || lateMins > 0) {
        setTeacherMode('late');
      } else {
        setTeacherMode('present');
      }
    } else if (existingTeacherAtt) {
      const hasPrimaryAssigned = Boolean(currentClass.primary_teacher_id);
      const loadedTeacherId = existingTeacherAtt.actual_teacher_id || currentClass.primary_teacher_id || '';
      const isActualSub =
        Boolean(existingTeacherAtt.is_substitute) &&
        (!hasPrimaryAssigned || loadedTeacherId !== currentClass.primary_teacher_id);
      setSelectedTeacherId(loadedTeacherId);
      setIsSubstitute(isActualSub);
      setTeacherPeriodsCount(existingTeacherAtt.periods_count || defaultPeriods);
      const savedAttCheckinTime = normalizeTimeToHHMM(existingTeacherAtt.check_in_time);
      setTeacherCheckInTime(savedAttCheckinTime || defaultStartTime);
      setTeacherLateMinutes(existingTeacherAtt.late_minutes || 10);
      setTeacherSessionNote(existingTeacherAtt.notes || '');
      if (existingTeacherAtt.status === 'absent_excused' || existingTeacherAtt.status === 'absent_unexcused') {
        setTeacherMode('absent');
      } else if (isActualSub) {
        setTeacherMode('substitute');
      } else if (existingTeacherAtt.status === 'late') {
        setTeacherMode('late');
      } else {
        setTeacherMode('present');
      }
    } else if (currentSession) {
      const hasPrimaryAssigned = Boolean(currentClass.primary_teacher_id);
      const loadedTeacherId = currentSession.actual_teacher_id || currentClass.primary_teacher_id || '';
      setSelectedTeacherId(loadedTeacherId);
      const isSub = Boolean(
        currentSession.is_substitute &&
          (!hasPrimaryAssigned || (loadedTeacherId && loadedTeacherId !== currentClass.primary_teacher_id))
      );
      setIsSubstitute(isSub);
      setTeacherMode(isSub ? 'substitute' : 'present');
      setTeacherPeriodsCount(defaultPeriods);
      setTeacherCheckInTime(defaultStartTime);
      setTeacherLateMinutes(10);
      setTeacherSessionNote('');
    } else {
      setSelectedTeacherId(currentClass.primary_teacher_id || '');
      setIsSubstitute(false);
      setTeacherMode('present');
      setTeacherPeriodsCount(defaultPeriods);
      setTeacherCheckInTime(defaultStartTime);
      setTeacherLateMinutes(10);
      setTeacherSessionNote('');
    }

    // Load secondary teacher attendance states
    const nextSecStates: Record<
      string,
      {
        mode: 'present' | 'late' | 'substitute' | 'absent';
        actualTeacherId: string;
        periodsCount: number;
        note: string;
      }
    > = {};
    classSecondaryTeacherIds.forEach(secId => {
      const secTeacherObj = store.teachers.find(t => t.id === secId);
      const secDefaultPeriods = secTeacherObj?.periods_per_session || 2;
      const existingSecAtt = sessionTeacherRecords.find(ta => ta.assigned_teacher_id === secId);
      if (existingSecAtt) {
        const mode: 'present' | 'late' | 'substitute' | 'absent' =
          existingSecAtt.status === 'absent_excused' || existingSecAtt.status === 'absent_unexcused'
            ? 'absent'
            : existingSecAtt.is_substitute
            ? 'substitute'
            : existingSecAtt.status === 'late'
            ? 'late'
            : 'present';
        nextSecStates[secId] = {
          mode,
          actualTeacherId: existingSecAtt.actual_teacher_id || secId,
          periodsCount: existingSecAtt.periods_count || secDefaultPeriods,
          note: existingSecAtt.notes || '',
        };
      } else {
        nextSecStates[secId] = {
          mode: 'present',
          actualTeacherId: secId,
          periodsCount: secDefaultPeriods,
          note: '',
        };
      }
    });
    setSecondaryTeacherStates(nextSecStates);
  }, [currentClass?.id, selectedDate, classTimeSlot.startTime, store.teacherAttendance, store.teacherCheckins, classSecondaryTeacherIds]);

  // Live Teacher Rate & Payout Calculation for Current Session based on teacher_contracts at session_date
  const assignedTeacherObj = currentClass
    ? store.teachers.find(t => t.id === currentClass.primary_teacher_id)
    : undefined;
  const actualTeacherObj = store.teachers.find(t => t.id === selectedTeacherId) || assignedTeacherObj;
  const isWeekendSlot = timeSlot?.slot_type === 'weekend' || selectedDayCode === 'T7' || selectedDayCode === 'CN';
  const liveSessionContractCalc = useMemo(
    () =>
      calculateTeacherSessionPayAtDate({
        teacher: actualTeacherObj,
        cls: currentClass,
        sessionDate: selectedDate,
        periodsCount: teacherMode === 'absent' ? 0 : teacherPeriodsCount,
        isWeekendOverride: isWeekendSlot,
        store,
      }),
    [actualTeacherObj, currentClass, selectedDate, teacherMode, teacherPeriodsCount, isWeekendSlot, store]
  );
  const liveTeacherPeriodRate = liveSessionContractCalc.ratePerPeriod;
  const liveTeacherSessionRate = liveSessionContractCalc.sessionRate;
  const liveTeacherEffectivePeriods = teacherMode === 'absent' ? 0 : teacherPeriodsCount;
  const liveTeacherTotalPayout = teacherMode === 'absent' ? 0 : liveSessionContractCalc.earnedAmount;

  // Live calculations for secondary teachers (GV phụ / Trợ giảng 1, 2, 3)
  const secondaryTeachersLiveList = useMemo(() => {
    return classSecondaryTeacherIds.map((secId, index) => {
      const assignedSecObj = store.teachers.find(t => t.id === secId);
      const secState = secondaryTeacherStates[secId] || {
        mode: 'present' as const,
        actualTeacherId: secId,
        periodsCount: assignedSecObj?.periods_per_session || 2,
        note: '',
      };
      const actualSecObj = store.teachers.find(t => t.id === secState.actualTeacherId) || assignedSecObj;
      const calc = calculateTeacherSessionPayAtDate({
        teacher: actualSecObj,
        cls: currentClass,
        sessionDate: selectedDate,
        periodsCount: secState.mode === 'absent' ? 0 : secState.periodsCount,
        isWeekendOverride: isWeekendSlot,
        store,
      });
      const payout = secState.mode === 'absent' ? 0 : calc.earnedAmount;
      return {
        index: index + 1,
        assignedTeacherId: secId,
        assignedTeacherObj: assignedSecObj,
        actualTeacherObj: actualSecObj,
        state: secState,
        ratePerPeriod: calc.ratePerPeriod,
        sessionRate: calc.sessionRate,
        payout,
      };
    });
  }, [classSecondaryTeacherIds, secondaryTeacherStates, store, currentClass, selectedDate, isWeekendSlot]);


  // Danh sách học sinh trong lớp có lưu ý y tế / dị ứng cần nhân viên y tế theo dõi
  const studentsWithMedicalNotes = useMemo(() => {
    return enrolledStudents.filter(s => Boolean(s.medical_notes && s.medical_notes.trim()));
  }, [enrolledStudents]);

  // Update attendance state when selectedDate or store.attendance changes (Guaranteed Persistence)
  useEffect(() => {
    if (!currentClass) return;
    const newMap: Record<string, StudentAttendanceLocal> = {};
    enrolledStudents.forEach(s => {
      const existing = store.attendance.find(
        a => a.class_id === currentClass.id && a.session_date === selectedDate && a.student_id === s.id
      );
      if (existing) {
        newMap[s.id] = {
          status: existing.status,
          note: existing.note || '',
          proof_url: existing.proof_url || '',
          proof_file_name: existing.proof_file_name || '',
          proof_base64: existing.proof_base64 || '',
          uploaded_at: existing.uploaded_at,
          uploaded_by: existing.uploaded_by,
        };
      } else {
        newMap[s.id] = { status: 'present', note: '' };
      }
    });
    setAttendanceState(newMap);
    setIsDirty(false);
  }, [selectedDate, currentClass?.id, store.attendance, store.enrollments, store.students, enrolledStudents.length]);

  // Royal Snacks live calculation for this session (0 only if class has not started yet)
  const royalStudents = isUpcomingClass ? [] : enrolledStudents.filter(s => s.is_royal_student);
  const totalRoyalCount = isUpcomingClass ? 0 : royalStudents.length;

  let liveConsumed = 0;
  let liveReturned = 0;

  if (!isUpcomingClass) {
    royalStudents.forEach(s => {
      const st = attendanceState[s.id]?.status || 'present';
      if (st === 'present' || st === 'absent_unexcused') {
        liveConsumed += 1;
      } else if (st === 'absent_excused') {
        liveReturned += 1;
      }
    });
  }

  // Handle Status Change: 1-click status change (Proof is OPTIONAL)
  const handleSetStatus = (student: Student, targetStatus: 'present' | 'absent_excused' | 'absent_unexcused') => {
    if (isAttendanceLocked) return;

    setIsDirty(true);
    setAttendanceState(prev => {
      const existing = prev[student.id];
      return {
        ...prev,
        [student.id]: {
          ...existing,
          status: targetStatus,
          note: existing?.note || (targetStatus === 'absent_excused' ? 'Phụ huynh xin phép' : ''),
        },
      };
    });
  };

  // Explicitly open the Proof Modal to upload/edit proof file or detailed note (Optional)
  const handleOpenProofModal = (student: Student) => {
    if (isAttendanceLocked) return;
    const existing = attendanceState[student.id];
    setProofModalStudent(student);
    setProofUrlInput(existing?.proof_url || '');
    setProofBase64Input(existing?.proof_base64 || '');
    setProofFileNameInput(existing?.proof_file_name || '');
    setProofNoteInput(existing?.note || 'Phụ huynh xin phép qua Zalo / SĐT');
    setProofError(null);
    setProofUploadActive(false);
    setCompressionStats(null);
  };

  const setNote = (studentId: string, note: string) => {
    if (isAttendanceLocked) return;
    setIsDirty(true);
    setAttendanceState(prev => ({
      ...prev,
      [studentId]: {
        ...prev[studentId],
        note,
      },
    }));
  };

  // Process selected file with client-side compression and Upload to Server (/api/upload)
  const processSelectedFile = async (file: File) => {
    if (!file) return;
    setProofUploadActive(true);
    setProofError(null);

    try {
      // 1. Client-side compression & base64 conversion (< 500KB)
      const result = await compressAndConvertToBase64(file);
      setProofBase64Input(result.base64);
      setProofFileNameInput(result.fileName);
      setCompressionStats({
        originalSize: formatFileSize(result.originalSizeBytes),
        compressedSize: formatFileSize(result.compressedSizeBytes),
        ratio: result.compressionRatio,
      });

      // 2. Upload file lên bucket riêng tư 'attendance-proofs' qua endpoint server /api/upload
      const serverRes = await uploadFileToServer(result.base64, result.fileName, 'proofs');
      if (serverRes.success && (serverRes.path || serverRes.url)) {
        setProofUrlInput(serverRes.path || serverRes.url || '');
        if (serverRes.fileName) setProofFileNameInput(serverRes.fileName);
      } else {
        setProofUrlInput(result.base64);
      }
    } catch (err: any) {
      setProofError(err?.message || 'Lỗi khi xử lý và lưu tệp lên server!');
    } finally {
      setProofUploadActive(false);
    }
  };

  const [resolvedPreviewUrl, setResolvedPreviewUrl] = useState<string>('');
  useEffect(() => {
    let active = true;
    const rawUrl = previewProofModal?.record?.proof_url || '';
    const rawBase64 = previewProofModal?.record?.proof_base64 || '';
    if (!previewProofModal) {
      setResolvedPreviewUrl('');
      return;
    }
    if (isPrivateStoragePath(rawUrl)) {
      resolveSignedFileUrl(rawUrl).then(signed => {
        if (active) setResolvedPreviewUrl(signed || rawBase64);
      });
    } else {
      setResolvedPreviewUrl(rawBase64 || rawUrl);
    }
    return () => {
      active = false;
    };
  }, [previewProofModal]);

  const handleSimulateUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      processSelectedFile(file);
    }
  };

  // Remove proof from student while keeping excused absence status (using in-app modal instead of window.confirm)
  const handleRemoveProof = (studentId: string) => {
    if (isAttendanceLocked) return;
    setRemoveProofStudentId(studentId);
  };

  const confirmRemoveProofNow = () => {
    if (isAttendanceLocked || !removeProofStudentId) return;
    setIsDirty(true);
    setAttendanceState(prev => ({
      ...prev,
      [removeProofStudentId]: {
        ...prev[removeProofStudentId],
        proof_url: undefined,
        proof_file_name: undefined,
        proof_base64: undefined,
        uploaded_at: undefined,
        uploaded_by: undefined,
      },
    }));
    setRemoveProofStudentId(null);
  };

  // Confirm Excused Absence Proof Modal (Proof file is OPTIONAL)
  const handleConfirmProof = () => {
    if (!proofModalStudent) return;

    setIsDirty(true);
    setAttendanceState(prev => ({
      ...prev,
      [proofModalStudent.id]: {
        ...prev[proofModalStudent.id],
        status: 'absent_excused',
        note: proofNoteInput.trim() || 'Nghỉ có phép',
        proof_url: proofUrlInput.trim() || proofBase64Input.trim() || undefined,
        proof_file_name: proofFileNameInput.trim() || undefined,
        proof_base64: proofBase64Input.trim() || undefined,
        uploaded_at: (proofUrlInput || proofBase64Input) ? new Date().toISOString() : undefined,
        uploaded_by: (proofUrlInput || proofBase64Input) ? (currentUser?.full_name || 'Giáo viên') : undefined,
      },
    }));

    setProofModalStudent(null);
    setProofError(null);
    setProofBase64Input('');
    setProofUrlInput('');
    setProofFileNameInput('');
    setCompressionStats(null);
  };

  // Tính toán tóm tắt tác động trước khi lưu (Impact Summary)
  const saveImpactSummary = useMemo(() => {
    let presentCount = 0;
    let excusedCount = 0;
    let unexcusedCount = 0;
    let enrollmentsChangedCount = 0;
    let affectedInvoicesCount = 0;
    const promotedStudentNames: string[] = [];

    if (currentClass) {
      enrolledStudents.forEach(s => {
        const st = attendanceState[s.id]?.status || 'present';
        if (st === 'present') presentCount += 1;
        else if (st === 'absent_excused') excusedCount += 1;
        else unexcusedCount += 1;

        const enr = store.enrollments.find(e => e.student_id === s.id && e.class_id === currentClass.id);
        if (enr && enr.status === 'trial' && st === 'present') {
          const priorPresentRecords = store.attendance.filter(
            a => a.student_id === s.id && a.class_id === currentClass.id && a.session_date !== selectedDate && a.status === 'present'
          );
          const hasCompletedFirstTrialSession =
            priorPresentRecords.length >= 1 ||
            Boolean(enr.trial_attended && enr.trial_session_date && enr.trial_session_date !== selectedDate);

          enrollmentsChangedCount += 1;
          if (hasCompletedFirstTrialSession) {
            promotedStudentNames.push(s.name);
            const hasPendingInv = store.invoices.some(
              inv => inv.student_id === s.id && inv.class_id === currentClass.id && inv.is_trial_pending
            );
            if (hasPendingInv) affectedInvoicesCount += 1;
          }
        }
      });
    }

    const existingTeacherAtt = currentClass
      ? (store.teacherAttendance || []).find(
          ta => ta.class_id === currentClass.id && ta.session_date === selectedDate
        )
      : undefined;

    const hasExistingSession = Boolean(currentSession || existingAttendance.length > 0 || existingTeacherAtt);
    const savedBy =
      existingAttendance.find(a => a.uploaded_by)?.uploaded_by ||
      existingTeacherAtt?.verified_by ||
      'Cán bộ Học vụ / Giáo viên';
    const rawSavedAt = existingAttendance.find(a => a.uploaded_at)?.uploaded_at;
    const savedAtFormatted = rawSavedAt
      ? formatDateTimeVN(rawSavedAt)
      : formatDateVN(selectedDate);

    return {
      presentCount,
      excusedCount,
      unexcusedCount,
      enrollmentsChangedCount,
      affectedInvoicesCount,
      promotedStudentNames,
      hasExistingSession,
      savedBy,
      savedAtFormatted,
    };
  }, [
    currentClass,
    enrolledStudents,
    attendanceState,
    store.enrollments,
    store.attendance,
    store.invoices,
    store.teacherAttendance,
    selectedDate,
    currentSession,
    existingAttendance,
  ]);

  // Build proposed student & primary teacher records for live preview and saving
  const proposedSessionRecords = useMemo(() => {
    if (!currentClass) {
      return {
        nextStudentRecords: [] as AttendanceRecord[],
        nextPrimaryTeacherRecord: null as TeacherAttendanceRecord | null,
      };
    }

    const sessionIdForSave = currentSession?.id || `ses_${currentClass.id}_${selectedDate.replace(/-/g, '')}`;
    const sessionNumberForSave =
      currentSession?.session_number ||
      store.sessions.filter(s => s.class_id === currentClass.id).length + 1;

    const nextStudentRecords: AttendanceRecord[] = enrolledStudents.map((s, idx) => {
      const existingRec = existingAttendance.find(a => a.student_id === s.id);
      return {
        id: existingRec?.id || `att_${Date.now()}_${idx}`,
        session_id: sessionIdForSave,
        class_id: currentClass.id,
        student_id: s.id,
        session_date: selectedDate,
        status: attendanceState[s.id]?.status || 'present',
        note: attendanceState[s.id]?.note || '',
        proof_url: attendanceState[s.id]?.proof_url,
        proof_file_name: attendanceState[s.id]?.proof_file_name,
        proof_base64: attendanceState[s.id]?.proof_base64,
        uploaded_at: attendanceState[s.id]?.uploaded_at || new Date().toISOString(),
        uploaded_by: attendanceState[s.id]?.uploaded_by || currentUser?.full_name || 'Giáo viên',
      };
    });

    const hasPrimaryAssigned = Boolean(currentClass.primary_teacher_id);
    const isPrimarySubstitute =
      teacherMode === 'substitute' ||
      (hasPrimaryAssigned && selectedTeacherId !== currentClass.primary_teacher_id && teacherMode !== 'absent');
    const resolvedAssignedTeacherId = currentClass.primary_teacher_id || selectedTeacherId || '';
    const actualPrimaryTeacherId =
      teacherMode === 'absent' ? resolvedAssignedTeacherId : selectedTeacherId || resolvedAssignedTeacherId;

    const resolvedStatus: TeacherAttendanceRecord['status'] =
      teacherMode === 'absent'
        ? 'absent_excused'
        : teacherMode === 'late'
        ? 'late'
        : 'present';

    const primaryCheckinMatch =
      (store.teacherCheckins || []).find(
        c =>
          c.class_id === currentClass.id &&
          c.session_date === selectedDate &&
          c.teacher_id === actualPrimaryTeacherId
      ) ||
      (store.teacherCheckins || []).find(
        c =>
          c.class_id === currentClass.id &&
          c.session_date === selectedDate &&
          c.teacher_id === resolvedAssignedTeacherId
      ) ||
      null;

    const existingSessionTeacherAtts = (store.teacherAttendance || []).filter(
      ta => ta.class_id === currentClass.id && ta.session_date === selectedDate
    );
    const existingPrimaryAtt =
      existingSessionTeacherAtts.find(ta => ta.assigned_teacher_id === currentClass.primary_teacher_id) ||
      existingSessionTeacherAtts[0];

    const recalcPrimaryPay = calculateTeacherSessionPayAtDate({
      teacher: store.teachers.find(t => t.id === actualPrimaryTeacherId),
      cls: currentClass,
      sessionDate: selectedDate,
      periodsCount: teacherMode === 'absent' ? 0 : teacherPeriodsCount,
      isWeekendOverride: isWeekendSlot,
      isAbsent: teacherMode === 'absent',
      store,
    });

    const nextPrimaryTeacherRecord: TeacherAttendanceRecord | null = primaryTeacherSettled
      ? null
      : {
          id: existingPrimaryAtt?.id || `tatt_${currentClass.id}_${selectedDate}`,
          class_id: currentClass.id,
          term_id: selectedTermId || currentClass.term_id,
          campus_id: currentClass.campus_id,
          session_date: selectedDate,
          session_number: sessionNumberForSave,
          periods_count: teacherMode === 'absent' ? 0 : teacherPeriodsCount,
          assigned_teacher_id: resolvedAssignedTeacherId,
          actual_teacher_id: actualPrimaryTeacherId,
          is_substitute: isPrimarySubstitute,
          status: resolvedStatus,
          late_minutes: teacherMode === 'late' ? teacherLateMinutes : undefined,
          check_in_time: teacherMode === 'absent' ? undefined : teacherCheckInTime,
          check_in_id: teacherMode === 'absent' ? null : primaryCheckinMatch?.id || null,
          check_in_method: teacherMode === 'absent' ? null : primaryCheckinMatch?.method || null,
          check_in_at: teacherMode === 'absent' ? null : primaryCheckinMatch?.checked_in_at || null,
          rate_per_period: recalcPrimaryPay.ratePerPeriod,
          rate_applied: recalcPrimaryPay.sessionRate,
          earned_amount: teacherMode === 'absent' ? 0 : recalcPrimaryPay.earnedAmount,
          total_payout: teacherMode === 'absent' ? 0 : recalcPrimaryPay.earnedAmount,
          verified_by: currentUser?.full_name || 'Ban Học Vụ',
          notes:
            teacherSessionNote.trim() ||
            (isPrimarySubstitute
              ? `${assignedTeacherObj?.name || 'GV phân công'} nghỉ phép, ${actualTeacherObj?.name || 'GV dạy thay'} dạy thay 1 buổi`
              : teacherMode === 'late'
              ? `Vào lớp lúc ${teacherCheckInTime} (muộn ${teacherLateMinutes} phút)`
              : teacherMode === 'absent'
              ? `Giáo viên ${assignedTeacherObj?.name || actualTeacherObj?.name || ''} vắng mặt buổi này (0 buổi - chờ bố trí học bù)`
              : 'Giáo viên đứng lớp đúng giờ'),
        };

    return {
      nextStudentRecords,
      nextPrimaryTeacherRecord,
    };
  }, [
    currentClass,
    currentSession,
    selectedDate,
    store,
    enrolledStudents,
    existingAttendance,
    attendanceState,
    currentUser,
    teacherMode,
    selectedTeacherId,
    teacherPeriodsCount,
    isWeekendSlot,
    primaryTeacherSettled,
    selectedTermId,
    teacherLateMinutes,
    teacherCheckInTime,
    teacherSessionNote,
    assignedTeacherObj?.name,
    actualTeacherObj?.name,
  ]);

  const backfillPreview = useMemo(() => {
    if (!saveConfirmModalOpen || !currentClass) return null;
    return previewAttendanceImpacts({
      store,
      classId: currentClass.id,
      sessionDate: selectedDate,
      nextStudentRecords: proposedSessionRecords.nextStudentRecords,
      nextTeacherRecord: proposedSessionRecords.nextPrimaryTeacherRecord,
      currentUser,
      isEndedClass,
      allowRedeemedCreditOverride,
    });
  }, [
    saveConfirmModalOpen,
    currentClass,
    store,
    selectedDate,
    proposedSessionRecords,
    currentUser,
    isEndedClass,
    allowRedeemedCreditOverride,
  ]);

  const handleConfirmReopenPayroll = () => {
    if (!currentClass || currentUser?.role !== 'super_admin') return;
    const cleanReason = reopenPayrollReason.trim();
    if (cleanReason.length < 10) {
      showToast('Vui lòng nhập lý do mở lại quyết toán (tối thiểu 10 ký tự)!', 'warning', {
        title: 'Thiếu lý do mở lại quyết toán',
      });
      return;
    }

    const teacherId = existingPrimaryTeacherIdForLock;
    const termId = selectedTermId || currentClass.term_id;
    const editorName = currentUser.full_name || currentUser.username || 'Super Admin';
    const nowIso = new Date().toISOString();

    onUpdateStore(prev => {
      const updatedSettlements = (prev.payrollSettlements || []).map(ps => {
        if (!ps.is_settled || ps.teacher_id !== teacherId) return ps;
        const matchTerm = ps.term_id === 'all' || !termId || ps.term_id === termId;
        const matchClass = !ps.class_id || ps.class_id === 'all' || ps.class_id === currentClass.id;
        const matchDate = !ps.settled_date || selectedDate <= ps.settled_date || Boolean(termId && ps.term_id === termId);
        if (matchTerm && matchClass && matchDate) {
          return {
            ...ps,
            is_settled: false,
            notes: `${ps.notes ? `${ps.notes} | ` : ''}Mở lại bởi ${editorName}: ${cleanReason}`,
          };
        }
        return ps;
      });

      const editLog: AttendanceEditLogRecord = {
        id: `ael_reopen_${currentClass.id}_${selectedDate}_${Date.now()}`,
        class_id: currentClass.id,
        session_date: selectedDate,
        student_id: null,
        target: 'teacher',
        old_value: {
          is_settled: true,
          teacher_id: teacherId,
        },
        new_value: {
          is_settled: false,
          teacher_id: teacherId,
        },
        reason: cleanReason,
        class_ended: isEndedClass,
        impact: {
          action: 'PAYROLL_REOPEN',
          teacher_id: teacherId,
        },
        edited_by_name: editorName,
        created_at: nowIso,
      };

      const reopenAudit = createAuditRecord(
        'PAYROLL_REOPEN',
        'FINANCE',
        `Mở lại quyết toán GV ngày ${formatDateVN(selectedDate)} - Lớp ${currentClass.name}`,
        `Quản trị cấp cao ${editorName} mở lại quyết toán thù lao GV (${actualTeacherObj?.name || teacherId}) ngày ${formatDateVN(selectedDate)}. Lý do: ${cleanReason}`,
        currentUser,
        {
          target_id: currentClass.id,
          details: {
            session_date: selectedDate,
            teacher_id: teacherId,
            reason: cleanReason,
            status: 'success',
          },
        }
      );

      return {
        ...prev,
        payrollSettlements: updatedSettlements,
        attendanceEditLogs: [...(prev.attendanceEditLogs || []), editLog],
        auditLogs: [reopenAudit, ...(prev.auditLogs || [])],
      };
    });

    setReopenPayrollModalOpen(false);
    setReopenPayrollReason('');
    showToast(
      `Đã mở lại quyết toán thù lao GV ngày ${formatDateVN(selectedDate)}. Bạn có thể chỉnh sửa chấm công giáo viên.`,
      'success',
      { title: 'Đã mở lại quyết toán' }
    );
  };

  // Mở modal xác nhận (ghi đè nếu đã có phiên + tóm tắt tác động) trước khi lưu
  const handleSaveAttendance = () => {
    if (!currentClass) return;
    if (isUpcomingClass) {
      showToast(
        `Lớp bắt đầu từ ${formatDateVN(currentClassBounds?.startDate)}, chưa thể điểm danh.`,
        'warning',
        { title: 'Lớp chưa bắt đầu' }
      );
      return;
    }
    if (isOutsideClassBoundsForEnded) {
      showToast(
        `Ngày ${formatDateVN(selectedDate)} nằm ngoài khoảng thời gian khóa học (${formatDateVN(currentClassBounds?.startDate)} - ${formatDateVN(currentClassBounds?.endDate)}). Vui lòng chọn đúng buổi học trong khóa.`,
        'warning',
        { title: 'Ngoài thời gian khóa học' }
      );
      return;
    }
    if (!backfillAccess.canEdit) {
      showToast(
        backfillAccess.bannerMessage || 'Khóa học đã kết thúc và quá hạn nhập bù điểm danh.',
        'warning',
        { title: 'Chế độ chỉ xem' }
      );
      return;
    }
    if (isFutureDate) {
      showToast(
        `RÀNG BUỘC THỜI GIAN: Ngày ${selectedDate} là ngày trong tương lai. Hệ thống chỉ cho phép điểm danh cho ngày hôm nay hoặc quá khứ!`,
        'error',
        { title: 'Khóa điểm danh ngày tương lai' }
      );
      return;
    }

    // Nếu đã có bản ghi check-in và super_admin sửa giờ vào hoặc số phút trễ / trạng thái, bắt buộc nhập lý do
    if (!primaryTeacherSettled && matchedPrimaryCheckin && currentUser?.role === 'super_admin') {
      const origTime = formatCheckinVietnamHhMm(matchedPrimaryCheckin.checked_in_at);
      const origLate = Number(matchedPrimaryCheckin.late_minutes || 0);
      const origMode = matchedPrimaryCheckin.status === 'late' || origLate > 0 ? 'late' : 'present';
      const isOverridden =
        (origTime && teacherCheckInTime !== origTime) ||
        (teacherMode === 'late' && teacherLateMinutes !== origLate) ||
        teacherMode !== origMode;
      if (isOverridden && teacherSessionNote.trim().length < 5) {
        showToast(
          'Vui lòng nhập lý do điều chỉnh giờ vào / số phút trễ của giáo viên (tối thiểu 5 ký tự) vào ô Ghi chú chấm công!',
          'error',
          { title: 'Bắt buộc nhập lý do chỉnh sửa Check-in' }
        );
        return;
      }
    }

    if (!primaryTeacherSettled && !selectedTeacherId && (teacherMode !== 'absent' || !currentClass.primary_teacher_id)) {
      showToast(
        'Lớp học chưa có giáo viên phân công mặc định. Vui lòng chọn giáo viên đứng lớp buổi này trước khi lưu điểm danh!',
        'warning',
        { title: 'Chưa chọn giáo viên đứng lớp' }
      );
      return;
    }

    setAllowRedeemedCreditOverride(false);
    setEditReasonInput('');
    setSaveConfirmModalOpen(true);
  };

  // Thực thi lưu điểm danh sau khi người dùng xác nhận trong modal
  const executeSaveAttendance = () => {
    if (
      !currentClass ||
      isAttendanceLocked ||
      (!primaryTeacherSettled && !selectedTeacherId && (teacherMode !== 'absent' || !currentClass.primary_teacher_id))
    ) {
      return;
    }

    const preview =
      backfillPreview ||
      previewAttendanceImpacts({
        store,
        classId: currentClass.id,
        sessionDate: selectedDate,
        nextStudentRecords: proposedSessionRecords.nextStudentRecords,
        nextTeacherRecord: proposedSessionRecords.nextPrimaryTeacherRecord,
        currentUser,
        isEndedClass,
        allowRedeemedCreditOverride,
      });

    if (preview.requiresReason && editReasonInput.trim().length < 10) {
      showToast('Vui lòng nhập lý do chỉnh sửa dữ liệu khóa đã kết thúc (ít nhất 10 ký tự).', 'warning', {
        title: 'Thiếu lý do chỉnh sửa',
      });
      return;
    }

    if (preview.hasRedeemedWarningBlocking) {
      showToast(
        'Có phiếu bảo lưu đã cấn trừ vào hóa đơn khóa sau. Cần Quản trị cấp cao xác nhận ghi đè.',
        'error',
        { title: 'Cần xác nhận Quản trị cấp cao' }
      );
      return;
    }

    setSaveConfirmModalOpen(false);
    void handleSaveDutyStaff(true);

    onUpdateStore(prev => {
      const sessionNumber =
        currentSession?.session_number ||
        prev.sessions.filter(s => s.class_id === currentClass.id).length + 1;
      const newRecords = proposedSessionRecords.nextStudentRecords;
      const remainingAttendance = prev.attendance.filter(
        a => !(a.class_id === currentClass.id && a.session_date === selectedDate)
      );
      const finalAttendanceForPromo = [...remainingAttendance, ...newRecords];

      // 1. Consecutive Absence Check Notification (>= 3 excused absences)
      const newNotifications = [...prev.notifications];
      enrolledStudents.forEach(s => {
        const studentHistory = finalAttendanceForPromo
          .filter(a => a.student_id === s.id && a.class_id === currentClass.id)
          .sort((a, b) => a.session_date.localeCompare(b.session_date));

        let consecutive = 0;
        const streakDates: string[] = [];
        for (let i = studentHistory.length - 1; i >= 0; i--) {
          if (studentHistory[i].status === 'absent_excused') {
            consecutive++;
            streakDates.unshift(studentHistory[i].session_date);
          } else {
            break;
          }
        }

        if (consecutive >= 3) {
          const alreadyNotified = newNotifications.some(
            n => n.type === 'consecutive_absence' && n.metadata?.student_id === s.id && n.metadata?.date === selectedDate
          );
          if (!alreadyNotified) {
            newNotifications.unshift({
              id: `notif_streak_${Date.now()}_${s.id}`,
              type: 'consecutive_absence',
              title: `Cảnh báo vắng ≥ 3 buổi: ${s.name}`,
              message: `Học sinh ${s.name} đã vắng có phép liên tiếp ${consecutive} buổi (${streakDates.join(', ')}). Đủ điều kiện lập Phiếu bảo lưu khóa sau.`,
              date: selectedDate,
              severity: 'high',
              read: false,
              metadata: { student_id: s.id, class_id: currentClass.id, date: selectedDate },
            });
          }
        }
      });

      // 2. Trial Session Policy: Track Session 1 & Auto-promote to Active upon attending Session 2
      let updatedEnrollments = [...prev.enrollments];
      let updatedInvoices = [...prev.invoices];
      const newlyPromoted: string[] = [];

      enrolledStudents.forEach(s => {
        const enr = updatedEnrollments.find(e => e.student_id === s.id && e.class_id === currentClass.id);
        if (enr && enr.status === 'trial') {
          const currentStatus = attendanceState[s.id]?.status || 'present';
          const priorPresentRecords = prev.attendance.filter(
            a => a.student_id === s.id && a.class_id === currentClass.id && a.session_date !== selectedDate && a.status === 'present'
          );
          const totalPresentInClass = finalAttendanceForPromo.filter(
            a => a.student_id === s.id && a.class_id === currentClass.id && a.status === 'present'
          ).length;

          if (currentStatus === 'present' || totalPresentInClass >= 2) {
            const hasCompletedFirstTrialSession =
              totalPresentInClass >= 2 ||
              priorPresentRecords.length >= 1 ||
              Boolean(enr.trial_attended && enr.trial_session_date && enr.trial_session_date !== selectedDate);

            if (hasCompletedFirstTrialSession) {
              updatedEnrollments = updatedEnrollments.map(e =>
                e.id === enr.id
                  ? {
                      ...e,
                      status: 'active',
                      trial_attended: true,
                      trial_completed_action: 'promoted',
                      trial_outcome: 'promoted',
                      trial_notes: `Tự động chuyển sang Chính thức (Active) khi tham gia buổi học thứ ${Math.max(2, totalPresentInClass)} (Buổi học thử đầu tiên được tính là buổi chính thức số 1)`,
                    }
                  : e
              );
              updatedInvoices = updatedInvoices.map(inv => {
                if (inv.student_id === s.id && inv.class_id === currentClass.id && inv.is_trial_pending) {
                  const netPayable = Math.max(
                    0,
                    Number(inv.gross_amount || 0) -
                      Number(inv.credit_deducted || 0) -
                      Number(inv.discount_amount || 0)
                  );
                  const paid = Math.max(0, Number(inv.paid_amount || 0));
                  const outstanding = Math.max(0, netPayable - paid);
                  const nextStatus: TuitionInvoice['payment_status'] =
                    outstanding <= 0 && netPayable > 0 ? 'paid' : paid > 0 ? 'partial' : 'unpaid';
                  return {
                    ...inv,
                    is_trial_pending: false,
                    net_payable: netPayable,
                    outstanding_amount: outstanding,
                    payment_status: nextStatus,
                  };
                }
                return inv;
              });
              newNotifications.unshift({
                id: `notif_trial_promote_${Date.now()}_${s.id}`,
                type: 'enrollment_over_quota',
                title: `Tự động lên Chính thức sau học thử: ${s.name}`,
                message: `Học sinh ${s.name} tiếp tục tham gia buổi học thứ 2 lớp ${currentClass.name}. Hệ thống tự động tính buổi học thử là buổi số 1 và kích hoạt thu học phí trọn khóa!`,
                date: selectedDate,
                severity: 'low',
                read: false,
              });
              newlyPromoted.push(s.name);
            } else {
              updatedEnrollments = updatedEnrollments.map(e =>
                e.id === enr.id
                  ? {
                      ...e,
                      trial_attended: true,
                      trial_session_date: e.trial_session_date || selectedDate,
                    }
                  : e
              );
            }
          }
        }
      });

      // Đồng bộ lại công nợ cho các hóa đơn không ở trạng thái paid / cancelled thuộc lớp hiện tại
      updatedInvoices = updatedInvoices.map(inv => {
        if (inv.class_id !== currentClass.id || inv.payment_status === 'cancelled' || inv.payment_status === 'paid') {
          return inv;
        }
        const netPayable = Math.max(
          0,
          Number(inv.gross_amount || 0) -
            Number(inv.credit_deducted || 0) -
            Number(inv.prepaid_deducted || 0) -
            Number(inv.discount_amount || 0)
        );
        const paid = Math.max(0, Number(inv.paid_amount || 0));
        const outstanding = inv.is_trial_pending ? 0 : Math.max(0, netPayable - paid);
        const nextStatus: TuitionInvoice['payment_status'] = inv.is_trial_pending
          ? 'trial_pending'
          : outstanding <= 0 && netPayable > 0
          ? 'paid'
          : paid > 0
          ? 'partial'
          : 'unpaid';
        if (
          inv.net_payable === netPayable &&
          inv.outstanding_amount === outstanding &&
          inv.payment_status === nextStatus
        ) {
          return inv;
        }
        return {
          ...inv,
          net_payable: netPayable,
          outstanding_amount: outstanding,
          payment_status: nextStatus,
        };
      });

      // 3. Apply backfill & recalculations (attendance, primary teacher work session, snacks, credits, invoices, attendance_edit_log)
      const isTeacherAccountSaving = currentUser?.role === 'teacher';
      const intermediateStore: AppStore = {
        ...prev,
        enrollments: isTeacherAccountSaving ? prev.enrollments : updatedEnrollments,
        invoices: isTeacherAccountSaving ? prev.invoices : updatedInvoices,
        notifications: isTeacherAccountSaving ? prev.notifications : newNotifications,
      };

      const afterBackfill = applyAttendanceBackfillAndRecalculate({
        store: intermediateStore,
        preview,
        nextStudentRecords: newRecords,
        reasonInput: editReasonInput,
        currentUser,
        sessionNumber,
        recordedByRole: currentUser?.role,
      });

      // 4. Secondary teachers (chỉ cập nhật những GV phụ chưa quyết toán ở đúng ngày selectedDate)
      const existingSessionTeacherAtts = (prev.teacherAttendance || []).filter(
        ta => ta.class_id === currentClass.id && ta.session_date === selectedDate
      );
      const secondaryAttendanceRecords: TeacherAttendanceRecord[] = [];
      secondaryTeachersLiveList.forEach(secItem => {
        const secActualId =
          secItem.state.mode === 'absent' ? secItem.assignedTeacherId : secItem.state.actualTeacherId;
        const isSecSettled = isSessionSettledForTeacher(
          secActualId,
          selectedDate,
          selectedTermId || currentClass.term_id,
          currentClass.id,
          prev
        );
        const existingSecAtt = existingSessionTeacherAtts.find(
          ta => ta.assigned_teacher_id === secItem.assignedTeacherId
        );
        if (isSecSettled) {
          if (existingSecAtt) secondaryAttendanceRecords.push(existingSecAtt);
          return;
        }
        const secStatus: TeacherAttendanceRecord['status'] =
          secItem.state.mode === 'absent'
            ? 'absent_excused'
            : secItem.state.mode === 'late'
            ? 'late'
            : 'present';
        const isSub =
          secItem.state.mode === 'substitute' ||
          (secItem.state.actualTeacherId !== secItem.assignedTeacherId && secItem.state.mode !== 'absent');
        const secCheckinMatch =
          (prev.teacherCheckins || []).find(
            c =>
              c.class_id === currentClass.id &&
              c.session_date === selectedDate &&
              c.teacher_id === secActualId
          ) || null;
        secondaryAttendanceRecords.push({
          id: existingSecAtt?.id || `tatt_${currentClass.id}_${selectedDate}_${secItem.assignedTeacherId}`,
          class_id: currentClass.id,
          term_id: selectedTermId || currentClass.term_id,
          campus_id: currentClass.campus_id,
          session_date: selectedDate,
          session_number: sessionNumber,
          periods_count: secItem.state.mode === 'absent' ? 0 : secItem.state.periodsCount,
          assigned_teacher_id: secItem.assignedTeacherId,
          actual_teacher_id: secActualId,
          is_substitute: isSub,
          status: secStatus,
          check_in_time: secItem.state.mode === 'absent' ? undefined : teacherCheckInTime,
          check_in_id: secItem.state.mode === 'absent' ? null : secCheckinMatch?.id || null,
          check_in_method: secItem.state.mode === 'absent' ? null : secCheckinMatch?.method || null,
          check_in_at: secItem.state.mode === 'absent' ? null : secCheckinMatch?.checked_in_at || null,
          rate_per_period: secItem.ratePerPeriod,
          rate_applied: secItem.sessionRate,
          earned_amount: secItem.payout,
          total_payout: secItem.payout,
          verified_by: currentUser?.full_name || 'Ban Học Vụ',
          notes:
            secItem.state.note.trim() ||
            (isSub
              ? `GV phụ ${secItem.assignedTeacherObj?.name || ''} nghỉ, ${secItem.actualTeacherObj?.name || ''} dạy thay`
              : secItem.state.mode === 'absent'
              ? `GV phụ ${secItem.assignedTeacherObj?.name || ''} vắng mặt (0 tiết)`
              : `Giáo viên phụ / Trợ giảng ${secItem.index} đứng lớp`),
        });
      });

      const secAssignedIds = new Set(secondaryTeachersLiveList.map(s => s.assignedTeacherId));
      const mergedTeacherAttendance = [
        ...(afterBackfill.teacherAttendance || []).filter(
          ta =>
            !(
              ta.class_id === currentClass.id &&
              ta.session_date === selectedDate &&
              secAssignedIds.has(ta.assigned_teacher_id)
            )
        ),
        ...secondaryAttendanceRecords,
      ];

      // 5. Proof audit log if Drive proofs were attached
      const proofAuditLogs = [...afterBackfill.auditLogs];
      enrolledStudents.forEach(s => {
        const rec = attendanceState[s.id];
        if (rec?.status === 'absent_excused' && rec.proof_url) {
          proofAuditLogs.unshift(
            createAuditRecord(
              'ATTENDANCE_SAVE',
              'ACADEMIC',
              `Học sinh ${s.name} (${s.code})`,
              `Ghi nhận vắng có phép kèm minh chứng Drive cho học sinh ${s.name} ngày ${selectedDate}`,
              currentUser,
              {
                details: {
                  proof_url: rec.proof_url,
                  proof_file_name: rec.proof_file_name,
                  note: rec.note,
                  session_date: selectedDate,
                  class_id: currentClass.id,
                },
              }
            )
          );
        }
      });

      return {
        ...afterBackfill,
        teacherAttendance: mergedTeacherAttendance,
        makeupCredits: isTeacherAccountSaving ? prev.makeupCredits : afterBackfill.makeupCredits,
        invoices: isTeacherAccountSaving ? prev.invoices : afterBackfill.invoices,
        auditLogs: proofAuditLogs,
      };
    });

    setIsDirty(false);
    setEditReasonInput('');
    setAllowRedeemedCreditOverride(false);

    if (currentUser?.role === 'teacher') {
      showToast(
        `Đã lưu điểm danh ngày ${formatDateVN(selectedDate)} (${saveImpactSummary.presentCount} HS có mặt, ${saveImpactSummary.excusedCount} HS vắng CP). Phần hóa đơn và ghi danh do văn phòng cập nhật.`,
        'success',
        { title: 'Lưu điểm danh & Chấm công GV thành công' }
      );
    } else {
      showToast(
        `Đã lưu điểm danh ngày ${formatDateVN(selectedDate)}: Có mặt ${saveImpactSummary.presentCount} HS, Vắng CP ${saveImpactSummary.excusedCount} HS, Vắng KP ${saveImpactSummary.unexcusedCount} HS | Bảo lưu thay đổi: ${preview.creditImpacts.length} | Hóa đơn ảnh hưởng: ${preview.invoiceImpacts.length + saveImpactSummary.affectedInvoicesCount} | Bánh sữa: Tiêu thụ ${liveConsumed}/${totalRoyalCount} suất, Hoàn ${liveReturned} suất!`,
        'success',
        { title: 'Lưu điểm danh & Chấm công GV thành công' }
      );
    }
  };

  // Quick manual promote / drop trial student directly from Attendance Sheet
  const handleQuickTrialAction = (student: Student, action: 'promote' | 'drop') => {
    if (!currentClass || isAttendanceLocked) return;
    onUpdateStore(prev => {
      const enr = prev.enrollments.find(e => e.student_id === student.id && e.class_id === currentClass.id && e.status === 'trial');
      if (!enr) return prev;

      if (action === 'promote') {
        return {
          ...prev,
          enrollments: prev.enrollments.map(e =>
            e.id === enr.id
              ? {
                  ...e,
                  status: 'active',
                  trial_attended: true,
                  trial_completed_action: 'promoted',
                  trial_outcome: 'promoted',
                  trial_notes: 'Xác nhận chuyển lên Chính thức (Active) từ Sổ Điểm Danh (Buổi thử tính là buổi 1)',
                }
              : e
          ),
          invoices: prev.invoices.map(inv =>
            inv.student_id === student.id && inv.class_id === currentClass.id && inv.is_trial_pending
              ? { ...inv, is_trial_pending: false, payment_status: 'unpaid' }
              : inv
          ),
          notifications: [
            {
              id: `notif_${Date.now()}`,
              type: 'enrollment_over_quota',
              title: 'Chuyển lên học chính thức sau buổi thử',
              message: `Học sinh ${student.name} đã chuyển lên học CHÍNH THỨC lớp ${currentClass.name}. Hóa đơn học phí trọn khóa đã kích hoạt thu phí.`,
              date: selectedDate,
              severity: 'low',
              read: false,
            },
            ...prev.notifications,
          ],
        };
      } else {
        return {
          ...prev,
          enrollments: prev.enrollments.map(e =>
            e.id === enr.id
              ? {
                  ...e,
                  status: 'trial_dropped',
                  trial_attended: true,
                  trial_completed_action: 'dropped',
                  trial_outcome: 'dropped',
                  trial_notes: 'Dừng không học tiếp sau buổi học thử đầu tiên (Trial Dropped)',
                }
              : e
          ),
          invoices: prev.invoices.map(inv =>
            inv.student_id === student.id && inv.class_id === currentClass.id
              ? {
                  ...inv,
                  is_trial_pending: false,
                  payment_status: 'cancelled',
                  outstanding_amount: 0,
                  net_payable: 0,
                  payment_reference: 'MIỄN PHÍ BUỔI HỌC THỬ (DỪNG HỌC)',
                }
              : inv
          ),
          notifications: [
            {
              id: `notif_${Date.now()}`,
              type: 'drop_alert',
              title: 'Dừng sau buổi học thử (Trial Dropped)',
              message: `Học sinh ${student.name} dừng học sau buổi thử lớp ${currentClass.name}. Đã hủy hóa đơn học phí khóa học và giải phóng 1 chỉ tiêu sĩ số lớp.`,
              date: selectedDate,
              severity: 'medium',
              read: false,
            },
            ...prev.notifications,
          ],
        };
      }
    });
    showToast(
      action === 'promote'
        ? `Đã chuyển học sinh ${student.name} sang Chính thức (Active) & kích hoạt hóa đơn toàn khóa!`
        : `Đã chốt dừng học sau buổi thử cho ${student.name} (Trial Dropped) — Hủy hóa đơn & giải phóng sĩ số lớp!`,
      action === 'promote' ? 'success' : 'info',
      { title: action === 'promote' ? 'Chuyển lên học chính thức' : 'Chốt dừng sau buổi học thử' }
    );
  };

  const canSaveAttendance = Boolean(currentClass) && !isAttendanceLocked;

  return (
    <div className="space-y-4">
      
      {/* THANH BỘ LỌC KHÓA & CƠ SỞ TRÊN ĐẦU TRANG (TWO-TIER FILTER BAR) */}
      <div className="flex flex-wrap items-center justify-between gap-4 p-4 rounded-2xl bg-slate-900/60 border border-slate-800/80 backdrop-blur-md shadow-lg">
        <div className="flex flex-wrap items-center gap-3">
          {/* Chọn Khóa Học */}
          <div className="flex items-center gap-2 bg-slate-950/80 border border-slate-800 rounded-xl px-3.5 py-2 focus-within:border-amber-500/50 transition-colors">
            <Calendar className="w-4 h-4 text-amber-400 shrink-0" />
            <span className="text-xs font-semibold text-slate-400">Khóa học:</span>
            <select
              value={selectedTermId}
              onChange={(e) => {
                const nextTermId = e.target.value;
                requestChangeWithDirtyCheck(() => setSelectedTermId(nextTermId));
              }}
              className="bg-transparent text-xs font-bold text-white focus:outline-none cursor-pointer pr-1"
            >
              {store.terms.map(term => (
                <option key={term.id} value={term.id} className="bg-slate-900 text-white">
                  {term.name} {term.is_active ? '(Đang diễn ra)' : ''}
                </option>
              ))}
            </select>
          </div>

          {/* Chọn Cơ Sở */}
          <div className="flex items-center gap-2 bg-slate-950/80 border border-slate-800 rounded-xl px-3.5 py-2 focus-within:border-cyan-500/50 transition-colors">
            <Building2 className="w-4 h-4 text-cyan-400 shrink-0" />
            <span className="text-xs font-semibold text-slate-400">Cơ sở:</span>
            <select
              value={selectedCampusId}
              onChange={(e) => {
                const nextCampusId = e.target.value;
                requestChangeWithDirtyCheck(() => setSelectedCampusId(nextCampusId));
              }}
              className="bg-transparent text-xs font-bold text-white focus:outline-none cursor-pointer pr-1"
            >
              {sortByLabelVi(
                [
                  { id: 'camp_pl', label: 'Cơ sở Phú Lâm (PL)' },
                  { id: 'camp_pmh', label: 'Cơ sở Phú Mỹ Hưng (PMH)' },
                ],
                c => c.label
              ).map(c => (
                <option key={c.id} value={c.id} className="bg-slate-900 text-white">
                  {c.label}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Badge hiển thị số lượng lớp tìm thấy */}
        <div className={`text-xs font-medium px-3 py-1.5 rounded-xl border ${
          availableClasses.length > 0
            ? 'text-slate-300 bg-slate-950/60 border-slate-800'
            : 'text-amber-300 bg-amber-500/10 border-amber-500/30'
        }`}>
          Tìm thấy: <strong className={availableClasses.length > 0 ? 'text-amber-400 font-extrabold' : 'text-rose-400 font-extrabold'}>{availableClasses.length}</strong> lớp học khả dụng
        </div>
      </div>

      {/* Top Class Switcher & Meta Header */}
      <div className="rounded-3xl bg-[#111827]/80 border border-slate-800/80 p-5 backdrop-blur-md shadow-xl">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          
          <div className="flex items-center gap-3">
            <div className="w-12 h-12 rounded-2xl bg-amber-500/10 border border-amber-500/20 flex items-center justify-center text-amber-400">
              <UserCheck className="w-6 h-6" />
            </div>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <select
                  value={currentClass?.id || ''}
                  disabled={availableClasses.length === 0}
                  onChange={(e) => {
                    const nextClassId = e.target.value;
                    requestChangeWithDirtyCheck(() => {
                      if (!nextClassId) {
                        setSelectedClassId('');
                        return;
                      }
                      const c = availableClasses.find(cl => cl.id === nextClassId);
                      if (c) {
                        setSelectedClassId(c.id);
                        onSelectClass(c);
                      }
                    });
                  }}
                  className={`bg-slate-900 border text-base font-bold rounded-xl px-3 py-1.5 focus:outline-none transition-colors ${
                    availableClasses.length === 0
                      ? 'border-amber-500/40 text-amber-300 cursor-not-allowed'
                      : 'border-slate-700 text-white focus:border-amber-500 cursor-pointer'
                  }`}
                >
                  {availableClasses.length === 0 ? (
                    <option value="">[ Không có lớp học nào trong khóa & cơ sở này ]</option>
                  ) : (
                    <>
                      {isTeacherRole && availableClasses.length > 1 && (
                        <option value="">-- Chọn lớp để điểm danh ({availableClasses.length} lớp) --</option>
                      )}
                      {sortByLabelVi(
                        availableClasses.map(c => {
                          const p = getClassPhase(c, today, store.terms);
                          const label =
                            p === 'upcoming'
                              ? `${c.name} (sắp bắt đầu)`
                              : p === 'ended'
                              ? `${c.name} (đã kết thúc)`
                              : c.name;
                          return { c, label };
                        }),
                        x => x.label
                      ).map(({ c, label }) => (
                        <option key={c.id} value={c.id}>{label}</option>
                      ))}
                    </>
                  )}
                </select>
                {currentClass && (
                  <span className={`px-2 py-0.5 rounded-lg text-xs font-bold border ${
                    isUpcomingClass
                      ? 'bg-sky-500/15 text-sky-300 border-sky-500/30'
                      : isEndedClass
                      ? 'bg-slate-800 text-slate-400 border-slate-700'
                      : 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                  }`}>
                    {isUpcomingClass ? 'Sắp bắt đầu' : isEndedClass ? 'Đã kết thúc' : 'Đang học'}
                  </span>
                )}
                {currentClass?.is_cross_term && currentClass.spanning_term_id === selectedTermId && (
                  <span className="px-2.5 py-0.5 rounded-lg bg-indigo-500/20 text-indigo-300 border border-indigo-500/40 text-xs font-extrabold flex items-center gap-1">
                    <span>🌐 [Lớp vắt từ khóa trước]</span>
                  </span>
                )}
                {currentClass?.is_cross_term && currentClass.term_id === selectedTermId && (
                  <span className="px-2.5 py-0.5 rounded-lg bg-indigo-500/15 text-indigo-300 border border-indigo-500/30 text-[11px] font-bold">
                    🌐 Lớp liên khóa ({currentClass.term_distribution?.primary_term_sessions || 16}b + {currentClass.term_distribution?.spanning_term_sessions || 8}b)
                  </span>
                )}
              </div>
              {currentClass ? (
                <p className="text-xs text-slate-400 mt-1 flex items-center gap-2 flex-wrap">
                  <span>{timeSlot?.name}</span>
                  <span>&bull;</span>
                  <span>Lịch học: {classDays.join(' & ')}</span>
                  <span>&bull;</span>
                  <span>{store.facilities.find(f => f.id === currentClass.facility_id)?.name}</span>
                </p>
              ) : availableClasses.length > 0 ? (
                <p className="text-xs text-amber-400/90 mt-1">
                  Vui lòng chọn một lớp trong danh sách ({availableClasses.length} lớp được phân công) để bắt đầu điểm danh.
                </p>
              ) : (
                <p className="text-xs text-amber-400/90 mt-1">
                  Liên hệ Học vụ để được phân lớp ({activeFilterTerm?.name} - {selectedCampusId === 'camp_pl' ? 'Cơ sở Phú Lâm (PL)' : 'Cơ sở Phú Mỹ Hưng (PMH)'}).
                </p>
              )}
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <button
              onClick={() => currentClass && onPrintAttendanceBook(currentClass, selectedDate)}
              disabled={!currentClass}
              className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-bold border border-slate-700 transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
            >
              <Printer className="w-4 h-4 text-slate-300" />
              <span>In Sổ Điểm Danh</span>
            </button>

            <button
              onClick={handleSaveAttendance}
              disabled={!canSaveAttendance}
              title={
                !currentClass
                  ? 'Không có lớp học nào khả dụng để lưu điểm danh'
                  : isUpcomingClass
                  ? `Lớp bắt đầu từ ${formatDateVN(currentClassBounds?.startDate)}, chưa thể điểm danh`
                  : isOutsideClassBoundsForEnded
                  ? `Ngày ${formatDateVN(selectedDate)} nằm ngoài thời gian khóa học`
                  : isFutureDate
                  ? 'Không thể lưu điểm danh cho ngày trong tương lai'
                  : !backfillAccess.canEdit
                  ? backfillAccess.bannerMessage || 'Quá hạn nhập bù điểm danh (chế độ chỉ xem)'
                  : isEndedClass
                  ? 'Lưu nhập bù / chỉnh sửa điểm danh khóa cũ'
                  : 'Lưu dữ liệu điểm danh'
              }
              className={`flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold transition-all ${
                !canSaveAttendance
                  ? 'bg-slate-800 text-slate-500 border border-slate-700 cursor-not-allowed opacity-50'
                  : 'bg-amber-500 hover:bg-amber-600 text-slate-950 shadow-lg shadow-amber-500/20 hover:scale-[1.02]'
              }`}
            >
              {!canSaveAttendance ? <Lock className="w-4 h-4 text-slate-500" /> : <Save className="w-4 h-4 text-slate-950" />}
              <span>
                {!currentClass
                  ? 'Chọn lớp để điểm danh'
                  : isUpcomingClass
                  ? 'Chưa tới ngày bắt đầu'
                  : isOutsideClassBoundsForEnded
                  ? 'Ngoài Thời Gian Khóa'
                  : isFutureDate
                  ? 'Bị Khóa (Ngày Tương Lai)'
                  : !backfillAccess.canEdit
                  ? 'Chỉ Xem (Quá Hạn Nhập Bù)'
                  : 'Lưu Buổi Điểm Danh'}
              </span>
            </button>
          </div>

        </div>

        {/* WEEK & SCHEDULE SELECTOR BAR (Only shown when a class is available) */}
        {currentClass && (
          <div className="mt-4 pt-4 border-t border-slate-800 space-y-3">
            
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 items-center">
              
              {/* Bộ chọn Tuần học */}
              <div className="lg:col-span-5 flex items-center gap-2 p-2.5 rounded-2xl bg-slate-900 border border-slate-800">
                <Calendar className="w-4 h-4 text-amber-400 shrink-0 ml-1" />
                <div className="flex-1 min-w-0">
                  <span className="text-[10px] text-slate-400 block font-semibold uppercase">
                    Chọn Tuần Học ({activeFilterTerm?.name || 'Khóa Thu 2026'}):
                  </span>
                  <div className="flex items-center gap-1.5 mt-0.5">
                    <button
                      onClick={() => requestChangeWithDirtyCheck(() => setSelectedWeekIndex(prev => Math.max(0, prev - 1)))}
                      disabled={selectedWeekIndex === 0}
                      className="p-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 disabled:opacity-30 disabled:hover:bg-slate-800 transition-colors"
                      title="Tuần trước"
                    >
                      <ChevronLeft className="w-3.5 h-3.5" />
                    </button>

                    <select
                      value={selectedWeekIndex}
                      onChange={(e) => {
                        const nextWeekIdx = parseInt(e.target.value, 10);
                        requestChangeWithDirtyCheck(() => setSelectedWeekIndex(nextWeekIdx));
                      }}
                      className="flex-1 bg-slate-950 text-white font-bold text-xs rounded-lg px-2.5 py-1 border border-slate-700/80 focus:outline-none focus:border-amber-500 cursor-pointer"
                    >
                      {termWeeks.map((w, idx) => (
                        <option key={w.weekNumber} value={idx}>
                          {w.label}
                        </option>
                      ))}
                    </select>

                    <button
                      onClick={() => requestChangeWithDirtyCheck(() => setSelectedWeekIndex(prev => Math.min(termWeeks.length - 1, prev + 1)))}
                      disabled={selectedWeekIndex === termWeeks.length - 1}
                      className="p-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 disabled:opacity-30 disabled:hover:bg-slate-800 transition-colors"
                      title="Tuần sau"
                    >
                      <ChevronRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              </div>

              {/* Thanh chọn Ngày học thực tế của lớp (Chỉ cho phép 2 ngày/tuần theo cấu hình lớp) */}
              <div className="lg:col-span-7 flex flex-col justify-center p-2.5 rounded-2xl bg-slate-900 border border-slate-800">
                <div className="flex items-center justify-between mb-1.5">
                  <span className="text-[10px] text-slate-400 font-semibold uppercase flex items-center gap-1.5">
                    <Clock className="w-3.5 h-3.5 text-cyan-400" />
                    <span>Chọn Ngày Buổi Học Thực Tế ({classDays.join(' & ')}):</span>
                  </span>
                  <span className="text-[10px] text-slate-500 font-medium">
                    * Không thể chọn các ngày ngoài lịch
                  </span>
                </div>

                <div className="flex items-center gap-2 flex-wrap">
                  {scheduledSessionsForWeek.map((sessionDay) => {
                    const isSelected = sessionDay.dateStr === selectedDate;

                    return (
                      <button
                        key={sessionDay.dateStr}
                        onClick={() => requestChangeWithDirtyCheck(() => setSelectedDate(sessionDay.dateStr))}
                        className={`px-3.5 py-2 rounded-xl text-xs font-bold transition-all flex items-center gap-2 ${
                          isSelected
                            ? sessionDay.isFuture
                              ? 'bg-rose-500/20 text-rose-300 border-2 border-rose-500 ring-2 ring-rose-500/20'
                              : 'bg-amber-500 text-slate-950 shadow-md shadow-amber-500/30 ring-2 ring-amber-400 font-extrabold'
                            : sessionDay.isFuture
                            ? 'bg-slate-950/80 text-slate-400 hover:text-slate-200 border border-slate-800'
                            : 'bg-slate-950 text-slate-300 hover:text-white border border-slate-700/80'
                        }`}
                      >
                        <span className="font-extrabold">{sessionDay.dayName}</span>
                        <span>({sessionDay.formatted})</span>

                        {sessionDay.isToday && (
                          <span className={`px-1.5 py-0.5 rounded text-[9px] uppercase font-black ${
                            isSelected ? 'bg-slate-950 text-amber-400' : 'bg-emerald-500/20 text-emerald-400 border border-emerald-500/30'
                          }`}>
                            Hôm Nay
                          </span>
                        )}

                        {sessionDay.isFuture && (
                          <span className="flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[9px] bg-rose-500/20 text-rose-400 border border-rose-500/30">
                            <Lock className="w-2.5 h-2.5" />
                            <span>Tương Lai</span>
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>

            </div>

            {currentUser?.role === 'teacher' && (
              <div className="px-4 py-2.5 rounded-xl bg-amber-500/10 border border-amber-500/30 text-amber-300 text-xs font-semibold flex items-center gap-2">
                <AlertCircle className="w-4 h-4 text-amber-400 shrink-0" />
                <span>Phần hóa đơn và ghi danh do văn phòng cập nhật.</span>
              </div>
            )}

            {/* KHỐI CHẤM CÔNG GIÁO VIÊN BUỔI HỌC (TEACHER ATTENDANCE & PAYOUT BAR) */}
            <div className="p-4 rounded-2xl bg-slate-950/90 border border-slate-800 space-y-3 mt-1">
              <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 pb-3 border-b border-slate-800/80">
                <div className="flex items-start gap-2.5">
                  <div className="w-9 h-9 rounded-xl bg-cyan-500/15 border border-cyan-500/30 flex items-center justify-center text-cyan-400 shrink-0 mt-0.5">
                    <UserCheck className="w-5 h-5" />
                  </div>
                  <div>
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-xs font-extrabold text-white uppercase tracking-wide">
                        Chấm Công Giáo Viên &amp; Định Mức Tiết Dạy Buổi Học
                      </span>
                      <span className="px-2 py-0.5 rounded-md bg-slate-900 border border-slate-700 text-[10px] font-mono text-slate-300">
                        GV Phân công:{' '}
                        <strong className="text-amber-300">
                          {assignedTeacherObj ? `${assignedTeacherObj.name} (Chính thức)` : 'Chưa gán'}
                        </strong>
                      </span>
                      {!assignedTeacherObj && actualTeacherObj && (
                        <span className="px-2 py-0.5 rounded-md bg-cyan-500/15 border border-cyan-500/30 text-[10px] font-mono text-cyan-300">
                          GV Đứng lớp: <strong>{actualTeacherObj.name}</strong>
                        </span>
                      )}
                      {primaryTeacherSettled && (
                        <span className="px-2.5 py-0.5 rounded-lg bg-rose-500/20 text-rose-300 border border-rose-500/40 text-[11px] font-extrabold inline-flex items-center gap-1.5">
                          <Lock className="w-3.5 h-3.5 text-rose-400" />
                          <span>Đã quyết toán lương — Khóa sửa chấm công GV</span>
                        </span>
                      )}
                      {primaryTeacherSettled && currentUser?.role === 'super_admin' && (
                        <button
                          type="button"
                          onClick={() => {
                            setReopenPayrollReason('');
                            setReopenPayrollModalOpen(true);
                          }}
                          className="px-2.5 py-1 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 text-[11px] font-extrabold inline-flex items-center gap-1 transition-colors"
                        >
                          <Unlock className="w-3 h-3" />
                          <span>Mở lại quyết toán</span>
                        </button>
                      )}
                      {matchedPrimaryCheckin ? (
                        <span className="px-2.5 py-0.5 rounded-lg bg-emerald-500/20 text-emerald-300 border border-emerald-500/40 text-[11px] font-extrabold inline-flex items-center gap-1.5">
                          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
                          <span>
                            Đã check in {matchedPrimaryCheckin.method === 'manual' ? 'Thủ công' : 'QR'} lúc{' '}
                            {formatCheckinVietnamHhMm(matchedPrimaryCheckin.checked_in_at) || teacherCheckInTime}
                          </span>
                          {isCheckinLockedForUser && <Lock className="w-3 h-3 text-emerald-300" />}
                        </span>
                      ) : (
                        <span className="px-2.5 py-0.5 rounded-lg bg-amber-500/20 text-amber-300 border border-amber-500/40 text-[11px] font-extrabold inline-flex items-center gap-1.5">
                          <AlertTriangle className="w-3.5 h-3.5 text-amber-400" />
                          <span>Giáo viên chưa check in</span>
                        </span>
                      )}
                    </div>
                    <p className="text-[11px] text-slate-400 mt-0.5">
                      Ca học:{' '}
                      <strong>
                        {classTimeSlot.startTime}
                        {classTimeSlot.endTime ? ` - ${classTimeSlot.endTime}` : ''}{' '}
                        ({classDurationMinutes} phút{classDurationMinutes === 90 ? ' = 2 tiết chuẩn' : ''})
                      </strong>{' '}
                      &bull; Ghi nhận trực tiếp vào bảng quyết toán thù lao khóa học
                    </p>
                  </div>
                </div>
              </div>

              {/* Teacher Status 4-Button Toggle & Controls */}
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 items-center">
                {/* 4 Nút trạng thái chấm công GV */}
                <div className="lg:col-span-7 flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={isTeacherInputsLocked || isCheckinLockedForUser}
                    onClick={() => {
                      setTeacherMode('present');
                      setSelectedTeacherId(prev => currentClass.primary_teacher_id || prev || '');
                      setIsSubstitute(false);
                      setTeacherPeriodsCount(assignedTeacherObj?.periods_per_session || actualTeacherObj?.periods_per_session || 2);
                      if (!matchedPrimaryCheckin) {
                        setTeacherCheckInTime(classTimeSlot.startTime);
                      }
                      setIsDirty(true);
                    }}
                    className={`px-3 py-2 rounded-xl text-xs font-bold border transition-all flex items-center gap-1.5 disabled:opacity-60 disabled:cursor-not-allowed ${
                      teacherMode === 'present'
                        ? 'bg-emerald-500 text-slate-950 border-emerald-400 shadow-md shadow-emerald-500/20 font-extrabold'
                        : 'bg-slate-900 text-slate-300 border-slate-800 hover:border-emerald-500/40'
                    }`}
                  >
                    <Check className="w-3.5 h-3.5" />
                    <span>✓ Đúng Giờ</span>
                  </button>

                  <button
                    type="button"
                    disabled={isTeacherInputsLocked || isCheckinLockedForUser}
                    onClick={() => {
                      setTeacherMode('late');
                      setSelectedTeacherId(prev => currentClass.primary_teacher_id || prev || '');
                      setIsSubstitute(false);
                      if (!matchedPrimaryCheckin) {
                        setTeacherCheckInTime(addMinutesToHHMM(classTimeSlot.startTime, 10));
                        setTeacherLateMinutes(10);
                      }
                      setIsDirty(true);
                    }}
                    className={`px-3 py-2 rounded-xl text-xs font-bold border transition-all flex items-center gap-1.5 disabled:opacity-60 disabled:cursor-not-allowed ${
                      teacherMode === 'late'
                        ? 'bg-amber-500 text-slate-950 border-amber-400 shadow-md shadow-amber-500/20 font-extrabold'
                        : 'bg-slate-900 text-slate-300 border-slate-800 hover:border-amber-500/40'
                    }`}
                  >
                    <Clock className="w-3.5 h-3.5" />
                    <span>⏱ Đi Muộn</span>
                  </button>

                  <button
                    type="button"
                    disabled={isTeacherInputsLocked}
                    onClick={() => {
                      setTeacherMode('substitute');
                      setIsSubstitute(true);
                      const activeTeachers = store.teachers.filter(t => t.status !== 'inactive');
                      const fallbackSub =
                        activeTeachers.find(t => t.id !== currentClass.primary_teacher_id) ||
                        activeTeachers[0] ||
                        store.teachers[0];
                      if (fallbackSub && (!selectedTeacherId || selectedTeacherId === currentClass.primary_teacher_id)) {
                        setSelectedTeacherId(fallbackSub.id);
                      }
                      setIsDirty(true);
                    }}
                    className={`px-3 py-2 rounded-xl text-xs font-bold border transition-all flex items-center gap-1.5 disabled:opacity-60 disabled:cursor-not-allowed ${
                      teacherMode === 'substitute'
                        ? 'bg-purple-600 text-white border-purple-400 shadow-md shadow-purple-500/20 font-extrabold'
                        : 'bg-slate-900 text-slate-300 border-slate-800 hover:border-purple-500/40'
                    }`}
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>🔄 Dạy Thay</span>
                  </button>

                  <button
                    type="button"
                    disabled={isTeacherInputsLocked}
                    onClick={() => {
                      setTeacherMode('absent');
                      setSelectedTeacherId(prev => currentClass.primary_teacher_id || prev || '');
                      setIsSubstitute(false);
                      setIsDirty(true);
                    }}
                    className={`px-3 py-2 rounded-xl text-xs font-bold border transition-all flex items-center gap-1.5 disabled:opacity-60 disabled:cursor-not-allowed ${
                      teacherMode === 'absent'
                        ? 'bg-rose-600 text-white border-rose-400 shadow-md shadow-rose-500/20 font-extrabold'
                        : 'bg-slate-900 text-slate-300 border-slate-800 hover:border-rose-500/40'
                    }`}
                  >
                    <XCircle className="w-3.5 h-3.5" />
                    <span>✕ Vắng Mặt</span>
                  </button>
                </div>

                {/* Số tiết thực dạy & Giờ vào lớp */}
                <div className="lg:col-span-5 flex flex-wrap items-center justify-end gap-2.5 text-xs">
                  <div className="flex items-center gap-1.5 bg-slate-900 border border-slate-800 px-3 py-1.5 rounded-xl">
                    <span className="text-[11px] text-slate-400 font-semibold">Số tiết dạy:</span>
                    <select
                      value={teacherMode === 'absent' ? 0 : teacherPeriodsCount}
                      disabled={isTeacherInputsLocked || teacherMode === 'absent'}
                      onChange={(e) => {
                        setTeacherPeriodsCount(Number(e.target.value));
                        setIsDirty(true);
                      }}
                      className="bg-slate-950 text-amber-400 font-mono font-extrabold text-xs px-2 py-0.5 rounded border border-slate-700 focus:outline-none disabled:opacity-60"
                    >
                      {teacherMode === 'absent' ? (
                        <option value={0}>0 tiết (Vắng)</option>
                      ) : (
                        <>
                          <option value={1}>1 tiết (45p)</option>
                          <option value={2}>2 tiết (90p chuẩn)</option>
                          <option value={3}>3 tiết (135p)</option>
                          <option value={4}>4 tiết (180p)</option>
                        </>
                      )}
                    </select>
                  </div>

                  {teacherMode !== 'absent' && (
                    <div
                      className="flex items-center gap-1.5 bg-slate-900 border border-slate-800 px-3 py-1.5 rounded-xl"
                      title={
                        isCheckinLockedForUser
                          ? 'Giờ vào lớp đã được khóa theo dữ liệu Check-in (chỉ Super Admin mới được phép điều chỉnh kèm lý do)'
                          : undefined
                      }
                    >
                      <span className="text-[11px] text-slate-400 font-semibold flex items-center gap-1">
                        {isCheckinLockedForUser && <Lock className="w-3 h-3 text-amber-400" />}
                        <span>Giờ vào lớp:</span>
                      </span>
                      <input
                        type="time"
                        value={teacherCheckInTime}
                        disabled={isTeacherInputsLocked || isCheckinLockedForUser}
                        onChange={(e) => {
                          setTeacherCheckInTime(e.target.value);
                          setIsDirty(true);
                        }}
                        className="bg-slate-950 text-white font-mono text-xs px-2 py-0.5 rounded border border-slate-700 focus:outline-none disabled:opacity-60 disabled:cursor-not-allowed"
                      />
                    </div>
                  )}
                </div>
              </div>

              {/* Conditional Sub-Panels for Unassigned Primary Teacher / Substitute / Late / Absent / Note */}
              <div className="grid grid-cols-1 md:grid-cols-12 gap-3 pt-1 text-xs">
                {!assignedTeacherObj && teacherMode !== 'substitute' && (
                  <div
                    className={`md:col-span-6 p-3 rounded-xl border flex flex-col sm:flex-row sm:items-center justify-between gap-2 ${
                      !selectedTeacherId
                        ? 'bg-amber-950/35 border-amber-500/60'
                        : 'bg-cyan-950/25 border-cyan-500/40'
                    }`}
                  >
                    <div className="flex items-center gap-2">
                      <UserCheck className={`w-4 h-4 shrink-0 ${!selectedTeacherId ? 'text-amber-400' : 'text-cyan-400'}`} />
                      <span className={`font-bold text-xs ${!selectedTeacherId ? 'text-amber-200' : 'text-cyan-200'}`}>
                        {teacherMode === 'absent'
                          ? 'Chọn giáo viên vắng mặt *:'
                          : 'Chọn giáo viên đứng lớp buổi này *:'}
                      </span>
                    </div>
                    <select
                      value={selectedTeacherId}
                      disabled={isTeacherInputsLocked}
                      onChange={(e) => {
                        setSelectedTeacherId(e.target.value);
                        setIsSubstitute(false);
                        setIsDirty(true);
                      }}
                      className={`px-3 py-1.5 rounded-xl bg-slate-950 border text-white font-bold text-xs focus:outline-none disabled:opacity-60 ${
                        !selectedTeacherId ? 'border-amber-500/70' : 'border-cyan-500/50'
                      }`}
                    >
                      <option value="" className="bg-slate-900 text-slate-400">
                        -- Chọn giáo viên đứng lớp --
                      </option>
                      {sortByLabelVi(
                        store.teachers.filter(t => t.status !== 'inactive' || t.id === selectedTeacherId),
                        t => t.name
                      ).map(t => (
                        <option key={t.id} value={t.id} className="bg-slate-900">
                          {t.name}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                {teacherMode === 'substitute' && (
                  <div className="md:col-span-6 p-3 rounded-xl bg-purple-950/30 border border-purple-500/40 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <RefreshCw className="w-4 h-4 text-purple-400 shrink-0" />
                      <span className="font-bold text-purple-200 text-xs">Chọn Giáo viên dạy thay:</span>
                    </div>
                    <select
                      value={selectedTeacherId}
                      disabled={isTeacherInputsLocked}
                      onChange={(e) => {
                        setSelectedTeacherId(e.target.value);
                        setIsSubstitute(
                          Boolean(currentClass.primary_teacher_id) &&
                            e.target.value !== currentClass.primary_teacher_id
                        );
                        setIsDirty(true);
                      }}
                      className="px-3 py-1.5 rounded-xl bg-slate-950 border border-purple-500/50 text-white font-bold text-xs focus:outline-none disabled:opacity-60"
                    >
                      <option value="" className="bg-slate-900 text-slate-400">
                        -- Chọn giáo viên dạy thay --
                      </option>
                      {sortByLabelVi(
                        store.teachers
                          .filter(t => t.status !== 'inactive' || t.id === selectedTeacherId)
                          .map(t => ({
                            t,
                            label: `${t.name} (${t.id === currentClass.primary_teacher_id ? 'GV Chính' : 'Dạy Thay'})`,
                          })),
                        x => x.label
                      ).map(({ t, label }) => (
                        <option key={t.id} value={t.id} className="bg-slate-900">
                          {label}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                {teacherMode === 'late' && (
                  <div
                    className="md:col-span-6 p-3 rounded-xl bg-amber-950/30 border border-amber-500/40 flex items-center justify-between gap-2"
                    title={
                      isCheckinLockedForUser
                        ? 'Số phút trễ đã được khóa theo dữ liệu Check-in (chỉ Super Admin mới được phép điều chỉnh kèm lý do)'
                        : undefined
                    }
                  >
                    <span className="font-bold text-amber-300 text-xs flex items-center gap-1.5">
                      {isCheckinLockedForUser ? (
                        <Lock className="w-3.5 h-3.5 text-amber-400" />
                      ) : (
                        <Clock className="w-4 h-4 text-amber-400" />
                      )}
                      <span>Số phút vào lớp trễ:</span>
                    </span>
                    <div className="flex items-center gap-1.5">
                      <input
                        type="number"
                        min={1}
                        max={90}
                        value={teacherLateMinutes}
                        disabled={isTeacherInputsLocked || isCheckinLockedForUser}
                        onChange={(e) => {
                          setTeacherLateMinutes(Math.max(1, Number(e.target.value)));
                          setIsDirty(true);
                        }}
                        className="w-20 px-2.5 py-1 rounded-lg bg-slate-950 border border-amber-500/50 text-amber-300 font-mono font-bold text-xs text-center disabled:opacity-60 disabled:cursor-not-allowed"
                      />
                      <span className="text-slate-400 text-[11px]">phút</span>
                    </div>
                  </div>
                )}

                {teacherMode === 'absent' && (
                  <div className="md:col-span-6 p-3 rounded-xl bg-rose-950/30 border border-rose-500/40 flex items-center gap-2 text-rose-200 text-[11px]">
                    <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
                    <span>
                      Giáo viên <strong>{assignedTeacherObj?.name || actualTeacherObj?.name || 'chưa chọn'}</strong> vắng mặt không có người dạy thay: Không ghi nhận tiết dạy (<strong>0 tiết</strong>). Vui lòng chọn <strong>[🔄 Dạy Thay]</strong> nếu có giáo viên đứng lớp thay.
                    </span>
                  </div>
                )}

                <div className={teacherMode === 'present' && assignedTeacherObj ? 'md:col-span-12' : 'md:col-span-6'}>
                  <input
                    type="text"
                    value={teacherSessionNote}
                    disabled={isTeacherInputsLocked}
                    onChange={(e) => {
                      setTeacherSessionNote(e.target.value);
                      setIsDirty(true);
                    }}
                    placeholder={
                      teacherMode === 'substitute'
                        ? `Ghi chú dạy thay (VD: Cô Hương nghỉ ốm có phép, ${actualTeacherObj?.name} dạy thay ${teacherPeriodsCount} tiết)...`
                        : teacherMode === 'late'
                        ? 'Ghi chú lý do đi muộn & phương án dạy bù giờ...'
                        : 'Ghi chú chấm công giáo viên chính buổi học này (không bắt buộc)...'
                    }
                    className="w-full px-3.5 py-2 rounded-xl bg-slate-900 border border-slate-800 text-slate-200 placeholder-slate-500 text-xs focus:outline-none focus:border-amber-500/60 disabled:opacity-60"
                  />
                </div>
              </div>

              {/* DANH SÁCH GIÁO VIÊN PHỤ / TRỢ GIẢNG (GV 2, 3, 4 NẾU CÓ PHÂN CÔNG) */}
              {secondaryTeachersLiveList.length > 0 && (
                <div className="pt-3 border-t border-slate-800/90 space-y-2.5">
                  <div className="flex items-center justify-between flex-wrap gap-2">
                    <span className="text-[11px] font-extrabold text-amber-400 uppercase tracking-wider flex items-center gap-1.5">
                      <UserCheck className="w-3.5 h-3.5" />
                      <span>Danh Sách Giáo Viên Phụ / Trợ Giảng Đứng Lớp ({secondaryTeachersLiveList.length} GV phụ)</span>
                    </span>
                  </div>

                  <div className="grid grid-cols-1 gap-2.5">
                    {secondaryTeachersLiveList.map(secItem => {
                      const secId = secItem.assignedTeacherId;
                      const st = secItem.state;
                      const isSecSettled = isSessionSettledForTeacher(
                        st.actualTeacherId || secId,
                        selectedDate,
                        selectedTermId || currentClass.term_id,
                        currentClass.id,
                        store
                      );
                      const isSecLocked = isAttendanceLocked || isSecSettled;
                      return (
                        <div
                          key={secId}
                          className="p-3 rounded-xl bg-slate-900/90 border border-slate-800 flex flex-col lg:flex-row lg:items-center justify-between gap-3"
                        >
                          <div className="flex items-center gap-2.5">
                            <span className="px-2 py-1 rounded-lg bg-amber-500/15 border border-amber-500/30 text-amber-300 font-mono font-bold text-[10px]">
                              GV Phụ #{secItem.index}
                            </span>
                            <div>
                              <div className="text-xs font-bold text-white flex items-center gap-2">
                                <span>{secItem.assignedTeacherObj?.name || 'Giáo viên phụ'}</span>
                                <span className="text-[10px] text-slate-400 font-normal">
                                  ({(secItem.assignedTeacherObj?.type || secItem.assignedTeacherObj?.teacher_type) === 'partner' ? 'Đối tác' : (secItem.assignedTeacherObj?.type || secItem.assignedTeacherObj?.teacher_type) === 'visiting' ? 'Thỉnh giảng' : 'Cơ hữu'})
                                </span>
                                {isSecSettled && (
                                  <span className="px-1.5 py-0.5 rounded bg-rose-500/20 text-rose-300 border border-rose-500/30 text-[9px] font-bold">
                                    Đã quyết toán
                                  </span>
                                )}
                              </div>
                            </div>
                          </div>

                          <div className="flex flex-wrap items-center gap-1.5">
                            {(['present', 'late', 'substitute', 'absent'] as const).map(m => {
                              const isAct = st.mode === m;
                              const label =
                                m === 'present'
                                  ? '✓ Có mặt'
                                  : m === 'late'
                                  ? '⏱ Đi muộn'
                                  : m === 'substitute'
                                  ? '🔄 Dạy thay'
                                  : '✕ Vắng';
                              return (
                                <button
                                  key={m}
                                  type="button"
                                  disabled={isSecLocked}
                                  onClick={() => {
                                    setSecondaryTeacherStates(prev => ({
                                      ...prev,
                                      [secId]: {
                                        ...st,
                                        mode: m,
                                        actualTeacherId: m === 'substitute' ? st.actualTeacherId : secId,
                                      },
                                    }));
                                    setIsDirty(true);
                                  }}
                                  className={`px-2.5 py-1.5 rounded-lg text-[11px] font-bold border transition-all disabled:opacity-50 disabled:cursor-not-allowed ${
                                    isAct
                                      ? m === 'present'
                                        ? 'bg-emerald-500 text-slate-950 border-emerald-400 font-extrabold'
                                        : m === 'late'
                                        ? 'bg-amber-500 text-slate-950 border-amber-400 font-extrabold'
                                        : m === 'substitute'
                                        ? 'bg-purple-600 text-white border-purple-400 font-extrabold'
                                        : 'bg-rose-600 text-white border-rose-400 font-extrabold'
                                      : 'bg-slate-950 text-slate-300 border-slate-800 hover:border-slate-600'
                                  }`}
                                >
                                  {label}
                                </button>
                              );
                            })}

                            {st.mode === 'substitute' && (
                              <select
                                value={st.actualTeacherId}
                                disabled={isSecLocked}
                                onChange={(e) => {
                                  const nextActual = e.target.value;
                                  setSecondaryTeacherStates(prev => ({
                                    ...prev,
                                    [secId]: {
                                      ...st,
                                      actualTeacherId: nextActual,
                                    },
                                  }));
                                  setIsDirty(true);
                                }}
                                className="px-2.5 py-1.5 rounded-lg bg-slate-950 border border-purple-500/50 text-white text-[11px] font-bold disabled:opacity-50"
                              >
                                {sortByLabelVi(
                                  store.teachers.filter(t => t.status !== 'inactive' || t.id === st.actualTeacherId),
                                  t => t.name
                                ).map(t => (
                                  <option key={t.id} value={t.id}>
                                    {t.name}
                                  </option>
                                ))}
                              </select>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          </div>
        )}

        {/* UPCOMING / ENDED / FUTURE DATE STRICT LOCK WARNING BANNER */}
        {currentClass && isUpcomingClass && (
          <div className="mt-3 p-3.5 rounded-2xl bg-sky-500/15 border border-sky-500/40 flex items-center gap-3 text-sky-200 text-xs font-semibold backdrop-blur-md">
            <div className="w-8 h-8 rounded-xl bg-sky-500/20 flex items-center justify-center shrink-0 text-sky-300">
              <Lock className="w-4 h-4" />
            </div>
            <div>
              <div className="font-bold text-sky-200 text-sm">
                ⏳ Lớp bắt đầu từ {formatDateVN(currentClassBounds?.startDate)}, chưa thể điểm danh
              </div>
              <div className="text-[11px] text-sky-300/90 mt-0.5">
                Danh sách học viên bên dưới đang ở chế độ chỉ xem (không ghi nhận điểm danh, không đếm vắng, không tính suất bánh sữa trước ngày bắt đầu).
              </div>
            </div>
          </div>
        )}

        {currentClass && !isUpcomingClass && isEndedClass && backfillAccess.bannerTone !== 'none' && (
          <div
            className={`mt-3 px-4 py-3 rounded-2xl border flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-xs font-semibold ${
              backfillAccess.bannerTone === 'locked'
                ? 'bg-rose-500/15 border-rose-500/40 text-rose-200'
                : backfillAccess.bannerTone === 'super_admin_override'
                ? 'bg-purple-500/15 border-purple-500/40 text-purple-200'
                : 'bg-amber-500/10 border-amber-500/35 text-amber-200'
            }`}
          >
            <div className="flex items-center gap-2.5">
              {backfillAccess.bannerTone === 'locked' ? (
                <Lock className="w-4 h-4 text-rose-400 shrink-0" />
              ) : backfillAccess.bannerTone === 'super_admin_override' ? (
                <ShieldCheck className="w-4 h-4 text-purple-400 shrink-0" />
              ) : (
                <AlertCircle className="w-4 h-4 text-amber-400 shrink-0" />
              )}
              <span>{backfillAccess.bannerMessage}</span>
            </div>

            {backfillAccess.requiresSuperAdminUnlock && (
              <button
                type="button"
                onClick={() => setSuperAdminUnlocked(true)}
                className="px-3 py-1.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-extrabold text-xs inline-flex items-center gap-1.5 shrink-0 transition-colors"
              >
                <Unlock className="w-3.5 h-3.5" />
                <span>Mở chỉnh sửa</span>
              </button>
            )}
          </div>
        )}

        {currentClass && !isUpcomingClass && isOutsideClassBoundsForEnded && (
          <div className="mt-3 p-3.5 rounded-2xl bg-rose-500/15 border border-rose-500/40 flex items-center gap-3 text-rose-200 text-xs font-semibold backdrop-blur-md">
            <div className="w-8 h-8 rounded-xl bg-rose-500/20 flex items-center justify-center shrink-0 text-rose-400">
              <Lock className="w-4 h-4" />
            </div>
            <div>
              <div className="font-bold text-rose-300 text-sm">
                Ngày {formatDateVN(selectedDate)} nằm ngoài thời gian khóa học
              </div>
              <div className="text-[11px] text-rose-400/90 mt-0.5">
                Chỉ chỉnh sửa được các buổi học trong khoảng {formatDateVN(currentClassBounds?.startDate)} &rarr; {formatDateVN(currentClassBounds?.endDate)}. Vui lòng chọn tuần/buổi học thuộc khóa này.
              </div>
            </div>
          </div>
        )}

        {currentClass && !isUpcomingClass && isFutureDate && (
          <div className="mt-3 p-3.5 rounded-2xl bg-rose-500/15 border border-rose-500/40 flex items-center gap-3 text-rose-200 text-xs font-semibold backdrop-blur-md animate-pulse">
            <div className="w-8 h-8 rounded-xl bg-rose-500/20 flex items-center justify-center shrink-0 text-rose-400">
              <Lock className="w-4 h-4" />
            </div>
            <div>
              <div className="font-bold text-rose-300 text-sm">🔒 KHÓA ĐIỂM DANH: Buổi học diễn ra trong tương lai ({selectedDate})</div>
              <div className="text-[11px] text-rose-400/90 mt-0.5">
                Chưa đến ngày diễn ra lớp học. Quy chế nghiêm ngặt chỉ cho phép thực hiện điểm danh cho ngày hôm nay ({today}) hoặc các ngày trong quá khứ. Toàn bộ thao tác điểm danh và nút Lưu tạm thời bị vô hiệu hóa.
              </div>
            </div>
          </div>
        )}

      </div>

      {/* EMPTY STATE: Khi chưa chọn lớp hoặc Khóa học & Cơ sở đang chọn chưa có lớp học nào */}
      {!currentClass ? (
        availableClasses.length > 0 ? (
          <div className="rounded-3xl bg-[#111827]/80 border border-amber-500/30 p-8 backdrop-blur-md shadow-xl space-y-5">
            <div className="text-center space-y-2 max-w-xl mx-auto">
              <div className="w-14 h-14 rounded-2xl bg-amber-500/10 border border-amber-500/30 flex items-center justify-center text-amber-400 mx-auto">
                <UserCheck className="w-7 h-7" />
              </div>
              <h3 className="text-base font-extrabold text-white">
                Chọn lớp để điểm danh
              </h3>
              <p className="text-xs text-slate-300 font-medium">
                Bạn được phân công <strong className="text-amber-400">{availableClasses.length} lớp</strong> trong khóa học này. Vui lòng chọn một lớp bên dưới để mở sổ điểm danh:
              </p>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3 max-w-4xl mx-auto">
              {sortByLabelVi(availableClasses, c => c.name).map(cls => {
                const slot = store.timeSlots.find(ts => ts.id === cls.time_slot_id);
                const fac = store.facilities.find(f => f.id === cls.facility_id);
                const clsPhase = getClassPhase(cls, today, store.terms);
                return (
                  <button
                    key={cls.id}
                    type="button"
                    onClick={() => {
                      setSelectedClassId(cls.id);
                      onSelectClass(cls);
                    }}
                    className="p-4 rounded-2xl bg-slate-900/90 hover:bg-slate-800 border border-slate-700/80 hover:border-amber-500/60 text-left transition-all group shadow-md"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-extrabold text-sm text-white group-hover:text-amber-400 transition-colors">
                        {cls.name}
                      </span>
                      <span className={`px-2 py-0.5 rounded-md text-[10px] font-bold border shrink-0 ${
                        clsPhase === 'upcoming'
                          ? 'bg-sky-500/15 text-sky-300 border-sky-500/30'
                          : clsPhase === 'ended'
                          ? 'bg-slate-800 text-slate-400 border-slate-700'
                          : 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                      }`}>
                        {clsPhase === 'upcoming' ? 'Sắp bắt đầu' : clsPhase === 'ended' ? 'Đã kết thúc' : 'Đang học'}
                      </span>
                    </div>
                    <div className="text-[11px] text-slate-400 mt-1 space-y-0.5">
                      <div>Ca học: <strong className="text-slate-200">{slot?.name || 'Chưa gán'}</strong></div>
                      <div>Phòng/Sân: <strong className="text-slate-200">{fac?.name || 'Chưa gán'}</strong></div>
                    </div>
                    <div className="mt-3 inline-flex items-center gap-1 text-[11px] font-bold text-amber-400">
                      <span>Mở sổ điểm danh</span>
                      <ChevronRight className="w-3.5 h-3.5" />
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        ) : (
          <div className="rounded-3xl bg-[#111827]/80 border border-amber-500/30 p-10 text-center backdrop-blur-md shadow-xl space-y-4">
            <div className="w-16 h-16 rounded-2xl bg-amber-500/10 border border-amber-500/30 flex items-center justify-center text-amber-400 mx-auto">
              <FolderOpen className="w-8 h-8" />
            </div>
            <div className="space-y-1.5 max-w-xl mx-auto">
              <h3 className="text-base font-extrabold text-white">
                Liên hệ Học vụ để được phân lớp
              </h3>
              <p className="text-sm text-slate-300 font-medium">
                Hiện chưa có lớp học nào được phân công trong khóa &amp; cơ sở này. Vui lòng liên hệ Ban Học vụ để được phân lớp hoặc chuyển sang cơ sở khác.
              </p>
            </div>
            <div className="flex items-center justify-center gap-3 pt-2 flex-wrap">
              <button
                type="button"
                onClick={() => requestChangeWithDirtyCheck(() => setSelectedCampusId(selectedCampusId === 'camp_pmh' ? 'camp_pl' : 'camp_pmh'))}
                className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 text-xs font-bold transition-colors flex items-center gap-2"
              >
                <Building2 className="w-4 h-4 text-cyan-400" />
                <span>Chuyển sang {selectedCampusId === 'camp_pmh' ? 'Cơ sở Phú Lâm (PL)' : 'Cơ sở Phú Mỹ Hưng (PMH)'}</span>
              </button>
              {!isTeacherRole && onNavigateTab && (
                <button
                  type="button"
                  onClick={() => onNavigateTab('sub_classes')}
                  className="px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-extrabold transition-colors flex items-center gap-2 shadow-lg shadow-amber-500/20"
                >
                  <PlusCircle className="w-4 h-4" />
                  <span>Mở thêm lớp trong Lớp Học Ngoại Khóa</span>
                </button>
              )}
            </div>
          </div>
        )
      ) : (
        <>
          {/* Royal Snack Live Summary Bar */}
          <div className="rounded-2xl bg-gradient-to-r from-amber-500/10 via-slate-900 to-emerald-500/10 border border-slate-800 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex items-center gap-2">
              <Coffee className="w-5 h-5 text-amber-400" />
              <div>
                <div className="text-xs font-bold text-white">Đối Soát Bánh Sữa Buổi Này (Dành riêng cho HS Royal)</div>
                <div className="text-[11px] text-slate-400">
                  Công thức: Tiêu thụ = Có mặt + Vắng KP | Hoàn trả bếp = Vắng CP (Bắt buộc kèm minh chứng Drive)
                </div>
              </div>
            </div>

            <div className="flex items-center gap-4 text-xs font-mono font-bold">
              <div className="text-slate-300">
                <span className="text-[10px] text-slate-500 block uppercase">Định mức Royal:</span>
                <span>{totalRoyalCount} suất</span>
              </div>
              <div className="text-emerald-400">
                <span className="text-[10px] text-slate-500 block uppercase">Tiêu thụ:</span>
                <span>{liveConsumed} suất</span>
              </div>
              <div className="text-amber-400">
                <span className="text-[10px] text-slate-500 block uppercase">Hoàn trả bếp:</span>
                <span>{liveReturned} suất</span>
              </div>
            </div>
          </div>

          {/* Attendance List Container (Cards or Table) */}
          <div className="rounded-3xl bg-[#111827]/80 border border-slate-800/80 overflow-hidden backdrop-blur-md shadow-xl">
            <div className="p-4 border-b border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-bold text-white flex items-center gap-2 flex-wrap">
                  <span>
                    Sổ Điểm Danh Học Viên Ca {selectedDayLabel} ({enrolledStudents.length}/
                    {enrolledStudents.length + offScheduleStudents.length} học sinh có lịch học)
                  </span>
                  {weekdayMismatchStudentsCount > 0 && (
                    <span className="px-2.5 py-0.5 rounded-full bg-cyan-500/15 text-cyan-300 border border-cyan-500/30 text-[11px] font-bold">
                      Đã lọc {weekdayMismatchStudentsCount} HV không thuộc lịch {selectedDayLabel}
                    </span>
                  )}
                  {notStartedStudentsCount > 0 && (
                    <span className="px-2.5 py-0.5 rounded-full bg-sky-500/15 text-sky-300 border border-sky-500/30 text-[11px] font-bold">
                      {notStartedStudentsCount} HV chưa vào học ở ngày này
                    </span>
                  )}
                  {droppedExcludedStudentsCount > 0 && (
                    <span className="px-2.5 py-0.5 rounded-full bg-rose-500/15 text-rose-300 border border-rose-500/30 text-[11px] font-bold">
                      {droppedExcludedStudentsCount} HV đã kết thúc / nghỉ / chuyển / hủy
                    </span>
                  )}
                </h3>
                <p className="text-xs text-slate-400 mt-0.5">
                  * Hệ thống tự động hiển thị đúng học sinh có đăng ký học vào <strong>{selectedDayLabel} ({formatDateVN(selectedDate)})</strong>. Học sinh học lệch thứ/bán phần hoặc chưa tới ngày vào học sẽ không bị tính vắng sai và không phát sinh suất bánh sữa dư.
                </p>
              </div>

              <div className="flex items-center gap-2.5 flex-wrap">
                {offScheduleStudents.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setShowOffScheduleStudents(prev => !prev)}
                    className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition-all flex items-center gap-1.5 ${
                      showOffScheduleStudents
                        ? 'bg-cyan-500/20 text-cyan-300 border-cyan-500/40'
                        : 'bg-slate-900 text-slate-300 border-slate-700 hover:border-cyan-500/40 hover:text-cyan-300'
                    }`}
                  >
                    <Calendar className="w-3.5 h-3.5 text-cyan-400" />
                    <span>
                      {showOffScheduleStudents
                        ? `Ẩn HV không học buổi này (${offScheduleStudents.length})`
                        : `Xem HV được lọc buổi này (${offScheduleStudents.length})`}
                    </span>
                  </button>
                )}
                <ViewToggle viewMode={viewMode} onViewModeChange={setViewMode} />
              </div>
            </div>

            {/* Off-Schedule / Pre-Start / Dropped / Ended Students Info Drawer */}
            {offScheduleStudents.length > 0 && showOffScheduleStudents && (
              <div className="mx-4 mt-4 p-3.5 rounded-2xl bg-cyan-950/20 border border-cyan-500/30 space-y-2.5">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div className="text-xs font-bold text-cyan-300 flex items-center gap-2">
                    <Calendar className="w-4 h-4 text-cyan-400 shrink-0" />
                    <span>
                      Danh sách học viên được lọc khỏi ca học {selectedDayLabel} ({formatDateVN(selectedDate)}) — Tự động miễn điểm danh & không tính bánh sữa:
                    </span>
                  </div>
                  <span className="text-[10px] font-mono text-cyan-400 bg-cyan-500/10 px-2 py-0.5 rounded border border-cyan-500/20">
                    {offScheduleStudents.length} học viên
                  </span>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5">
                  {offScheduleStudents.map(({ student, enrollment, reason, startDate }) => {
                    const effectiveStart = startDate || getEnrollmentStartDate(enrollment, currentClass || undefined);
                    const isBeforeJoin = reason === 'not_started' || Boolean(effectiveStart && selectedDate < effectiveStart);
                    const isEndedOrDropped = reason === 'dropped' || reason === 'ended';
                    const statusBadge = getEnrollmentStatusDisplay(enrollment, currentClass || undefined, today, store.terms);
                    const promotedTarget = getPromotedTargetInfo(enrollment, store.enrollments, store.classes, store.promotionHistories);
                    const studentDaysText =
                      enrollment.enrolled_days_of_week && enrollment.enrolled_days_of_week.length > 0
                        ? formatDaysListLabel(enrollment.enrolled_days_of_week)
                        : formatDaysListLabel(classDays);

                    return (
                      <div
                        key={student.id}
                        className="p-2.5 rounded-xl bg-slate-900/90 border border-slate-800 flex items-center justify-between gap-2 opacity-90"
                      >
                        <div className="min-w-0">
                          <div className="font-bold text-slate-200 text-xs truncate flex items-center gap-1.5">
                            <span>{student.name}</span>
                            <span className="text-[10px] font-mono text-slate-400">({student.code})</span>
                          </div>
                          <div className="text-[10px] text-cyan-300 font-semibold mt-0.5">
                            {isEndedOrDropped
                              ? statusBadge.label
                              : isBeforeJoin
                              ? `Bắt đầu học từ ${formatDateVN(effectiveStart)}`
                              : reason === 'out_of_class_bounds'
                              ? 'Ngoài thời gian khóa học'
                              : `Chỉ học ${studentDaysText}`}
                          </div>
                          {promotedTarget && (
                            <button
                              type="button"
                              onClick={() =>
                                requestChangeWithDirtyCheck(() => {
                                  setSelectedTermId(promotedTarget.targetClass.term_id);
                                  setSelectedCampusId(promotedTarget.targetClass.campus_id);
                                  setSelectedClassId(promotedTarget.targetClass.id);
                                  onSelectClass(promotedTarget.targetClass);
                                })
                              }
                              className="mt-1 inline-flex items-center gap-1 text-[10px] text-indigo-300 hover:text-indigo-200 underline font-semibold text-left"
                              title="Chuyển sang lớp khóa mới của học sinh"
                            >
                              <span>
                                Đã xếp lớp {promotedTarget.targetClass.code || promotedTarget.targetClass.name} từ {formatDateShortVN(promotedTarget.startDate)}
                              </span>
                              <ExternalLink className="w-2.5 h-2.5 shrink-0" />
                            </button>
                          )}
                        </div>
                        <span className={`px-2 py-1 rounded-lg border text-[10px] font-bold shrink-0 ${
                          isEndedOrDropped
                            ? statusBadge.tone === 'completed'
                              ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                              : statusBadge.tone === 'transferred'
                              ? 'bg-amber-500/15 text-amber-300 border-amber-500/30'
                              : 'bg-rose-500/15 text-rose-300 border-rose-500/30'
                            : isBeforeJoin
                            ? 'bg-sky-500/15 text-sky-300 border-sky-500/30'
                            : 'bg-slate-800 text-slate-400 border-slate-700'
                        }`}>
                          {isEndedOrDropped
                            ? statusBadge.label
                            : isBeforeJoin
                            ? 'Chưa bắt đầu'
                            : reason === 'out_of_class_bounds'
                            ? 'Ngoài khóa'
                            : 'Lịch khác thứ'}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

        {/* VIEW 1: CARDS VIEW */}
        {viewMode === 'cards' && (
          <div className="p-4 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {enrolledStudents.map((student, idx) => {
              const currentStatus = attendanceState[student.id]?.status || 'present';
              const currentNote = attendanceState[student.id]?.note || '';
              const proofUrl = attendanceState[student.id]?.proof_url;
              const proofFileName = attendanceState[student.id]?.proof_file_name;
              const invoice = store.invoices.find(
                i => i.student_id === student.id && i.class_id === currentClass.id
              );
              const enr =
                allClassEnrollments.find(e => e.student_id === student.id) ||
                store.enrollments.find(e => e.student_id === student.id && e.class_id === currentClass.id);
              const isTrial = enr?.status === 'trial';
              const enrPhase = enr ? getEnrollmentPhase(enr, currentClass, today, store.terms) : 'active';
              const statusDisplay = getEnrollmentStatusDisplay(enr, currentClass, today, store.terms);
              const promotedTarget = enr
                ? getPromotedTargetInfo(enr, store.enrollments, store.classes, store.promotionHistories)
                : null;

              return (
                <div 
                  key={student.id}
                  className={`rounded-2xl p-4 border transition-all ${
                    isUpcomingClass || enrPhase === 'upcoming'
                      ? 'bg-slate-900/90 border-sky-500/30'
                      : currentStatus === 'present'
                      ? 'bg-slate-900/90 border-emerald-500/30 shadow-lg shadow-emerald-500/5'
                      : currentStatus === 'absent_excused'
                      ? 'bg-slate-900/90 border-amber-500/40 shadow-lg shadow-amber-500/10'
                      : 'bg-slate-900/90 border-rose-500/30 shadow-lg shadow-rose-500/5'
                  }`}
                >
                  {/* Card Header */}
                  <div className="flex items-start justify-between gap-2 mb-3">
                    <div>
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="font-extrabold text-white text-sm">{student.name}</span>
                        <span className={`px-2 py-0.5 rounded-full border text-[10px] font-bold ${
                          statusDisplay.tone === 'completed'
                            ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                            : statusDisplay.tone === 'dropped'
                            ? 'bg-rose-500/15 text-rose-300 border-rose-500/30'
                            : statusDisplay.tone === 'transferred'
                            ? 'bg-amber-500/15 text-amber-300 border-amber-500/30'
                            : statusDisplay.tone === 'upcoming'
                            ? 'bg-sky-500/15 text-sky-300 border-sky-500/30'
                            : statusDisplay.tone === 'trial'
                            ? 'bg-purple-500/20 text-purple-300 border-purple-500/40'
                            : 'bg-emerald-500/10 text-emerald-300 border-emerald-500/25'
                        }`}>
                          {statusDisplay.label}
                        </span>
                        {promotedTarget && (
                          <button
                            type="button"
                            onClick={() =>
                              requestChangeWithDirtyCheck(() => {
                                setSelectedTermId(promotedTarget.targetClass.term_id);
                                setSelectedCampusId(promotedTarget.targetClass.campus_id);
                                setSelectedClassId(promotedTarget.targetClass.id);
                                onSelectClass(promotedTarget.targetClass);
                              })
                            }
                            className="px-2 py-0.5 rounded-full bg-indigo-500/15 hover:bg-indigo-500/25 text-indigo-300 border border-indigo-500/30 text-[10px] font-bold inline-flex items-center gap-1 transition-colors"
                            title="Mở lớp khóa mới của học sinh"
                          >
                            <span>
                              Đã xếp lớp {promotedTarget.targetClass.code || promotedTarget.targetClass.name} từ {formatDateShortVN(promotedTarget.startDate)}
                            </span>
                            <ExternalLink className="w-2.5 h-2.5" />
                          </button>
                        )}
                        {isTrial && (
                          <span className="px-2 py-0.5 rounded-full bg-purple-500/20 text-purple-300 border border-purple-500/40 text-[10px] font-bold flex items-center gap-1">
                            <span>[ 🧪 Học Thử Buổi 1 ]</span>
                          </span>
                        )}
                        {enr && (enr.is_partial_schedule || (enr.enrolled_days_of_week && enr.enrolled_days_of_week.length < classDays.length)) && (
                          <span className="px-2 py-0.5 rounded-full bg-cyan-500/20 text-cyan-300 border border-cyan-500/40 text-[10px] font-bold">
                            🗓️ Chỉ học {formatDaysListLabel(enr.enrolled_days_of_week || classDays)} ({enr.registered_sessions}b)
                          </span>
                        )}
                      </div>
                      {isTrial && !isAttendanceLocked && (
                        <div className="flex items-center gap-1.5 mt-1.5">
                          <button
                            type="button"
                            onClick={() => handleQuickTrialAction(student, 'promote')}
                            className="px-2 py-0.5 rounded-md bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-300 border border-emerald-500/40 text-[9.5px] font-bold flex items-center gap-1 transition-colors"
                            title="Chuyển Lên Chính Thức (Kích hoạt thu học phí trọn khóa)"
                          >
                            <CheckCircle2 className="w-2.5 h-2.5 text-emerald-400" />
                            <span>Chuyển Lên Chính Thức</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => handleQuickTrialAction(student, 'drop')}
                            className="px-2 py-0.5 rounded-md bg-rose-500/20 hover:bg-rose-500/30 text-rose-300 border border-rose-500/40 text-[9.5px] font-bold flex items-center gap-1 transition-colors"
                            title="Dừng Sau Buổi Thử (Hủy hóa đơn, giải phóng sĩ số lớp)"
                          >
                            <XCircle className="w-2.5 h-2.5 text-rose-400" />
                            <span>Dừng Sau Buổi Thử</span>
                          </button>
                        </div>
                      )}
                      <div className="flex items-center gap-2 mt-1">
                        <span className={`px-2 py-0.5 rounded font-mono text-[10px] font-bold ${
                          student.is_royal_student
                            ? 'bg-amber-500/20 text-amber-300 border border-amber-500/30'
                            : 'bg-slate-800 text-slate-300'
                        }`}>
                          {student.code}
                        </span>
                        <span className="text-[11px] text-slate-400">PH: {student.parent_phone}</span>
                      </div>
                    </div>

                    {student.is_royal_student && (
                      <span className="p-1 rounded-lg bg-amber-500/20 text-amber-400" title="Có suất bánh sữa">
                        <Coffee className="w-4 h-4" />
                      </span>
                    )}
                  </div>

                  {/* Medical Note */}
                  {student.medical_notes && (
                    <div className="mb-3 p-2 rounded-xl bg-rose-500/10 border border-rose-500/20 text-[11px] text-rose-300 flex items-start gap-1.5">
                      <AlertCircle className="w-3.5 h-3.5 text-rose-400 shrink-0 mt-0.5" />
                      <span>{student.medical_notes}</span>
                    </div>
                  )}

                  {/* Proof Attachment Badge if Vắng CP */}
                  {currentStatus === 'absent_excused' && (
                    <div className="mb-3 p-2.5 rounded-2xl bg-amber-500/10 border border-amber-500/30 space-y-2">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-bold text-amber-300 flex items-center gap-1.5">
                          <Paperclip className="w-3.5 h-3.5 text-amber-400" />
                          <span>Đơn xin nghỉ & minh chứng:</span>
                        </span>
                        <div className="flex items-center gap-1">
                          {!isAttendanceLocked && (
                            <button
                              type="button"
                              onClick={() => handleOpenProofModal(student)}
                              className="text-[10px] text-amber-400 hover:text-amber-300 underline font-semibold px-1 py-0.5 rounded hover:bg-amber-500/10"
                              title="Thay đổi hoặc nạp lại tệp minh chứng"
                            >
                              Đổi tệp
                            </button>
                          )}
                          {!isAttendanceLocked && (
                            <button
                              type="button"
                              onClick={() => handleRemoveProof(student.id)}
                              className="text-[10px] text-rose-400 hover:text-rose-300 p-0.5 rounded hover:bg-rose-500/10"
                              title="Gỡ tệp minh chứng"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </div>

                      {(proofUrl || attendanceState[student.id]?.proof_base64) ? (
                        <div className="flex items-center justify-between gap-2 p-2 rounded-xl bg-slate-950/80 border border-slate-800">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <a
                              href={GOOGLE_DRIVE_ROOT_URL}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="px-1.5 py-0.5 rounded bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-400 text-[9px] font-bold shrink-0 flex items-center gap-1"
                              title="Mở thư mục Google Drive lưu đơn nghỉ phép"
                            >
                              <ExternalLink className="w-2.5 h-2.5 text-emerald-400" />
                              <span>Google Drive</span>
                            </a>
                            <span className="text-[11px] text-slate-200 font-mono truncate" title={proofFileName || 'don_nghi_phep.jpg'}>
                              {proofFileName || 'don_nghi_phep.jpg'}
                            </span>
                          </div>

                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              onClick={() => setPreviewProofModal({ student, record: attendanceState[student.id] })}
                              className="px-2 py-1 rounded-lg bg-cyan-500/20 hover:bg-cyan-500/30 text-cyan-300 text-[10px] font-bold flex items-center gap-1 transition-colors"
                              title="Xem đơn trực tiếp trong ứng dụng"
                            >
                              <Eye className="w-3 h-3 text-cyan-400" />
                              <span>Xem đơn</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => triggerFileDownload(proofFileName || 'don_xin_nghi_phep.jpg', attendanceState[student.id]?.proof_base64 || proofUrl || '')}
                              className="p-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 transition-colors"
                              title="Tải tệp xuống máy"
                            >
                              <Download className="w-3 h-3" />
                            </button>
                          </div>
                        </div>
                      ) : (
                        <div className="flex items-center justify-between p-2 rounded-xl bg-slate-900/80 border border-slate-800 text-slate-400 text-[11px]">
                          <span className="flex items-center gap-1.5 text-slate-300">
                            <Check className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                            <span>Chưa đính kèm file (Tùy chọn)</span>
                          </span>
                          <button
                            type="button"
                            disabled={isAttendanceLocked}
                            onClick={() => handleOpenProofModal(student)}
                            className="px-2 py-0.5 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 disabled:opacity-40 disabled:cursor-not-allowed text-amber-300 border border-amber-500/30 font-bold text-[10px] transition-colors"
                          >
                            + Nạp file
                          </button>
                        </div>
                      )}
                    </div>
                  )}

                  {/* 3-State Buttons */}
                  <div className="space-y-1.5">
                    <span className="text-[10px] font-bold uppercase text-slate-400 block tracking-wider">
                      Điểm danh chuyên cần:
                    </span>
                    <div className="grid grid-cols-3 gap-1.5">
                      <button
                        type="button"
                        disabled={isAttendanceLocked}
                        onClick={() => handleSetStatus(student, 'present')}
                        className={`py-2 px-1 rounded-xl text-xs font-bold transition-all flex flex-col items-center justify-center gap-1 ${
                          isAttendanceLocked ? 'opacity-40 cursor-not-allowed bg-slate-800 text-slate-500' :
                          currentStatus === 'present'
                            ? 'bg-emerald-600 text-white shadow-md shadow-emerald-600/30 font-extrabold ring-1 ring-emerald-400'
                            : 'bg-slate-800 text-slate-400 hover:text-white hover:bg-slate-700'
                        }`}
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        <span>Có mặt</span>
                      </button>

                      <button
                        type="button"
                        disabled={isAttendanceLocked}
                        onClick={() => handleSetStatus(student, 'absent_excused')}
                        className={`py-2 px-1 rounded-xl text-xs font-bold transition-all flex flex-col items-center justify-center gap-1 ${
                          isAttendanceLocked ? 'opacity-40 cursor-not-allowed bg-slate-800 text-slate-500' :
                          currentStatus === 'absent_excused'
                            ? 'bg-amber-500 text-slate-950 shadow-md shadow-amber-500/30 font-extrabold ring-1 ring-amber-300'
                            : 'bg-slate-800 text-slate-400 hover:text-white hover:bg-slate-700'
                        }`}
                      >
                        <AlertTriangle className="w-3.5 h-3.5" />
                        <span>Vắng CP</span>
                      </button>

                      <button
                        type="button"
                        disabled={isAttendanceLocked}
                        onClick={() => handleSetStatus(student, 'absent_unexcused')}
                        className={`py-2 px-1 rounded-xl text-xs font-bold transition-all flex flex-col items-center justify-center gap-1 ${
                          isAttendanceLocked ? 'opacity-40 cursor-not-allowed bg-slate-800 text-slate-500' :
                          currentStatus === 'absent_unexcused'
                            ? 'bg-rose-600 text-white shadow-md shadow-rose-600/30 font-extrabold ring-1 ring-rose-400'
                            : 'bg-slate-800 text-slate-400 hover:text-white hover:bg-slate-700'
                        }`}
                      >
                        <XCircle className="w-3.5 h-3.5" />
                        <span>Vắng KP</span>
                      </button>
                    </div>
                  </div>

                  {/* Note Input */}
                  <div className="mt-3">
                    <input
                      type="text"
                      disabled={isAttendanceLocked}
                      placeholder="Lý do nghỉ hoặc ghi chú..."
                      value={currentNote}
                      onChange={(e) => setNote(student.id, e.target.value)}
                      className="w-full px-2.5 py-1.5 rounded-xl bg-slate-950 border border-slate-700/80 text-white text-xs placeholder-slate-600 focus:outline-none focus:border-amber-500 disabled:opacity-40"
                    />
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* VIEW 2: TABLE VIEW */}
        {viewMode === 'table' && (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-900/80 text-slate-400 uppercase font-bold text-[10px] tracking-wider border-b border-slate-800">
                <tr>
                  <th className="py-3 px-4">STT</th>
                  <th className="py-3 px-4">Mã HV</th>
                  <th className="py-3 px-4">Họ và Tên</th>
                  <th className="py-3 px-4">Phân Loại / Bánh Sữa</th>
                  <th className="py-3 px-4">Lưu Ý Y Tế & Minh Chứng</th>
                  <th className="py-3 px-4">Tình Trạng Học Phí</th>
                  <th className="py-3 px-4 text-center">Chuyên Cần</th>
                  <th className="py-3 px-4">Ghi Chú Lý Do</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60">
                {enrolledStudents.map((student, idx) => {
                  const currentStatus = attendanceState[student.id]?.status || 'present';
                  const currentNote = attendanceState[student.id]?.note || '';
                  const proofUrl = attendanceState[student.id]?.proof_url;
                  const proofFileName = attendanceState[student.id]?.proof_file_name;
                  const invoice = store.invoices.find(
                    i => i.student_id === student.id && i.class_id === currentClass.id
                  );
                  const enr =
                    allClassEnrollments.find(e => e.student_id === student.id) ||
                    store.enrollments.find(e => e.student_id === student.id && e.class_id === currentClass.id);
                  const isTrial = enr?.status === 'trial';
                  const statusDisplay = getEnrollmentStatusDisplay(enr, currentClass, today, store.terms);
                  const promotedTarget = enr
                    ? getPromotedTargetInfo(enr, store.enrollments, store.classes, store.promotionHistories)
                    : null;

                  return (
                    <tr key={student.id} className="hover:bg-slate-800/30 transition-colors">
                      <td className="py-3 px-4 font-mono text-slate-500">{idx + 1}</td>
                      
                      <td className="py-3 px-4">
                        <span className={`px-2 py-0.5 rounded font-mono font-bold ${
                          student.is_royal_student
                            ? 'bg-amber-500/20 text-amber-300 border border-amber-500/30'
                            : 'bg-slate-800 text-slate-300'
                        }`}>
                          {student.code}
                        </span>
                      </td>

                      <td className="py-3 px-4">
                        <div className="font-bold text-white flex items-center gap-1.5 flex-wrap">
                          <span>{student.name}</span>
                          <span className={`px-2 py-0.5 rounded-full border text-[10px] font-bold ${
                            statusDisplay.tone === 'completed'
                              ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                              : statusDisplay.tone === 'dropped'
                              ? 'bg-rose-500/15 text-rose-300 border-rose-500/30'
                              : statusDisplay.tone === 'transferred'
                              ? 'bg-amber-500/15 text-amber-300 border-amber-500/30'
                              : statusDisplay.tone === 'upcoming'
                              ? 'bg-sky-500/15 text-sky-300 border-sky-500/30'
                              : statusDisplay.tone === 'trial'
                              ? 'bg-purple-500/20 text-purple-300 border-purple-500/40'
                              : 'bg-emerald-500/10 text-emerald-300 border-emerald-500/25'
                          }`}>
                            {statusDisplay.label}
                          </span>
                          {promotedTarget && (
                            <button
                              type="button"
                              onClick={() =>
                                requestChangeWithDirtyCheck(() => {
                                  setSelectedTermId(promotedTarget.targetClass.term_id);
                                  setSelectedCampusId(promotedTarget.targetClass.campus_id);
                                  setSelectedClassId(promotedTarget.targetClass.id);
                                  onSelectClass(promotedTarget.targetClass);
                                })
                              }
                              className="px-2 py-0.5 rounded-full bg-indigo-500/15 hover:bg-indigo-500/25 text-indigo-300 border border-indigo-500/30 text-[10px] font-bold inline-flex items-center gap-1 transition-colors"
                              title="Mở lớp khóa mới của học sinh"
                            >
                              <span>
                                Đã xếp lớp {promotedTarget.targetClass.code || promotedTarget.targetClass.name} từ {formatDateShortVN(promotedTarget.startDate)}
                              </span>
                              <ExternalLink className="w-2.5 h-2.5" />
                            </button>
                          )}
                          {isTrial && (
                            <span className="px-2 py-0.5 rounded-full bg-purple-500/20 text-purple-300 border border-purple-500/40 text-[10px] font-bold flex items-center gap-1">
                              <span>[ 🧪 Học Thử Buổi 1 ]</span>
                            </span>
                          )}
                          {enr && (enr.is_partial_schedule || (enr.enrolled_days_of_week && enr.enrolled_days_of_week.length < classDays.length)) && (
                            <span className="px-2 py-0.5 rounded-full bg-cyan-500/20 text-cyan-300 border border-cyan-500/40 text-[10px] font-bold">
                              🗓️ Chỉ học {formatDaysListLabel(enr.enrolled_days_of_week || classDays)} ({enr.registered_sessions}b)
                            </span>
                          )}
                        </div>
                        <div className="text-[10px] text-slate-500">PH: {student.parent_phone}</div>
                        {isTrial && !isAttendanceLocked && (
                          <div className="flex items-center gap-1 mt-1 flex-wrap">
                            <button
                              type="button"
                              onClick={() => handleQuickTrialAction(student, 'promote')}
                              className="px-1.5 py-0.5 rounded bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-300 border border-emerald-500/40 text-[9px] font-bold flex items-center gap-0.5 transition-colors"
                              title="Chuyển Lên Chính Thức"
                            >
                              <CheckCircle2 className="w-2.5 h-2.5 text-emerald-400" />
                              <span>Lên chính thức</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => handleQuickTrialAction(student, 'drop')}
                              className="px-1.5 py-0.5 rounded bg-rose-500/20 hover:bg-rose-500/30 text-rose-300 border border-rose-500/40 text-[9px] font-bold flex items-center gap-0.5 transition-colors"
                              title="Dừng Sau Buổi Thử"
                            >
                              <XCircle className="w-2.5 h-2.5 text-rose-400" />
                              <span>Dừng sau buổi thử</span>
                            </button>
                          </div>
                        )}
                      </td>

                      <td className="py-3 px-4">
                        {student.is_royal_student ? (
                          <span className="px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-400 border border-amber-500/30 text-[10px] font-bold inline-flex items-center gap-1">
                            <Coffee className="w-3 h-3 text-amber-400" />
                            Có suất bánh sữa
                          </span>
                        ) : (
                          <span className="px-2 py-0.5 rounded-full bg-slate-800 text-slate-400 text-[10px] font-medium">
                            Học sinh ngoài (Không suất)
                          </span>
                        )}
                      </td>

                      {/* Lưu ý y tế & Minh chứng Drive */}
                      <td className="py-3 px-4 max-w-xs space-y-1">
                        {student.medical_notes ? (
                          <div className="flex items-start gap-1 p-1 rounded-lg bg-rose-500/10 border border-rose-500/20 text-[11px] text-rose-300">
                            <AlertCircle className="w-3 h-3 text-rose-400 shrink-0 mt-0.5" />
                            <span>{student.medical_notes}</span>
                          </div>
                        ) : (
                          <span className="text-slate-500 text-[11px] italic">Bình thường</span>
                        )}

                        {currentStatus === 'absent_excused' && (
                          <div className="pt-1.5">
                            {(proofUrl || attendanceState[student.id]?.proof_base64) ? (
                              <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-slate-900 border border-emerald-500/30 text-[11px]">
                                <a
                                  href={GOOGLE_DRIVE_ROOT_URL}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="flex items-center gap-1 text-emerald-400 font-bold text-[9px] px-1 py-0.5 rounded bg-emerald-500/10 hover:bg-emerald-500/20 border border-emerald-500/20 shrink-0"
                                  title="Mở thư mục Google Drive lưu đơn nghỉ phép"
                                >
                                  <ExternalLink className="w-2.5 h-2.5" />
                                  <span>Drive</span>
                                </a>
                                <span className="font-mono text-slate-200 max-w-[110px] truncate" title={proofFileName || 'don_nghi_phep.jpg'}>
                                  {proofFileName || 'don_nghi_phep.jpg'}
                                </span>
                                <button
                                  type="button"
                                  onClick={() => setPreviewProofModal({ student, record: attendanceState[student.id] })}
                                  className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-cyan-500/20 hover:bg-cyan-500/30 text-cyan-300 font-bold text-[10px] transition-colors"
                                  title="Xem đơn trực tiếp trong ứng dụng"
                                >
                                  <Eye className="w-3 h-3 text-cyan-400" />
                                  <span>Xem</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => triggerFileDownload(proofFileName || 'don_xin_nghi_phep.jpg', attendanceState[student.id]?.proof_base64 || proofUrl || '')}
                                  className="p-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white transition-colors"
                                  title="Tải tệp xuống"
                                >
                                  <Download className="w-3 h-3" />
                                </button>
                                {!isAttendanceLocked && (
                                  <>
                                    <button
                                      type="button"
                                      onClick={() => handleRemoveProof(student.id)}
                                      className="p-1 rounded bg-slate-800 hover:bg-rose-500/20 text-slate-400 hover:text-rose-400 transition-colors"
                                      title="Gỡ bỏ tệp (vẫn giữ trạng thái Vắng CP)"
                                    >
                                      <Trash2 className="w-3 h-3" />
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => handleOpenProofModal(student)}
                                      className="p-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-400 hover:text-amber-400 transition-colors"
                                      title="Đổi hoặc nạp lại đơn khác"
                                    >
                                      <Edit2 className="w-3 h-3" />
                                    </button>
                                  </>
                                )}
                              </div>
                            ) : !isAttendanceLocked ? (
                              <button
                                type="button"
                                onClick={() => handleOpenProofModal(student)}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl bg-slate-900 border border-slate-700/80 hover:border-amber-500/40 text-slate-300 hover:text-white text-[10px] font-semibold transition-colors"
                                title="Đính kèm file minh chứng lên server (tùy chọn)"
                              >
                                <Paperclip className="w-3 h-3 text-amber-400" />
                                <span>+ Đính kèm file (Tùy chọn)</span>
                              </button>
                            ) : (
                              <span className="text-[10px] text-slate-500 italic">Không có minh chứng</span>
                            )}
                          </div>
                        )}
                      </td>

                      <td className="py-3 px-4">
                        {invoice?.is_trial_pending ? (
                          <span className="px-2 py-0.5 rounded-full bg-purple-500/20 text-purple-300 border border-purple-500/40 text-[10px] font-bold flex items-center gap-1">
                            <Sparkles className="w-2.5 h-2.5 text-purple-400" />
                            Chờ hoàn thành thử
                          </span>
                        ) : invoice ? (
                          invoice.payment_status === 'paid' ? (
                            <span className="px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-400 border border-emerald-500/30 text-[10px] font-bold">
                              Đã nộp đủ
                            </span>
                          ) : invoice.payment_status === 'partial' ? (
                            <span className="px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-400 border border-amber-500/30 text-[10px] font-bold">
                              Còn nợ: {formatVND(invoice.outstanding_amount)}
                            </span>
                          ) : (
                            <span className="px-2 py-0.5 rounded-full bg-rose-500/20 text-rose-400 border border-rose-500/30 text-[10px] font-bold">
                              Chưa đóng: {formatVND(invoice.outstanding_amount)}
                            </span>
                          )
                        ) : (
                          <span className="text-slate-500 text-[11px]">Chưa tạo HĐ</span>
                        )}
                      </td>

                      {/* Attendance Radio Button Group */}
                      <td className="py-3 px-4">
                        <div className="flex items-center justify-center gap-1.5">
                          <button
                            type="button"
                            disabled={isAttendanceLocked}
                            onClick={() => handleSetStatus(student, 'present')}
                            className={`px-2.5 py-1 rounded-lg text-xs font-bold transition-all flex items-center gap-1 ${
                              isAttendanceLocked ? 'opacity-40 cursor-not-allowed bg-slate-800 text-slate-500' :
                              currentStatus === 'present'
                                ? 'bg-emerald-600 text-white shadow-md shadow-emerald-600/30 font-extrabold ring-1 ring-emerald-400'
                                : 'bg-slate-800 text-slate-400 hover:text-white'
                            }`}
                          >
                            <CheckCircle2 className="w-3 h-3" />
                            <span>Có mặt</span>
                          </button>

                          <button
                            type="button"
                            disabled={isAttendanceLocked}
                            onClick={() => handleSetStatus(student, 'absent_excused')}
                            className={`px-2.5 py-1 rounded-lg text-xs font-bold transition-all flex items-center gap-1 ${
                              isAttendanceLocked ? 'opacity-40 cursor-not-allowed bg-slate-800 text-slate-500' :
                              currentStatus === 'absent_excused'
                                ? 'bg-amber-500 text-slate-950 shadow-md shadow-amber-500/30 font-extrabold ring-1 ring-amber-300'
                                : 'bg-slate-800 text-slate-400 hover:text-white'
                            }`}
                          >
                            <AlertTriangle className="w-3 h-3" />
                            <span>Vắng CP</span>
                          </button>

                          <button
                            type="button"
                            disabled={isAttendanceLocked}
                            onClick={() => handleSetStatus(student, 'absent_unexcused')}
                            className={`px-2.5 py-1 rounded-lg text-xs font-bold transition-all flex items-center gap-1 ${
                              isAttendanceLocked ? 'opacity-40 cursor-not-allowed bg-slate-800 text-slate-500' :
                              currentStatus === 'absent_unexcused'
                                ? 'bg-rose-600 text-white shadow-md shadow-rose-600/30 font-extrabold ring-1 ring-rose-400'
                                : 'bg-slate-800 text-slate-400 hover:text-white'
                            }`}
                          >
                            <XCircle className="w-3 h-3" />
                            <span>Vắng KP</span>
                          </button>
                        </div>
                      </td>

                      <td className="py-3 px-4">
                        <input
                          type="text"
                          disabled={isAttendanceLocked}
                          placeholder="Nhập lý do nghỉ nếu có..."
                          value={currentNote}
                          onChange={(e) => setNote(student.id, e.target.value)}
                          className="w-full px-2.5 py-1 rounded-lg bg-slate-900 border border-slate-700 text-white text-xs placeholder-slate-600 focus:outline-none focus:border-amber-500 disabled:opacity-40"
                        />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

          </div>
        </>
      )}

      {/* MODAL: ĐÍNH KÈM MINH CHỨNG VẮNG CÓ PHÉP (EXCUSED ABSENCE PROOF MODAL) */}
      {proofModalStudent && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm animate-in fade-in duration-200">
          <div className="relative w-full max-w-lg rounded-3xl bg-[#111827] border border-amber-500/30 p-6 shadow-2xl shadow-amber-500/10 space-y-4">
            
            <div className="flex items-start justify-between">
              <div>
                <h3 className="text-base font-bold text-white flex items-center gap-2">
                  <Paperclip className="w-5 h-5 text-amber-400" />
                  <span>Cập Nhật Minh Chứng & Lý Do Vắng Có Phép</span>
                </h3>
                <p className="text-xs text-slate-300 mt-1">
                  Học sinh: <strong className="text-white">{proofModalStudent.name}</strong> ({proofModalStudent.code})
                </p>
                <p className="text-[11px] text-slate-400">
                  Lớp: <strong className="text-slate-200">{currentClass?.name}</strong> • Ngày: <strong className="text-amber-400">{selectedDate}</strong>
                </p>
              </div>

              <button
                onClick={() => setProofModalStudent(null)}
                className="p-1 rounded-xl bg-slate-800 text-slate-400 hover:text-white hover:bg-slate-700 transition-colors"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Notice about optional proof */}
            <div className="px-3 py-2 rounded-xl bg-amber-500/10 border border-amber-500/20 text-xs text-amber-300 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Check className="w-4 h-4 text-amber-400 shrink-0" />
                <span>Minh chứng là <strong>không bắt buộc</strong>. Tệp tải lên sẽ được đồng bộ vào Google Drive nhà trường.</span>
              </div>
              <a
                href={GOOGLE_DRIVE_ROOT_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="px-2 py-1 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-300 text-[10px] font-bold shrink-0 flex items-center gap-1"
              >
                <ExternalLink className="w-3 h-3" />
                <span>Mở Drive</span>
              </a>
            </div>

            {/* Error Message */}
            {proofError && (
              <div className="p-3 rounded-xl bg-rose-500/15 border border-rose-500/30 text-rose-300 text-xs font-semibold flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0 text-rose-400" />
                <span>{proofError}</span>
              </div>
            )}

            {/* Tùy chọn tải tệp minh chứng lên Google Drive */}
            <div className="space-y-1.5 p-3.5 rounded-2xl bg-slate-900 border border-slate-800">
              <div className="flex items-center justify-between">
                <label className="text-xs font-bold text-slate-200 flex items-center gap-1.5">
                  <Upload className="w-3.5 h-3.5 text-amber-400" />
                  <span>Tải đơn nghỉ phép / giấy khám lên Google Drive</span>
                </label>
                <span className="text-[10px] px-2 py-0.5 rounded-full bg-slate-800 text-slate-400 font-medium">Tùy chọn</span>
              </div>
              <p className="text-[10px] text-slate-400">
                Tệp tải lên sẽ lưu trực tiếp vào thư mục Google Drive: <span className="text-emerald-400 font-mono">{GOOGLE_DRIVE_FOLDER_ID}/02_DonNghiPhep</span>
              </p>
              
              <div className="mt-2">
                <label className="flex flex-col items-center justify-center p-4 border-2 border-dashed border-slate-700 hover:border-amber-500 rounded-xl cursor-pointer bg-slate-950/60 hover:bg-slate-950 transition-colors">
                  <Upload className="w-6 h-6 text-slate-400 mb-1" />
                  <span className="text-xs text-slate-300 font-semibold">
                    {proofUploadActive ? 'Đang tải tệp lên Google Drive...' : 'Nhấn để chọn file ảnh hoặc PDF'}
                  </span>
                  <span className="text-[10px] text-slate-500 mt-0.5">JPG, PNG, PDF tối đa 15MB</span>
                  <input
                    type="file"
                    accept="image/*,application/pdf"
                    onChange={handleSimulateUpload}
                    className="hidden"
                  />
                </label>
              </div>

              {proofFileNameInput && (
                <div className="mt-2 p-2.5 rounded-xl bg-emerald-500/15 border border-emerald-500/30 text-xs text-emerald-300 flex items-center justify-between">
                  <div className="flex items-center gap-1.5 truncate">
                    <ExternalLink className="w-4 h-4 text-emerald-400 shrink-0" />
                    <span className="font-mono text-[11px] truncate">{proofFileNameInput}</span>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <span className="text-[10px] text-emerald-400 font-bold">✓ Đã lưu Google Drive</span>
                    <button
                      type="button"
                      onClick={() => {
                        setProofFileNameInput('');
                        setProofUrlInput('');
                        setProofBase64Input('');
                      }}
                      className="text-[10px] text-rose-400 hover:text-rose-300 underline font-semibold"
                    >
                      Gỡ file
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* Note / Reason */}
            <div className="space-y-1.5">
              <label className="text-xs font-bold text-slate-300">
                Lý do nghỉ phép & Ghi chú của phụ huynh:
              </label>
              <input
                type="text"
                placeholder="VD: Phụ huynh gọi điện báo con sốt phát ban"
                value={proofNoteInput}
                onChange={(e) => setProofNoteInput(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-slate-900 border border-slate-700 text-white text-xs placeholder-slate-600 focus:outline-none focus:border-amber-500"
              />

              <div className="flex items-center gap-1.5 flex-wrap pt-1">
                {[
                  'Phụ huynh gọi điện xin phép',
                  'Sốt siêu vi có toa thuốc bác sĩ',
                  'Đơn xin phép của phụ huynh qua Zalo',
                  'Trùng lịch thi chính khóa trường Royal',
                  'Chấn thương cần nghỉ hồi phục',
                ].map(tag => (
                  <button
                    key={tag}
                    type="button"
                    onClick={() => setProofNoteInput(tag)}
                    className="px-2 py-0.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-[10px] text-slate-400 hover:text-white transition-colors"
                  >
                    + {tag}
                  </button>
                ))}
              </div>
            </div>

            {/* Modal Actions */}
            <div className="pt-2 flex items-center justify-end gap-2 border-t border-slate-800">
              <button
                type="button"
                onClick={() => setProofModalStudent(null)}
                className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-bold transition-colors"
              >
                Hủy bỏ
              </button>

              <button
                type="button"
                onClick={handleConfirmProof}
                className="px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-600 text-slate-950 text-xs font-bold shadow-lg shadow-amber-500/20 transition-all hover:scale-[1.02] flex items-center gap-1.5"
              >
                <Check className="w-4 h-4 text-slate-950" />
                <span>{proofFileNameInput ? 'Lưu Minh Chứng & Xác Nhận Vắng CP' : 'Xác Nhận Vắng Có Phép (Không File)'}</span>
              </button>
            </div>

          </div>
        </div>
      )}

      {/* MODAL: XEM MINH CHỨNG ĐƠN NGHỈ PHÉP (LIGHTBOX PREVIEW) */}
      {previewProofModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/85 backdrop-blur-md animate-in fade-in duration-200">
          <div className="relative w-full max-w-2xl rounded-3xl bg-[#111827] border border-cyan-500/30 p-6 shadow-2xl shadow-cyan-500/10 space-y-4">
            
            <div className="flex items-start justify-between border-b border-slate-800 pb-3">
              <div>
                <h3 className="text-base font-bold text-white flex items-center gap-2">
                  <Eye className="w-5 h-5 text-cyan-400" />
                  <span>Minh Chứng Đơn Xin Nghỉ Phép</span>
                </h3>
                <p className="text-xs text-slate-300 mt-1">
                  Học sinh: <strong className="text-white">{previewProofModal.student.name}</strong> ({previewProofModal.student.code}) • Lớp: <strong className="text-amber-400">{currentClass?.name}</strong>
                </p>
                <p className="text-[11px] text-slate-400">
                  Ngày nghỉ: <span className="text-slate-200 font-semibold">{selectedDate}</span> • Lý do: <span className="text-amber-300 font-medium">{previewProofModal.record.note || 'Nghỉ có phép'}</span>
                </p>
              </div>

              <button
                onClick={() => setPreviewProofModal(null)}
                className="p-1 rounded-xl bg-slate-800 text-slate-400 hover:text-white hover:bg-slate-700 transition-colors"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Image / Document Preview Area */}
            <div className="max-h-[60vh] overflow-auto flex flex-col items-center justify-center p-3 rounded-2xl bg-slate-950 border border-slate-800">
              {resolvedPreviewUrl || previewProofModal.record.proof_base64 ? (
                previewProofModal.record.proof_file_name?.toLowerCase().endsWith('.pdf') ? (
                  <div className="w-full h-[50vh] flex flex-col items-center justify-center p-4 text-center space-y-3">
                    <Paperclip className="w-12 h-12 text-amber-400" />
                    <div className="text-sm font-bold text-white">{previewProofModal.record.proof_file_name}</div>
                    <a
                      href={resolvedPreviewUrl || previewProofModal.record.proof_base64}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="px-4 py-2 rounded-xl bg-cyan-500 hover:bg-cyan-600 text-slate-950 text-xs font-bold transition-colors flex items-center gap-1.5"
                    >
                      <ExternalLink className="w-4 h-4" />
                      <span>Mở xem tệp PDF</span>
                    </a>
                  </div>
                ) : (
                  <img
                    src={resolvedPreviewUrl || previewProofModal.record.proof_base64}
                    alt="Minh chứng nghỉ phép"
                    className="max-h-[50vh] max-w-full object-contain rounded-xl shadow-lg border border-slate-700"
                  />
                )
              ) : previewProofModal.record.proof_url?.startsWith('http') ? (
                <div className="p-6 text-center space-y-3">
                  <div className="w-16 h-16 mx-auto rounded-2xl bg-cyan-500/10 border border-cyan-500/30 flex items-center justify-center text-cyan-400">
                    <Paperclip className="w-8 h-8" />
                  </div>
                  <div className="text-xs text-slate-300 font-mono break-all max-w-md mx-auto">
                    {previewProofModal.record.proof_file_name || 'Đơn nghỉ phép Google Drive'}
                  </div>
                  <a
                    href={previewProofModal.record.proof_url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-cyan-500 hover:bg-cyan-600 text-slate-950 text-xs font-bold shadow-lg shadow-cyan-500/20 transition-all"
                  >
                    <ExternalLink className="w-4 h-4" />
                    <span>Mở Tệp Trực Tiếp Trong Google Drive</span>
                  </a>
                </div>
              ) : (
                <div className="p-6 text-center text-slate-400 text-xs">
                  <span>Không tìm thấy bản xem trước trực quan. Vui lòng mở qua liên kết hoặc tải về.</span>
                </div>
              )}
            </div>

            {/* Footer Buttons */}
            <div className="pt-2 flex items-center justify-between border-t border-slate-800">
              <div className="text-[11px] text-slate-400 flex items-center gap-1.5 truncate mr-2">
                <Paperclip className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                <span className="font-mono truncate">{previewProofModal.record.proof_file_name || 'don_xin_nghi_phep.jpg'}</span>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => triggerFileDownload(
                    previewProofModal.record.proof_file_name || 'don_xin_nghi_phep.jpg',
                    previewProofModal.record.proof_base64 || previewProofModal.record.proof_url || ''
                  )}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-bold border border-slate-700 transition-colors"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Tải Về</span>
                </button>

                <button
                  type="button"
                  onClick={() => setPreviewProofModal(null)}
                  className="px-4 py-1.5 rounded-xl bg-amber-500 hover:bg-amber-600 text-slate-950 text-xs font-bold transition-colors"
                >
                  Đóng
                </button>
              </div>
            </div>

          </div>
        </div>
      )}

      {/* MODAL XÁC NHẬN GỠ MINH CHỨNG NGHỈ PHÉP (THAY CHO WINDOW.CONFIRM) */}
      {removeProofStudentId && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm animate-in fade-in duration-150">
          <div className="w-full max-w-md rounded-3xl bg-[#111827] border border-rose-500/40 p-6 shadow-2xl space-y-4">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-2xl bg-rose-500/15 border border-rose-500/30 flex items-center justify-center text-rose-400 shrink-0">
                <Trash2 className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-sm font-extrabold text-white">Xác nhận gỡ minh chứng nghỉ phép</h3>
                <p className="text-xs text-slate-400 mt-0.5">
                  Học sinh: <strong className="text-slate-200">{enrolledStudents.find(s => s.id === removeProofStudentId)?.name || ''}</strong>
                </p>
              </div>
            </div>
            <p className="text-xs text-slate-300 leading-relaxed">
              Bạn có chắc chắn muốn gỡ bỏ tệp minh chứng đơn nghỉ phép của học sinh này? Bạn sẽ cần đính kèm lại minh chứng hợp lệ trước khi lưu Vắng có phép (Vắng CP).
            </p>
            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-800">
              <button
                type="button"
                onClick={() => setRemoveProofStudentId(null)}
                className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-bold transition-colors"
              >
                Hủy bỏ
              </button>
              <button
                type="button"
                onClick={confirmRemoveProofNow}
                className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-extrabold transition-colors"
              >
                Xác nhận gỡ minh chứng
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL CẢNH BÁO DỮ LIỆU CHƯA LƯU KHI ĐỔI LỚP / ĐỔI NGÀY */}
      {pendingNavAction && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm animate-in fade-in duration-150">
          <div className="w-full max-w-md rounded-3xl bg-[#111827] border border-amber-500/40 p-6 shadow-2xl space-y-4">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-2xl bg-amber-500/15 border border-amber-500/30 flex items-center justify-center text-amber-400 shrink-0">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-sm font-extrabold text-white">Cảnh báo thay đổi chưa được lưu</h3>
                <p className="text-xs text-slate-400 mt-0.5">
                  Sổ điểm danh hiện tại có thay đổi chưa lưu
                </p>
              </div>
            </div>
            <p className="text-xs text-slate-300 leading-relaxed">
              Bạn đang chỉnh sửa điểm danh cho lớp <strong className="text-amber-300">{currentClass?.name}</strong> (ngày <strong className="text-white">{selectedDate}</strong>) nhưng chưa nhấn lưu. Nếu chuyển lớp hoặc đổi ngày ngay bây giờ, các thay đổi vừa chọn sẽ bị hủy bỏ.
            </p>
            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-800">
              <button
                type="button"
                onClick={() => setPendingNavAction(null)}
                className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-bold transition-colors"
              >
                Ở lại trang
              </button>
              <button
                type="button"
                onClick={() => {
                  const act = pendingNavAction;
                  setPendingNavAction(null);
                  setIsDirty(false);
                  act();
                }}
                className="px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-600 text-slate-950 text-xs font-extrabold transition-colors"
              >
                Bỏ thay đổi &amp; Chuyển
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL XÁC NHẬN TRƯỚC KHI LƯU ĐIỂM DANH & TÓM TẮT TÁC ĐỘNG */}
      {saveConfirmModalOpen && currentClass && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm animate-in fade-in duration-150">
          <div className="w-full max-w-2xl max-h-[90vh] overflow-y-auto rounded-3xl bg-[#111827] border border-amber-500/40 p-6 shadow-2xl space-y-4">
            <div className="flex items-start justify-between border-b border-slate-800 pb-3">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-2xl bg-amber-500/15 border border-amber-500/30 flex items-center justify-center text-amber-400 shrink-0">
                  <Save className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-sm font-extrabold text-white">Xác nhận lưu buổi điểm danh</h3>
                  <p className="text-xs text-slate-400 mt-0.5">
                    Lớp: <strong className="text-amber-300">{currentClass.name}</strong> &bull; Ngày: <strong className="text-white">{formatDateVN(selectedDate)}</strong>
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setSaveConfirmModalOpen(false)}
                className="p-1 rounded-xl bg-slate-800 text-slate-400 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {saveImpactSummary.hasExistingSession && (
              <div className="p-3.5 rounded-2xl bg-rose-500/15 border border-rose-500/40 text-xs text-rose-200 flex items-start gap-2.5">
                <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
                <div>
                  <div className="font-extrabold text-rose-300">
                    Ngày này đã có điểm danh (lưu bởi {saveImpactSummary.savedBy}, lúc {saveImpactSummary.savedAtFormatted || 'trước đó'}). Ghi đè?
                  </div>
                  <div className="text-[11px] text-rose-300/80 mt-0.5">
                    Dữ liệu điểm danh mới sẽ cập nhật ghi đè lên bản ghi buổi học ngày {formatDateVN(selectedDate)}.
                  </div>
                </div>
              </div>
            )}

            <div className="space-y-3 text-xs">
              <div className="grid grid-cols-3 gap-2">
                <div className="p-2.5 rounded-xl bg-emerald-500/10 border border-emerald-500/20 text-center">
                  <div className="text-[10px] text-emerald-300 uppercase font-bold">Có mặt</div>
                  <div className="text-base font-extrabold text-emerald-400 mt-0.5">{saveImpactSummary.presentCount} HS</div>
                </div>
                <div className="p-2.5 rounded-xl bg-amber-500/10 border border-amber-500/20 text-center">
                  <div className="text-[10px] text-amber-300 uppercase font-bold">Vắng CP</div>
                  <div className="text-base font-extrabold text-amber-400 mt-0.5">{saveImpactSummary.excusedCount} HS</div>
                </div>
                <div className="p-2.5 rounded-xl bg-rose-500/10 border border-rose-500/20 text-center">
                  <div className="text-[10px] text-rose-300 uppercase font-bold">Vắng KP</div>
                  <div className="text-base font-extrabold text-rose-400 mt-0.5">{saveImpactSummary.unexcusedCount} HS</div>
                </div>
              </div>

              {/* HỘP TÁC ĐỘNG (IMPACT PREVIEW BOX) */}
              <div className="p-3.5 rounded-2xl bg-slate-900/95 border border-slate-700/80 space-y-2.5">
                <div className="font-extrabold text-amber-300 uppercase tracking-wider text-[11px] flex items-center gap-1.5">
                  <AlertCircle className="w-3.5 h-3.5" />
                  <span>Tác động</span>
                </div>

                {/* Bánh sữa */}
                <div className="flex items-center justify-between text-slate-300">
                  <span className="text-slate-400">Suất bánh sữa buổi học:</span>
                  <strong className="font-mono text-amber-300">
                    Định mức {backfillPreview?.snackImpact.newAllocated ?? totalRoyalCount} &bull; Tiêu thụ{' '}
                    {backfillPreview?.snackImpact.newConsumed ?? liveConsumed} &bull; Hoàn{' '}
                    {backfillPreview?.snackImpact.newReturned ?? liveReturned} suất
                  </strong>
                </div>

                {/* Thù lao giáo viên */}
                <div className="flex items-center justify-between text-slate-300">
                  <span className="text-slate-400">
                    Chấm công GV ({actualTeacherObj?.name || 'GV'}):
                  </span>
                  {primaryTeacherSettled ? (
                    <span className="text-rose-300 font-bold">Đã quyết toán (Giữ nguyên)</span>
                  ) : (
                    <strong className="text-emerald-400 font-mono">
                      {teacherMode === 'absent'
                        ? 'Vắng mặt (0 tiết)'
                        : `${teacherMode === 'substitute' ? 'Dạy thay' : teacherMode === 'late' ? 'Đi muộn' : 'Đúng giờ'} (${teacherPeriodsCount} tiết)`}
                      {backfillPreview?.teacherDiff && backfillPreview.teacherDiff.payoutDelta !== 0 && (
                        <span className="ml-1.5 text-amber-300">
                          ({formatVND(backfillPreview.teacherDiff.oldPayout)} &rarr; {formatVND(backfillPreview.teacherDiff.newPayout)})
                        </span>
                      )}
                    </strong>
                  )}
                </div>

                {/* Học thử -> Chính thức */}
                {saveImpactSummary.enrollmentsChangedCount > 0 && (
                  <div className="flex items-center justify-between text-slate-300">
                    <span className="text-slate-400">Ghi danh học thử cập nhật:</span>
                    <strong className="text-amber-300 font-mono">{saveImpactSummary.enrollmentsChangedCount} ghi danh</strong>
                  </div>
                )}

                {/* Phiếu bảo lưu */}
                {backfillPreview && backfillPreview.creditImpacts.length > 0 && (
                  <div className="pt-2 border-t border-slate-800 space-y-1.5">
                    <div className="text-[11px] font-bold text-cyan-300">Phiếu bảo lưu (&ge; 3 buổi vắng CP liên tiếp):</div>
                    {backfillPreview.creditImpacts.map(ci => (
                      <div key={ci.creditId} className="p-2 rounded-xl bg-slate-950 border border-slate-800 text-[11px] space-y-0.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-bold text-white">
                            {ci.studentName} ({ci.creditCode})
                          </span>
                          <span className={`font-bold ${
                            ci.action === 'create'
                              ? 'text-emerald-400'
                              : ci.action === 'cancel'
                              ? 'text-rose-400'
                              : 'text-amber-400'
                          }`}>
                            {ci.action === 'create'
                              ? `Tạo mới ${ci.newCount}b (${formatVND(ci.newAmount)})`
                              : ci.action === 'cancel'
                              ? `Hủy bảo lưu (${ci.oldCount}b -> ${ci.newCount}b)`
                              : `Cập nhật ${ci.oldCount}b -> ${ci.newCount}b (${formatVND(ci.newAmount)})`}
                          </span>
                        </div>
                        {ci.crossTermSplit && (
                          <div className="text-[10px] text-indigo-300">
                            Phân bổ liên khóa: {ci.crossTermSplit.primaryTermName}: {ci.crossTermSplit.primarySessions}b ({formatVND(ci.crossTermSplit.primaryAmount)}) &bull;{' '}
                            {ci.crossTermSplit.spanningTermName || 'Khóa sau'}: {ci.crossTermSplit.spanningSessions}b ({formatVND(ci.crossTermSplit.spanningAmount)})
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}

                {/* Cảnh báo phiếu bảo lưu đã cấn trừ */}
                {backfillPreview && backfillPreview.redeemedWarnings.length > 0 && (
                  <div className="p-3 rounded-xl bg-rose-500/15 border border-rose-500/40 space-y-2">
                    <div className="font-extrabold text-rose-300 text-[11px] flex items-center gap-1.5">
                      <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
                      <span>Cảnh báo: Phiếu bảo lưu đã cấn trừ vào hóa đơn khóa sau — không tự động sửa!</span>
                    </div>
                    {backfillPreview.redeemedWarnings.map(rw => (
                      <div key={rw.creditId} className="text-[11px] text-rose-200">
                        &bull; HS <strong>{rw.studentName}</strong> ({rw.creditCode}): Đã cấn trừ vào hóa đơn{' '}
                        <strong className="text-white">{rw.affectedInvoiceCode}</strong> (Lớp{' '}
                        <strong className="text-white">{rw.affectedClassName}</strong>) — ({rw.oldCount}b &rarr; {rw.newCount}b)
                      </div>
                    ))}
                    {currentUser?.role === 'super_admin' ? (
                      <label className="flex items-start gap-2 pt-1 cursor-pointer text-[11px] text-amber-200 font-semibold">
                        <input
                          type="checkbox"
                          checked={allowRedeemedCreditOverride}
                          onChange={(e) => setAllowRedeemedCreditOverride(e.target.checked)}
                          className="mt-0.5 rounded border-amber-500 bg-slate-950"
                        />
                        <span>Xác nhận Quản trị cấp cao: Cho phép ghi đè phiếu bảo lưu đã cấn trừ vào hóa đơn trên.</span>
                      </label>
                    ) : (
                      <div className="text-[11px] text-rose-300 font-semibold">
                        Chỉ Quản trị cấp cao mới có quyền xác nhận ghi đè phiếu bảo lưu đã cấn trừ.
                      </div>
                    )}
                  </div>
                )}

                {/* Hóa đơn bị ảnh hưởng */}
                {backfillPreview && backfillPreview.invoiceImpacts.length > 0 && (
                  <div className="pt-2 border-t border-slate-800 space-y-1.5">
                    <div className="text-[11px] font-bold text-cyan-300">Hóa đơn học phí bị ảnh hưởng:</div>
                    {backfillPreview.invoiceImpacts.map(inv => (
                      <div key={inv.invoiceId} className="p-2 rounded-xl bg-slate-950 border border-slate-800 text-[11px] space-y-0.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-bold text-white">
                            {inv.invoiceCode} — {inv.studentName} ({inv.className})
                          </span>
                          {inv.isPaidLocked ? (
                            <span className="text-rose-400 font-extrabold">
                              Đã thu đủ (Khóa số tiền) &bull; Chênh lệch cần xử lý: {formatVND(inv.discrepancyAmount)}
                            </span>
                          ) : (
                            <span className="text-cyan-300 font-bold">
                              Phải thu: {formatVND(inv.oldNetPayable)} &rarr; {formatVND(inv.newNetPayable)}
                            </span>
                          )}
                        </div>
                        {inv.crossTermSplit && (
                          <div className="text-[10px] text-indigo-300">
                            Phân bổ liên khóa: {inv.crossTermSplit.primaryTermName}: {formatVND(inv.crossTermSplit.primaryAmount)} &bull;{' '}
                            {inv.crossTermSplit.spanningTermName || 'Khóa sau'}: {formatVND(inv.crossTermSplit.spanningAmount)}
                          </div>
                        )}
                      </div>
                    ))}
                    {backfillPreview.totalDiscrepancyToHandle !== 0 && (
                      <div className="p-2 rounded-xl bg-amber-500/15 border border-amber-500/35 text-amber-200 font-extrabold text-[11px] flex items-center justify-between">
                        <span>Tổng chênh lệch hóa đơn đã thu cần kế toán xử lý:</span>
                        <span className="font-mono">{formatVND(backfillPreview.totalDiscrepancyToHandle)}</span>
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Lý do nhập bù / chỉnh sửa lịch sử */}
              {backfillPreview?.isEmptySessionBeforeSave && isEndedClass && (
                <div className="p-2.5 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-[11px] text-emerald-300 font-semibold">
                  Buổi học khóa cũ chưa có dữ liệu: Lý do ghi nhận tự động = <strong>&ldquo;Nhập bù dữ liệu cũ&rdquo;</strong>
                </div>
              )}

              {backfillPreview?.requiresReason && (
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <label className="text-xs font-bold text-amber-300">
                      Lý do chỉnh sửa điểm danh khóa đã kết thúc (bắt buộc &ge; 10 ký tự) *
                    </label>
                    <span className={`text-[10px] font-mono font-bold ${
                      editReasonInput.trim().length >= 10 ? 'text-emerald-400' : 'text-rose-400'
                    }`}>
                      {editReasonInput.trim().length}/10 ký tự
                    </span>
                  </div>
                  <textarea
                    rows={2}
                    value={editReasonInput}
                    onChange={(e) => setEditReasonInput(e.target.value)}
                    placeholder="Nhập lý do chi tiết (tối thiểu 10 ký tự) để lưu vào nhật ký chỉnh sửa..."
                    className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-amber-500/40 text-white text-xs placeholder-slate-500 focus:outline-none focus:border-amber-400"
                  />
                </div>
              )}
            </div>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-800">
              <button
                type="button"
                onClick={() => setSaveConfirmModalOpen(false)}
                className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-bold transition-colors"
              >
                Kiểm tra lại
              </button>
              <button
                type="button"
                disabled={
                  Boolean(backfillPreview?.requiresReason && editReasonInput.trim().length < 10) ||
                  Boolean(backfillPreview?.hasRedeemedWarningBlocking)
                }
                onClick={executeSaveAttendance}
                className="px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-600 disabled:opacity-40 disabled:cursor-not-allowed text-slate-950 text-xs font-extrabold shadow-lg shadow-amber-500/20 transition-all flex items-center gap-1.5"
              >
                <Check className="w-4 h-4 text-slate-950" />
                <span>{saveImpactSummary.hasExistingSession ? 'Xác Nhận Ghi Đè & Lưu' : 'Xác Nhận Lưu Điểm Danh'}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL MỞ LẠI QUYẾT TOÁN LƯƠNG GIÁO VIÊN (CHỈ SUPER ADMIN) */}
      {reopenPayrollModalOpen && currentClass && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm">
          <div className="w-full max-w-md rounded-3xl bg-[#111827] border border-amber-500/40 p-6 shadow-2xl space-y-4">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-2xl bg-amber-500/15 border border-amber-500/30 flex items-center justify-center text-amber-400 shrink-0">
                <Unlock className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-sm font-extrabold text-white">Mở lại quyết toán thù lao giáo viên</h3>
                <p className="text-xs text-slate-400 mt-0.5">
                  GV: <strong className="text-amber-300">{actualTeacherObj?.name || existingPrimaryTeacherIdForLock}</strong> &bull; Ngày{' '}
                  <strong className="text-white">{formatDateVN(selectedDate)}</strong>
                </p>
              </div>
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <label className="text-xs font-bold text-slate-200">Lý do mở lại quyết toán (&ge; 10 ký tự) *</label>
                <span className={`text-[10px] font-mono font-bold ${
                  reopenPayrollReason.trim().length >= 10 ? 'text-emerald-400' : 'text-rose-400'
                }`}>
                  {reopenPayrollReason.trim().length}/10
                </span>
              </div>
              <textarea
                rows={3}
                value={reopenPayrollReason}
                onChange={(e) => setReopenPayrollReason(e.target.value)}
                placeholder="Nhập lý do mở lại kỳ quyết toán đã chốt (tối thiểu 10 ký tự)..."
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-white text-xs focus:outline-none focus:border-amber-500"
              />
            </div>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-800">
              <button
                type="button"
                onClick={() => setReopenPayrollModalOpen(false)}
                className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-bold"
              >
                Hủy
              </button>
              <button
                type="button"
                disabled={reopenPayrollReason.trim().length < 10}
                onClick={handleConfirmReopenPayroll}
                className="px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 disabled:opacity-40 disabled:cursor-not-allowed text-slate-950 text-xs font-extrabold"
              >
                Xác nhận mở lại
              </button>
            </div>
          </div>
        </div>
      )}

    </div>
  );
};

