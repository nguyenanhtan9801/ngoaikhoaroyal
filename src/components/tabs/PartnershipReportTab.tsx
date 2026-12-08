import React, { useState, useMemo, useEffect, useCallback, useRef } from 'react';
import {
  FileSpreadsheet,
  Download,
  Plus,
  Trash2,
  RotateCcw,
  Calculator,
  Building2,
  Calendar,
  BookOpen,
  SlidersHorizontal,
  CheckCircle2,
  Sparkles,
  Search,
  Percent,
  AlertTriangle,
  Printer,
  Info,
  X,
  Eye,
  FilterX,
  Check,
  Lock,
} from 'lucide-react';
import {
  AppStore,
  formatVND,
  formatDateVN,
  formatDaysListLabel,
  getClassDaysOfWeek,
  getCampusPricingForClass,
  getCurrentTerm,
  normalizeCampusScope,
} from '../../lib/storage';
import type { AppUser, Holiday } from '../../types';
import {
  PartnershipReportItem,
  exportPartnershipExcel,
} from '../../services/partnershipReportExport';
import { showToast } from '../../lib/toast';
import { sortByLabelVi } from '../../utils/sortVi';
import { getSupabaseClient, supabase } from '../../supabaseClient';
import { DateInputVN } from '../common/DateInputVN';
import { addDaysVNISO, getTodayVNISO, normalizeDateISO } from '../../lib/dateUtils';
import {
  evaluateStudentSessionEligibility,
  getDayCodeFromDate,
  getEnrollmentEndedDate,
  getEnrollmentStartDate,
} from '../../utils/classLifecycle';

interface PartnershipReportTabProps {
  store: AppStore;
  currentUser?: AppUser | null;
  selectedCampusId?: string;
  selectedTermId?: string;
}

interface EditableSpreadsheetRow extends PartnershipReportItem {
  rowId: string;
  overpaidAmount: number;
  absentExcusedCount: number;
  absentUnexcusedCount: number;
}

type DatePresetKey = 'week' | 'month' | 'prev_month' | 'full_term' | 'custom';

interface RemoteReportTables {
  loaded: boolean;
  students: any[] | null;
  enrollments: any[] | null;
  classes: any[] | null;
  attendance: any[] | null;
  classSessions: any[] | null;
  holidays: any[] | null;
  invoices: any[] | null;
}

const EXCEL_COL_LETTERS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K', 'L'];

// Hàm lấy mã học sinh chính khóa chuẩn xác cho cột MSHS (ưu tiên mã chính khóa của trường)
const getOfficialStudentCode = (student: any): string => {
  if (!student) return '';
  const officialCode =
    student.regular_student_code ||
    student.student_id_official ||
    student.school_student_code ||
    student.official_student_code ||
    student.student_code ||
    student.mshs ||
    '';
  if (String(officialCode).trim() !== '') {
    return String(officialCode).trim();
  }
  return String(student.code || student.id || '').trim();
};

const parseNullableNumber = (value: unknown): number | null => {
  if (value === null || value === undefined || value === '') return null;
  const num = Number(value);
  return Number.isFinite(num) ? num : null;
};

const normalizeSessionDate = (value: unknown): string => {
  return normalizeDateISO(value as any);
};

const normalizeCampusKey = (campusId?: string | null): 'camp_pmh' | 'camp_pl' | null => {
  if (!campusId || campusId === 'all') return null;
  const lower = String(campusId).toLowerCase();
  if (lower.includes('pl')) return 'camp_pl';
  if (lower.includes('pmh')) return 'camp_pmh';
  return null;
};

const isDateInHolidayISO = (
  dateStr: string,
  holidays: Holiday[],
  campusId?: string | null
): boolean => {
  if (!dateStr || !holidays || holidays.length === 0) return false;
  const monthDay = dateStr.slice(5); // MM-DD
  const targetCampus = normalizeCampusKey(campusId);

  return holidays.some(h => {
    if (h.status && h.status !== 'active') return false;
    const hCampus = normalizeCampusKey(h.campus_id);
    if (hCampus && targetCampus && hCampus !== targetCampus) return false;
    if (!h.start_date || !h.end_date) return false;

    const hStart = normalizeDateISO(h.start_date);
    const hEnd = normalizeDateISO(h.end_date);
    if (hStart && hEnd && dateStr >= hStart && dateStr <= hEnd) {
      return true;
    }
    if (h.is_recurring && hStart.length === 10 && hEnd.length === 10) {
      const startMD = hStart.slice(5);
      const endMD = hEnd.slice(5);
      if (startMD <= endMD) {
        if (monthDay >= startMD && monthDay <= endMD) return true;
      } else {
        // Nghỉ lễ vắt qua giao thừa (VD: 28/12 - 03/01)
        if (monthDay >= startMD || monthDay <= endMD) return true;
      }
    }
    return false;
  });
};

const getPresetDateRange = (
  preset: Exclude<DatePresetKey, 'custom'>,
  termId: string,
  terms: AppStore['terms'],
  classes: AppStore['classes']
): { from: string; to: string } => {
  const todayISO = getTodayVNISO();

  if (preset === 'week') {
    const d = new Date(`${todayISO}T12:00:00Z`);
    const day = d.getUTCDay(); // 0=CN..6=T7
    const diffToMon = day === 0 ? -6 : 1 - day;
    return {
      from: addDaysVNISO(diffToMon, todayISO),
      to: addDaysVNISO(diffToMon + 6, todayISO),
    };
  }

  if (preset === 'month') {
    const [yStr, mStr] = todayISO.split('-');
    const y = Number(yStr);
    const m = Number(mStr);
    const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
    return {
      from: `${yStr}-${mStr}-01`,
      to: `${yStr}-${mStr}-${String(lastDay).padStart(2, '0')}`,
    };
  }

  if (preset === 'prev_month') {
    const [yStr, mStr] = todayISO.split('-');
    const y = Number(yStr);
    const m = Number(mStr);
    const prevY = m === 1 ? y - 1 : y;
    const prevM = m === 1 ? 12 : m - 1;
    const lastDay = new Date(Date.UTC(prevY, prevM, 0)).getUTCDate();
    const prevMStr = String(prevM).padStart(2, '0');
    return {
      from: `${prevY}-${prevMStr}-01`,
      to: `${prevY}-${prevMStr}-${String(lastDay).padStart(2, '0')}`,
    };
  }

  // 'full_term'
  if (termId && termId !== 'all') {
    const term = terms.find(t => t.id === termId);
    if (term?.start_date && term?.end_date) {
      return {
        from: normalizeDateISO(term.start_date),
        to: normalizeDateISO(term.end_date),
      };
    }
  }

  const starts = [
    ...terms.map(t => normalizeDateISO(t.start_date)),
    ...classes.map(c => normalizeDateISO(c.start_date)),
  ].filter(Boolean);
  const ends = [
    ...terms.map(t => normalizeDateISO(t.end_date)),
    ...classes.map(c => normalizeDateISO(c.end_date)),
  ].filter(Boolean);

  if (starts.length > 0 && ends.length > 0) {
    starts.sort();
    ends.sort();
    return { from: starts[0], to: ends[ends.length - 1] };
  }

  const year = todayISO.slice(0, 4);
  return { from: `${year}-01-01`, to: `${year}-12-31` };
};

const fetchAllPagesReadOnly = async (buildQuery: () => any): Promise<any[] | null> => {
  try {
    const pageSize = 1000;
    let from = 0;
    const allRows: any[] = [];
    while (true) {
      const { data, error } = await buildQuery().range(from, from + pageSize - 1);
      if (error || !Array.isArray(data)) {
        return from === 0 ? null : allRows;
      }
      allRows.push(...data);
      if (data.length < pageSize) break;
      from += pageSize;
    }
    return allRows;
  } catch {
    return null;
  }
};

const fetchInChunksReadOnly = async (
  client: any,
  table: string,
  column: string,
  ids: string[],
  extraFilter?: (q: any) => any
): Promise<any[] | null> => {
  if (ids.length === 0) return [];
  try {
    const chunkSize = 150;
    const results: any[] = [];
    for (let i = 0; i < ids.length; i += chunkSize) {
      const chunk = ids.slice(i, i + chunkSize);
      const rows = await fetchAllPagesReadOnly(() => {
        let q = client.from(table).select('*').in(column, chunk);
        if (extraFilter) q = extraFilter(q);
        return q;
      });
      if (rows === null) return null;
      results.push(...rows);
    }
    return results;
  } catch {
    return null;
  }
};

export const PartnershipReportTab: React.FC<PartnershipReportTabProps> = ({
  store,
  currentUser = null,
  selectedCampusId = 'all',
  selectedTermId = '',
}) => {
  // Phân quyền cơ sở: chỉ super_admin (hoặc tài khoản campus_id='all') xem được tất cả cơ sở
  const userCampusScope = useMemo(() => {
    if (!currentUser) return 'all';
    if (currentUser.role === 'super_admin') return 'all';
    return normalizeCampusScope(currentUser.campus_id);
  }, [currentUser]);

  const isCampusLocked = userCampusScope !== 'all';

  // 1. Bộ lọc trích xuất báo cáo
  const [campusFilter, setCampusFilter] = useState<string>(() => {
    if (userCampusScope !== 'all') return userCampusScope;
    return selectedCampusId && selectedCampusId !== 'all'
      ? normalizeCampusScope(selectedCampusId)
      : 'camp_pmh';
  });

  useEffect(() => {
    if (userCampusScope !== 'all' && campusFilter !== userCampusScope) {
      setCampusFilter(userCampusScope);
    }
  }, [userCampusScope, campusFilter]);

  const [termFilter, setTermFilter] = useState<string>(() => {
    if (selectedTermId && selectedTermId !== 'all') return selectedTermId;
    return getCurrentTerm(store.terms)?.id || store.terms[0]?.id || '';
  });
  const [subjectFilter, setSubjectFilter] = useState<string>('all');
  const [classFilter, setClassFilter] = useState<string>('all');
  const [searchKeyword, setSearchKeyword] = useState<string>('');
  const [autoRecalcPaidOnEdit, setAutoRecalcPaidOnEdit] = useState<boolean>(true);
  const [showZeroSessionStudents, setShowZeroSessionStudents] = useState<boolean>(false);

  // Bộ lọc khoảng thời gian Từ ngày - Đến ngày (mặc định = Cả khóa học đang chọn)
  const initialDateRange = useMemo(
    () => getPresetDateRange('full_term', termFilter, store.terms || [], store.classes || []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  );
  const [draftPreset, setDraftPreset] = useState<DatePresetKey>('full_term');
  const [draftFromDate, setDraftFromDate] = useState<string>(initialDateRange.from);
  const [draftToDate, setDraftToDate] = useState<string>(initialDateRange.to);

  const [appliedPreset, setAppliedPreset] = useState<DatePresetKey>('full_term');
  const [appliedFromDate, setAppliedFromDate] = useState<string>(initialDateRange.from);
  const [appliedToDate, setAppliedToDate] = useState<string>(initialDateRange.to);
  const [dateError, setDateError] = useState<string | null>(null);

  // Theo dõi chỉnh sửa tay chưa lưu để cảnh báo trước khi tính lại bảng
  const [hasManualEdits, setHasManualEdits] = useState<boolean>(false);
  const [pendingConfirmAction, setPendingConfirmAction] = useState<{
    label: string;
    run: () => void;
  } | null>(null);

  // Tỷ lệ chia sẻ doanh thu Bên A / Bên B (Mặc định 50% - 50%)
  const [ratioAPercent, setRatioAPercent] = useState<number>(50);
  const [ratioBPercent, setRatioBPercent] = useState<number>(50);
  const [partyALabel, setPartyALabel] = useState<string>('BÊN A');
  const [partyBLabel, setPartyBLabel] = useState<string>('BÊN B');

  // Tiêu đề nhóm lịch học có thể chỉnh sửa trực tiếp trên bảng tính
  const [customScheduleGroupText, setCustomScheduleGroupText] = useState<string>('');
  const [selectedCellInfo, setSelectedCellInfo] = useState<{
    coord: string;
    label: string;
    value: string | number;
    rowIndex?: number;
  } | null>(null);

  // Modal In Báo Cáo
  const [isPrintPreviewOpen, setIsPrintPreviewOpen] = useState<boolean>(false);

  useEffect(() => {
    if (isPrintPreviewOpen) {
      document.body.classList.add('printing-partnership-report');
    } else {
      document.body.classList.remove('printing-partnership-report');
    }
    return () => {
      document.body.classList.remove('printing-partnership-report');
    };
  }, [isPrintPreviewOpen]);

  // Thông tin Cơ sở, Khóa học, Môn học đang chọn
  const effectiveCampusFilter = userCampusScope !== 'all' ? userCampusScope : campusFilter;

  const currentTermObj = useMemo(() => {
    if (termFilter === 'all') return null;
    return store.terms.find(t => t.id === termFilter) || null;
  }, [store.terms, termFilter]);

  // Khoảng ngày thực tế đang tính (giao giữa khoảng ngày đã áp dụng và thời gian khóa học nếu chọn 1 khóa cụ thể)
  const effectiveDateRange = useMemo(() => {
    const baseFrom = normalizeDateISO(appliedFromDate);
    const baseTo = normalizeDateISO(appliedToDate);

    if (termFilter !== 'all' && currentTermObj) {
      const termStart = normalizeDateISO(currentTermObj.start_date);
      const termEnd = normalizeDateISO(currentTermObj.end_date);
      const actualFrom =
        baseFrom && termStart
          ? baseFrom > termStart
            ? baseFrom
            : termStart
          : baseFrom || termStart;
      const actualTo =
        baseTo && termEnd ? (baseTo < termEnd ? baseTo : termEnd) : baseTo || termEnd;
      const isEmptyIntersection = Boolean(actualFrom && actualTo && actualFrom > actualTo);
      const isIntersected = Boolean(
        termStart &&
          termEnd &&
          ((baseFrom && baseFrom < termStart) || (baseTo && baseTo > termEnd))
      );

      return {
        actualFrom,
        actualTo,
        termStart,
        termEnd,
        isEmptyIntersection,
        isIntersected,
      };
    }

    return {
      actualFrom: baseFrom,
      actualTo: baseTo,
      termStart: '',
      termEnd: '',
      isEmptyIntersection: Boolean(baseFrom && baseTo && baseFrom > baseTo),
      isIntersected: false,
    };
  }, [appliedFromDate, appliedToDate, termFilter, currentTermObj]);

  // Dữ liệu đọc trực tiếp (chỉ đọc) từ Supabase, lọc ở phía truy vấn Supabase theo khoảng ngày + bộ lọc hiện hành
  const [remoteTables, setRemoteTables] = useState<RemoteReportTables>({
    loaded: false,
    students: null,
    enrollments: null,
    classes: null,
    attendance: null,
    classSessions: null,
    holidays: null,
    invoices: null,
  });
  const [isSyncingSource, setIsSyncingSource] = useState<boolean>(false);
  const activeFetchSeqRef = useRef<number>(0);

  const fetchReportDataFromSupabase = useCallback(async (): Promise<boolean> => {
    const client = getSupabaseClient() || supabase;
    if (!client) return false;

    const { actualFrom, actualTo, isEmptyIntersection } = effectiveDateRange;
    if (actualFrom && actualTo && actualFrom > actualTo) {
      if (isEmptyIntersection) {
        setRemoteTables({
          loaded: true,
          students: [],
          enrollments: [],
          classes: [],
          attendance: [],
          classSessions: [],
          holidays: [],
          invoices: [],
        });
      }
      return false;
    }

    const seq = ++activeFetchSeqRef.current;
    setIsSyncingSource(true);
    try {
      // 1. Tải các lớp học khớp bộ lọc tại Supabase
      const fetchedClasses = await fetchAllPagesReadOnly(() => {
        let q = client.from('extracurricular_classes').select('*');
        if (effectiveCampusFilter !== 'all') {
          q = q.eq('campus_id', effectiveCampusFilter);
        }
        if (termFilter && termFilter !== 'all') {
          q = q.eq('term_id', termFilter);
        } else if (actualFrom && actualTo) {
          q = q.or(`and(start_date.lte.${actualTo},end_date.gte.${actualFrom}),start_date.is.null`);
        }
        if (subjectFilter !== 'all') {
          q = q.eq('subject_id', subjectFilter);
        }
        if (classFilter !== 'all') {
          q = q.eq('id', classFilter);
        }
        return q;
      });

      if (seq !== activeFetchSeqRef.current) return false;

      if (fetchedClasses === null) {
        return false;
      }

      const targetClassIds = fetchedClasses.map((c: any) => String(c.id)).filter(Boolean);

      if (targetClassIds.length === 0) {
        setRemoteTables({
          loaded: true,
          students: [],
          enrollments: [],
          classes: [],
          attendance: [],
          classSessions: [],
          holidays: [],
          invoices: [],
        });
        return true;
      }

      const dateFilterStart = actualFrom;
      const dateFilterEnd = actualTo;

      // 2. Truy vấn đồng thời các bảng liên quan đã lọc theo class_id & khoảng ngày tại Supabase
      const [enrollments, attendance, classSessions, holidays, invoices] = await Promise.all([
        fetchInChunksReadOnly(client, 'enrollments', 'class_id', targetClassIds, q => {
          let next = q.neq('status', 'dropped');
          if (dateFilterStart && dateFilterEnd) {
            next = next
              .lte('joined_date', dateFilterEnd)
              .or(`ended_on.is.null,ended_on.gte.${dateFilterStart}`);
          }
          return next;
        }),
        fetchInChunksReadOnly(client, 'attendance_records', 'class_id', targetClassIds, q => {
          if (dateFilterStart && dateFilterEnd) {
            return q.gte('session_date', dateFilterStart).lte('session_date', dateFilterEnd);
          }
          return q;
        }),
        fetchInChunksReadOnly(client, 'class_sessions', 'class_id', targetClassIds, q => {
          if (dateFilterStart && dateFilterEnd) {
            return q.gte('session_date', dateFilterStart).lte('session_date', dateFilterEnd);
          }
          return q;
        }),
        fetchAllPagesReadOnly(() => {
          let q = client.from('holidays').select('*').eq('status', 'active');
          if (dateFilterStart && dateFilterEnd) {
            q = q.or(
              `and(start_date.lte.${dateFilterEnd},end_date.gte.${dateFilterStart}),is_recurring.eq.true`
            );
          }
          return q;
        }),
        fetchInChunksReadOnly(client, 'tuition_invoices', 'class_id', targetClassIds, q =>
          q.neq('payment_status', 'cancelled')
        ),
      ]);

      if (seq !== activeFetchSeqRef.current) return false;

      // 3. Tải hồ sơ học sinh tương ứng từ danh sách enrollments vừa lọc
      const enrSource = enrollments ?? (store.enrollments || []);
      const studentIds = Array.from(
        new Set(enrSource.map((e: any) => String(e.student_id || '')).filter(Boolean))
      );
      const students = await fetchInChunksReadOnly(client, 'students', 'id', studentIds);

      if (seq !== activeFetchSeqRef.current) return false;

      setRemoteTables({
        loaded: true,
        students,
        enrollments,
        classes: fetchedClasses,
        attendance,
        classSessions,
        holidays,
        invoices,
      });
      return true;
    } catch {
      return false;
    } finally {
      if (seq === activeFetchSeqRef.current) {
        setIsSyncingSource(false);
      }
    }
  }, [
    effectiveDateRange,
    effectiveCampusFilter,
    termFilter,
    subjectFilter,
    classFilter,
    store.enrollments,
  ]);

  useEffect(() => {
    void fetchReportDataFromSupabase();
  }, [fetchReportDataFromSupabase]);

  // Helper xác nhận trước khi mất dữ liệu chỉnh sửa tay
  const runWithManualEditGuard = useCallback(
    (label: string, action: () => void) => {
      if (hasManualEdits) {
        setPendingConfirmAction({
          label,
          run: () => {
            setHasManualEdits(false);
            action();
          },
        });
        return;
      }
      action();
    },
    [hasManualEdits]
  );

  // Validate Từ ngày <= Đến ngày
  const validateDates = (from: string, to: string): string | null => {
    const f = normalizeDateISO(from);
    const t = normalizeDateISO(to);
    if (!f || !t) {
      return 'Vui lòng nhập đầy đủ "Từ ngày" và "Đến ngày" theo định dạng dd/mm/yyyy.';
    }
    if (f > t) {
      return '"Từ ngày" không được lớn hơn "Đến ngày". Vui lòng kiểm tra lại trước khi lọc.';
    }
    return null;
  };

  // Debounce khi người dùng tự đổi ngày (tránh truy vấn liên tục khi đang gõ)
  const debounceTimerRef = useRef<number | null>(null);
  useEffect(() => {
    if (debounceTimerRef.current) {
      window.clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }

    if (draftPreset !== 'custom') return;

    const err = validateDates(draftFromDate, draftToDate);
    setDateError(err);
    if (err) return;

    const normFrom = normalizeDateISO(draftFromDate);
    const normTo = normalizeDateISO(draftToDate);
    if (
      normFrom === normalizeDateISO(appliedFromDate) &&
      normTo === normalizeDateISO(appliedToDate) &&
      appliedPreset === 'custom'
    ) {
      return;
    }

    debounceTimerRef.current = window.setTimeout(() => {
      runWithManualEditGuard(
        `áp dụng khoảng ngày ${formatDateVN(normFrom)} – ${formatDateVN(normTo)}`,
        () => {
          setAppliedPreset('custom');
          setAppliedFromDate(normFrom);
          setAppliedToDate(normTo);
        }
      );
    }, 650);

    return () => {
      if (debounceTimerRef.current) {
        window.clearTimeout(debounceTimerRef.current);
      }
    };
  }, [
    draftFromDate,
    draftToDate,
    draftPreset,
    appliedFromDate,
    appliedToDate,
    appliedPreset,
    runWithManualEditGuard,
  ]);

  const handleSelectPreset = (preset: DatePresetKey) => {
    if (debounceTimerRef.current) {
      window.clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }

    if (preset === 'custom') {
      setDraftPreset('custom');
      setDateError(validateDates(draftFromDate, draftToDate));
      return;
    }

    const nextRange = getPresetDateRange(preset, termFilter, store.terms || [], store.classes || []);
    setDateError(null);
    runWithManualEditGuard(
      `chuyển bộ lọc sang "${
        preset === 'week'
          ? 'Tuần này'
          : preset === 'month'
          ? 'Tháng này'
          : preset === 'prev_month'
          ? 'Tháng trước'
          : 'Cả khóa học'
      }"`,
      () => {
        setDraftPreset(preset);
        setDraftFromDate(nextRange.from);
        setDraftToDate(nextRange.to);
        setAppliedPreset(preset);
        setAppliedFromDate(nextRange.from);
        setAppliedToDate(nextRange.to);
      }
    );
  };

  const handleApplyDateFilter = () => {
    if (debounceTimerRef.current) {
      window.clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }
    const err = validateDates(draftFromDate, draftToDate);
    setDateError(err);
    if (err) {
      showToast(err, 'error');
      return;
    }
    const normFrom = normalizeDateISO(draftFromDate);
    const normTo = normalizeDateISO(draftToDate);
    runWithManualEditGuard(
      `áp dụng khoảng ngày ${formatDateVN(normFrom)} – ${formatDateVN(normTo)}`,
      () => {
        setAppliedPreset(draftPreset);
        setAppliedFromDate(normFrom);
        setAppliedToDate(normTo);
      }
    );
  };

  const handleClearDateFilter = () => {
    handleSelectPreset('full_term');
  };

  const handleTermChange = (nextTermId: string) => {
    runWithManualEditGuard('đổi Khóa học áp dụng', () => {
      setTermFilter(nextTermId);
      if (appliedPreset === 'full_term') {
        const nextRange = getPresetDateRange(
          'full_term',
          nextTermId,
          store.terms || [],
          store.classes || []
        );
        setDraftPreset('full_term');
        setDraftFromDate(nextRange.from);
        setDraftToDate(nextRange.to);
        setAppliedFromDate(nextRange.from);
        setAppliedToDate(nextRange.to);
        setDateError(null);
      }
    });
  };

  // Khi đổi môn học thì reset lọc lớp về 'all'
  useEffect(() => {
    setClassFilter('all');
  }, [subjectFilter, effectiveCampusFilter, termFilter]);

  const effectiveClasses = useMemo(() => {
    if (remoteTables.loaded && remoteTables.classes !== null) {
      const storeClassById = new Map((store.classes || []).map(c => [String(c.id), c]));
      return remoteTables.classes.map((rc: any) => {
        const local = storeClassById.get(String(rc.id));
        return {
          ...(local || {}),
          ...rc,
          price_per_session:
            rc.price_per_session !== null && rc.price_per_session !== undefined
              ? Number(rc.price_per_session)
              : Number(local?.price_per_session ?? 0),
        };
      });
    }
    return store.classes || [];
  }, [remoteTables.loaded, remoteTables.classes, store.classes]);

  const effectiveStudents = useMemo(() => {
    if (remoteTables.loaded && remoteTables.students !== null) {
      const storeStudentById = new Map((store.students || []).map(s => [String(s.id), s]));
      return remoteTables.students.map((rs: any) => {
        const local = storeStudentById.get(String(rs.id));
        return {
          ...(local || {}),
          ...rs,
          regular_student_code:
            rs.regular_student_code ||
            rs.student_id_official ||
            local?.regular_student_code ||
            (local as any)?.student_id_official,
          student_id_official:
            rs.student_id_official ||
            rs.regular_student_code ||
            (local as any)?.student_id_official ||
            local?.regular_student_code,
        };
      });
    }
    return store.students || [];
  }, [remoteTables.loaded, remoteTables.students, store.students]);

  const effectiveEnrollments = useMemo(() => {
    if (remoteTables.loaded && remoteTables.enrollments !== null) {
      return remoteTables.enrollments;
    }
    return store.enrollments || [];
  }, [remoteTables.loaded, remoteTables.enrollments, store.enrollments]);

  const effectiveAttendance = useMemo(() => {
    if (remoteTables.loaded && remoteTables.attendance !== null) {
      return remoteTables.attendance;
    }
    return store.attendance || [];
  }, [remoteTables.loaded, remoteTables.attendance, store.attendance]);

  const effectiveClassSessions = useMemo(() => {
    if (remoteTables.loaded && remoteTables.classSessions !== null) {
      return remoteTables.classSessions;
    }
    return store.sessions || [];
  }, [remoteTables.loaded, remoteTables.classSessions, store.sessions]);

  const effectiveHolidays: Holiday[] = useMemo(() => {
    if (remoteTables.loaded && remoteTables.holidays !== null) {
      return remoteTables.holidays as Holiday[];
    }
    return store.holidays || [];
  }, [remoteTables.loaded, remoteTables.holidays, store.holidays]);

  const effectiveInvoices = useMemo(() => {
    if (remoteTables.loaded && remoteTables.invoices !== null) {
      return remoteTables.invoices;
    }
    return store.invoices || [];
  }, [remoteTables.loaded, remoteTables.invoices, store.invoices]);

  // Thông tin hiển thị Cơ sở, Khóa học, Môn học
  const currentCampusObj = useMemo(() => {
    if (effectiveCampusFilter === 'all') return null;
    return store.campuses.find(c => c.id === effectiveCampusFilter) || null;
  }, [store.campuses, effectiveCampusFilter]);

  const campusDisplayName = useMemo(() => {
    if (!currentCampusObj) {
      if (effectiveCampusFilter === 'camp_pl') return 'CƠ SỞ PHÚ LÂM';
      if (effectiveCampusFilter === 'camp_pmh') return 'CƠ SỞ PHÚ MỸ HƯNG';
      return 'TOÀN TRƯỜNG (PMH & PHÚ LÂM)';
    }
    return currentCampusObj.name.toUpperCase();
  }, [currentCampusObj, effectiveCampusFilter]);

  const campusShortCode = useMemo(() => {
    if (effectiveCampusFilter === 'camp_pmh') return 'PMH';
    if (effectiveCampusFilter === 'camp_pl') return 'PL';
    return 'ToanTruong';
  }, [effectiveCampusFilter]);

  const termNameText = useMemo(() => {
    return currentTermObj?.name || 'TẤT CẢ KHÓA HỌC';
  }, [currentTermObj]);

  const termPeriodText = useMemo(() => {
    const f = effectiveDateRange.actualFrom;
    const t = effectiveDateRange.actualTo;
    if (f && t) {
      return `${formatDateVN(f)} - ${formatDateVN(t)}`;
    }
    if (!currentTermObj) return '01/09/2026 - 31/12/2026';
    return `${formatDateVN(currentTermObj.start_date)} - ${formatDateVN(currentTermObj.end_date)}`;
  }, [effectiveDateRange, currentTermObj]);

  const fromDateVN = useMemo(
    () => (effectiveDateRange.actualFrom ? formatDateVN(effectiveDateRange.actualFrom) : ''),
    [effectiveDateRange.actualFrom]
  );
  const toDateVN = useMemo(
    () => (effectiveDateRange.actualTo ? formatDateVN(effectiveDateRange.actualTo) : ''),
    [effectiveDateRange.actualTo]
  );

  const academicYearText = useMemo(() => {
    return currentTermObj?.academic_year || '2026-2027';
  }, [currentTermObj]);

  const currentSubjectObj = useMemo(() => {
    if (subjectFilter === 'all') return null;
    return store.subjects.find(s => s.id === subjectFilter) || null;
  }, [store.subjects, subjectFilter]);

  const subjectDisplayName = useMemo(() => {
    if (currentSubjectObj) return currentSubjectObj.name;
    if (classFilter !== 'all') {
      const cls = effectiveClasses.find(c => c.id === classFilter) || store.classes.find(c => c.id === classFilter);
      const sub = store.subjects.find(s => s.id === cls?.subject_id);
      if (sub) return sub.name;
    }
    return 'TẤT CẢ CÁC MÔN NGOẠI KHÓA';
  }, [currentSubjectObj, classFilter, effectiveClasses, store.classes, store.subjects]);

  // Danh sách các lớp thuộc bộ lọc (dropdown dùng store.classes nếu user chọn lớp cụ thể)
  const dropdownClasses = useMemo(() => {
    return (store.classes || []).filter(cls => {
      const matchCampus =
        effectiveCampusFilter === 'all' || cls.campus_id === effectiveCampusFilter;
      const matchTerm = !termFilter || termFilter === 'all' || cls.term_id === termFilter;
      const matchSubject = subjectFilter === 'all' || cls.subject_id === subjectFilter;
      return matchCampus && matchTerm && matchSubject;
    });
  }, [store.classes, effectiveCampusFilter, termFilter, subjectFilter]);

  const matchingClasses = useMemo(() => {
    return effectiveClasses.filter(cls => {
      const matchCampus =
        effectiveCampusFilter === 'all' || cls.campus_id === effectiveCampusFilter;
      const matchTerm = !termFilter || termFilter === 'all' || cls.term_id === termFilter;
      const matchSubject = subjectFilter === 'all' || cls.subject_id === subjectFilter;
      return matchCampus && matchTerm && matchSubject;
    });
  }, [effectiveClasses, effectiveCampusFilter, termFilter, subjectFilter]);

  // Tự động gợi ý dòng "LỚP THỨ 2 - THỨ 4" dựa trên lớp đang chọn
  const defaultScheduleGroupText = useMemo(() => {
    const targetClasses =
      classFilter !== 'all'
        ? matchingClasses.filter(c => c.id === classFilter)
        : matchingClasses;
    if (targetClasses.length === 1) {
      const cls = targetClasses[0];
      const days = getClassDaysOfWeek(cls);
      if (days.length > 0) {
        const dayNames = days.map(d => (d === 'CN' ? 'CHỦ NHẬT' : `THỨ ${d.replace('T', '')}`));
        return `LỚP ${dayNames.join(' - ')} (${cls.name.toUpperCase()})`;
      }
      return `LỚP ${cls.name.toUpperCase()}`;
    }
    if (targetClasses.length > 1) {
      const allDays = Array.from(new Set(targetClasses.flatMap(c => getClassDaysOfWeek(c))));
      if (allDays.length > 0) {
        return `NHÓM LỚP (${formatDaysListLabel(allDays).toUpperCase()})`;
      }
    }
    return 'LỚP THỨ 2 - THỨ 4';
  }, [classFilter, matchingClasses]);

  useEffect(() => {
    setCustomScheduleGroupText(defaultScheduleGroupText);
  }, [defaultScheduleGroupText]);

  // 2. Hàm sinh dữ liệu gốc chuẩn xác theo từng cặp (student_id, class_id) & khoảng ngày
  const sourceCalculation = useMemo((): {
    allRows: EditableSpreadsheetRow[];
    hiddenZeroCount: number;
  } => {
    const { actualFrom, actualTo, isEmptyIntersection } = effectiveDateRange;
    if (isEmptyIntersection) {
      return { allRows: [], hiddenZeroCount: 0 };
    }

    const isFullTermMode = appliedPreset === 'full_term';

    const targetClassIds = new Set(
      (classFilter !== 'all'
        ? matchingClasses.filter(c => c.id === classFilter)
        : matchingClasses
      ).map(c => String(c.id))
    );

    const classMap = new Map(effectiveClasses.map(c => [String(c.id), c]));
    const studentMap = new Map(effectiveStudents.map(s => [String(s.id), s]));
    const subjectMap = new Map(store.subjects.map(s => [String(s.id), s]));

    // Gom danh sách buổi hủy & buổi bù/dạy thay từ class_sessions trong khoảng ngày
    const canceledDatesByClass = new Map<string, Set<string>>();
    const extraNonCanceledDatesByClass = new Map<string, Set<string>>();
    effectiveClassSessions.forEach((cs: any) => {
      const cid = String(cs.class_id || '');
      if (!cid || !targetClassIds.has(cid)) return;
      const d = normalizeSessionDate(cs.session_date);
      if (!d) return;
      if (!isFullTermMode && actualFrom && actualTo && (d < actualFrom || d > actualTo)) return;

      if (cs.status === 'canceled') {
        let set = canceledDatesByClass.get(cid);
        if (!set) {
          set = new Set<string>();
          canceledDatesByClass.set(cid, set);
        }
        set.add(d);
      } else {
        let set = extraNonCanceledDatesByClass.get(cid);
        if (!set) {
          set = new Set<string>();
          extraNonCanceledDatesByClass.set(cid, set);
        }
        set.add(d);
      }
    });

    // Gom điểm danh theo từng cặp (student_id, class_id), loại trùng theo session_date (ưu tiên present > absent_excused > absent_unexcused)
    const attendanceStatusPriority: Record<string, number> = {
      present: 3,
      absent_excused: 2,
      absent_unexcused: 1,
    };
    const attendanceByPairAndDate = new Map<string, Map<string, string>>();
    effectiveAttendance.forEach((att: any) => {
      const cid = String(att.class_id || '');
      const sid = String(att.student_id || '');
      if (!cid || !sid || !targetClassIds.has(cid)) return;
      const dateStr = normalizeSessionDate(att.session_date);
      if (!dateStr) return;
      if (!isFullTermMode && actualFrom && actualTo) {
        if (dateStr < actualFrom || dateStr > actualTo) return;
      }

      const key = `${sid}__${cid}`;
      let dateMap = attendanceByPairAndDate.get(key);
      if (!dateMap) {
        dateMap = new Map<string, string>();
        attendanceByPairAndDate.set(key, dateMap);
      }
      const nextStatus = String(att.status || 'present');
      const prevStatus = dateMap.get(dateStr);
      if (
        !prevStatus ||
        (attendanceStatusPriority[nextStatus] ?? 0) > (attendanceStatusPriority[prevStatus] ?? 0)
      ) {
        dateMap.set(dateStr, nextStatus);
      }
    });

    // Gom nhóm tuition_invoices theo cặp (student_id, class_id) (bỏ qua hóa đơn đã hủy)
    const invoicesByPairMap = new Map<string, any[]>();
    effectiveInvoices.forEach((inv: any) => {
      if (inv.payment_status === 'cancelled') return;
      const sid = String(inv.student_id || '');
      const cid = String(inv.class_id || '');
      if (!sid || !cid || !targetClassIds.has(cid)) return;
      const key = `${sid}__${cid}`;
      const list = invoicesByPairMap.get(key);
      if (list) list.push(inv);
      else invoicesByPairMap.set(key, [inv]);
    });

    // Lọc enrollments thuộc các lớp được lọc: loại bỏ status = 'dropped' và giữ nguyên rule active/completed
    const enrollmentByPair = new Map<string, any>();
    effectiveEnrollments.forEach((enr: any) => {
      const cid = String(enr.class_id || '');
      const sid = String(enr.student_id || '');
      if (!cid || !sid || !targetClassIds.has(cid)) return;
      if (enr.status === 'dropped') return;
      if (enr.status !== 'active' && enr.status !== 'completed' && enr.status) return;

      const pairKey = `${sid}__${cid}`;
      const existing = enrollmentByPair.get(pairKey);
      if (!existing) {
        enrollmentByPair.set(pairKey, enr);
      } else if (existing.status !== 'active' && enr.status === 'active') {
        enrollmentByPair.set(pairKey, enr);
      }
    });

    // Đếm số buổi học sinh phải học trong khoảng ngày [actualFrom, actualTo] theo lịch lớp + ngày HS đăng ký - ngày lễ - ngày hủy
    const countScheduledSessionsInRange = (enr: any, cls: any): number => {
      if (!actualFrom || !actualTo || actualFrom > actualTo) return 0;

      const classDays = getClassDaysOfWeek(cls, store);
      const canceledSet = canceledDatesByClass.get(String(cls.id));
      const extraSessionDates = extraNonCanceledDatesByClass.get(String(cls.id));

      const enrStart = getEnrollmentStartDate(enr, cls);
      const enrEnd = getEnrollmentEndedDate(enr, cls, store.terms);
      const statusStr = String(enr.status || '');
      const endReason = enr.end_reason || '';
      const isEarlyExit =
        statusStr === 'cancelled' ||
        statusStr === 'canceled' ||
        statusStr === 'dropped' ||
        statusStr === 'trial_dropped' ||
        statusStr === 'transferred' ||
        endReason === 'dropped' ||
        endReason === 'transferred' ||
        endReason === 'canceled';

      const scheduledDates = new Set<string>();

      const cursor = new Date(`${actualFrom}T12:00:00Z`);
      const endCursor = new Date(`${actualTo}T12:00:00Z`);
      let safetyGuard = 0;

      while (!Number.isNaN(cursor.getTime()) && cursor <= endCursor && safetyGuard < 1500) {
        safetyGuard++;
        const dStr = cursor.toISOString().slice(0, 10);
        if (
          (!canceledSet || !canceledSet.has(dStr)) &&
          !isDateInHolidayISO(dStr, effectiveHolidays, cls.campus_id) &&
          evaluateStudentSessionEligibility(enr, dStr, classDays, cls, store.terms, false).eligible
        ) {
          scheduledDates.add(dStr);
        }
        cursor.setUTCDate(cursor.getUTCDate() + 1);
      }

      // Hỗ trợ buổi học bù / lịch ngoài thứ mặc định ghi nhận trong class_sessions (không bị hủy, không rơi vào ngày lễ)
      if (extraSessionDates && extraSessionDates.size > 0) {
        extraSessionDates.forEach(dStr => {
          if (dStr < actualFrom || dStr > actualTo) return;
          if (canceledSet?.has(dStr)) return;
          if (isDateInHolidayISO(dStr, effectiveHolidays, cls.campus_id)) return;
          if (enrStart && dStr < enrStart) return;
          if (enrEnd && (isEarlyExit ? dStr >= enrEnd : dStr > enrEnd)) return;
          const dayCode = getDayCodeFromDate(dStr);
          const studentDays =
            Array.isArray(enr.enrolled_days_of_week) && enr.enrolled_days_of_week.length > 0
              ? enr.enrolled_days_of_week
              : classDays;
          // Chỉ cộng thêm nếu không trùng ngày đã đếm và lớp có buổi thực tế (hoặc học sinh thuộc lịch)
          if (studentDays.includes(dayCode) || extraSessionDates.has(dStr)) {
            scheduledDates.add(dStr);
          }
        });
      }

      return scheduledDates.size;
    };

    const resultRows: EditableSpreadsheetRow[] = [];

    Array.from(enrollmentByPair.values()).forEach((enr, index) => {
      const cls = classMap.get(String(enr.class_id));
      const student = studentMap.get(String(enr.student_id));
      if (!cls || !student) return;

      const subject = subjectMap.get(String(cls.subject_id));
      const subjectName = subject?.name || cls.name;
      const pairKey = `${String(student.id)}__${String(cls.id)}`;

      // SỐ BUỔI HỌC:
      // - Chế độ mặc định Cả khóa học: giữ nguyên registered_sessions (null -> "—" kèm cảnh báo) để không đổi số liệu hiện tại.
      // - Khi lọc theo khoảng ngày cụ thể: đếm số buổi thực tế phải học trong khoảng ngày (trừ ngày lễ & buổi hủy).
      const sessions = isFullTermMode
        ? parseNullableNumber(enr.registered_sessions)
        : countScheduledSessionsInRange(enr, cls);
      const missingRegisteredSessions = isFullTermMode && sessions === null;

      // Đơn giá buổi: dùng lại đúng đơn giá của lớp / công thức getCampusPricingForClass
      const ratePerSession =
        Number(cls.price_per_session) > 0
          ? Number(cls.price_per_session)
          : getCampusPricingForClass(cls, store).sessionRate || 0;

      const tuitionBySessions =
        sessions !== null ? Math.round(sessions * ratePerSession) : null;

      // ĐÃ HỌC: đếm theo attendance_records trong khoảng ngày, phân tách 3 trạng thái
      const dateStatusMap = attendanceByPairAndDate.get(pairKey);
      let attendedSessions = 0;
      let absentExcusedCount = 0;
      let absentUnexcusedCount = 0;
      if (dateStatusMap) {
        dateStatusMap.forEach(st => {
          if (st === 'present') attendedSessions++;
          else if (st === 'absent_excused') absentExcusedCount++;
          else if (st === 'absent_unexcused') absentUnexcusedCount++;
        });
      }

      // ĐÃ THU:
      // - Chế độ mặc định Cả khóa học: SUM(paid_amount) theo cặp (student_id, class_id) để không đổi số liệu hiện tại (gồm thanh toán trước khai giảng).
      // - Khi lọc theo khoảng ngày cụ thể: cộng các khoản thanh toán có payment_date nằm trong [actualFrom, actualTo].
      const pairInvoices = invoicesByPairMap.get(pairKey) || [];
      const invoiceCount = pairInvoices.length;
      const hasMultipleInvoices = invoiceCount > 1;

      const paidAmount = pairInvoices.reduce((sum, inv) => {
        if (isFullTermMode) {
          return sum + (Number(inv.paid_amount) || 0);
        }
        const history = Array.isArray(inv.payment_history) ? inv.payment_history : [];
        if (history.length > 0) {
          const inRangePaid = history.reduce((hSum: number, rec: any) => {
            const pDate = normalizeDateISO(rec?.payment_date);
            if (pDate && (!actualFrom || pDate >= actualFrom) && (!actualTo || pDate <= actualTo)) {
              return hSum + (Number(rec?.amount) || 0);
            }
            return hSum;
          }, 0);
          return sum + inRangePaid;
        }
        const rawPaid = Number(inv.paid_amount) || 0;
        if (rawPaid > 0) {
          const fallbackPayDate = normalizeDateISO(inv.verified_at || inv.created_at);
          if (
            fallbackPayDate &&
            (!actualFrom || fallbackPayDate >= actualFrom) &&
            (!actualTo || fallbackPayDate <= actualTo)
          ) {
            return sum + rawPaid;
          }
        }
        return sum;
      }, 0);

      // CÒN NỢ & THU DƯ (không để số âm)
      const rawDiff = tuitionBySessions !== null ? tuitionBySessions - paidAmount : null;
      const remainingDebt = rawDiff !== null ? Math.max(0, rawDiff) : null;
      const overpaidAmount = rawDiff !== null ? Math.max(0, -rawDiff) : 0;

      const noteParts: string[] = [];
      if (hasMultipleInvoices) {
        noteParts.push(`Nhiều hóa đơn (${invoiceCount}) - cần kiểm tra`);
      } else if (missingRegisteredSessions) {
        noteParts.push('Thiếu số buổi đăng ký - cần kiểm tra');
      } else if (overpaidAmount > 0) {
        noteParts.push(`Thu dư ${formatVND(overpaidAmount)}`);
      } else if (remainingDebt === 0) {
        noteParts.push('Đã thu đủ');
      } else if (remainingDebt !== null && paidAmount > 0) {
        noteParts.push(`Đóng 1 phần (còn nợ ${formatVND(remainingDebt)})`);
      } else if (remainingDebt !== null) {
        noteParts.push(`Chưa đóng HP (còn nợ ${formatVND(remainingDebt)})`);
      }

      const totalCreditDeducted = pairInvoices.reduce(
        (sum, inv) => sum + (Number(inv.credit_deducted) || 0),
        0
      );
      if (totalCreditDeducted > 0 && isFullTermMode) {
        noteParts.push(`Cấn trừ bảo lưu ${formatVND(totalCreditDeducted)}`);
      }
      const proRataNote =
        pairInvoices.find(inv => inv.prorated_note)?.prorated_note ||
        (enr as any).pro_rata_note;
      if (proRataNote) {
        noteParts.push(String(proRataNote));
      }

      const officialMshs = getOfficialStudentCode(student);

      resultRows.push({
        rowId: `row_${enr.id}_${index}`,
        stt: index + 1,
        studentCode: officialMshs || `HS-${index + 1}`,
        studentName: student.name || '',
        regularClass: student.regular_class || student.grade || '',
        subjectName,
        sessions,
        attendedSessions,
        absentExcusedCount,
        absentUnexcusedCount,
        ratePerSession,
        tuitionBySessions,
        paidAmount,
        remainingDebt,
        overpaidAmount,
        invoiceCount,
        hasMultipleInvoices,
        missingRegisteredSessions,
        note: noteParts.join(' • '),
      });
    });

    // Sắp xếp theo Lớp phổ thông rồi theo Tên học sinh
    resultRows.sort((a, b) => {
      const clsCmp = (a.regularClass || '').localeCompare(b.regularClass || '');
      if (clsCmp !== 0) return clsCmp;
      return (a.studentName || '').localeCompare(b.studentName || '');
    });

    const hiddenZeroCount = resultRows.filter(
      r => r.sessions === 0 && r.attendedSessions === 0 && r.paidAmount === 0
    ).length;

    const visibleFiltered = showZeroSessionStudents
      ? resultRows
      : resultRows.filter(
          r => !(r.sessions === 0 && r.attendedSessions === 0 && r.paidAmount === 0)
        );

    return {
      allRows: visibleFiltered.map((r, i) => ({ ...r, stt: i + 1 })),
      hiddenZeroCount,
    };
  }, [
    effectiveDateRange,
    appliedPreset,
    effectiveEnrollments,
    effectiveClasses,
    effectiveStudents,
    effectiveAttendance,
    effectiveClassSessions,
    effectiveHolidays,
    effectiveInvoices,
    store,
    matchingClasses,
    classFilter,
    showZeroSessionStudents,
  ]);

  const buildSourceRows = sourceCalculation.allRows;

  // 3. State lưu bảng tính có thể chỉnh sửa trực tiếp (In-App Spreadsheet State)
  const [spreadsheetRows, setSpreadsheetRows] = useState<EditableSpreadsheetRow[]>(buildSourceRows);
  const [selectedRowId, setSelectedRowId] = useState<string | null>(null);

  useEffect(() => {
    setSpreadsheetRows(buildSourceRows);
    setSelectedRowId(null);
    setHasManualEdits(false);
  }, [buildSourceRows]);

  // Lọc theo từ khóa tìm kiếm nhanh (nếu có)
  const visibleRows = useMemo(() => {
    const q = searchKeyword.trim().toLowerCase();
    if (!q) return spreadsheetRows;
    return spreadsheetRows.filter(
      r =>
        r.studentName.toLowerCase().includes(q) ||
        r.studentCode.toLowerCase().includes(q) ||
        r.regularClass.toLowerCase().includes(q) ||
        r.subjectName.toLowerCase().includes(q) ||
        r.note.toLowerCase().includes(q)
    );
  }, [spreadsheetRows, searchKeyword]);

  // Cập nhật 1 ô trong bảng tính (chỉ trên state giao diện tạm trước khi xuất Excel, không ghi đè Supabase)
  const handleUpdateCell = (
    rowId: string,
    field: keyof PartnershipReportItem,
    rawValue: string | number
  ) => {
    setHasManualEdits(true);
    setSpreadsheetRows(prev =>
      prev.map((row, idx) => {
        if (row.rowId !== rowId) return row;
        const updated: EditableSpreadsheetRow = { ...row };

        const recomputeDebtAndOverpaid = (tuition: number | null, paid: number) => {
          if (tuition === null) {
            updated.remainingDebt = null;
            updated.overpaidAmount = 0;
          } else {
            const diff = tuition - paid;
            updated.remainingDebt = Math.max(0, diff);
            updated.overpaidAmount = Math.max(0, -diff);
          }
        };

        if (field === 'sessions') {
          const rawStr = String(rawValue).trim();
          const parsed = rawStr === '' ? null : Number(rawStr.replace(/[^0-9.-]/g, ''));
          const nextSessions = parsed !== null && Number.isFinite(parsed) ? parsed : null;
          updated.sessions = nextSessions;
          updated.missingRegisteredSessions = nextSessions === null;

          if (autoRecalcPaidOnEdit) {
            updated.tuitionBySessions =
              nextSessions !== null ? Math.round(nextSessions * updated.ratePerSession) : null;
            recomputeDebtAndOverpaid(updated.tuitionBySessions, updated.paidAmount);
          }
        } else if (field === 'ratePerSession') {
          const numVal =
            typeof rawValue === 'number'
              ? rawValue
              : Number(String(rawValue).replace(/[^0-9.-]/g, '')) || 0;
          updated.ratePerSession = numVal;
          if (autoRecalcPaidOnEdit && updated.sessions !== null) {
            updated.tuitionBySessions = Math.round(updated.sessions * numVal);
            recomputeDebtAndOverpaid(updated.tuitionBySessions, updated.paidAmount);
          }
        } else if (field === 'tuitionBySessions') {
          const rawStr = String(rawValue).trim();
          const parsed = rawStr === '' ? null : Number(rawStr.replace(/[^0-9.-]/g, ''));
          const nextTuition = parsed !== null && Number.isFinite(parsed) ? parsed : null;
          updated.tuitionBySessions = nextTuition;
          recomputeDebtAndOverpaid(nextTuition, updated.paidAmount);
        } else if (field === 'paidAmount') {
          const numVal =
            typeof rawValue === 'number'
              ? rawValue
              : Number(String(rawValue).replace(/[^0-9.-]/g, '')) || 0;
          updated.paidAmount = numVal;
          recomputeDebtAndOverpaid(updated.tuitionBySessions, numVal);
        } else if (field === 'remainingDebt') {
          const rawStr = String(rawValue).trim();
          const parsed = rawStr === '' ? null : Number(rawStr.replace(/[^0-9.-]/g, ''));
          updated.remainingDebt =
            parsed !== null && Number.isFinite(parsed) ? Math.max(0, parsed) : null;
          updated.overpaidAmount = 0;
        } else if (field === 'attendedSessions') {
          const numVal =
            typeof rawValue === 'number'
              ? rawValue
              : Number(String(rawValue).replace(/[^0-9.-]/g, '')) || 0;
          updated.attendedSessions = Math.max(0, numVal);
        } else {
          (updated as any)[field] = String(rawValue);
        }

        // Cập nhật thanh công thức (Formula Bar)
        if (selectedCellInfo && selectedCellInfo.rowIndex === idx) {
          const cellVal = (updated as any)[field];
          setSelectedCellInfo({
            ...selectedCellInfo,
            value: cellVal === null || cellVal === undefined ? '—' : cellVal,
          });
        }

        return updated;
      })
    );
  };

  // Thêm dòng học sinh mới vào bảng tính
  const handleAddEmptyRow = () => {
    const defaultSubject =
      currentSubjectObj?.name || (spreadsheetRows[0]?.subjectName ?? 'Ngoại khóa');
    const defaultRate = spreadsheetRows[0]?.ratePerSession ?? 0;

    const newRow: EditableSpreadsheetRow = {
      rowId: `manual_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      stt: spreadsheetRows.length + 1,
      studentCode: `HS-${String(spreadsheetRows.length + 1).padStart(3, '0')}`,
      studentName: 'Học sinh mới',
      regularClass: '1A1',
      subjectName: defaultSubject,
      sessions: null,
      attendedSessions: 0,
      absentExcusedCount: 0,
      absentUnexcusedCount: 0,
      ratePerSession: defaultRate,
      tuitionBySessions: null,
      paidAmount: 0,
      remainingDebt: null,
      overpaidAmount: 0,
      invoiceCount: 0,
      hasMultipleInvoices: false,
      missingRegisteredSessions: true,
      note: 'Thiếu số buổi đăng ký - cần kiểm tra',
    };

    setHasManualEdits(true);
    setSpreadsheetRows(prev => [...prev, newRow].map((r, i) => ({ ...r, stt: i + 1 })));
    setSelectedRowId(newRow.rowId);
    showToast('Đã thêm 1 dòng mới vào bảng tính đối soát.', 'info');
  };

  // Xóa dòng đang chọn
  const handleDeleteSelectedRow = (targetRowId?: string) => {
    const idToDelete = targetRowId || selectedRowId;
    if (!idToDelete) {
      showToast('Vui lòng chọn một dòng trong bảng tính để xóa.', 'warning');
      return;
    }
    setHasManualEdits(true);
    setSpreadsheetRows(prev =>
      prev.filter(r => r.rowId !== idToDelete).map((r, i) => ({ ...r, stt: i + 1 }))
    );
    if (selectedRowId === idToDelete) {
      setSelectedRowId(null);
    }
  };

  // Khôi phục dữ liệu gốc (chỉ đọc từ Supabase)
  const handleResetSpreadsheet = () => {
    runWithManualEditGuard('đồng bộ lại dữ liệu gốc từ Hệ thống', async () => {
      await fetchReportDataFromSupabase();
      setSpreadsheetRows(buildSourceRows);
      setSelectedRowId(null);
      setHasManualEdits(false);
      showToast('Đã đồng bộ lại dữ liệu gốc từ Hệ thống.', 'success');
    });
  };

  // Tính tổng cộng cuối bảng theo khoảng ngày
  const summaryTotals = useMemo(() => {
    const totalSessions = spreadsheetRows.reduce((acc, r) => acc + (Number(r.sessions) || 0), 0);
    const totalAttended = spreadsheetRows.reduce(
      (acc, r) => acc + (Number(r.attendedSessions) || 0),
      0
    );
    const totalTuitionBySessions = spreadsheetRows.reduce(
      (acc, r) => acc + (r.tuitionBySessions !== null ? Number(r.tuitionBySessions) || 0 : 0),
      0
    );
    const totalPaidAmount = spreadsheetRows.reduce(
      (acc, r) => acc + (Number(r.paidAmount) || 0),
      0
    );
    const totalRemainingDebt = spreadsheetRows.reduce(
      (acc, r) => acc + (r.remainingDebt !== null ? Math.max(0, Number(r.remainingDebt) || 0) : 0),
      0
    );
    const totalOverpaidAmount = spreadsheetRows.reduce(
      (acc, r) => acc + (Number(r.overpaidAmount) || 0),
      0
    );
    const missingSessionsCount = spreadsheetRows.filter(
      r => r.sessions === null || r.missingRegisteredSessions
    ).length;
    const multipleInvoicesCount = spreadsheetRows.filter(r => r.hasMultipleInvoices).length;

    const ratioA = (Number(ratioAPercent) || 0) / 100;
    const ratioB = (Number(ratioBPercent) || 0) / 100;
    const partyAAmount = Math.round(totalPaidAmount * ratioA);
    const partyBAmount = Math.round(totalPaidAmount * ratioB);

    return {
      totalSessions,
      totalAttended,
      totalTuitionBySessions,
      totalPaidAmount,
      totalRemainingDebt,
      totalOverpaidAmount,
      missingSessionsCount,
      multipleInvoicesCount,
      ratioA,
      ratioB,
      partyAAmount,
      partyBAmount,
    };
  }, [spreadsheetRows, ratioAPercent, ratioBPercent]);

  // Xuất file Excel (.xlsx)
  const handleDownloadExcel = () => {
    if (spreadsheetRows.length === 0) {
      showToast('Bảng đối soát chưa có dữ liệu học sinh để xuất Excel!', 'warning');
      return;
    }

    const fromDash = fromDateVN.replace(/\//g, '-');
    const toDash = toDateVN.replace(/\//g, '-');
    const fileName =
      fromDash && toDash
        ? `DoiSoat_${campusShortCode}_${fromDash}_${toDash}.xlsx`
        : `DoiSoat_${campusShortCode}.xlsx`;

    exportPartnershipExcel({
      campusName: campusDisplayName,
      campusCode: campusShortCode,
      subjectName: subjectDisplayName,
      termName: termNameText,
      termPeriodText,
      fromDateVN,
      toDateVN,
      academicYear: academicYearText,
      classScheduleGroup: customScheduleGroupText || defaultScheduleGroupText,
      fileName,
      items: spreadsheetRows.map((r, idx) => ({
        stt: idx + 1,
        studentCode: r.studentCode,
        studentName: r.studentName,
        regularClass: r.regularClass,
        subjectName: r.subjectName,
        sessions: r.sessions,
        attendedSessions: r.attendedSessions,
        absentExcusedCount: r.absentExcusedCount,
        absentUnexcusedCount: r.absentUnexcusedCount,
        ratePerSession: Number(r.ratePerSession) || 0,
        tuitionBySessions: r.tuitionBySessions,
        paidAmount: Number(r.paidAmount) || 0,
        remainingDebt: r.remainingDebt,
        overpaidAmount: r.overpaidAmount,
        invoiceCount: r.invoiceCount,
        hasMultipleInvoices: r.hasMultipleInvoices,
        missingRegisteredSessions: r.missingRegisteredSessions,
        note: r.note || '',
      })),
      ratioA: summaryTotals.ratioA,
      ratioB: summaryTotals.ratioB,
      partyAName: partyALabel,
      partyBName: partyBLabel,
    });

    setHasManualEdits(false);
    showToast(
      `Đã xuất file ${fileName} (${spreadsheetRows.length} học sinh) thành công!`,
      'success'
    );
  };

  const rangeBadgeLabel =
    fromDateVN && toDateVN ? `TỪ NGÀY ${fromDateVN} ĐẾN NGÀY ${toDateVN}` : termNameText.toUpperCase();

  return (
    <div className="space-y-4">
      {/* 1. THANH BỘ LỌC & CẤU HÌNH TỶ LỆ ĐỐI SOÁT ĐỐI TÁC */}
      <div className="no-print p-4 rounded-2xl bg-slate-900/90 border border-slate-800 shadow-xl space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 border-b border-slate-800 pb-3">
          <div>
            <h3 className="text-base font-extrabold text-white flex items-center gap-2">
              <FileSpreadsheet className="w-5 h-5 text-emerald-400" />
              <span>
                Báo Cáo Học Phí Theo Lớp &amp; Đối Soát Tài Chính Ngoại Khóa
              </span>
            </h3>
            <p className="text-xs text-slate-400 mt-0.5">
              Dữ liệu chỉ đọc đối chiếu từ Supabase theo khoảng ngày đang chọn, cho phép chỉnh sửa bảng tính tạm, in báo cáo và tải xuống file <code className="text-emerald-300">.xlsx</code>.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleAddEmptyRow}
              className="px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-cyan-300 border border-cyan-500/30 text-xs font-bold flex items-center gap-1.5 transition-all cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>+ Thêm Dòng</span>
            </button>

            <button
              type="button"
              onClick={handleResetSpreadsheet}
              disabled={isSyncingSource}
              className="px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 disabled:opacity-60 text-slate-300 border border-slate-700 text-xs font-bold flex items-center gap-1.5 transition-all cursor-pointer"
              title="Khôi phục bảng tính về dữ liệu gốc từ Hệ thống"
            >
              <RotateCcw className={`w-4 h-4 ${isSyncingSource ? 'animate-spin' : ''}`} />
              <span>{isSyncingSource ? 'Đang đồng bộ...' : 'Đồng Bộ Lại Dữ Liệu Gốc'}</span>
            </button>

            <button
              type="button"
              onClick={() => setIsPrintPreviewOpen(true)}
              className="px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-amber-300 border border-amber-500/30 text-xs font-bold flex items-center gap-1.5 transition-all cursor-pointer"
            >
              <Printer className="w-4 h-4" />
              <span>In Báo Cáo</span>
            </button>

            <button
              type="button"
              onClick={handleDownloadExcel}
              className="px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-extrabold text-xs flex items-center gap-2 shadow-lg shadow-emerald-500/20 transition-all cursor-pointer"
            >
              <Download className="w-4 h-4" />
              <span>Tải Xuống File Excel (.xlsx)</span>
            </button>
          </div>
        </div>

        {/* Bộ lọc Cơ sở, Khóa học, Môn học, Lớp học, Từ ngày, Đến ngày */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3 text-xs">
          {/* Cơ sở */}
          <div>
            <label className="block text-slate-400 font-semibold mb-1 flex items-center gap-1">
              <Building2 className="w-3.5 h-3.5 text-amber-400" />
              <span>Cơ sở đào tạo</span>
              {isCampusLocked && (
                <span title="Tài khoản được phân quyền theo cơ sở">
                  <Lock className="w-3 h-3 text-amber-400" />
                </span>
              )}
            </label>
            <select
              value={effectiveCampusFilter}
              disabled={isCampusLocked}
              onChange={e => setCampusFilter(e.target.value)}
              className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-white font-bold focus:outline-none focus:border-amber-500 disabled:opacity-75 disabled:cursor-not-allowed"
            >
              {!isCampusLocked && <option value="all">Toàn trường (PMH &amp; PL)</option>}
              {sortByLabelVi(
                [
                  { value: 'camp_pmh', label: 'Phú Mỹ Hưng (PMH)' },
                  { value: 'camp_pl', label: 'Phú Lâm (PL)' },
                ].filter(opt => !isCampusLocked || opt.value === userCampusScope),
                opt => opt.label
              ).map(opt => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          {/* Khóa học */}
          <div>
            <label className="block text-slate-400 font-semibold mb-1 flex items-center gap-1">
              <Calendar className="w-3.5 h-3.5 text-cyan-400" />
              <span>Khóa học áp dụng</span>
            </label>
            <select
              value={termFilter}
              onChange={e => handleTermChange(e.target.value)}
              className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-white font-bold focus:outline-none focus:border-amber-500"
            >
              <option value="all">Tất cả khóa học</option>
              {store.terms.map(t => (
                <option key={t.id} value={t.id}>
                  {t.code ? `${t.code} - ` : ''}
                  {t.name}
                </option>
              ))}
            </select>
          </div>

          {/* Môn học */}
          <div>
            <label className="block text-slate-400 font-semibold mb-1 flex items-center gap-1">
              <BookOpen className="w-3.5 h-3.5 text-emerald-400" />
              <span>Môn ngoại khóa</span>
            </label>
            <select
              value={subjectFilter}
              onChange={e => setSubjectFilter(e.target.value)}
              className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-white font-bold focus:outline-none focus:border-amber-500"
            >
              <option value="all">Tất cả môn ({store.subjects.length} môn)</option>
              {sortByLabelVi(store.subjects, sub => sub.name).map(sub => (
                <option key={sub.id} value={sub.id}>
                  {sub.name}
                </option>
              ))}
            </select>
          </div>

          {/* Lớp / Nhóm lịch */}
          <div>
            <label className="block text-slate-400 font-semibold mb-1 flex items-center gap-1">
              <SlidersHorizontal className="w-3.5 h-3.5 text-purple-400" />
              <span>Lớp ngoại khóa ({dropdownClasses.length})</span>
            </label>
            <select
              value={classFilter}
              onChange={e => setClassFilter(e.target.value)}
              className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-white font-bold focus:outline-none focus:border-amber-500"
            >
              <option value="all">Tất cả lớp thuộc môn</option>
              {sortByLabelVi(
                dropdownClasses,
                cls => `${cls.name} (${formatDaysListLabel(getClassDaysOfWeek(cls))})`
              ).map(cls => (
                <option key={cls.id} value={cls.id}>
                  {cls.name} ({formatDaysListLabel(getClassDaysOfWeek(cls))})
                </option>
              ))}
            </select>
          </div>

          {/* Từ ngày */}
          <div>
            <label className="block text-slate-400 font-semibold mb-1 flex items-center gap-1">
              <Calendar className="w-3.5 h-3.5 text-emerald-400" />
              <span>Từ ngày (dd/mm/yyyy)</span>
            </label>
            <DateInputVN
              value={draftFromDate}
              onChange={iso => {
                setDraftPreset('custom');
                setDraftFromDate(iso);
              }}
              className={`px-3 py-2 rounded-xl bg-slate-950 border text-white font-bold focus:outline-none ${
                dateError ? 'border-rose-500' : 'border-slate-800 focus:border-emerald-500'
              }`}
            />
          </div>

          {/* Đến ngày */}
          <div>
            <label className="block text-slate-400 font-semibold mb-1 flex items-center gap-1">
              <Calendar className="w-3.5 h-3.5 text-emerald-400" />
              <span>Đến ngày (dd/mm/yyyy)</span>
            </label>
            <DateInputVN
              value={draftToDate}
              onChange={iso => {
                setDraftPreset('custom');
                setDraftToDate(iso);
              }}
              className={`px-3 py-2 rounded-xl bg-slate-950 border text-white font-bold focus:outline-none ${
                dateError ? 'border-rose-500' : 'border-slate-800 focus:border-emerald-500'
              }`}
            />
          </div>
        </div>

        {/* Hàng chọn nhanh khoảng ngày + Áp dụng / Xóa bộ lọc ngày + giải thích giao khóa học */}
        <div className="flex flex-col gap-2 pt-2 border-t border-slate-800/80 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-slate-400 font-semibold mr-1">Chọn nhanh:</span>
              {(
                [
                  { key: 'week', label: 'Tuần này' },
                  { key: 'month', label: 'Tháng này' },
                  { key: 'prev_month', label: 'Tháng trước' },
                  { key: 'full_term', label: 'Cả khóa học' },
                  { key: 'custom', label: 'Tùy chọn' },
                ] as { key: DatePresetKey; label: string }[]
              ).map(p => (
                <button
                  key={p.key}
                  type="button"
                  onClick={() => handleSelectPreset(p.key)}
                  className={`px-2.5 py-1.5 rounded-lg font-bold border transition-all cursor-pointer ${
                    draftPreset === p.key
                      ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/50'
                      : 'bg-slate-950 text-slate-300 border-slate-800 hover:bg-slate-800'
                  }`}
                >
                  {p.label}
                </button>
              ))}

              <button
                type="button"
                onClick={handleApplyDateFilter}
                disabled={Boolean(dateError)}
                className="ml-1 px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 disabled:opacity-50 disabled:cursor-not-allowed text-slate-950 font-extrabold flex items-center gap-1 transition-all cursor-pointer"
              >
                <Check className="w-3.5 h-3.5" />
                <span>Áp dụng</span>
              </button>

              <button
                type="button"
                onClick={handleClearDateFilter}
                className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 border border-slate-700 font-semibold flex items-center gap-1 transition-all cursor-pointer"
                title="Đưa khoảng ngày về mặc định cả khóa học"
              >
                <FilterX className="w-3.5 h-3.5" />
                <span>Xóa bộ lọc ngày</span>
              </button>
            </div>

            {/* Tỷ lệ Bên A / Bên B gọn trên cùng hàng */}
            <div className="flex flex-wrap items-center gap-3">
              <div className="flex items-center gap-1.5">
                <Percent className="w-3.5 h-3.5 text-amber-400" />
                <input
                  type="text"
                  value={partyALabel}
                  onChange={e => setPartyALabel(e.target.value)}
                  className="w-20 px-2 py-1 rounded-lg bg-slate-950 border border-slate-800 text-slate-200 font-bold text-center"
                />
                <input
                  type="number"
                  min={0}
                  max={100}
                  step={0.5}
                  value={ratioAPercent}
                  onChange={e => {
                    const val = Math.max(0, Math.min(100, Number(e.target.value) || 0));
                    setRatioAPercent(val);
                    setRatioBPercent(Math.round((100 - val) * 100) / 100);
                  }}
                  className="w-16 px-2 py-1 rounded-lg bg-slate-950 border border-amber-500/40 text-amber-300 font-extrabold text-center focus:outline-none"
                />
                <span className="text-slate-400">%</span>
              </div>

              <div className="flex items-center gap-1.5">
                <Percent className="w-3.5 h-3.5 text-cyan-400" />
                <input
                  type="text"
                  value={partyBLabel}
                  onChange={e => setPartyBLabel(e.target.value)}
                  className="w-20 px-2 py-1 rounded-lg bg-slate-950 border border-slate-800 text-slate-200 font-bold text-center"
                />
                <input
                  type="number"
                  min={0}
                  max={100}
                  step={0.5}
                  value={ratioBPercent}
                  onChange={e => {
                    const val = Math.max(0, Math.min(100, Number(e.target.value) || 0));
                    setRatioBPercent(val);
                    setRatioAPercent(Math.round((100 - val) * 100) / 100);
                  }}
                  className="w-16 px-2 py-1 rounded-lg bg-slate-950 border border-cyan-500/40 text-cyan-300 font-extrabold text-center focus:outline-none"
                />
                <span className="text-slate-400">%</span>
              </div>
            </div>
          </div>

          {/* Thông báo lỗi ngày hoặc giải thích khoảng ngày thực tế đang tính */}
          {dateError ? (
            <div className="flex items-center gap-2 px-3 py-1.5 rounded-lg bg-rose-500/15 border border-rose-500/40 text-rose-300 text-xs font-semibold">
              <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
              <span>{dateError}</span>
            </div>
          ) : effectiveDateRange.isEmptyIntersection ? (
            <div className="flex items-center gap-2 px-3 py-1.5 rounded-lg bg-amber-500/15 border border-amber-500/40 text-amber-300 text-xs font-semibold">
              <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
              <span>
                Khoảng ngày đã chọn ({formatDateVN(appliedFromDate)} – {formatDateVN(appliedToDate)}) không giao với thời gian khóa học {currentTermObj?.name} ({formatDateVN(effectiveDateRange.termStart)} – {formatDateVN(effectiveDateRange.termEnd)}). Vui lòng chọn &quot;Tất cả khóa học&quot; hoặc đổi khoảng ngày.
              </span>
            </div>
          ) : (
            <div className="text-[11px] text-slate-400 flex flex-wrap items-center gap-2">
              <Info className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
              <span>
                Khoảng ngày thực tế đang tính:{' '}
                <strong className="text-cyan-300">
                  {fromDateVN} – {toDateVN}
                </strong>
                {appliedPreset === 'full_term'
                  ? ' (Đang hiển thị toàn bộ khóa học — giữ nguyên số liệu tổng khóa và thanh toán trước khai giảng)'
                  : effectiveDateRange.isIntersected && currentTermObj
                  ? ` (Giao giữa khoảng ngày đã chọn và khóa ${currentTermObj.name}: ${formatDateVN(
                      effectiveDateRange.termStart
                    )} – ${formatDateVN(effectiveDateRange.termEnd)})`
                  : termFilter === 'all'
                  ? ' (Tính trên tất cả khóa học có buổi trong khoảng ngày này)'
                  : ` (Trong khóa ${currentTermObj?.name || ''})`}
              </span>
            </div>
          )}
        </div>

        {/* Dòng cấu hình phụ: Tự động tính thành tiền, Hiện cả HS không có buổi, cảnh báo kiểm tra & Tìm kiếm nhanh */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-800/80 text-xs">
          <div className="flex flex-wrap items-center gap-4">
            <label className="inline-flex items-center gap-2 cursor-pointer text-slate-300">
              <input
                type="checkbox"
                checked={autoRecalcPaidOnEdit}
                onChange={e => setAutoRecalcPaidOnEdit(e.target.checked)}
                className="rounded border-slate-700 bg-slate-950 text-emerald-500 focus:ring-0"
              />
              <span>
                Tự động tính <strong>HP theo số buổi = Số buổi × Học phí/buổi</strong> và{' '}
                <strong>Còn nợ</strong> khi sửa ô
              </span>
            </label>

            <label className="inline-flex items-center gap-2 cursor-pointer text-slate-300">
              <input
                type="checkbox"
                checked={showZeroSessionStudents}
                onChange={e => setShowZeroSessionStudents(e.target.checked)}
                className="rounded border-slate-700 bg-slate-950 text-cyan-500 focus:ring-0"
              />
              <span className="flex items-center gap-1">
                <Eye className="w-3.5 h-3.5 text-cyan-400" />
                <span>
                  Hiện cả học sinh không có buổi
                  {sourceCalculation.hiddenZeroCount > 0 && (
                    <span className="text-slate-400">
                      {' '}
                      ({showZeroSessionStudents ? 'đang hiện' : 'đã ẩn'}{' '}
                      {sourceCalculation.hiddenZeroCount} HS)
                    </span>
                  )}
                </span>
              </span>
            </label>

            {(summaryTotals.missingSessionsCount > 0 || summaryTotals.multipleInvoicesCount > 0) && (
              <div className="flex items-center gap-2 px-2.5 py-1 rounded-lg bg-amber-500/10 border border-amber-500/30 text-amber-300 text-[11px] font-semibold">
                <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                <span>
                  Cần kiểm tra:
                  {summaryTotals.missingSessionsCount > 0 &&
                    ` ${summaryTotals.missingSessionsCount} thiếu số buổi`}
                  {summaryTotals.missingSessionsCount > 0 &&
                    summaryTotals.multipleInvoicesCount > 0 &&
                    ' • '}
                  {summaryTotals.multipleInvoicesCount > 0 &&
                    ` ${summaryTotals.multipleInvoicesCount} nhiều hóa đơn`}
                </span>
              </div>
            )}
          </div>

          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchKeyword}
              onChange={e => setSearchKeyword(e.target.value)}
              placeholder="Lọc nhanh tên HS, MSHS, lớp..."
              className="pl-8 pr-3 py-1.5 rounded-xl bg-slate-950 border border-slate-800 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-emerald-500 w-56"
            />
          </div>
        </div>
      </div>

      {/* 2. TỔNG HỢP NHANH 4 THẺ CHỈ SỐ ĐỐI SOÁT */}
      <div className="no-print grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="p-3.5 rounded-2xl bg-slate-900/90 border border-slate-800 flex items-center justify-between">
          <div>
            <div className="text-[11px] font-bold text-slate-400 uppercase">
              Tổng Số Lượt Học Sinh
            </div>
            <div className="text-xl font-extrabold text-white mt-1">
              {spreadsheetRows.length}{' '}
              <span className="text-xs font-normal text-slate-400">học sinh</span>
            </div>
            <div className="text-[11px] text-slate-400 mt-0.5">
              Đã học: <strong className="text-sky-300">{summaryTotals.totalAttended}</strong> /{' '}
              <strong className="text-cyan-300">{summaryTotals.totalSessions}</strong> buổi
            </div>
          </div>
        </div>

        <div className="p-3.5 rounded-2xl bg-slate-900/90 border border-emerald-500/30 flex items-center justify-between">
          <div>
            <div className="text-[11px] font-bold text-emerald-400 uppercase">
              HP Theo Số Buổi / Đã Thu
            </div>
            <div className="text-xl font-extrabold text-emerald-400 mt-1">
              {formatVND(summaryTotals.totalPaidAmount)}
            </div>
            <div className="text-[11px] text-slate-400 mt-0.5 flex flex-wrap gap-x-2">
              <span>
                HP đúng:{' '}
                <strong className="text-slate-200">
                  {formatVND(summaryTotals.totalTuitionBySessions)}
                </strong>
              </span>
              <span>
                Còn nợ:{' '}
                <strong
                  className={summaryTotals.totalRemainingDebt > 0 ? 'text-rose-400' : 'text-emerald-300'}
                >
                  {formatVND(summaryTotals.totalRemainingDebt)}
                </strong>
              </span>
              {summaryTotals.totalOverpaidAmount > 0 && (
                <span>
                  Thu dư:{' '}
                  <strong className="text-cyan-300">
                    {formatVND(summaryTotals.totalOverpaidAmount)}
                  </strong>
                </span>
              )}
            </div>
          </div>
          <CheckCircle2 className="w-6 h-6 text-emerald-400/50 shrink-0" />
        </div>

        <div className="p-3.5 rounded-2xl bg-slate-900/90 border border-amber-500/30 flex items-center justify-between">
          <div>
            <div className="text-[11px] font-bold text-amber-400 uppercase">
              Số Tiền {partyALabel} Hưởng ({ratioAPercent}%)
            </div>
            <div className="text-xl font-extrabold text-amber-300 mt-1">
              {formatVND(summaryTotals.partyAAmount)}
            </div>
          </div>
          <Calculator className="w-6 h-6 text-amber-400/50 shrink-0" />
        </div>

        <div className="p-3.5 rounded-2xl bg-slate-900/90 border border-cyan-500/30 flex items-center justify-between">
          <div>
            <div className="text-[11px] font-bold text-cyan-400 uppercase">
              Số Tiền {partyBLabel} Hưởng ({ratioBPercent}%)
            </div>
            <div className="text-xl font-extrabold text-cyan-300 mt-1">
              {formatVND(summaryTotals.partyBAmount)}
            </div>
          </div>
          <Sparkles className="w-6 h-6 text-cyan-400/50 shrink-0" />
        </div>
      </div>

      {/* 3. BỘ CHỈNH SỬA BẢNG TÍNH TRỰC TUYẾN (IN-APP SPREADSHEET VIEWER & EDITOR) */}
      <div className="no-print rounded-2xl bg-slate-900 border border-slate-700 shadow-2xl overflow-hidden">
        {/* Excel Formula Bar (Thanh công thức fx) */}
        <div className="bg-slate-950 border-b border-slate-800 px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-2 flex-1 min-w-[260px]">
            <span className="px-2.5 py-1 rounded bg-emerald-500/20 border border-emerald-500/40 text-emerald-300 font-extrabold text-[11px] min-w-[48px] text-center">
              {selectedCellInfo?.coord || 'A1'}
            </span>
            <span className="italic font-bold text-slate-400 px-1">fx</span>
            <div className="flex-1 px-3 py-1 rounded bg-slate-900 border border-slate-800 text-slate-200 text-xs truncate">
              {selectedCellInfo
                ? `${selectedCellInfo.label}: ${selectedCellInfo.value}`
                : 'Chọn bất kỳ ô nào trên bảng tính bên dưới để xem hoặc chỉnh sửa tạm trước khi xuất Excel (.xlsx)'}
            </div>
          </div>

          <div className="flex items-center gap-2">
            {hasManualEdits && (
              <span className="px-2 py-0.5 rounded bg-amber-500/15 border border-amber-500/30 text-amber-300 text-[11px] font-semibold">
                Có chỉnh sửa tay chưa xuất
              </span>
            )}
            {selectedRowId && (
              <button
                type="button"
                onClick={() => handleDeleteSelectedRow(selectedRowId)}
                className="px-2.5 py-1 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 border border-rose-500/30 text-[11px] font-bold flex items-center gap-1 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Xóa dòng đang chọn</span>
              </button>
            )}
            <span className="text-[11px] text-slate-400">
              Sheet: <strong className="text-emerald-400">Đối Soát Quyết Toán</strong>
            </span>
          </div>
        </div>

        {/* Spreadsheet Grid Container */}
        <div className="overflow-x-auto bg-[#0f172a]">
          <table className="w-full border-collapse text-xs select-text">
            {/* Hàng tiêu đề cột chữ cái Excel: A .. L */}
            <thead>
              <tr className="bg-slate-950 text-slate-400 text-[11px] border-b border-slate-800">
                <th className="w-10 py-1.5 px-2 border-r border-slate-800 text-center bg-slate-950">
                  #
                </th>
                {EXCEL_COL_LETTERS.map(letter => (
                  <th
                    key={letter}
                    className="py-1.5 px-2 border-r border-slate-800 text-center font-bold bg-slate-950/90"
                  >
                    {letter}
                  </th>
                ))}
              </tr>
            </thead>

            <tbody className="divide-y divide-slate-800/80">
              {/* Dòng 1: CÔNG TY CP ĐT PT GD QUỐC TẾ HOÀNG GIA */}
              <tr className="bg-slate-900/70">
                <td className="py-1.5 px-2 border-r border-slate-800 text-center text-[10px] text-slate-500 bg-slate-950">
                  1
                </td>
                <td colSpan={12} className="py-1.5 px-3 font-extrabold text-slate-200 tracking-wide">
                  CÔNG TY CP ĐT PT GD QUỐC TẾ HOÀNG GIA
                </td>
              </tr>

              {/* Dòng 2: TRUNG TÂM QUẢN LÝ HỌC VỤ - DỊCH VỤ */}
              <tr className="bg-slate-900/70">
                <td className="py-1.5 px-2 border-r border-slate-800 text-center text-[10px] text-slate-500 bg-slate-950">
                  2
                </td>
                <td colSpan={12} className="py-1.5 px-3 font-bold text-amber-400 tracking-wide">
                  TRUNG TÂM QUẢN LÝ HỌC VỤ - DỊCH VỤ
                </td>
              </tr>

              {/* Dòng 3: Tên biểu mẫu báo cáo */}
              <tr className="bg-slate-900/90">
                <td className="py-2 px-2 border-r border-slate-800 text-center text-[10px] text-slate-500 bg-slate-950">
                  3
                </td>
                <td colSpan={12} className="py-2 px-3 text-center">
                  <div className="text-sm sm:text-base font-extrabold text-white uppercase tracking-wide">
                    DANH SÁCH HỌC SINH NGOẠI KHOÁ PHỔ THÔNG MÔN {subjectDisplayName.toUpperCase()} -{' '}
                    {campusDisplayName}
                  </div>
                </td>
              </tr>

              {/* Dòng 4: Khoảng ngày báo cáo */}
              <tr className="bg-slate-900/90">
                <td className="py-1.5 px-2 border-r border-slate-800 text-center text-[10px] text-slate-500 bg-slate-950">
                  4
                </td>
                <td colSpan={12} className="py-1.5 px-3 text-center">
                  <div className="text-xs font-bold text-cyan-300 uppercase">{rangeBadgeLabel}</div>
                </td>
              </tr>

              {/* Dòng 5: Nhóm lịch học */}
              <tr className="bg-slate-900">
                <td className="py-1.5 px-2 border-r border-slate-800 text-center text-[10px] text-slate-500 bg-slate-950">
                  5
                </td>
                <td colSpan={12} className="p-0">
                  <input
                    type="text"
                    value={customScheduleGroupText}
                    onFocus={() =>
                      setSelectedCellInfo({
                        coord: 'A5',
                        label: 'Nhóm lớp / Lịch học',
                        value: customScheduleGroupText,
                      })
                    }
                    onChange={e => setCustomScheduleGroupText(e.target.value)}
                    className="w-full py-2 px-3 bg-amber-500/10 border-y border-amber-500/30 text-amber-300 font-extrabold text-xs uppercase focus:outline-none focus:bg-amber-500/20"
                    placeholder="VD: LỚP THỨ 2 - THỨ 4"
                  />
                </td>
              </tr>

              {/* Dòng 6: Tiêu đề 12 cột chuẩn kèm tooltip giải thích cách tính */}
              <tr className="bg-slate-950 text-slate-200 font-extrabold text-[11px] uppercase">
                <td className="py-2.5 px-2 border-r border-slate-800 text-center text-[10px] text-slate-500">
                  6
                </td>
                <td className="py-2.5 px-2 border-r border-slate-800 text-center w-12">STT</td>
                <td className="py-2.5 px-2.5 border-r border-slate-800 w-32">MSHS</td>
                <td className="py-2.5 px-2.5 border-r border-slate-800 min-w-[180px]">HỌ TÊN</td>
                <td className="py-2.5 px-2 border-r border-slate-800 text-center w-20">LỚP</td>
                <td className="py-2.5 px-2.5 border-r border-slate-800 min-w-[130px]">MÔN</td>
                <td
                  className="py-2.5 px-2 border-r border-slate-800 text-center w-28"
                  title="Số buổi học sinh phải học trong khoảng ngày (theo lịch lớp và các thứ HS đăng ký, tự động trừ ngày nghỉ lễ & buổi hủy). Ở chế độ mặc định Cả khóa học dùng registered_sessions."
                >
                  <span className="inline-flex items-center justify-center gap-1">
                    <span>SỐ BUỔI HỌC</span>
                    <Info className="w-3 h-3 text-slate-400" />
                  </span>
                </td>
                <td
                  className="py-2.5 px-2 border-r border-slate-800 text-center w-24"
                  title="Số buổi Có mặt (status = 'present', loại trùng ngày) trong khoảng ngày / Số buổi học. Tooltip từng dòng hiển thị đủ 3 trạng thái: Có mặt, Vắng có phép, Vắng không phép."
                >
                  <span className="inline-flex items-center justify-center gap-1">
                    <span>ĐÃ HỌC</span>
                    <Info className="w-3 h-3 text-slate-400" />
                  </span>
                </td>
                <td
                  className="py-2.5 px-2.5 border-r border-slate-800 text-right w-28"
                  title="Đơn giá 1 buổi chuẩn của lớp (extracurricular_classes.price_per_session)."
                >
                  <span className="inline-flex items-center justify-end gap-1">
                    <span>HỌC PHÍ/BUỔI</span>
                    <Info className="w-3 h-3 text-slate-400" />
                  </span>
                </td>
                <td
                  className="py-2.5 px-2.5 border-r border-slate-800 text-right w-36 bg-sky-950/30 text-sky-300"
                  title="HP theo số buổi = Số buổi học trong khoảng ngày × Học phí/buổi."
                >
                  <span className="inline-flex items-center justify-end gap-1">
                    <span>HP THEO SỐ BUỔI</span>
                    <Info className="w-3 h-3 text-sky-400" />
                  </span>
                </td>
                <td
                  className="py-2.5 px-2.5 border-r border-slate-800 text-right w-32 bg-emerald-950/30 text-emerald-300"
                  title="Tổng các khoản thanh toán có ngày nộp nằm trong khoảng ngày đã chọn (hoặc tổng đã thu khi xem mặc định cả khóa học)."
                >
                  <span className="inline-flex items-center justify-end gap-1">
                    <span>ĐÃ THU</span>
                    <Info className="w-3 h-3 text-emerald-400" />
                  </span>
                </td>
                <td
                  className="py-2.5 px-2.5 border-r border-slate-800 text-right w-36 bg-rose-950/20 text-rose-300"
                  title="Còn nợ = MAX(0, HP theo số buổi - Đã thu). Nếu đã thu vượt quá HP theo số buổi thì không âm và hiển thị riêng là 'Thu dư'."
                >
                  <span className="inline-flex items-center justify-end gap-1">
                    <span>CÒN NỢ</span>
                    <Info className="w-3 h-3 text-rose-400" />
                  </span>
                </td>
                <td className="py-2.5 px-2.5 min-w-[230px]">GHI CHÚ</td>
              </tr>

              {/* Các dòng dữ liệu học sinh */}
              {visibleRows.length === 0 ? (
                <tr>
                  <td className="py-2 px-2 border-r border-slate-800 text-center text-[10px] text-slate-500 bg-slate-950">
                    7
                  </td>
                  <td colSpan={12} className="py-10 text-center text-slate-400">
                    Chưa có học sinh phù hợp trong khoảng ngày và bộ lọc này. Bạn có thể đổi bộ lọc hoặc bấm{' '}
                    <button
                      type="button"
                      onClick={handleAddEmptyRow}
                      className="text-amber-400 underline font-bold cursor-pointer"
                    >
                      + Thêm Dòng
                    </button>{' '}
                    để nhập trực tiếp trên bảng tính.
                  </td>
                </tr>
              ) : (
                visibleRows.map((row, idx) => {
                  const excelRowNumber = idx + 7;
                  const isRowSelected = selectedRowId === row.rowId;
                  const hasWarning = row.missingRegisteredSessions || row.hasMultipleInvoices;
                  const isFullyPaid =
                    !row.hasMultipleInvoices &&
                    !row.missingRegisteredSessions &&
                    row.remainingDebt === 0 &&
                    row.overpaidAmount === 0;

                  return (
                    <tr
                      key={row.rowId}
                      onClick={() => setSelectedRowId(row.rowId)}
                      className={`transition-colors ${
                        isRowSelected
                          ? 'bg-amber-500/10'
                          : hasWarning
                          ? 'bg-amber-950/15 hover:bg-amber-950/25'
                          : 'hover:bg-slate-800/50'
                      }`}
                    >
                      {/* Số thứ tự dòng Excel */}
                      <td className="py-1 px-2 border-r border-slate-800 text-center text-[10px] text-slate-500 bg-slate-950">
                        {excelRowNumber}
                      </td>

                      {/* Cột A: STT */}
                      <td className="p-0 border-r border-slate-800 text-center font-bold text-slate-300">
                        {idx + 1}
                      </td>

                      {/* Cột B: MSHS */}
                      <td className="p-0 border-r border-slate-800">
                        <input
                          type="text"
                          value={row.studentCode}
                          onFocus={() =>
                            setSelectedCellInfo({
                              coord: `B${excelRowNumber}`,
                              label: 'MSHS',
                              value: row.studentCode,
                              rowIndex: idx,
                            })
                          }
                          onChange={e => handleUpdateCell(row.rowId, 'studentCode', e.target.value)}
                          className="w-full py-1.5 px-2.5 bg-transparent text-amber-300 font-semibold focus:outline-none focus:bg-slate-800 focus:ring-1 focus:ring-amber-400"
                        />
                      </td>

                      {/* Cột C: HỌ TÊN */}
                      <td className="p-0 border-r border-slate-800">
                        <input
                          type="text"
                          value={row.studentName}
                          onFocus={() =>
                            setSelectedCellInfo({
                              coord: `C${excelRowNumber}`,
                              label: 'HỌ TÊN',
                              value: row.studentName,
                              rowIndex: idx,
                            })
                          }
                          onChange={e => handleUpdateCell(row.rowId, 'studentName', e.target.value)}
                          className="w-full py-1.5 px-2.5 bg-transparent text-white font-bold focus:outline-none focus:bg-slate-800 focus:ring-1 focus:ring-amber-400"
                        />
                      </td>

                      {/* Cột D: LỚP */}
                      <td className="p-0 border-r border-slate-800">
                        <input
                          type="text"
                          value={row.regularClass}
                          onFocus={() =>
                            setSelectedCellInfo({
                              coord: `D${excelRowNumber}`,
                              label: 'LỚP',
                              value: row.regularClass,
                              rowIndex: idx,
                            })
                          }
                          onChange={e =>
                            handleUpdateCell(row.rowId, 'regularClass', e.target.value)
                          }
                          className="w-full py-1.5 px-2 bg-transparent text-center text-cyan-300 font-bold focus:outline-none focus:bg-slate-800 focus:ring-1 focus:ring-amber-400"
                        />
                      </td>

                      {/* Cột E: MÔN */}
                      <td className="p-0 border-r border-slate-800">
                        <input
                          type="text"
                          value={row.subjectName}
                          onFocus={() =>
                            setSelectedCellInfo({
                              coord: `E${excelRowNumber}`,
                              label: 'MÔN',
                              value: row.subjectName,
                              rowIndex: idx,
                            })
                          }
                          onChange={e => handleUpdateCell(row.rowId, 'subjectName', e.target.value)}
                          className="w-full py-1.5 px-2.5 bg-transparent text-slate-200 focus:outline-none focus:bg-slate-800 focus:ring-1 focus:ring-amber-400"
                        />
                      </td>

                      {/* Cột F: SỐ BUỔI HỌC (null -> hiển thị "—" kèm cảnh báo) */}
                      <td className="p-0 border-r border-slate-800">
                        <div className="flex items-center justify-center gap-1 px-1">
                          {row.sessions === null && (
                            <span
                              title="Thiếu registered_sessions trong enrollments — cần kiểm tra"
                              className="inline-flex items-center shrink-0"
                            >
                              <AlertTriangle className="w-3.5 h-3.5 text-amber-400" />
                            </span>
                          )}
                          <input
                            type="number"
                            min={0}
                            value={row.sessions === null ? '' : row.sessions}
                            placeholder="—"
                            onFocus={() =>
                              setSelectedCellInfo({
                                coord: `F${excelRowNumber}`,
                                label: 'SỐ BUỔI HỌC',
                                value: row.sessions === null ? '—' : row.sessions,
                                rowIndex: idx,
                              })
                            }
                            onChange={e => handleUpdateCell(row.rowId, 'sessions', e.target.value)}
                            className={`w-full py-1.5 px-1.5 bg-transparent text-center font-extrabold focus:outline-none focus:bg-slate-800 focus:ring-1 focus:ring-amber-400 ${
                              row.sessions === null
                                ? 'text-amber-300 placeholder:text-amber-300 placeholder:font-extrabold'
                                : 'text-white'
                            }`}
                          />
                        </div>
                      </td>

                      {/* Cột G: ĐÃ HỌC (COUNT DISTINCT session_date với status='present') */}
                      <td
                        onClick={() =>
                          setSelectedCellInfo({
                            coord: `G${excelRowNumber}`,
                            label: 'ĐÃ HỌC',
                            value: `${row.attendedSessions}/${row.sessions ?? '—'}`,
                            rowIndex: idx,
                          })
                        }
                        className="py-1.5 px-2 border-r border-slate-800 text-center font-bold text-sky-300"
                        title={`Trong khoảng ngày — Có mặt: ${row.attendedSessions} • Vắng có phép: ${row.absentExcusedCount} • Vắng không phép: ${row.absentUnexcusedCount}`}
                      >
                        {row.attendedSessions}/{row.sessions ?? '—'}
                      </td>

                      {/* Cột H: HỌC PHÍ/BUỔI */}
                      <td className="p-0 border-r border-slate-800">
                        <input
                          type="number"
                          step={5000}
                          value={row.ratePerSession}
                          onFocus={() =>
                            setSelectedCellInfo({
                              coord: `H${excelRowNumber}`,
                              label: 'HỌC PHÍ/BUỔI',
                              value: row.ratePerSession,
                              rowIndex: idx,
                            })
                          }
                          onChange={e =>
                            handleUpdateCell(row.rowId, 'ratePerSession', e.target.value)
                          }
                          className="w-full py-1.5 px-2.5 bg-transparent text-right text-amber-300 focus:outline-none focus:bg-slate-800 focus:ring-1 focus:ring-amber-400"
                        />
                      </td>

                      {/* Cột I: HP THEO SỐ BUỔI */}
                      <td className="p-0 border-r border-slate-800 bg-sky-950/15">
                        <input
                          type="number"
                          step={10000}
                          value={row.tuitionBySessions === null ? '' : row.tuitionBySessions}
                          placeholder="—"
                          onFocus={() =>
                            setSelectedCellInfo({
                              coord: `I${excelRowNumber}`,
                              label: 'HP THEO SỐ BUỔI',
                              value:
                                row.tuitionBySessions === null ? '—' : row.tuitionBySessions,
                              rowIndex: idx,
                            })
                          }
                          onChange={e =>
                            handleUpdateCell(row.rowId, 'tuitionBySessions', e.target.value)
                          }
                          className={`w-full py-1.5 px-2.5 bg-transparent text-right font-bold focus:outline-none focus:bg-slate-800 focus:ring-1 focus:ring-sky-400 ${
                            row.tuitionBySessions === null
                              ? 'text-amber-300 placeholder:text-amber-300'
                              : 'text-sky-300'
                          }`}
                        />
                      </td>

                      {/* Cột J: ĐÃ THU */}
                      <td className="p-0 border-r border-slate-800 bg-emerald-950/15">
                        <input
                          type="number"
                          step={10000}
                          value={row.paidAmount}
                          onFocus={() =>
                            setSelectedCellInfo({
                              coord: `J${excelRowNumber}`,
                              label: 'ĐÃ THU',
                              value: row.paidAmount,
                              rowIndex: idx,
                            })
                          }
                          onChange={e => handleUpdateCell(row.rowId, 'paidAmount', e.target.value)}
                          className="w-full py-1.5 px-2.5 bg-transparent text-right font-extrabold text-emerald-400 focus:outline-none focus:bg-slate-800 focus:ring-1 focus:ring-emerald-400"
                        />
                      </td>

                      {/* Cột K: CÒN NỢ (không âm; nếu thu dư thì hiện riêng nhãn Thu dư) */}
                      <td className="p-0 border-r border-slate-800 bg-rose-950/10">
                        <div className="flex flex-col items-end">
                          <input
                            type="number"
                            min={0}
                            step={10000}
                            value={row.remainingDebt === null ? '' : row.remainingDebt}
                            placeholder="—"
                            onFocus={() =>
                              setSelectedCellInfo({
                                coord: `K${excelRowNumber}`,
                                label: 'CÒN NỢ',
                                value: row.remainingDebt === null ? '—' : row.remainingDebt,
                                rowIndex: idx,
                              })
                            }
                            onChange={e =>
                              handleUpdateCell(row.rowId, 'remainingDebt', e.target.value)
                            }
                            className={`w-full py-1.5 px-2.5 bg-transparent text-right font-bold focus:outline-none focus:bg-slate-800 focus:ring-1 focus:ring-rose-400 ${
                              row.remainingDebt === null
                                ? 'text-amber-300 placeholder:text-amber-300'
                                : row.remainingDebt > 0
                                ? 'text-rose-400'
                                : 'text-slate-400'
                            }`}
                          />
                          {row.overpaidAmount > 0 && (
                            <span className="px-2 pb-1 text-[10px] font-bold text-cyan-300">
                              Thu dư: {formatVND(row.overpaidAmount)}
                            </span>
                          )}
                        </div>
                      </td>

                      {/* Cột L: GHI CHÚ */}
                      <td className="p-0">
                        <input
                          type="text"
                          value={row.note}
                          placeholder="Nhập ghi chú..."
                          onFocus={() =>
                            setSelectedCellInfo({
                              coord: `L${excelRowNumber}`,
                              label: 'GHI CHÚ',
                              value: row.note,
                              rowIndex: idx,
                            })
                          }
                          onChange={e => handleUpdateCell(row.rowId, 'note', e.target.value)}
                          className={`w-full py-1.5 px-2.5 bg-transparent placeholder-slate-600 focus:outline-none focus:bg-slate-800 focus:ring-1 focus:ring-amber-400 ${
                            row.hasMultipleInvoices || row.missingRegisteredSessions
                              ? 'text-amber-300 font-semibold'
                              : row.overpaidAmount > 0
                              ? 'text-cyan-300 font-semibold'
                              : isFullyPaid
                              ? 'text-emerald-300 font-semibold'
                              : 'text-slate-300'
                          }`}
                        />
                      </td>
                    </tr>
                  );
                })
              )}

              {/* PHẦN TỔNG HỢP CHÂN TRANG (FOOTER ROWS) */}
              <tr className="bg-slate-950/95 border-t-2 border-slate-700 font-extrabold">
                <td className="py-2.5 px-2 border-r border-slate-800 text-center text-[10px] text-slate-500">
                  {visibleRows.length + 7}
                </td>
                <td
                  colSpan={7}
                  className="py-2.5 px-3 border-r border-slate-800 text-right text-slate-400"
                >
                  TỔNG CỘNG ({spreadsheetRows.length} HỌC SINH):
                </td>
                <td className="py-2.5 px-2.5 border-r border-slate-800 text-right text-white">
                  TỔNG
                </td>
                <td className="py-2.5 px-2.5 border-r border-slate-800 text-right text-sm text-sky-300 bg-sky-950/30">
                  {formatVND(summaryTotals.totalTuitionBySessions)}
                </td>
                <td className="py-2.5 px-2.5 border-r border-slate-800 text-right text-sm text-emerald-400 bg-emerald-950/30">
                  {formatVND(summaryTotals.totalPaidAmount)}
                </td>
                <td className="py-2.5 px-2.5 border-r border-slate-800 text-right text-sm text-rose-400 bg-rose-950/20">
                  <div>{formatVND(summaryTotals.totalRemainingDebt)}</div>
                  {summaryTotals.totalOverpaidAmount > 0 && (
                    <div className="text-[10px] text-cyan-300 font-bold">
                      Thu dư: {formatVND(summaryTotals.totalOverpaidAmount)}
                    </div>
                  )}
                </td>
                <td className="py-2.5 px-2.5 text-[11px] text-slate-500">
                  =SUM(J7:J{Math.max(7, visibleRows.length + 6)})
                </td>
              </tr>

              <tr className="bg-slate-950/90 font-extrabold">
                <td className="py-2 px-2 border-r border-slate-800 text-center text-[10px] text-slate-500">
                  {visibleRows.length + 8}
                </td>
                <td
                  colSpan={9}
                  className="py-2 px-3 border-r border-slate-800 text-right text-amber-300"
                >
                  SỐ TIỀN {partyALabel} ĐƯỢC HƯỞNG ({ratioAPercent}%):
                </td>
                <td className="py-2 px-2.5 border-r border-slate-800 text-right text-sm text-amber-300 bg-amber-950/20">
                  {formatVND(summaryTotals.partyAAmount)}
                </td>
                <td colSpan={2} className="py-2 px-2.5 text-[11px] text-slate-500">
                  =J{visibleRows.length + 7}*{ratioAPercent}%
                </td>
              </tr>

              <tr className="bg-slate-950/90 font-extrabold">
                <td className="py-2 px-2 border-r border-slate-800 text-center text-[10px] text-slate-500">
                  {visibleRows.length + 9}
                </td>
                <td
                  colSpan={9}
                  className="py-2 px-3 border-r border-slate-800 text-right text-cyan-300"
                >
                  SỐ TIỀN {partyBLabel} ĐƯỢC HƯỞNG ({ratioBPercent}%):
                </td>
                <td className="py-2 px-2.5 border-r border-slate-800 text-right text-sm text-cyan-300 bg-cyan-950/20">
                  {formatVND(summaryTotals.partyBAmount)}
                </td>
                <td colSpan={2} className="py-2 px-2.5 text-[11px] text-slate-500">
                  =J{visibleRows.length + 7}*{ratioBPercent}%
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>

      {/* HỘP THOẠI XÁC NHẬN KHI ĐỔI NGÀY / ĐỒNG BỘ MÀ ĐANG CÓ CHỈNH SỬA TAY */}
      {pendingConfirmAction && (
        <div className="no-print fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm">
          <div className="w-full max-w-md rounded-2xl bg-slate-900 border border-amber-500/40 p-5 shadow-2xl space-y-4">
            <div className="flex items-start gap-3">
              <div className="p-2 rounded-xl bg-amber-500/15 border border-amber-500/30 text-amber-400">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div>
                <h4 className="text-sm font-extrabold text-white">
                  Xác nhận tính lại bảng đối soát?
                </h4>
                <p className="text-xs text-slate-300 mt-1">
                  Bảng tính đang có dữ liệu chỉnh sửa tay chưa xuất file Excel. Nếu{' '}
                  <strong>{pendingConfirmAction.label}</strong>, các chỉnh sửa tạm trên bảng sẽ được tính lại theo dữ liệu hệ thống.
                </p>
              </div>
            </div>
            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setPendingConfirmAction(null)}
                className="px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-bold cursor-pointer"
              >
                Giữ chỉnh sửa hiện tại
              </button>
              <button
                type="button"
                onClick={() => {
                  const fn = pendingConfirmAction.run;
                  setPendingConfirmAction(null);
                  fn();
                }}
                className="px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-extrabold cursor-pointer"
              >
                Đồng ý tính lại
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL IN BÁO CÁO (HIỂN THỊ KHOẢNG NGÀY TRÊN ĐẦU TRANG) */}
      {isPrintPreviewOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm">
          <div className="w-full max-w-6xl max-h-[90vh] flex flex-col rounded-3xl bg-white text-slate-900 shadow-2xl overflow-hidden border border-slate-300">
            <div className="no-print p-4 bg-slate-900 text-white flex items-center justify-between border-b border-slate-800">
              <div className="flex items-center gap-2">
                <Printer className="w-5 h-5 text-amber-400" />
                <span className="text-sm font-bold">
                  Xem Trước Bản In — Báo Cáo Học Phí Theo Lớp ({rangeBadgeLabel})
                </span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-extrabold text-xs flex items-center gap-1.5 cursor-pointer"
                >
                  <Printer className="w-4 h-4" />
                  <span>In Ngay (Ctrl + P)</span>
                </button>
                <button
                  type="button"
                  onClick={() => setIsPrintPreviewOpen(false)}
                  className="p-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div
              id="partnership-print-sheet"
              className="p-6 sm:p-8 overflow-y-auto flex-1 bg-white text-slate-900 text-xs space-y-4"
            >
              <div className="border-b-2 border-slate-900 pb-3 flex items-start justify-between gap-4">
                <div>
                  <div className="text-[11px] font-bold uppercase text-slate-700">
                    CÔNG TY CP ĐT PT GD QUỐC TẾ HOÀNG GIA
                  </div>
                  <div className="text-[11px] font-bold uppercase text-amber-700">
                    TRUNG TÂM QUẢN LÝ HỌC VỤ - DỊCH VỤ
                  </div>
                  <h2 className="text-base font-black uppercase mt-2 text-slate-900">
                    BÁO CÁO HỌC PHÍ THEO LỚP &amp; ĐỐI SOÁT TÀI CHÍNH NGOẠI KHÓA
                  </h2>
                  <div className="text-xs font-extrabold uppercase text-sky-800 mt-1">
                    {rangeBadgeLabel}
                  </div>
                  <div className="text-[11px] text-slate-600 mt-0.5">
                    Cơ sở: <strong>{campusDisplayName}</strong> • Môn:{' '}
                    <strong>{subjectDisplayName}</strong> • Nhóm lớp:{' '}
                    <strong>{customScheduleGroupText || defaultScheduleGroupText}</strong>
                  </div>
                </div>
                <div className="text-right text-[11px] text-slate-600">
                  <div>Ngày in: {formatDateVN(getTodayVNISO())}</div>
                  <div>Tổng số học sinh: {visibleRows.length}</div>
                </div>
              </div>

              <table className="w-full border-collapse border border-slate-300 text-[11px]">
                <thead>
                  <tr className="bg-slate-100 text-slate-800 font-bold uppercase">
                    <th className="p-1.5 border border-slate-300 text-center">STT</th>
                    <th className="p-1.5 border border-slate-300 text-left">MSHS</th>
                    <th className="p-1.5 border border-slate-300 text-left">Họ tên</th>
                    <th className="p-1.5 border border-slate-300 text-center">Lớp</th>
                    <th className="p-1.5 border border-slate-300 text-left">Môn</th>
                    <th className="p-1.5 border border-slate-300 text-center">Số buổi</th>
                    <th className="p-1.5 border border-slate-300 text-center">Đã học</th>
                    <th className="p-1.5 border border-slate-300 text-right">HP/buổi</th>
                    <th className="p-1.5 border border-slate-300 text-right">HP theo số buổi</th>
                    <th className="p-1.5 border border-slate-300 text-right">Đã thu</th>
                    <th className="p-1.5 border border-slate-300 text-right">Còn nợ</th>
                    <th className="p-1.5 border border-slate-300 text-left">Ghi chú</th>
                  </tr>
                </thead>
                <tbody>
                  {visibleRows.map((row, idx) => (
                    <tr key={row.rowId} className="border-b border-slate-200">
                      <td className="p-1.5 border border-slate-300 text-center">{idx + 1}</td>
                      <td className="p-1.5 border border-slate-300">{row.studentCode}</td>
                      <td className="p-1.5 border border-slate-300 font-semibold">
                        {row.studentName}
                      </td>
                      <td className="p-1.5 border border-slate-300 text-center">
                        {row.regularClass}
                      </td>
                      <td className="p-1.5 border border-slate-300">{row.subjectName}</td>
                      <td className="p-1.5 border border-slate-300 text-center font-bold">
                        {row.sessions ?? '—'}
                      </td>
                      <td className="p-1.5 border border-slate-300 text-center">
                        {row.attendedSessions}/{row.sessions ?? '—'}
                      </td>
                      <td className="p-1.5 border border-slate-300 text-right">
                        {formatVND(row.ratePerSession)}
                      </td>
                      <td className="p-1.5 border border-slate-300 text-right font-semibold">
                        {row.tuitionBySessions !== null ? formatVND(row.tuitionBySessions) : '—'}
                      </td>
                      <td className="p-1.5 border border-slate-300 text-right font-bold text-emerald-800">
                        {formatVND(row.paidAmount)}
                      </td>
                      <td className="p-1.5 border border-slate-300 text-right font-semibold">
                        {row.remainingDebt !== null ? formatVND(row.remainingDebt) : '—'}
                        {row.overpaidAmount > 0 && (
                          <div className="text-[10px] text-sky-700">
                            Thu dư: {formatVND(row.overpaidAmount)}
                          </div>
                        )}
                      </td>
                      <td className="p-1.5 border border-slate-300">{row.note}</td>
                    </tr>
                  ))}
                  <tr className="bg-slate-100 font-extrabold">
                    <td colSpan={8} className="p-2 border border-slate-300 text-right">
                      TỔNG CỘNG ({visibleRows.length} HỌC SINH):
                    </td>
                    <td className="p-2 border border-slate-300 text-right">
                      {formatVND(summaryTotals.totalTuitionBySessions)}
                    </td>
                    <td className="p-2 border border-slate-300 text-right text-emerald-800">
                      {formatVND(summaryTotals.totalPaidAmount)}
                    </td>
                    <td className="p-2 border border-slate-300 text-right">
                      {formatVND(summaryTotals.totalRemainingDebt)}
                    </td>
                    <td className="p-2 border border-slate-300">
                      {summaryTotals.totalOverpaidAmount > 0
                        ? `Thu dư: ${formatVND(summaryTotals.totalOverpaidAmount)}`
                        : ''}
                    </td>
                  </tr>
                  <tr className="font-bold">
                    <td colSpan={9} className="p-1.5 border border-slate-300 text-right">
                      SỐ TIỀN {partyALabel} ĐƯỢC HƯỞNG ({ratioAPercent}%):
                    </td>
                    <td className="p-1.5 border border-slate-300 text-right">
                      {formatVND(summaryTotals.partyAAmount)}
                    </td>
                    <td colSpan={2} className="p-1.5 border border-slate-300"></td>
                  </tr>
                  <tr className="font-bold">
                    <td colSpan={9} className="p-1.5 border border-slate-300 text-right">
                      SỐ TIỀN {partyBLabel} ĐƯỢC HƯỞNG ({ratioBPercent}%):
                    </td>
                    <td className="p-1.5 border border-slate-300 text-right">
                      {formatVND(summaryTotals.partyBAmount)}
                    </td>
                    <td colSpan={2} className="p-1.5 border border-slate-300"></td>
                  </tr>
                </tbody>
              </table>

              <div className="grid grid-cols-3 gap-6 pt-6 text-center text-[11px]">
                <div>
                  <div className="font-bold uppercase">Người lập biểu</div>
                  <div className="text-slate-500 italic mt-1">(Ký, ghi rõ họ tên)</div>
                </div>
                <div>
                  <div className="font-bold uppercase">Kế toán trưởng</div>
                  <div className="text-slate-500 italic mt-1">(Ký, ghi rõ họ tên)</div>
                </div>
                <div>
                  <div className="font-bold uppercase">Đại diện {partyBLabel}</div>
                  <div className="text-slate-500 italic mt-1">(Ký, ghi rõ họ tên)</div>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
