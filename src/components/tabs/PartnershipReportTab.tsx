import React, { useState, useMemo, useEffect, useCallback } from 'react';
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
} from 'lucide-react';
import {
  AppStore,
  formatVND,
  formatDateVN,
  formatDaysListLabel,
  getClassDaysOfWeek,
  getCurrentTerm,
} from '../../lib/storage';
import {
  PartnershipReportItem,
  exportPartnershipExcel,
} from '../../services/partnershipReportExport';
import { showToast } from '../../lib/toast';
import { sortByLabelVi } from '../../utils/sortVi';
import { getSupabaseClient, supabase } from '../../supabaseClient';

interface PartnershipReportTabProps {
  store: AppStore;
  selectedCampusId?: string;
  selectedTermId?: string;
}

interface EditableSpreadsheetRow extends PartnershipReportItem {
  rowId: string;
}

interface RemoteReportTables {
  loaded: boolean;
  students: any[];
  enrollments: any[];
  classes: any[];
  attendance: any[];
  invoices: any[];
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
  if (!value) return '';
  return String(value).split('T')[0].trim();
};

const fetchAllRowsReadOnly = async (client: any, table: string): Promise<any[] | null> => {
  try {
    const pageSize = 1000;
    let from = 0;
    const allRows: any[] = [];
    while (true) {
      const { data, error } = await client
        .from(table)
        .select('*')
        .range(from, from + pageSize - 1);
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

export const PartnershipReportTab: React.FC<PartnershipReportTabProps> = ({
  store,
  selectedCampusId = 'all',
  selectedTermId = '',
}) => {
  // 1. Bộ lọc trích xuất báo cáo
  const [campusFilter, setCampusFilter] = useState<string>(
    selectedCampusId && selectedCampusId !== 'all' ? selectedCampusId : 'camp_pmh'
  );
  const [termFilter, setTermFilter] = useState<string>(() => {
    if (selectedTermId && selectedTermId !== 'all') return selectedTermId;
    return getCurrentTerm(store.terms)?.id || store.terms[0]?.id || '';
  });
  const [subjectFilter, setSubjectFilter] = useState<string>('all');
  const [classFilter, setClassFilter] = useState<string>('all');
  const [searchKeyword, setSearchKeyword] = useState<string>('');
  const [autoRecalcPaidOnEdit, setAutoRecalcPaidOnEdit] = useState<boolean>(true);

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

  // Dữ liệu đọc trực tiếp (chỉ đọc) từ Supabase để đảm bảo khớp chuẩn enrollments, extracurricular_classes, attendance_records, tuition_invoices
  const [remoteTables, setRemoteTables] = useState<RemoteReportTables>({
    loaded: false,
    students: [],
    enrollments: [],
    classes: [],
    attendance: [],
    invoices: [],
  });
  const [isSyncingSource, setIsSyncingSource] = useState<boolean>(false);

  const fetchReportDataFromSupabase = useCallback(async (): Promise<boolean> => {
    const client = getSupabaseClient() || supabase;
    if (!client) return false;
    try {
      const [students, enrollments, classes, attendance, invoices] = await Promise.all([
        fetchAllRowsReadOnly(client, 'students'),
        fetchAllRowsReadOnly(client, 'enrollments'),
        fetchAllRowsReadOnly(client, 'extracurricular_classes'),
        fetchAllRowsReadOnly(client, 'attendance_records'),
        fetchAllRowsReadOnly(client, 'tuition_invoices'),
      ]);

      setRemoteTables({
        loaded: Boolean(students || enrollments || classes || attendance || invoices),
        students: students ?? [],
        enrollments: enrollments ?? [],
        classes: classes ?? [],
        attendance: attendance ?? [],
        invoices: invoices ?? [],
      });
      return true;
    } catch {
      return false;
    }
  }, []);

  useEffect(() => {
    void fetchReportDataFromSupabase();
  }, [fetchReportDataFromSupabase]);

  // Khi đổi môn học thì reset lọc lớp về 'all'
  useEffect(() => {
    setClassFilter('all');
  }, [subjectFilter, campusFilter, termFilter]);

  const effectiveClasses = useMemo(() => {
    if (remoteTables.loaded && remoteTables.classes.length > 0) {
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
    if (remoteTables.loaded && remoteTables.students.length > 0) {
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
    if (remoteTables.loaded && remoteTables.enrollments.length > 0) {
      return remoteTables.enrollments;
    }
    return store.enrollments || [];
  }, [remoteTables.loaded, remoteTables.enrollments, store.enrollments]);

  const effectiveAttendance = useMemo(() => {
    if (remoteTables.loaded && remoteTables.attendance.length > 0) {
      return remoteTables.attendance;
    }
    return store.attendance || [];
  }, [remoteTables.loaded, remoteTables.attendance, store.attendance]);

  const effectiveInvoices = useMemo(() => {
    if (remoteTables.loaded && remoteTables.invoices.length > 0) {
      return remoteTables.invoices;
    }
    return store.invoices || [];
  }, [remoteTables.loaded, remoteTables.invoices, store.invoices]);

  // Thông tin Cơ sở, Khóa học, Môn học đang chọn
  const currentCampusObj = useMemo(() => {
    if (campusFilter === 'all') return null;
    return store.campuses.find(c => c.id === campusFilter) || null;
  }, [store.campuses, campusFilter]);

  const campusDisplayName = useMemo(() => {
    if (!currentCampusObj) {
      if (campusFilter === 'camp_pl') return 'CƠ SỞ PHÚ LÂM';
      if (campusFilter === 'camp_pmh') return 'CƠ SỞ PHÚ MỸ HƯNG';
      return 'TOÀN TRƯỜNG (PMH & PHÚ LÂM)';
    }
    return currentCampusObj.name.toUpperCase();
  }, [currentCampusObj, campusFilter]);

  const currentTermObj = useMemo(() => {
    return store.terms.find(t => t.id === termFilter) || store.terms[0] || null;
  }, [store.terms, termFilter]);

  const termNameText = useMemo(() => {
    return currentTermObj?.name || 'KHÓA HỌC NGOẠI KHÓA';
  }, [currentTermObj]);

  const termPeriodText = useMemo(() => {
    if (!currentTermObj) return '01/09/2026 - 31/12/2026';
    const start = formatDateVN(currentTermObj.start_date);
    const end = formatDateVN(currentTermObj.end_date);
    return `${start} - ${end}`;
  }, [currentTermObj]);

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
      const cls = effectiveClasses.find(c => c.id === classFilter);
      const sub = store.subjects.find(s => s.id === cls?.subject_id);
      if (sub) return sub.name;
    }
    return 'TẤT CẢ CÁC MÔN NGOẠI KHÓA';
  }, [currentSubjectObj, classFilter, effectiveClasses, store.subjects]);

  // Danh sách các lớp thuộc bộ lọc
  const matchingClasses = useMemo(() => {
    return effectiveClasses.filter(cls => {
      const matchCampus = campusFilter === 'all' || cls.campus_id === campusFilter;
      const matchTerm = !termFilter || termFilter === 'all' || cls.term_id === termFilter;
      const matchSubject = subjectFilter === 'all' || cls.subject_id === subjectFilter;
      return matchCampus && matchTerm && matchSubject;
    });
  }, [effectiveClasses, campusFilter, termFilter, subjectFilter]);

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

  // 2. Hàm sinh dữ liệu gốc chuẩn xác theo từng cặp (student_id, class_id)
  const buildSourceRows = useMemo((): EditableSpreadsheetRow[] => {
    const targetClassIds = new Set(
      (classFilter !== 'all'
        ? matchingClasses.filter(c => c.id === classFilter)
        : matchingClasses
      ).map(c => String(c.id))
    );

    const classMap = new Map(effectiveClasses.map(c => [String(c.id), c]));
    const studentMap = new Map(effectiveStudents.map(s => [String(s.id), s]));
    const subjectMap = new Map(store.subjects.map(s => [String(s.id), s]));

    // Đếm DISTINCT session_date có status = 'present' theo từng cặp (student_id, class_id)
    const attendedDatesMap = new Map<string, Set<string>>();
    effectiveAttendance.forEach((att: any) => {
      if (att.status !== 'present') return;
      const cid = String(att.class_id || '');
      const sid = String(att.student_id || '');
      if (!cid || !sid || !targetClassIds.has(cid)) return;
      const dateStr = normalizeSessionDate(att.session_date);
      if (!dateStr) return;
      const key = `${sid}__${cid}`;
      let set = attendedDatesMap.get(key);
      if (!set) {
        set = new Set<string>();
        attendedDatesMap.set(key, set);
      }
      set.add(dateStr);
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
    // Nếu có trùng lặp theo (student_id, class_id), ưu tiên giữ bản ghi active hơn completed, không phân biệt ENR- hay enr_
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

    const resultRows: EditableSpreadsheetRow[] = [];

    Array.from(enrollmentByPair.values()).forEach((enr, index) => {
      const cls = classMap.get(String(enr.class_id));
      const student = studentMap.get(String(enr.student_id));
      if (!cls || !student) return;

      const subject = subjectMap.get(String(cls.subject_id));
      const subjectName = subject?.name || cls.name;
      const pairKey = `${String(student.id)}__${String(cls.id)}`;

      // Quy tắc 1 & 2: Số buổi học = enrollments.registered_sessions của đúng cặp (student_id, class_id). Nếu null -> giữ null, KHÔNG gán mặc định.
      const sessions = parseNullableNumber(enr.registered_sessions);
      const missingRegisteredSessions = sessions === null;

      // Quy tắc 3: HP theo số buổi = registered_sessions × extracurricular_classes.price_per_session. Không dùng enrollments.total_tuition.
      const ratePerSession = Number(cls.price_per_session ?? 0) || 0;
      const tuitionBySessions =
        sessions !== null ? Math.round(sessions * ratePerSession) : null;

      // Quy tắc 4: Đã học = COUNT(DISTINCT session_date) trong attendance_records với status = 'present' theo (student_id, class_id)
      const attendedSessions = attendedDatesMap.get(pairKey)?.size ?? 0;

      // Quy tắc 5: Công nợ nhóm tuition_invoices theo (student_id, class_id)
      const pairInvoices = invoicesByPairMap.get(pairKey) || [];
      const invoiceCount = pairInvoices.length;
      const hasMultipleInvoices = invoiceCount > 1;
      const paidAmount = pairInvoices.reduce(
        (sum, inv) => sum + (Number(inv.paid_amount) || 0),
        0
      );
      const remainingDebt =
        tuitionBySessions !== null ? Math.max(0, tuitionBySessions - paidAmount) : null;

      const noteParts: string[] = [];
      if (hasMultipleInvoices) {
        noteParts.push(`Nhiều hóa đơn (${invoiceCount}) - cần kiểm tra`);
      } else if (missingRegisteredSessions) {
        noteParts.push('Thiếu số buổi đăng ký - cần kiểm tra');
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
      if (totalCreditDeducted > 0) {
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
        ratePerSession,
        tuitionBySessions,
        paidAmount,
        remainingDebt,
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

    return resultRows.map((r, i) => ({ ...r, stt: i + 1 }));
  }, [
    effectiveEnrollments,
    effectiveClasses,
    effectiveStudents,
    effectiveAttendance,
    effectiveInvoices,
    store.subjects,
    matchingClasses,
    classFilter,
  ]);

  // 3. State lưu bảng tính có thể chỉnh sửa trực tiếp (In-App Spreadsheet State)
  const [spreadsheetRows, setSpreadsheetRows] = useState<EditableSpreadsheetRow[]>(buildSourceRows);
  const [selectedRowId, setSelectedRowId] = useState<string | null>(null);

  useEffect(() => {
    setSpreadsheetRows(buildSourceRows);
    setSelectedRowId(null);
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
    setSpreadsheetRows(prev =>
      prev.map((row, idx) => {
        if (row.rowId !== rowId) return row;
        const updated: EditableSpreadsheetRow = { ...row };

        if (field === 'sessions') {
          const rawStr = String(rawValue).trim();
          const parsed = rawStr === '' ? null : Number(rawStr.replace(/[^0-9.-]/g, ''));
          const nextSessions = parsed !== null && Number.isFinite(parsed) ? parsed : null;
          updated.sessions = nextSessions;
          updated.missingRegisteredSessions = nextSessions === null;

          if (autoRecalcPaidOnEdit) {
            updated.tuitionBySessions =
              nextSessions !== null ? Math.round(nextSessions * updated.ratePerSession) : null;
            updated.remainingDebt =
              updated.tuitionBySessions !== null
                ? Math.max(0, updated.tuitionBySessions - updated.paidAmount)
                : null;
          }
        } else if (field === 'ratePerSession') {
          const numVal =
            typeof rawValue === 'number'
              ? rawValue
              : Number(String(rawValue).replace(/[^0-9.-]/g, '')) || 0;
          updated.ratePerSession = numVal;
          if (autoRecalcPaidOnEdit && updated.sessions !== null) {
            updated.tuitionBySessions = Math.round(updated.sessions * numVal);
            updated.remainingDebt = Math.max(0, updated.tuitionBySessions - updated.paidAmount);
          }
        } else if (field === 'tuitionBySessions') {
          const rawStr = String(rawValue).trim();
          const parsed = rawStr === '' ? null : Number(rawStr.replace(/[^0-9.-]/g, ''));
          const nextTuition = parsed !== null && Number.isFinite(parsed) ? parsed : null;
          updated.tuitionBySessions = nextTuition;
          updated.remainingDebt =
            nextTuition !== null ? Math.max(0, nextTuition - updated.paidAmount) : null;
        } else if (field === 'paidAmount') {
          const numVal =
            typeof rawValue === 'number'
              ? rawValue
              : Number(String(rawValue).replace(/[^0-9.-]/g, '')) || 0;
          updated.paidAmount = numVal;
          updated.remainingDebt =
            updated.tuitionBySessions !== null
              ? Math.max(0, updated.tuitionBySessions - numVal)
              : null;
        } else if (field === 'remainingDebt') {
          const rawStr = String(rawValue).trim();
          const parsed = rawStr === '' ? null : Number(rawStr.replace(/[^0-9.-]/g, ''));
          updated.remainingDebt = parsed !== null && Number.isFinite(parsed) ? parsed : null;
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
      ratePerSession: defaultRate,
      tuitionBySessions: null,
      paidAmount: 0,
      remainingDebt: null,
      invoiceCount: 0,
      hasMultipleInvoices: false,
      missingRegisteredSessions: true,
      note: 'Thiếu số buổi đăng ký - cần kiểm tra',
    };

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
    setSpreadsheetRows(prev =>
      prev.filter(r => r.rowId !== idToDelete).map((r, i) => ({ ...r, stt: i + 1 }))
    );
    if (selectedRowId === idToDelete) {
      setSelectedRowId(null);
    }
  };

  // Khôi phục dữ liệu gốc (chỉ đọc từ Supabase)
  const handleResetSpreadsheet = async () => {
    setIsSyncingSource(true);
    try {
      await fetchReportDataFromSupabase();
      setSelectedRowId(null);
      showToast('Đã đồng bộ lại dữ liệu gốc từ Hệ thống.', 'success');
    } finally {
      setIsSyncingSource(false);
    }
  };

  // Tính tổng cộng cuối bảng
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
      (acc, r) => acc + (r.remainingDebt !== null ? Number(r.remainingDebt) || 0 : 0),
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

    exportPartnershipExcel({
      campusName: campusDisplayName,
      subjectName: subjectDisplayName,
      termName: termNameText,
      termPeriodText,
      academicYear: academicYearText,
      classScheduleGroup: customScheduleGroupText || defaultScheduleGroupText,
      items: spreadsheetRows.map((r, idx) => ({
        stt: idx + 1,
        studentCode: r.studentCode,
        studentName: r.studentName,
        regularClass: r.regularClass,
        subjectName: r.subjectName,
        sessions: r.sessions,
        attendedSessions: r.attendedSessions,
        ratePerSession: Number(r.ratePerSession) || 0,
        tuitionBySessions: r.tuitionBySessions,
        paidAmount: Number(r.paidAmount) || 0,
        remainingDebt: r.remainingDebt,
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

    showToast(
      `Đã xuất file Excel đối soát môn ${subjectDisplayName} (${spreadsheetRows.length} học sinh) thành công!`,
      'success'
    );
  };

  return (
    <div className="space-y-4">
      {/* 1. THANH BỘ LỌC & CẤU HÌNH TỶ LỆ ĐỐI SOÁT ĐỐI TÁC */}
      <div className="p-4 rounded-2xl bg-slate-900/90 border border-slate-800 shadow-xl space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 border-b border-slate-800 pb-3">
          <div>
            <h3 className="text-base font-extrabold text-white flex items-center gap-2">
              <FileSpreadsheet className="w-5 h-5 text-emerald-400" />
              <span>
                Báo Cáo Học Phí Theo Lớp &amp; Đối Soát Tài Chính Ngoại Khóa
              </span>
            </h3>
            <p className="text-xs text-slate-400 mt-0.5">
              Dữ liệu chỉ đọc đối chiếu từ Supabase (enrollments, extracurricular_classes, attendance_records, tuition_invoices), cho phép chỉnh sửa bảng tính tạm và tải xuống file <code className="text-emerald-300">.xlsx</code>.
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
              onClick={handleDownloadExcel}
              className="px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-extrabold text-xs flex items-center gap-2 shadow-lg shadow-emerald-500/20 transition-all cursor-pointer"
            >
              <Download className="w-4 h-4" />
              <span>Tải Xuống File Excel (.xlsx)</span>
            </button>
          </div>
        </div>

        {/* Bộ lọc Cơ sở, Khóa học, Môn học, Lớp học & Tỷ lệ Bên A/B */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3 text-xs">
          {/* Cơ sở */}
          <div>
            <label className="block text-slate-400 font-semibold mb-1 flex items-center gap-1">
              <Building2 className="w-3.5 h-3.5 text-amber-400" />
              <span>Cơ sở đào tạo</span>
            </label>
            <select
              value={campusFilter}
              onChange={e => setCampusFilter(e.target.value)}
              className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-white font-bold focus:outline-none focus:border-amber-500"
            >
              <option value="all">Toàn trường (PMH &amp; PL)</option>
              {sortByLabelVi(
                [
                  { value: 'camp_pmh', label: 'Phú Mỹ Hưng (PMH)' },
                  { value: 'camp_pl', label: 'Phú Lâm (PL)' },
                ],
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
              onChange={e => setTermFilter(e.target.value)}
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
              <span>Lớp ngoại khóa ({matchingClasses.length})</span>
            </label>
            <select
              value={classFilter}
              onChange={e => setClassFilter(e.target.value)}
              className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-white font-bold focus:outline-none focus:border-amber-500"
            >
              <option value="all">Tất cả lớp thuộc môn</option>
              {sortByLabelVi(
                matchingClasses,
                cls => `${cls.name} (${formatDaysListLabel(getClassDaysOfWeek(cls))})`
              ).map(cls => (
                <option key={cls.id} value={cls.id}>
                  {cls.name} ({formatDaysListLabel(getClassDaysOfWeek(cls))})
                </option>
              ))}
            </select>
          </div>

          {/* Tỷ lệ Bên A (%) */}
          <div>
            <label className="block text-slate-400 font-semibold mb-1 flex items-center gap-1">
              <Percent className="w-3.5 h-3.5 text-amber-400" />
              <span>Tỷ lệ Bên A hưởng (%)</span>
            </label>
            <div className="flex items-center gap-1.5">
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
                className="w-20 px-2.5 py-2 rounded-xl bg-slate-950 border border-amber-500/40 text-amber-300 font-extrabold text-center focus:outline-none"
              />
              <input
                type="text"
                value={partyALabel}
                onChange={e => setPartyALabel(e.target.value)}
                placeholder="BÊN A"
                className="flex-1 min-w-0 px-2.5 py-2 rounded-xl bg-slate-950 border border-slate-800 text-slate-200 font-bold"
              />
            </div>
          </div>

          {/* Tỷ lệ Bên B (%) */}
          <div>
            <label className="block text-slate-400 font-semibold mb-1 flex items-center gap-1">
              <Percent className="w-3.5 h-3.5 text-cyan-400" />
              <span>Tỷ lệ Bên B hưởng (%)</span>
            </label>
            <div className="flex items-center gap-1.5">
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
                className="w-20 px-2.5 py-2 rounded-xl bg-slate-950 border border-cyan-500/40 text-cyan-300 font-extrabold text-center focus:outline-none"
              />
              <input
                type="text"
                value={partyBLabel}
                onChange={e => setPartyBLabel(e.target.value)}
                placeholder="BÊN B"
                className="flex-1 min-w-0 px-2.5 py-2 rounded-xl bg-slate-950 border border-slate-800 text-slate-200 font-bold"
              />
            </div>
          </div>
        </div>

        {/* Dòng cấu hình phụ: Tự động tính thành tiền, cảnh báo kiểm tra & Tìm kiếm nhanh */}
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
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="p-3.5 rounded-2xl bg-slate-900/90 border border-slate-800 flex items-center justify-between">
          <div>
            <div className="text-[11px] font-bold text-slate-400 uppercase">Tổng Số Lượt Học Sinh</div>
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
            <div className="text-[11px] text-slate-400 mt-0.5">
              HP đúng: <strong className="text-slate-200">{formatVND(summaryTotals.totalTuitionBySessions)}</strong>
              {' • '}
              Còn nợ:{' '}
              <strong className={summaryTotals.totalRemainingDebt > 0 ? 'text-rose-400' : 'text-emerald-300'}>
                {formatVND(summaryTotals.totalRemainingDebt)}
              </strong>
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
      <div className="rounded-2xl bg-slate-900 border border-slate-700 shadow-2xl overflow-hidden">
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
                <th className="w-10 py-1.5 px-2 border-r border-slate-800 text-center bg-slate-950">#</th>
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

              {/* Dòng 4: Khóa học & Thời gian */}
              <tr className="bg-slate-900/90">
                <td className="py-1.5 px-2 border-r border-slate-800 text-center text-[10px] text-slate-500 bg-slate-950">
                  4
                </td>
                <td colSpan={12} className="py-1.5 px-3 text-center">
                  <div className="text-xs font-bold text-cyan-300 uppercase">
                    {termNameText.toUpperCase()}, TỪ {termPeriodText} - TẠI ROYAL SCHOOL (NH{' '}
                    {academicYearText})
                  </div>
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

              {/* Dòng 6: Tiêu đề 12 cột chuẩn */}
              <tr className="bg-slate-950 text-slate-200 font-extrabold text-[11px] uppercase">
                <td className="py-2.5 px-2 border-r border-slate-800 text-center text-[10px] text-slate-500">
                  6
                </td>
                <td className="py-2.5 px-2 border-r border-slate-800 text-center w-12">STT</td>
                <td className="py-2.5 px-2.5 border-r border-slate-800 w-32">MSHS</td>
                <td className="py-2.5 px-2.5 border-r border-slate-800 min-w-[180px]">HỌ TÊN</td>
                <td className="py-2.5 px-2 border-r border-slate-800 text-center w-20">LỚP</td>
                <td className="py-2.5 px-2.5 border-r border-slate-800 min-w-[130px]">MÔN</td>
                <td className="py-2.5 px-2 border-r border-slate-800 text-center w-28">
                  SỐ BUỔI HỌC
                </td>
                <td className="py-2.5 px-2 border-r border-slate-800 text-center w-24">
                  ĐÃ HỌC
                </td>
                <td className="py-2.5 px-2.5 border-r border-slate-800 text-right w-28">
                  HỌC PHÍ/BUỔI
                </td>
                <td className="py-2.5 px-2.5 border-r border-slate-800 text-right w-36 bg-sky-950/30 text-sky-300">
                  HP THEO SỐ BUỔI
                </td>
                <td className="py-2.5 px-2.5 border-r border-slate-800 text-right w-32 bg-emerald-950/30 text-emerald-300">
                  ĐÃ THU
                </td>
                <td className="py-2.5 px-2.5 border-r border-slate-800 text-right w-32 bg-rose-950/20 text-rose-300">
                  CÒN NỢ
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
                    Chưa có học sinh ghi danh trong bộ lọc này. Bạn có thể đổi bộ lọc hoặc bấm{' '}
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
                    row.remainingDebt === 0;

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
                        title="Số ngày có mặt (status = present, đã loại trùng ngày)"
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

                      {/* Cột K: CÒN NỢ */}
                      <td className="p-0 border-r border-slate-800 bg-rose-950/10">
                        <input
                          type="number"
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
              {/* Dòng TỔNG CỘNG */}
              <tr className="bg-slate-950/95 border-t-2 border-slate-700 font-extrabold">
                <td className="py-2.5 px-2 border-r border-slate-800 text-center text-[10px] text-slate-500">
                  {visibleRows.length + 7}
                </td>
                <td colSpan={7} className="py-2.5 px-3 border-r border-slate-800 text-right text-slate-400">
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
                  {formatVND(summaryTotals.totalRemainingDebt)}
                </td>
                <td className="py-2.5 px-2.5 text-[11px] text-slate-500">
                  =SUM(J7:J{Math.max(7, visibleRows.length + 6)})
                </td>
              </tr>

              {/* Dòng SỐ TIỀN BÊN A ĐƯỢC HƯỞNG */}
              <tr className="bg-slate-950/90 font-extrabold">
                <td className="py-2 px-2 border-r border-slate-800 text-center text-[10px] text-slate-500">
                  {visibleRows.length + 8}
                </td>
                <td colSpan={9} className="py-2 px-3 border-r border-slate-800 text-right text-amber-300">
                  SỐ TIỀN {partyALabel} ĐƯỢC HƯỞNG ({ratioAPercent}%):
                </td>
                <td className="py-2 px-2.5 border-r border-slate-800 text-right text-sm text-amber-300 bg-amber-950/20">
                  {formatVND(summaryTotals.partyAAmount)}
                </td>
                <td colSpan={2} className="py-2 px-2.5 text-[11px] text-slate-500">
                  =J{visibleRows.length + 7}*{ratioAPercent}%
                </td>
              </tr>

              {/* Dòng SỐ TIỀN BÊN B ĐƯỢC HƯỞNG */}
              <tr className="bg-slate-950/90 font-extrabold">
                <td className="py-2 px-2 border-r border-slate-800 text-center text-[10px] text-slate-500">
                  {visibleRows.length + 9}
                </td>
                <td colSpan={9} className="py-2 px-3 border-r border-slate-800 text-right text-cyan-300">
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
    </div>
  );
};
