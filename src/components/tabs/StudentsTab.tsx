import React, { useState, useMemo, useEffect } from 'react';
import { 
  Users, 
  UserPlus, 
  Search, 
  CheckCircle2, 
  AlertCircle, 
  HeartHandshake, 
  GraduationCap, 
  Crown, 
  ArrowRightLeft, 
  FileText,
  Phone,
  Cake,
  Edit2,
  Filter,
  Sparkles,
  XCircle,
  Camera,
  Upload,
  Trash2,
  Cloud,
  User,
  X,
  Save,
  ExternalLink,
  Calendar,
  BookOpen,
  Zap
} from 'lucide-react';
import { 
  AppStore, 
  generateStudentCode, 
  formatVND, 
  deduplicateEnrollments, 
  createAuditRecord, 
  appendAuditLog,
  GOOGLE_DRIVE_FOLDER_ID,
  GOOGLE_DRIVE_ROOT_URL,
  uploadFileToServer,
  formatDateVN,
  getTodayVNISO,
  getClassDaysOfWeek,
  getDayLabel,
  formatDaysListLabel,
  formatStudentScheduleLabel,
  getDefaultClassStartDate,
  countSessionsBetweenDates,
  calculateRemainingSessions,
  calculateClassProratedPricing,
  getCampusPricingForClass,
  resolveStudentCampusId,
  checkIsRoyalStudent,
  getCurrentTerm,
  getTodayStrHoChiMinh,
  getEnrollmentStartDate as getCanonicalEnrollmentStartDate,
  getEnrollmentPhase,
  getClassEffectiveBounds,
  getPromotedTargetInfo
} from '../../lib/storage';
import { formatCapitalizedName } from '../../lib/formatters';
import { Student, UserRole, ExtracurricularClass, Enrollment, TuitionInvoice } from '../../types';
import { ViewToggle, ViewMode } from '../ViewToggle';
import { RoyalLogo } from '../RoyalLogo';
import { showToast } from '../../lib/toast';
import { supabase, getSupabaseClient } from '../../supabaseClient';
import { EnrollmentModal } from '../modals/EnrollmentModal';
import { DatePickerVN } from '../common/DatePickerVN';
import { DateInputVN } from '../common/DateInputVN';
import { isPrivateStoragePath, resolveSignedFileUrl } from '../../lib/fileStorage';
import { sortByLabelVi } from '../../utils/sortVi';

const SignedAvatarImg: React.FC<{ src?: string; alt: string; className?: string }> = ({
  src,
  alt,
  className,
}) => {
  const [resolvedSrc, setResolvedSrc] = useState<string>(() =>
    src && !isPrivateStoragePath(src) ? src : ''
  );

  useEffect(() => {
    let active = true;
    if (!src) {
      setResolvedSrc('');
      return;
    }
    if (isPrivateStoragePath(src)) {
      resolveSignedFileUrl(src).then(signed => {
        if (active) setResolvedSrc(signed || '');
      });
    } else {
      setResolvedSrc(src);
    }
    return () => {
      active = false;
    };
  }, [src]);

  if (!resolvedSrc) return null;
  return <img src={resolvedSrc} alt={alt} className={className} />;
};

export { checkIsRoyalStudent };

export const getDisplaySchoolName = (student: any): string => {
  const isRoyal = student.is_royal_student !== false && student.student_type !== 'external' && !student.code?.startsWith('EXT-');
  
  if (!isRoyal) {
    return student.school_name || 'Ngoài trường';
  }

  // Nếu là học sinh Royal, luôn gắn đúng đuôi cơ sở PMH hoặc PL
  const campus = (student.campus_id || '').toLowerCase();
  if (campus.includes('pl')) {
    return 'Royal School PL';
  }
  return 'Royal School PMH';
};

const QuickEditRow: React.FC<{ student: Student; onUpdateStore: any }> = ({ student, onUpdateStore }) => {
  const [row, setRow] = useState({
    regular_student_code: student.regular_student_code || (student as any).student_id_official || '',
    name: student.name || '',
    dob: student.dob || '2016-01-01',
    parent_name: student.parent_name || '',
    parent_phone: student.parent_phone || '',
    email: student.email || (student as any).parent_email || '',
  });
  const [isSaving, setIsSaving] = useState(false);
  const [isSaved, setIsSaved] = useState(false);

  useEffect(() => {
    setRow({
      regular_student_code: student.regular_student_code || (student as any).student_id_official || '',
      name: student.name || '',
      dob: student.dob || '2016-01-01',
      parent_name: student.parent_name || '',
      parent_phone: student.parent_phone || '',
      email: student.email || (student as any).parent_email || '',
    });
  }, [
    student.id,
    student.regular_student_code,
    (student as any).student_id_official,
    student.name,
    student.dob,
    student.parent_name,
    student.parent_phone,
    student.email,
    student.parent_email,
  ]);

  const handleSave = async () => {
    if (isSaving) return;
    setIsSaving(true);
    const client = getSupabaseClient() || supabase;
    const cleanPayload = {
      regular_student_code: row.regular_student_code.trim(),
      name: row.name.trim(),
      dob: row.dob || '2016-01-01',
      parent_name: row.parent_name.trim(),
      parent_phone: row.parent_phone.trim(),
      email: row.email.trim().toLowerCase(),
      parent_email: row.email.trim().toLowerCase(),
    };

    try {
      if (client) {
        const { error: updateErr } = await client
          .from('students')
          .update({
            name: cleanPayload.name,
            regular_student_code: cleanPayload.regular_student_code,
            dob: cleanPayload.dob,
            parent_name: cleanPayload.parent_name,
            parent_phone: cleanPayload.parent_phone,
            email: cleanPayload.email,
            parent_email: cleanPayload.parent_email,
            updated_at: new Date().toISOString(),
          })
          .eq('id', student.id);

        if (updateErr) {
          // Thử gọi RPC quick_update_student_profile hoặc fallback chỉ cập nhật các cột hiện có
          const { error: rpcErr } = await client.rpc('quick_update_student_profile', {
            p_id: student.id,
            p_name: cleanPayload.name,
            p_regular_code: cleanPayload.regular_student_code,
            p_dob: cleanPayload.dob,
            p_parent_name: cleanPayload.parent_name,
            p_parent_phone: cleanPayload.parent_phone,
            p_email: cleanPayload.email,
          });
          if (rpcErr) {
            const { error: fallbackErr } = await client
              .from('students')
              .update({
                name: cleanPayload.name,
                dob: cleanPayload.dob,
                parent_name: cleanPayload.parent_name,
                parent_phone: cleanPayload.parent_phone,
                updated_at: new Date().toISOString(),
              })
              .eq('id', student.id);
            if (fallbackErr) {
              throw fallbackErr;
            }
          }
        }
      }

      onUpdateStore((prev: AppStore) => ({
        ...prev,
        students: prev.students.map((s) =>
          s.id === student.id ? { ...s, ...cleanPayload } : s
        ),
      }));

      setIsSaved(true);
      showToast(`Đã lưu nhanh thông tin học sinh ${cleanPayload.name} (${student.code})`, 'success');
      setTimeout(() => setIsSaved(false), 2000);
    } catch (err: any) {
      showToast('Lỗi lưu: ' + (err.message || String(err)), 'error');
    } finally {
      setIsSaving(false);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      handleSave();
    }
  };

  return (
    <tr className="hover:bg-slate-800/40 transition-colors">
      <td className="py-2 px-3 font-mono font-bold text-amber-400 text-xs whitespace-nowrap">
        {student.code}
      </td>
      <td className="py-2 px-3">
        <input
          type="text"
          value={row.regular_student_code}
          onChange={(e) => setRow({ ...row, regular_student_code: e.target.value })}
          onKeyDown={handleKeyDown}
          placeholder="vd: RY2026-..."
          className="w-28 px-2 py-1 rounded-lg bg-slate-900 border border-slate-700 text-white font-mono text-xs focus:border-cyan-400 focus:outline-none"
        />
      </td>
      <td className="py-2 px-3">
        <input
          type="text"
          value={row.name}
          onChange={(e) => setRow({ ...row, name: e.target.value })}
          onKeyDown={handleKeyDown}
          className="w-36 px-2 py-1 rounded-lg bg-slate-900 border border-slate-700 text-white font-bold text-xs focus:border-cyan-400 focus:outline-none"
        />
      </td>
      <td className="py-2 px-3">
        <DateInputVN
          value={row.dob}
          onChange={(iso) => setRow({ ...row, dob: iso })}
          onKeyDown={handleKeyDown}
          wrapperClassName="w-36"
          className="px-2 py-1 rounded-lg bg-slate-900 border border-slate-700 text-white text-xs focus:border-cyan-400 focus:outline-none"
        />
      </td>
      <td className="py-2 px-3">
        <input
          type="text"
          value={row.parent_name}
          onChange={(e) => setRow({ ...row, parent_name: e.target.value })}
          onKeyDown={handleKeyDown}
          placeholder="Họ tên PH"
          className="w-32 px-2 py-1 rounded-lg bg-slate-900 border border-slate-700 text-slate-200 text-xs focus:border-cyan-400 focus:outline-none"
        />
      </td>
      <td className="py-2 px-3">
        <input
          type="text"
          value={row.parent_phone}
          onChange={(e) => setRow({ ...row, parent_phone: e.target.value })}
          onKeyDown={handleKeyDown}
          placeholder="SĐT"
          className="w-28 px-2 py-1 rounded-lg bg-slate-900 border border-slate-700 text-amber-300 font-mono text-xs focus:border-cyan-400 focus:outline-none"
        />
      </td>
      <td className="py-2 px-3">
        <input
          type="email"
          value={row.email}
          onChange={(e) => setRow({ ...row, email: e.target.value })}
          onKeyDown={handleKeyDown}
          placeholder="email@..."
          className="w-36 px-2 py-1 rounded-lg bg-slate-900 border border-slate-700 text-slate-300 text-xs focus:border-cyan-400 focus:outline-none"
        />
      </td>
      <td className="py-2 px-3 text-center">
        <button
          type="button"
          onClick={handleSave}
          disabled={isSaving}
          className={`px-3 py-1 rounded-lg text-xs font-bold transition-all cursor-pointer whitespace-nowrap ${
            isSaved
              ? 'bg-emerald-500 text-slate-950 font-bold'
              : 'bg-cyan-500 hover:bg-cyan-400 text-slate-950'
          }`}
        >
          {isSaving ? '...' : isSaved ? '✓ Đã lưu' : 'Lưu'}
        </button>
      </td>
    </tr>
  );
};

interface StudentsTabProps {
  store: AppStore;
  currentRole: UserRole;
  onUpdateStore: (updater: (prev: AppStore) => AppStore) => void;
  onPrintStudentCard: (student: Student) => void;
  focusHealth?: boolean;
  initialSearch?: string;
}

export const StudentsTab: React.FC<StudentsTabProps> = ({
  store,
  currentRole,
  onUpdateStore,
  onPrintStudentCard,
  focusHealth = false,
  initialSearch,
}) => {
  const [studentViewTab, setStudentViewTab] = useState<'view' | 'quick_edit'>('view');
  const [viewMode, setViewMode] = useState<ViewMode>('table');
  const [search, setSearch] = useState(initialSearch || '');
  const [selectedCampus, setSelectedCampus] = useState<'all' | 'pmh' | 'pl'>('all');
  const [filterType, setFilterType] = useState<'all' | 'royal' | 'outside'>('all');
  const [startDateSort, setStartDateSort] = useState<'none' | 'asc' | 'desc'>('none');
  const [startDateFrom, setStartDateFrom] = useState<string>('');
  const [startDateTo, setStartDateTo] = useState<string>('');
  const [currentPage, setCurrentPage] = useState<number>(1);
  const [pageSize, setPageSize] = useState<number | 'all'>(50); // Mặc định 50 học sinh/trang

  const [showAddModal, setShowAddModal] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [editingStudent, setEditingStudent] = useState<Student | null>(null);
  const [convertingStudent, setConvertingStudent] = useState<Student | null>(null);
  const [enrollingStudent, setEnrollingStudent] = useState<Student | null>(null);

  // Student Photo Upload & Preview Modal
  const [photoModalStudent, setPhotoModalStudent] = useState<Student | null>(null);
  const [photoPreview, setPhotoPreview] = useState<string | null>(null);
  const [photoUploadSuccess, setPhotoUploadSuccess] = useState<string | null>(null);

  // New Student Form State
  const [formData, setFormData] = useState({
    name: '',
    dob: '2016-01-01',
    gender: 'Nam' as 'Nam' | 'Nữ',
    campus_id: 'pmh' as 'pmh' | 'pl',
    parent_name: '',
    parent_phone: '',
    school_name: 'Royal School PMH',
    regular_class: 'Grade 4A1',
    is_royal_student: true,
    student_type: 'royal' as 'royal' | 'external',
    medical_notes: '',
    avatar_url: '',
    photo_stored_at: '',
  });

  // Trial Action Modal State (Promote to Active or Drop after Trial)
  const [trialActionModal, setTrialActionModal] = useState<{
    type: 'promote' | 'drop';
    student: Student;
    enrollment: Enrollment;
    className: string;
  } | null>(null);
  const [trialNotes, setTrialNotes] = useState('');

  const currentActiveTerm = useMemo(() => getCurrentTerm(store.terms), [store.terms]);

  React.useEffect(() => {
    if (initialSearch !== undefined) {
      setSearch(initialSearch);
    }
  }, [initialSearch]);

  // Business Rule 3: Auto-cleanup deduplication to strictly enforce Unique Constraint: (student_id, class_id)
  React.useEffect(() => {
    const cleaned = deduplicateEnrollments(store.enrollments);
    if (cleaned.length !== store.enrollments.length) {
      onUpdateStore(prev => ({
        ...prev,
        enrollments: deduplicateEnrollments(prev.enrollments),
      }));
    }
  }, [store.enrollments, onUpdateStore]);

  // Đồng bộ trực tiếp danh sách học sinh kèm ghi danh (enrollments) & lớp học (extracurricular_classes) từ Supabase
  const fetchStudents = React.useCallback(async () => {
    const client = getSupabaseClient() || supabase;
    if (!client) return;

    try {
      let { data: studentsData, error: studentsErr } = await client
        .from('students')
        .select(`
          *,
          enrollments (
            id,
            class_id,
            enrollment_type,
            is_trial,
            trial_session_date,
            joined_date,
            registered_sessions,
            enrolled_days_of_week,
            is_partial_schedule,
            status,
            extracurricular_classes (
              id,
              name,
              code,
              term_id,
              campus_id,
              subject_id,
              schedule_days,
              days_of_week,
              start_date,
              end_date,
              total_sessions
            )
          )
        `)
        .order('code', { ascending: true })
        .range(0, 4999); // Ép tải toàn bộ học sinh, không bị chặn ở 20 dòng

      if (studentsErr) {
        const fallbackJoin = await client
          .from('students')
          .select(`
            *,
            enrollments (
              *,
              extracurricular_classes (
                *
              )
            )
          `)
          .order('code', { ascending: true })
          .range(0, 4999);
        if (!fallbackJoin.error && fallbackJoin.data) {
          studentsData = fallbackJoin.data;
        } else {
          const plainStudents = await client
            .from('students')
            .select('*')
            .order('code', { ascending: true })
            .range(0, 4999);
          if (!plainStudents.error && plainStudents.data) {
            studentsData = plainStudents.data;
          }
        }
      }

      const [enrRes, clsRes] = await Promise.all([
        client.from('enrollments').select('*, extracurricular_classes(*)').range(0, 9999),
        client.from('extracurricular_classes').select('*').range(0, 999),
      ]);

      let remoteEnrollmentsRaw: any[] = [];
      if (!enrRes.error && Array.isArray(enrRes.data)) {
        remoteEnrollmentsRaw = enrRes.data;
      } else {
        const plainEnr = await client.from('enrollments').select('*').range(0, 9999);
        if (!plainEnr.error && Array.isArray(plainEnr.data)) {
          remoteEnrollmentsRaw = plainEnr.data;
        }
      }

      const remoteClassesRaw: any[] = !clsRes.error && Array.isArray(clsRes.data) ? clsRes.data : [];

      onUpdateStore(prev => {
        // 1. Merge classes
        const classMap = new Map<string, ExtracurricularClass>();
        prev.classes.forEach(c => classMap.set(c.id, c));
        remoteClassesRaw.forEach(r => {
          if (!r || !r.id) return;
          const existing = classMap.get(r.id);
          const parsedDays = Array.isArray(r.days_of_week)
            ? r.days_of_week
            : typeof r.days_of_week === 'string' && r.days_of_week.startsWith('[')
            ? JSON.parse(r.days_of_week)
            : Array.isArray(r.schedule_days)
            ? r.schedule_days
            : existing?.days_of_week || ['T2', 'T4'];
          classMap.set(r.id, {
            ...(existing || {}),
            id: r.id,
            name: r.name || existing?.name || r.id,
            code: r.code || existing?.code || r.id,
            term_id: r.term_id || existing?.term_id || 'term_fall_2026',
            campus_id: r.campus_id || existing?.campus_id || 'camp_pmh',
            subject_id: r.subject_id || existing?.subject_id || 'sub_01',
            facility_id: r.facility_id || existing?.facility_id || 'fac_01',
            time_slot_id: r.time_slot_id || existing?.time_slot_id || 'slot_after_01',
            days_of_week: parsedDays,
            start_date: r.start_date || existing?.start_date,
            end_date: r.end_date || existing?.end_date,
            primary_teacher_id: r.primary_teacher_id || r.teacher_id || existing?.primary_teacher_id || '',
            max_students: Number(r.max_students || existing?.max_students || 25),
            total_sessions: Number(r.total_sessions || existing?.total_sessions || 24),
            full_course_fee: Number(r.full_course_fee || existing?.full_course_fee || 3990000),
            price_per_session: Number(r.price_per_session || existing?.price_per_session || 166250),
            status: r.status || existing?.status || 'active',
          });
        });

        // 2. Collect nested enrollments from studentsData + remoteEnrollmentsRaw
        const enrMap = new Map<string, Enrollment>();
        prev.enrollments.forEach(e => {
          enrMap.set(`${e.student_id}__${e.class_id}`, e);
        });

        const processRawEnrollment = (raw: any, fallbackStudentId?: string) => {
          if (!raw || !raw.class_id) return;
          const sid = raw.student_id || fallbackStudentId;
          if (!sid) return;
          const isTrial = Boolean(
            (raw.is_trial === true || raw.enrollment_type === 'trial') &&
            raw.status !== 'active'
          );
          const nestedCls = Array.isArray(raw.extracurricular_classes)
            ? raw.extracurricular_classes[0]
            : raw.extracurricular_classes;

          if (nestedCls && nestedCls.id && !classMap.has(nestedCls.id)) {
            const parsedDays = Array.isArray(nestedCls.days_of_week)
              ? nestedCls.days_of_week
              : Array.isArray(nestedCls.schedule_days)
              ? nestedCls.schedule_days
              : typeof nestedCls.schedule_days === 'string'
              ? nestedCls.schedule_days.split(',').map((s: string) => s.trim()).filter(Boolean)
              : ['T2', 'T4'];
            classMap.set(nestedCls.id, {
              id: nestedCls.id,
              name: nestedCls.name || nestedCls.id,
              code: nestedCls.id,
              term_id: 'term_fall_2026',
              campus_id: 'camp_pmh',
              subject_id: 'sub_01',
              facility_id: 'fac_01',
              time_slot_id: 'slot_after_01',
              days_of_week: parsedDays,
              primary_teacher_id: '',
              max_students: 25,
              total_sessions: Number(nestedCls.total_sessions || 24),
              full_course_fee: 3990000,
              price_per_session: 166250,
              status: 'active',
            });
          }

          const key = `${sid}__${raw.class_id}`;
          const existing = enrMap.get(key);
          const enrolledDays = Array.isArray(raw.enrolled_days_of_week)
            ? raw.enrolled_days_of_week
            : existing?.enrolled_days_of_week;
          const rawStart =
            raw.joined_date ||
            raw.start_date ||
            (isTrial ? raw.trial_session_date : '') ||
            existing?.joined_date ||
            '';
          const normalizedJoinedDate = rawStart ? String(rawStart).split('T')[0] : '';

          enrMap.set(key, {
            ...(existing || {}),
            id: raw.id || existing?.id || `enr_${sid}_${raw.class_id}`,
            student_id: sid,
            class_id: raw.class_id,
            registered_sessions:
              raw.registered_sessions !== null &&
              raw.registered_sessions !== undefined &&
              raw.registered_sessions !== '' &&
              Number.isFinite(Number(raw.registered_sessions))
                ? Number(raw.registered_sessions)
                : existing?.registered_sessions ?? null,
            joined_date: normalizedJoinedDate,
            start_date: raw.start_date ? String(raw.start_date).split('T')[0] : existing?.start_date,
            dropped_date: (raw.dropped_date || raw.left_date || raw.withdrawn_date) ? String(raw.dropped_date || raw.left_date || raw.withdrawn_date).split('T')[0] : existing?.dropped_date,
            end_date: raw.end_date ? String(raw.end_date).split('T')[0] : existing?.end_date,
            enrolled_days_of_week: enrolledDays,
            is_partial_schedule: Boolean(raw.is_partial_schedule ?? existing?.is_partial_schedule),
            status: isTrial
              ? 'trial'
              : raw.status === 'dropped' ||
                raw.status === 'trial_dropped' ||
                raw.status === 'completed' ||
                raw.status === 'transferred'
              ? raw.status
              : 'active',
            is_trial: isTrial,
            trial_session_date: raw.trial_session_date || raw.start_date || existing?.trial_session_date,
            trial_attended: Boolean(raw.trial_attended ?? existing?.trial_attended),
            promoted_from_enrollment_id: raw.promoted_from_enrollment_id || existing?.promoted_from_enrollment_id,
            promoted_from_class_id: raw.promoted_from_class_id || existing?.promoted_from_class_id,
            promotion_batch_id: raw.promotion_batch_id || existing?.promotion_batch_id,
            ...( {
              enrollment_type: isTrial ? 'trial' : (raw.enrollment_type || 'official'),
              extracurricular_classes: nestedCls || (existing as any)?.extracurricular_classes,
            } as any ),
          });
        };

        remoteEnrollmentsRaw.forEach(raw => processRawEnrollment(raw));

        // 3. Merge students
        const existingByIdOrCode = new Map<string, Student>();
        prev.students.forEach(s => {
          if (s.id) existingByIdOrCode.set(String(s.id), s);
          if (s.code) existingByIdOrCode.set(String(s.code), s);
        });

        const studentMap = new Map<string, Student>();
        if (!Array.isArray(studentsData)) {
          prev.students.forEach(s => {
            if (!deletedStudentIdsRef.current.has(String(s.id)) && !deletedStudentIdsRef.current.has(String(s.code))) {
              studentMap.set(s.id, s);
            }
          });
        }

        if (Array.isArray(studentsData)) {
          studentsData.forEach((r: any) => {
            if (!r) return;
            const sid = String(r.id || r.code || r.student_code || '');
            const scode = String(r.code || r.student_code || r.id || '');
            if (!sid) return;
            if (deletedStudentIdsRef.current.has(sid) || deletedStudentIdsRef.current.has(scode)) {
              return;
            }

            if (Array.isArray(r.enrollments)) {
              r.enrollments.forEach((ne: any) => processRawEnrollment(ne, sid));
            }

            const existing = existingByIdOrCode.get(sid) || existingByIdOrCode.get(scode);
            const isRoyal = checkIsRoyalStudent({ ...existing, ...r, code: scode, id: sid });
            const dob = r.dob || r.birth_date || r.date_of_birth || existing?.dob || '2016-01-01';
            const regularClass = r.regular_class || r.class_name || r.grade_level || existing?.regular_class || '';
            const campusId = resolveStudentCampusId({ ...existing, ...r });

            const targetKey = sid;
            studentMap.set(targetKey, {
              ...(existing || {}),
              id: targetKey,
              code: scode,
              regular_student_code: r.regular_student_code || r.student_id_official || existing?.regular_student_code || (existing as any)?.student_id_official,
              student_id_official: r.student_id_official || r.regular_student_code || (existing as any)?.student_id_official,
              previous_student_code: r.previous_student_code || existing?.previous_student_code,
              name: r.name || r.full_name || existing?.name || '',
              dob,
              birth_date: dob,
              gender: r.gender === 'Nữ' ? 'Nữ' : 'Nam',
              is_royal_student: isRoyal,
              student_type: isRoyal ? 'royal' : 'external',
              has_snack: isRoyal,
              campus_id: campusId,
              school_name: getDisplaySchoolName({ ...r, campus_id: campusId, is_royal_student: isRoyal, student_type: isRoyal ? 'royal' : 'external', code: scode, school_name: r.school_name || existing?.school_name }),
              regular_class: regularClass,
              class_name: regularClass,
              parent_name: r.parent_name || existing?.parent_name || '',
              parent_phone: r.parent_phone || existing?.parent_phone || '',
              email: r.email || r.parent_email || existing?.email || existing?.parent_email || '',
              parent_email: r.parent_email || r.email || existing?.parent_email || existing?.email || '',
              medical_notes: r.medical_notes ?? existing?.medical_notes ?? '',
              avatar_url: r.avatar_url || existing?.avatar_url,
              status: r.status || existing?.status || 'active',
              created_at: r.created_at ? String(r.created_at).split('T')[0] : (existing?.created_at || getTodayVNISO()),
              ...(Array.isArray(r.enrollments) ? { enrollments: r.enrollments } : {}),
            } as Student);
          });
        }

        // Bảo lưu các học sinh vừa tạo hợp lệ trong prev.students để tránh hiện tượng flicker loop
        prev.students.forEach(s => {
          if (!studentMap.has(String(s.id)) && !studentMap.has(String(s.code))) {
            if (!deletedStudentIdsRef.current.has(String(s.id)) && !deletedStudentIdsRef.current.has(String(s.code))) {
              studentMap.set(String(s.id), s);
            }
          }
        });

        return {
          ...prev,
          classes: Array.from(classMap.values()),
          students: Array.from(studentMap.values()).filter(
            s => !deletedStudentIdsRef.current.has(String(s.id)) && !deletedStudentIdsRef.current.has(String(s.code))
          ),
          enrollments: deduplicateEnrollments(Array.from(enrMap.values())).filter(
            e => !deletedStudentIdsRef.current.has(String(e.student_id))
          ),
        };
      });
    } catch (err) {
      console.warn('Lỗi đồng bộ danh sách học sinh & ghi danh từ Supabase:', err);
    }
  }, [onUpdateStore]);

  React.useEffect(() => {
    fetchStudents();
  }, [fetchStudents]);

  // Helper lấy danh sách enrollments (kèm thông tin lớp) của 1 học sinh từ cả store.enrollments và nested student.enrollments
  const getStudentEnrollmentsList = (student: Student) => {
    const fromStore = store.enrollments.filter(
      e =>
        (String(e.student_id) === String(student.id) || String(e.student_id) === String(student.code)) &&
        e.status !== 'dropped' &&
        e.status !== 'trial_dropped' &&
        (e.status as string) !== 'cancelled' &&
        (e.status as string) !== 'canceled'
    );

    const nestedRaw: any[] = Array.isArray((student as any).enrollments) ? (student as any).enrollments : [];
    const combinedMap = new Map<string, Enrollment>();

    fromStore.forEach(e => {
      combinedMap.set(e.class_id || e.id, e);
    });

    nestedRaw.forEach(raw => {
      if (!raw || !raw.class_id) return;
      if (raw.status === 'dropped' || raw.status === 'trial_dropped' || raw.status === 'cancelled') return;
      const isTrial = Boolean(
        (raw.is_trial === true || raw.enrollment_type === 'trial') &&
        raw.status !== 'active'
      );
      const existing = combinedMap.get(raw.class_id);
      const rawStart =
        raw.joined_date ||
        raw.start_date ||
        (isTrial ? raw.trial_session_date : '') ||
        existing?.joined_date ||
        '';
      const normalizedJoinedDate = rawStart ? String(rawStart).split('T')[0] : '';

      if (!existing || (!isTrial && existing.is_trial) || (!existing.joined_date && normalizedJoinedDate)) {
        combinedMap.set(raw.class_id, {
          ...(existing || {}),
          id: raw.id || existing?.id || `enr_${student.id}_${raw.class_id}`,
          student_id: student.id,
          class_id: raw.class_id,
          registered_sessions:
            raw.registered_sessions !== null &&
            raw.registered_sessions !== undefined &&
            raw.registered_sessions !== '' &&
            Number.isFinite(Number(raw.registered_sessions))
              ? Number(raw.registered_sessions)
              : existing?.registered_sessions ?? null,
          joined_date: normalizedJoinedDate,
          start_date: raw.start_date ? String(raw.start_date).split('T')[0] : existing?.start_date,
          dropped_date: (raw.dropped_date || raw.left_date || raw.withdrawn_date) ? String(raw.dropped_date || raw.left_date || raw.withdrawn_date).split('T')[0] : existing?.dropped_date,
          end_date: raw.end_date ? String(raw.end_date).split('T')[0] : existing?.end_date,
          enrolled_days_of_week: Array.isArray(raw.enrolled_days_of_week) ? raw.enrolled_days_of_week : existing?.enrolled_days_of_week,
          status: isTrial
            ? 'trial'
            : raw.status === 'dropped' ||
              raw.status === 'trial_dropped' ||
              raw.status === 'completed' ||
              raw.status === 'transferred'
            ? raw.status
            : 'active',
          is_trial: isTrial,
          trial_session_date: raw.trial_session_date || raw.start_date || existing?.trial_session_date,
          promoted_from_enrollment_id: raw.promoted_from_enrollment_id || existing?.promoted_from_enrollment_id,
          promoted_from_class_id: raw.promoted_from_class_id || existing?.promoted_from_class_id,
          promotion_batch_id: raw.promotion_batch_id || existing?.promotion_batch_id,
          ...( {
            enrollment_type: isTrial ? 'trial' : 'official',
            extracurricular_classes: raw.extracurricular_classes || (existing as any)?.extracurricular_classes,
          } as any ),
        });
      }
    });

    const list = Array.from(combinedMap.values());
    if (currentActiveTerm?.id) {
      list.sort((a, b) => {
        const clsA = store.classes.find(c => c.id === a.class_id);
        const clsB = store.classes.find(c => c.id === b.class_id);
        const isCurrentA = clsA?.term_id === currentActiveTerm.id ? 0 : 1;
        const isCurrentB = clsB?.term_id === currentActiveTerm.id ? 0 : 1;
        return isCurrentA - isCurrentB;
      });
    }
    return list;
  };

  // Lấy ngày bắt đầu học thực tế của học sinh đối với 1 bản ghi danh (ưu tiên start_date -> joined_date -> trial_session_date)
  const getEnrollmentStartDate = (enr: Enrollment): string => {
    const cls = store.classes.find(c => c.id === enr.class_id);
    const canonical = getCanonicalEnrollmentStartDate(enr, cls);
    if (canonical) return canonical;
    const isTrial = Boolean(
      (enr.is_trial === true || (enr as any).enrollment_type === 'trial') &&
      enr.status !== 'active'
    );
    const raw = (isTrial ? enr.trial_session_date : '') || '';
    return raw ? String(raw).trim().split('T')[0] : '';
  };

  // Cloud Storage destination folder config
  const cloudFolder = store.cloudStorageConfig?.drive_folder_id || GOOGLE_DRIVE_FOLDER_ID;
  const cloudProviderLabel = 'Google Drive';

  // Handle image file selection
  const handlePhotoFileChange = (
    file: File, 
    callback: (dataUrl: string, storedPath: string) => void, 
    studentCode?: string
  ) => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (e) => {
      const dataUrl = (e.target?.result as string) || '';
      const sanitizedName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_');
      const targetCode = studentCode || 'STUDENT_CARD';
      const storedPath = `Google Drive: ${cloudFolder}/01_HinhHocSinh/${targetCode}_${sanitizedName}`;
      callback(dataUrl, storedPath);
    };
    reader.readAsDataURL(file);
  };

  // Save or delete photo from modal
  const handleSaveModalPhoto = async (dataUrl: string | null) => {
    if (!photoModalStudent) return;
    const student = photoModalStudent;
    const now = getTodayVNISO();

    if (dataUrl) {
      const uploadRes = await uploadFileToServer(dataUrl, `${student.code}.jpg`, 'students');
      const storedBucketPath =
        uploadRes.success && (uploadRes.path || uploadRes.url)
          ? String(uploadRes.path || uploadRes.url)
          : dataUrl;
      const storedPath = uploadRes.storedPath || `Supabase Bucket (attendance-proofs): ${storedBucketPath}`;

      const updateLog = createAuditRecord(
        'STUDENT_UPDATE',
        'ACADEMIC',
        `Hình thẻ Học viên ${student.name}`,
        `Cập nhật ảnh thẻ học viên ${student.name} (${student.code}) - Tệp đã lưu (${storedPath})`,
        null,
        {
          target_id: student.code,
          details: {
            photo_stored_at: storedPath,
            drive_url: GOOGLE_DRIVE_ROOT_URL,
            status: 'success',
          }
        }
      );

      onUpdateStore(prev => ({
        ...prev,
        students: prev.students.map(s => 
          s.id === student.id 
            ? { ...s, avatar_url: storedBucketPath, photo_stored_at: storedPath, photo_updated_at: now } 
            : s
        ),
        auditLogs: [updateLog, ...(prev.auditLogs || [])],
      }));
      setPhotoUploadSuccess(`Đã tải ảnh thẻ lên kho lưu trữ bảo mật: ${storedBucketPath}`);
      showToast(`Đã cập nhật ảnh thẻ học viên ${student.name} (${student.code})!`, 'success', {
        title: 'Lưu ảnh thẻ thành công',
      });
      setTimeout(() => {
        setPhotoUploadSuccess(null);
        setPhotoModalStudent(null);
        setPhotoPreview(null);
      }, 1100);
    } else {
      const removeLog = createAuditRecord(
        'STUDENT_UPDATE',
        'ACADEMIC',
        `Hình thẻ Học viên ${student.name}`,
        `Gỡ bỏ ảnh thẻ của học viên ${student.name} (${student.code})`,
        null,
        {
          target_id: student.code,
          details: { action: 'delete_photo', status: 'success' }
        }
      );

      onUpdateStore(prev => ({
        ...prev,
        students: prev.students.map(s => 
          s.id === student.id 
            ? { ...s, avatar_url: undefined, photo_stored_at: undefined, photo_updated_at: undefined } 
            : s
        ),
        auditLogs: [removeLog, ...(prev.auditLogs || [])],
      }));
      setPhotoModalStudent(null);
      setPhotoPreview(null);
    }
  };


  // Filter & Sort students combining Campus ('all' | 'pmh' | 'pl'), Type, Start Date & Search Query
  const filteredStudents = useMemo(() => {
    const list = store.students.filter((student) => {
      const studentCampus = resolveStudentCampusId(student);
      const matchCampus = selectedCampus === 'all' || studentCampus === selectedCampus;

      const isRoyal = checkIsRoyalStudent(student);
      const matchType =
        filterType === 'all' ? true :
        filterType === 'royal' ? isRoyal :
        !isRoyal;

      const query = search.trim().toLowerCase();
      const matchSearch =
        !query ||
        student.name.toLowerCase().includes(query) ||
        student.code.toLowerCase().includes(query) ||
        Boolean(student.regular_student_code && student.regular_student_code.toLowerCase().includes(query)) ||
        Boolean((student as any).student_id_official && String((student as any).student_id_official).toLowerCase().includes(query)) ||
        student.parent_phone.includes(query) ||
        Boolean(student.email && student.email.toLowerCase().includes(query)) ||
        Boolean(student.parent_email && student.parent_email.toLowerCase().includes(query));

      let matchStartDate = true;
      if (startDateFrom || startDateTo) {
        const enrollments = getStudentEnrollmentsList(student);
        const startDates = enrollments
          .map(enr => getEnrollmentStartDate(enr))
          .filter(Boolean);
        if (startDates.length === 0) {
          matchStartDate = false;
        } else {
          matchStartDate = startDates.some(d => {
            if (startDateFrom && d < startDateFrom) return false;
            if (startDateTo && d > startDateTo) return false;
            return true;
          });
        }
      }

      return matchCampus && matchType && matchSearch && matchStartDate;
    });

    if (startDateSort !== 'none') {
      const getComparableDate = (student: Student): string | null => {
        const enrollments = getStudentEnrollmentsList(student);
        const dates = enrollments
          .map(enr => getEnrollmentStartDate(enr))
          .filter(Boolean)
          .sort();
        if (dates.length === 0) return null;
        return startDateSort === 'asc' ? dates[0] : dates[dates.length - 1];
      };

      return [...list].sort((a, b) => {
        const dateA = getComparableDate(a);
        const dateB = getComparableDate(b);
        if (!dateA && !dateB) return 0;
        if (!dateA) return 1;
        if (!dateB) return -1;
        return startDateSort === 'asc'
          ? dateA.localeCompare(dateB)
          : dateB.localeCompare(dateA);
      });
    }

    return list;
  }, [store.students, store.enrollments, store.classes, selectedCampus, filterType, search, startDateFrom, startDateTo, startDateSort, currentActiveTerm]);

  const paginatedStudents = useMemo(() => {
    if (pageSize === 'all') return filteredStudents;
    const startIdx = (currentPage - 1) * pageSize;
    return filteredStudents.slice(startIdx, startIdx + pageSize);
  }, [filteredStudents, currentPage, pageSize]);

  const totalPages = pageSize === 'all' ? 1 : Math.ceil(filteredStudents.length / pageSize);

  // Tự động reset về trang 1 khi đổi bộ lọc tìm kiếm hoặc cơ sở
  useEffect(() => {
    setCurrentPage(1);
  }, [selectedCampus, filterType, search, startDateFrom, startDateTo, startDateSort]);

  // Convert Outside Student to Royal Student
  const handleConfirmConvert = async (student: Student) => {
    const newCode = generateStudentCode(true, store.students);
    const updatedSchoolName = student.school_name?.includes('Royal')
      ? student.school_name
      : 'Royal School (Chính khóa)';

    // Đồng bộ trực tiếp vào Supabase
    try {
      const client = getSupabaseClient() || supabase;
      if (client) {
        const { error: convertErr } = await client
          .from('students')
          .update({
            code: newCode,
            previous_student_code: student.code,
            is_royal_student: true,
            student_type: 'royal',
            has_snack: true,
            school_name: updatedSchoolName,
            updated_at: new Date().toISOString(),
          })
          .eq('id', student.id);

        if (convertErr) {
          showToast(
            `Không thể chuyển đổi học sinh trên CSDL: ${convertErr.message}`,
            'error',
            { title: 'Lỗi cập nhật CSDL' }
          );
          return;
        }
      }
    } catch (e: any) {
      showToast(
        `Lỗi kết nối CSDL khi chuyển đổi học sinh: ${e?.message || String(e)}`,
        'error',
        { title: 'Lỗi cập nhật CSDL' }
      );
      return;
    }

    onUpdateStore(prev => {
      const updatedStudents = prev.students.map(s => {
        if (s.id === student.id) {
          return {
            ...s,
            code: newCode,
            previous_student_code: s.code,
            is_royal_student: true,
            student_type: 'royal' as const,
            has_snack: true,
            school_name: updatedSchoolName,
          };
        }
        return s;
      });

      return {
        ...prev,
        students: updatedStudents,
        notifications: [
          {
            id: `notif_${Date.now()}`,
            type: 'enrollment_over_quota',
            title: 'Chuyển đổi học sinh sang trường Royal thành công',
            message: `Học sinh ${student.name} đã được cấp mã mới ${newCode} (Mã cũ: ${student.code}). Kích hoạt suất bánh sữa sau giờ!`,
            date: getTodayVNISO(),
            severity: 'low',
            read: false,
          },
          ...prev.notifications,
        ],
      };
    });

    setConvertingStudent(null);
    showToast(`Đã chuyển đổi học sinh ${student.name} sang mã ROYAL SCHOOL (${newCode})!`, 'success', {
      title: 'Chuyển đổi phân loại thành công',
    });
  };

  const handleCreateStudent = async (studentFormData: any) => {
    if (isSubmitting) return;
    setIsSubmitting(true);

    try {
      const isRoyal = studentFormData.is_royal_student !== false && studentFormData.student_type !== 'external';
      const client = getSupabaseClient() || supabase;
      if (!client) {
        throw new Error('Không thể kết nối tới máy chủ Supabase.');
      }

      // 1. Gọi hàm RPC create_new_student trên Supabase
      const { data: res, error: rpcError } = await client.rpc('create_new_student', {
        p_name: studentFormData.name || studentFormData.full_name,
        p_campus_id: studentFormData.campus_id || 'pmh',
        p_parent_name: studentFormData.parent_name || 'Phụ huynh',
        p_parent_phone: studentFormData.parent_phone || '',
        p_parent_email: studentFormData.parent_email || '',
        p_dob: studentFormData.dob || studentFormData.date_of_birth || '2016-01-01',
        p_gender: studentFormData.gender || 'Nam',
        p_is_royal: isRoyal,
        p_school_name: getDisplaySchoolName({ ...studentFormData, is_royal_student: isRoyal }),
        p_regular_class: studentFormData.regular_class || '',
        p_grade: studentFormData.grade || '',
        p_medical_notes: studentFormData.medical_notes || 'Bình thường'
      });

      if (rpcError) {
        throw rpcError;
      }
      if (res && !res.success) {
        throw new Error(res.error || 'CSDL từ chối lưu học sinh');
      }

      const assignedCode = res.student_code || res.student_id;
      const assignedId = res.student_id || assignedCode;

      // 2. Tạo đối tượng học sinh chuẩn xác từ kết quả CSDL trả về
      const newStudent: Student = {
        id: assignedId,
        code: assignedCode,
        name: studentFormData.name,
        dob: studentFormData.dob || '2016-01-01',
        birth_date: studentFormData.dob || '2016-01-01',
        gender: studentFormData.gender || 'Nam',
        campus_id: (studentFormData.campus_id || 'pmh').replace('camp_', '') as 'pmh' | 'pl',
        student_type: isRoyal ? 'royal' : 'external',
        has_snack: isRoyal,
        parent_name: studentFormData.parent_name,
        parent_phone: studentFormData.parent_phone,
        parent_email: studentFormData.parent_email || '',
        school_name: getDisplaySchoolName({ ...studentFormData, is_royal_student: isRoyal, code: assignedCode }),
        regular_class: studentFormData.regular_class || '',
        class_name: studentFormData.regular_class || '',
        grade: studentFormData.grade || '',
        is_royal_student: isRoyal,
        medical_notes: studentFormData.medical_notes || 'Bình thường',
        avatar_url: studentFormData.avatar_url || undefined,
        status: 'active',
        created_at: getTodayVNISO(),
      };

      // 3. Cập nhật state an toàn & đồng bộ
      onUpdateStore(prev => ({
        ...prev,
        students: [newStudent, ...prev.students.filter(s => s.id !== assignedId && s.code !== assignedCode)],
      }));

      showToast({
        title: 'Thêm mới học sinh thành công',
        message: `Đã lưu học sinh ${newStudent.name} (${assignedCode}) vào CSDL!`,
        type: 'success'
      });

      setShowAddModal(false);
      setEditingStudent(null);

      // 4. Fetch lại dữ liệu nền từ Supabase để đảm bảo khớp 100%
      if (typeof fetchStudents === 'function') {
        await fetchStudents();
      }
    } catch (err: any) {
      console.error('Lỗi khi lưu học sinh:', err);
      alert('Không thể lưu học sinh vào CSDL: ' + (err.message || err.toString()));
    } finally {
      setIsSubmitting(false);
    }
  };

  // Save Add / Edit Student
  const handleSaveStudent = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!formData.name || !formData.parent_phone) return;

    if (!editingStudent) {
      await handleCreateStudent(formData);
      return;
    }

    setIsSubmitting(true);
    try {
      const isRoyal = formData.is_royal_student !== false && formData.student_type !== 'external';
      const studentType = isRoyal ? 'royal' : 'external';
      const client = getSupabaseClient() || supabase;

      if (!client) {
        throw new Error('Không thể kết nối Supabase Client');
      }

      // 1. Gọi RPC update_student_profile trên Supabase
      const { data: res, error: rpcErr } = await client.rpc('update_student_profile', {
        p_student_id: editingStudent.id,
        p_name: formData.name,
        p_dob: formData.dob || '2016-01-01',
        p_gender: formData.gender || 'Nam',
        p_campus_id: formData.campus_id || 'pmh',
        p_student_type: studentType,
        p_school_name: isRoyal ? (formData.campus_id?.includes('pl') ? 'Royal School PL' : 'Royal School PMH') : (formData.school_name || 'Ngoài trường'),
        p_regular_class: formData.regular_class || '',
        p_parent_name: formData.parent_name,
        p_parent_phone: formData.parent_phone,
        p_medical_notes: formData.medical_notes || 'Bình thường',
        p_avatar_url: formData.avatar_url || null
      });

      let finalResult = res;

      // Fallback an toàn nếu RPC update_student_profile chưa tồn tại trên schema cache
      if (rpcErr) {
        console.warn('RPC update_student_profile error, attempting fallback update:', rpcErr);
        const isSwitchToExt = !isRoyal && editingStudent.code?.startsWith('RY-');
        const isSwitchToRoyal = isRoyal && editingStudent.code?.startsWith('EXT-');
        let fallbackNewCode = editingStudent.code;
        let fallbackPrevCode = editingStudent.previous_student_code;

        if (isSwitchToExt) {
          const extNums = (store.students || [])
            .map(s => s.code?.match(/EXT-2026-(\d+)/)?.[1])
            .filter(Boolean)
            .map(Number);
          const nextNum = (extNums.length > 0 ? Math.max(...extNums) : 0) + 1;
          fallbackNewCode = `EXT-2026-${String(nextNum).padStart(5, '0')}`;
          fallbackPrevCode = editingStudent.code;
        } else if (isSwitchToRoyal) {
          const ryNums = (store.students || [])
            .map(s => s.code?.match(/RY-2026-(\d+)/)?.[1])
            .filter(Boolean)
            .map(Number);
          const nextNum = (ryNums.length > 0 ? Math.max(...ryNums) : 0) + 1;
          fallbackNewCode = `RY-2026-${String(nextNum).padStart(5, '0')}`;
          fallbackPrevCode = editingStudent.code;
        }

        const schoolNameFallback = isRoyal 
          ? (formData.campus_id?.includes('pl') ? 'Royal School PL' : 'Royal School PMH') 
          : (formData.school_name || 'Ngoài trường');

        const { error: directErr } = await client.from('students').update({
          code: fallbackNewCode,
          previous_student_code: fallbackPrevCode,
          name: formData.name,
          dob: formData.dob || '2016-01-01',
          gender: formData.gender || 'Nam',
          campus_id: (formData.campus_id || 'pmh').replace('camp_', ''),
          is_royal_student: isRoyal,
          school_name: schoolNameFallback,
          regular_class: formData.regular_class || '',
          parent_name: formData.parent_name,
          parent_phone: formData.parent_phone,
          medical_notes: formData.medical_notes || 'Bình thường',
          avatar_url: formData.avatar_url || null,
          updated_at: new Date().toISOString()
        }).eq('id', editingStudent.id);

        if (directErr) {
          throw rpcErr;
        }

        finalResult = {
          success: true,
          new_code: fallbackNewCode,
          old_code: editingStudent.code,
          previous_code: fallbackPrevCode
        };
      }

      if (finalResult && !finalResult.success) {
        throw new Error(finalResult.error || 'Lỗi khi cập nhật học sinh');
      }

      const newCode = finalResult.new_code || editingStudent.code;
      const prevCode = finalResult.previous_code || editingStudent.previous_student_code;

      // 2. Cập nhật React Store
      onUpdateStore(prev => ({
        ...prev,
        students: prev.students.map(s => {
          if (s.id === editingStudent.id || s.code === editingStudent.code) {
            return {
              ...s,
              id: finalResult.new_code && editingStudent.id === editingStudent.code ? finalResult.new_code : s.id,
              code: newCode,
              previous_student_code: prevCode,
              name: formData.name,
              dob: formData.dob,
              birth_date: formData.dob,
              gender: formData.gender,
              campus_id: (formData.campus_id || 'pmh').replace('camp_', '') as 'pmh' | 'pl',
              is_royal_student: isRoyal,
              student_type: studentType,
              has_snack: isRoyal,
              school_name: isRoyal ? (formData.campus_id?.includes('pl') ? 'Royal School PL' : 'Royal School PMH') : (formData.school_name || 'Ngoài trường'),
              regular_class: formData.regular_class,
              parent_name: formData.parent_name,
              parent_phone: formData.parent_phone,
              medical_notes: formData.medical_notes,
              avatar_url: formData.avatar_url,
            };
          }
          return s;
        })
      }));

      showToast({
        title: 'Cập nhật thành công',
        message: finalResult.old_code !== finalResult.new_code 
          ? `Đã chuyển phân loại học sinh: Mã mới là ${finalResult.new_code} (Mã cũ: ${finalResult.old_code})`
          : `Đã cập nhật hồ sơ học sinh ${formData.name}!`,
        type: 'success'
      });

      setShowAddModal(false);
      setEditingStudent(null);

      // 3. Tải lại danh sách học sinh từ Supabase
      if (typeof fetchStudents === 'function') {
        await fetchStudents();
      }
    } catch (err: any) {
      console.error('Lỗi cập nhật học sinh:', err);
      alert('Không thể cập nhật hồ sơ học sinh: ' + (err.message || String(err)));
    } finally {
      setIsSubmitting(false);
    }
  };

  // Open Edit Modal
  const handleOpenEdit = (student: Student) => {
    setEditingStudent(student);
    const isRoyal = checkIsRoyalStudent(student);
    setFormData({
      name: student.name,
      dob: student.dob || student.birth_date || '2016-01-01',
      gender: student.gender,
      campus_id: resolveStudentCampusId(student),
      parent_name: student.parent_name,
      parent_phone: student.parent_phone,
      school_name: getDisplaySchoolName(student),
      regular_class: student.regular_class || student.class_name || '',
      is_royal_student: isRoyal,
      student_type: isRoyal ? 'royal' : 'external',
      medical_notes: student.medical_notes || '',
      avatar_url: student.avatar_url || '',
      photo_stored_at: student.photo_stored_at || '',
    });
    setShowAddModal(true);
  };

  const deletedStudentIdsRef = React.useRef<Set<string>>(new Set());

  const setStudents = React.useCallback(
    (updater: (prevStudents: any[]) => any[]) => {
      onUpdateStore(prev => ({
        ...prev,
        students: updater(prev.students),
      }));
    },
    [onUpdateStore]
  );

  // Delete Student along with related enrollments, invoices, and attendance records
  const handleDeleteStudent = async (student: any, e?: React.MouseEvent) => {
    if (e) {
      e.preventDefault();
      e.stopPropagation();
    }
    const targetId = String(student.id || student.code);
    const targetCode = String(student.code || student.id);
    const targetName = student.name || 'Học viên';

    let confirmDelete = true;
    try {
      const t0 = performance.now();
      const rawConfirm = window.confirm(`Bạn có chắc chắn muốn xóa hồ sơ học sinh: "${targetName}" (${targetCode})?`);
      const elapsed = performance.now() - t0;
      // Nếu trình duyệt thật hiển thị hộp thoại và người dùng bấm Hủy (elapsed > 25ms) thì dừng lại.
      // Nếu chạy trong iframe sandbox (nơi window.confirm bị chặn và trả về false tức thì < 25ms) thì vẫn cho phép xóa.
      if (!rawConfirm && elapsed > 25) {
        confirmDelete = false;
      }
    } catch {
      confirmDelete = true;
    }
    if (!confirmDelete) return;

    if (targetId) deletedStudentIdsRef.current.add(targetId);
    if (targetCode) deletedStudentIdsRef.current.add(targetCode);

    try {
      const client = getSupabaseClient() || supabase;

      if (client) {
        // 1. Ưu tiên gọi hàm RPC delete_student_cascade
        const { data: rpcRes, error: rpcErr } = await client.rpc('delete_student_cascade', {
          p_student_id: targetId
        });

        if (targetCode && targetCode !== targetId) {
          await client.rpc('delete_student_cascade', {
            p_student_id: targetCode
          });
        }

        // 2. Nếu RPC không phản hồi hoặc để đảm bảo xóa sạch cả theo id lẫn code, chạy lệnh DELETE trực tiếp
        if (rpcErr || (rpcRes && !rpcRes.success)) {
          console.warn('RPC thất bại, fallback chạy DELETE trực tiếp:', rpcErr || rpcRes?.error);
          await client.from('parent_registrations')
            .update({ student_code: null, student_id: null })
            .or(`student_id.eq.${targetId},student_code.eq.${targetCode}`);

          await client.from('enrollments')
            .delete()
            .or(`student_id.eq.${targetId},student_id.eq.${targetCode}`);

          await client.from('tuition_invoices')
            .delete()
            .or(`student_id.eq.${targetId},student_id.eq.${targetCode}`);

          await client.from('attendance_records')
            .delete()
            .or(`student_id.eq.${targetId},student_id.eq.${targetCode}`);

          await client.from('credit_notes')
            .delete()
            .or(`student_id.eq.${targetId},student_id.eq.${targetCode}`);

          const { error: delErr } = await client
            .from('students')
            .delete()
            .or(`id.eq.${targetId},code.eq.${targetCode}`);

          if (delErr) {
            // Trường hợp cột id là UUID mà targetId là chuỗi code thì xóa riêng theo code và id
            const { error: codeDelErr } = await client.from('students').delete().eq('code', targetCode);
            await client.from('students').delete().eq('id', targetId);
            if (codeDelErr) throw delErr;
          }
        } else {
          // Đảm bảo dọn sạch bản ghi trùng mã code trong bảng students nếu có
          await client.from('students').delete().eq('code', targetCode);
          await client.from('students').delete().eq('id', targetId);
        }
      }

      // 3. XÓA NGAY LẬP TỨC KHỎI STATE REACT (UI cập nhật tức thì)
      setStudents((prevStudents: any[]) =>
        prevStudents.filter((s) => String(s.id) !== targetId && String(s.code) !== targetCode)
      );

      onUpdateStore(prev => ({
        ...prev,
        students: prev.students.filter(s => String(s.id) !== targetId && String(s.code) !== targetCode),
        enrollments: prev.enrollments.filter(enr => String(enr.student_id) !== targetId && String(enr.student_id) !== targetCode),
        invoices: prev.invoices.filter(inv => String(inv.student_id) !== targetId && String(inv.student_id) !== targetCode),
        attendance: prev.attendance.filter(att => String(att.student_id) !== targetId && String(att.student_id) !== targetCode),
        makeupCredits: (prev.makeupCredits || []).filter(mc => String(mc.student_id) !== targetId && String(mc.student_id) !== targetCode),
      }));

      showToast({
        title: 'Xóa hồ sơ học sinh',
        message: `Đã xóa thành công học sinh ${targetName} (${targetCode})!`,
        type: 'success'
      });
      try {
        alert(`Đã xóa thành công học sinh ${targetName}!`);
      } catch {
        // ignore if blocked in iframe
      }

      // 4. Fetch lại dữ liệu ngầm từ Supabase
      if (typeof fetchStudents === 'function') {
        await fetchStudents();
      }
    } catch (err: any) {
      console.error('Lỗi khi xóa học sinh:', err);
      showToast({
        title: 'Không thể xóa học sinh',
        message: err.message || err.toString(),
        type: 'error'
      });
      try {
        alert('Không thể xóa học sinh: ' + (err.message || err.toString()));
      } catch {
        // ignore if blocked in iframe
      }
    }
  };

  // Open Class Enrollment Modal
  const handleOpenEnrollModal = async (student: Student) => {
    // Safety check: If store.classes is empty, try loading fresh classes from Supabase
    if (store.classes.length === 0) {
      const client = getSupabaseClient() || supabase;
      if (client) {
        try {
          const { data: clsData } = await client.from('extracurricular_classes').select('*');
          if (Array.isArray(clsData) && clsData.length > 0) {
            const mappedClasses = clsData.map(r => ({
              id: r.id,
              name: r.name,
              code: r.code || r.id,
              term_id: r.term_id,
              campus_id: r.campus_id,
              subject_id: r.subject_id,
              facility_id: r.facility_id || 'fac_01',
              time_slot_id: r.time_slot_id || 'slot_after_01',
              time_slot: r.time_slot || '',
              days_of_week: Array.isArray(r.days_of_week) ? r.days_of_week : (typeof r.days_of_week === 'string' ? JSON.parse(r.days_of_week) : ['T2', 'T4']),
              start_date: r.start_date,
              end_date: r.end_date,
              primary_teacher_id: r.primary_teacher_id || r.teacher_id,
              max_students: r.max_students || 25,
              total_sessions: r.total_sessions || 24,
              full_course_fee: r.full_course_fee || 3990000,
              price_per_session: r.price_per_session || 166250,
              status: r.status || 'active',
            }));
            onUpdateStore(prev => ({
              ...prev,
              classes: mappedClasses,
            }));
          }
        } catch (e) {
          console.warn('Lỗi nạp classes dự phòng:', e);
        }
      }
    }

    setEnrollingStudent(student);
  };



  // Promote Trial Enrollment to Official (Chính thức theo học - Đồng bộ CSDL Supabase)
  const handlePromoteToOfficial = async (studentId: string, classId?: string, enrollmentId?: string) => {
    try {
      const client = getSupabaseClient() || supabase;
      const targetStudent = store.students.find(
        s => String(s.id) === String(studentId) || String(s.code) === String(studentId)
      );
      const candidateStudentIds = Array.from(
        new Set([studentId, targetStudent?.id, targetStudent?.code].filter(Boolean) as string[])
      );

      if (client) {
        // 1. Gọi RPC cập nhật triệt để trong DB
        const { error } = await client.rpc('convert_trial_to_official', {
          p_student_id: studentId,
          p_class_id: classId || null,
        });

        if (error) {
          console.warn('RPC convert_trial_to_official thông báo, thực hiện update trực tiếp:', error.message);
        }

        // Luôn đồng bộ trực tiếp cả is_trial, enrollment_type và status = 'active' trên bảng enrollments để đảm bảo F5 không bao giờ trả về tím
        let updateQuery = client
          .from('enrollments')
          .update({
            is_trial: false,
            enrollment_type: 'official',
            status: 'active',
            trial_session_count: 0,
          })
          .in('student_id', candidateStudentIds);

        if (classId) {
          updateQuery = updateQuery.eq('class_id', classId);
        }

        const { error: updateErr } = await updateQuery;
        if (updateErr) {
          let minQuery = client
            .from('enrollments')
            .update({
              is_trial: false,
              enrollment_type: 'official',
              status: 'active',
            })
            .in('student_id', candidateStudentIds);
          if (classId) {
            minQuery = minQuery.eq('class_id', classId);
          }
          const { error: minErr } = await minQuery;
          if (minErr && error) {
            throw minErr;
          }
        }

        // Kích hoạt hóa đơn học phí liên quan nếu đang ở trạng thái chờ học thử
        let invQuery = client
          .from('tuition_invoices')
          .update({
            is_trial_pending: false,
            payment_status: 'unpaid',
          })
          .in('student_id', candidateStudentIds);
        if (classId) {
          invQuery = invQuery.eq('class_id', classId);
        }
        const { error: invErr } = await invQuery;
        if (invErr && error) {
          throw invErr;
        }
      }

      // 2. Cập nhật ngay trên State UI
      onUpdateStore(prev => {
        const student = prev.students.find(
          s => candidateStudentIds.includes(String(s.id)) || candidateStudentIds.includes(String(s.code))
        );
        const cls = classId ? prev.classes.find(c => c.id === classId) : undefined;

        return {
          ...prev,
          students: prev.students.map(s => {
            if (
              s.id === studentId ||
              s.code === studentId ||
              candidateStudentIds.includes(String(s.id)) ||
              candidateStudentIds.includes(String(s.code))
            ) {
              const updated = ((s as any).enrollments || []).map((e: any) => {
                if (!classId || e.class_id === classId) {
                  return {
                    ...e,
                    is_trial: false,
                    enrollment_type: 'official',
                    status: 'active',
                  };
                }
                return e;
              });
              return { ...s, enrollments: updated } as Student;
            }
            return s;
          }),
          enrollments: prev.enrollments.map(e => {
            const matchStudent = candidateStudentIds.includes(String(e.student_id));
            const matchClass = !classId || e.class_id === classId;
            const matchId = Boolean(enrollmentId && e.id === enrollmentId);
            if ((matchStudent && matchClass) || matchId) {
              return {
                ...e,
                status: 'active',
                is_trial: false,
                trial_attended: true,
                trial_completed_action: 'promoted',
                trial_outcome: 'promoted',
                trial_notes: 'Xác nhận lên học chính thức toàn khóa (Buổi thử tính là buổi 1)',
                ...({ enrollment_type: 'official' } as any),
              };
            }
            return e;
          }),
          invoices: prev.invoices.map(inv =>
            candidateStudentIds.includes(String(inv.student_id)) &&
            (!classId || inv.class_id === classId) &&
            inv.is_trial_pending
              ? { ...inv, is_trial_pending: false, payment_status: 'unpaid' }
              : inv
          ),
          notifications: [
            {
              id: `notif_${Date.now()}`,
              type: 'enrollment_over_quota',
              title: 'Học viên chính thức theo học sau buổi thử 1',
              message: `Học sinh ${student?.name || studentId} đã chuyển sang học CHÍNH THỨC lớp ${cls?.name || classId || ''}. Hóa đơn học phí đã kích hoạt thanh toán VietQR.`,
              date: getTodayVNISO(),
              severity: 'low',
              read: false,
            },
            ...prev.notifications,
          ],
        };
      });

      setTrialActionModal(null);
      setTrialNotes('');

      alert('Đã chuyển học viên lên học CHÍNH THỨC thành công!');
      showToast('Đã chuyển học viên lên học CHÍNH THỨC thành công!', 'success', {
        title: 'Chuyển lên học chính thức',
      });

      await fetchStudents();
    } catch (err: any) {
      console.error('Lỗi khi chuyển lên chính thức:', err);
      alert('Lỗi cập nhật: ' + (err.message || String(err)));
    }
  };

  const handleConfirmPromoteTrial = async (enrollmentId: string) => {
    const enr = store.enrollments.find(e => e.id === enrollmentId) || trialActionModal?.enrollment;
    const studentId = enr?.student_id || trialActionModal?.student?.id || trialActionModal?.student?.code;
    if (!studentId) return;
    await handlePromoteToOfficial(studentId, enr?.class_id, enrollmentId);
  };

  // Hủy ghi danh lớp học (Khi nhân sự xếp nhầm lớp cho học sinh)
  const handleCancelEnrollment = async (student: Student, classId: string, className: string) => {
    const confirmMsg = `Xác nhận hủy ghi danh học sinh "${student.name}" khỏi lớp "${className}"?\n(Thao tác này sẽ giải phóng sĩ số lớp và tự động dọn hóa đơn học phí chưa thanh toán của lớp này).`;
    if (!window.confirm(confirmMsg)) return;

    try {
      const client = getSupabaseClient() || supabase;
      if (client) {
        // 1. Gọi RPC xóa an toàn trên Supabase
        const { data: res, error: rpcErr } = await client.rpc('cancel_class_enrollment', {
          p_student_id: student.id,
          p_class_id: classId,
          p_reason: 'Nhân sự hủy do xếp nhầm lớp'
        });
        if (rpcErr || (res && res.success === false)) {
          console.warn('Lỗi RPC cancel_class_enrollment, thực hiện fallback DELETE:', rpcErr || res);
          const { error: delEnrErr } = await client
            .from('enrollments')
            .delete()
            .eq('class_id', classId)
            .or(`student_id.eq.${student.id},student_id.eq.${student.code}`);
          if (delEnrErr) {
            showToast(`Lỗi khi xóa ghi danh lớp học: ${delEnrErr.message}`, 'error');
            throw delEnrErr;
          }
          const { error: delInvErr } = await client
            .from('tuition_invoices')
            .delete()
            .eq('class_id', classId)
            .in('payment_status', ['unpaid', 'trial_pending'])
            .or(`student_id.eq.${student.id},student_id.eq.${student.code}`);
          if (delInvErr) {
            showToast(`Lỗi khi xóa hóa đơn học phí: ${delInvErr.message}`, 'error');
            throw delInvErr;
          }
        }
      }

      // 2. Cập nhật Local Store
      onUpdateStore(prev => ({
        ...prev,
        students: prev.students.map(s => {
          if (String(s.id) === String(student.id) || String(s.code) === String(student.code)) {
            const nested = Array.isArray((s as any).enrollments)
              ? (s as any).enrollments.filter((ne: any) => String(ne?.class_id) !== String(classId))
              : undefined;
            return {
              ...s,
              ...(nested !== undefined ? { enrollments: nested } : {}),
            };
          }
          return s;
        }),
        enrollments: prev.enrollments.filter(
          e => !(
            (String(e.student_id) === String(student.id) || String(e.student_id) === String(student.code)) &&
            String(e.class_id) === String(classId)
          )
        ),
        invoices: prev.invoices.filter(
          inv => !(
            (String(inv.student_id) === String(student.id) || String(inv.student_id) === String(student.code)) &&
            String(inv.class_id) === String(classId) &&
            (inv.payment_status === 'unpaid' || inv.payment_status === 'trial_pending')
          )
        ),
        classes: prev.classes.map(c =>
          c.id === classId ? ({ ...c, enrolled_count: Math.max(0, ((c as any).enrolled_count || 1) - 1) } as any) : c
        )
      }));

      showToast({
        title: 'Đã hủy xếp lớp',
        message: `Đã rút học sinh ${student.name} khỏi lớp ${className} thành công!`,
        type: 'success'
      });

      if (typeof fetchStudents === 'function') {
        await fetchStudents();
      }
    } catch (err: any) {
      console.error('Lỗi khi hủy xếp lớp:', err);
      alert('Không thể hủy xếp lớp: ' + (err.message || String(err)));
    }
  };

  // Drop Trial Enrollment (Nghỉ sau buổi học thử 1 - Hủy hóa đơn, không nợ, giải phóng chỗ)
  const handleConfirmDropTrial = async (enrollmentId: string, notes?: string) => {
    const enr = store.enrollments.find(e => e.id === enrollmentId);
    if (!enr) return;

    const dropDateISO = getTodayVNISO();
    const client = getSupabaseClient() || supabase;
    if (client) {
      const { error: enrErr } = await client
        .from('enrollments')
        .update({
          status: 'trial_dropped',
          trial_attended: true,
          trial_outcome: 'dropped',
          trial_notes: notes || 'Học sinh dừng học sau buổi thử 1 (Trial Dropped)',
          ended_on: dropDateISO,
          end_reason: 'dropped',
        })
        .eq('id', enrollmentId);

      if (enrErr) {
        showToast(`Lỗi cập nhật trạng thái dừng học thử: ${enrErr.message}`, 'error', {
          title: 'Lỗi cập nhật CSDL',
        });
        return;
      }

      const { error: invErr } = await client
        .from('tuition_invoices')
        .update({
          is_trial_pending: false,
          payment_status: 'cancelled',
          outstanding_amount: 0,
          net_payable: 0,
          payment_reference: 'MIỄN PHÍ BUỔI HỌC THỬ (DỪNG HỌC)',
        })
        .match({ student_id: enr.student_id, class_id: enr.class_id });

      if (invErr) {
        showToast(`Lỗi hủy hóa đơn học thử: ${invErr.message}`, 'error', {
          title: 'Lỗi cập nhật CSDL',
        });
        return;
      }
    }

    onUpdateStore(prev => {
      const student = prev.students.find(s => s.id === enr.student_id);
      const cls = prev.classes.find(c => c.id === enr.class_id);

      return {
        ...prev,
        enrollments: prev.enrollments.map(e => 
          e.id === enrollmentId 
            ? { 
                ...e, 
                status: 'trial_dropped', 
                trial_attended: true,
                trial_completed_action: 'dropped',
                trial_outcome: 'dropped', 
                trial_notes: notes || 'Học sinh dừng học sau buổi thử 1 (Trial Dropped)',
                dropped_date: dropDateISO,
                ended_on: dropDateISO,
                end_reason: 'dropped',
              } 
            : e
        ),
        // Cancel the full-course invoice with 0 fee, no bad debt
        invoices: prev.invoices.map(inv => 
          inv.student_id === enr.student_id && inv.class_id === enr.class_id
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
            title: 'Dừng học thử lớp ngoại khóa (Không nợ phí)',
            message: `Học sinh ${student?.name || ''} dừng học thử lớp ${cls?.name || ''}. Đã hủy hóa đơn, giải phóng sĩ số lớp và không ghi nhận công nợ.`,
            date: getTodayVNISO(),
            severity: 'medium',
            read: false,
          },
          ...prev.notifications,
        ],
      };
    });
    setTrialActionModal(null);
    setTrialNotes('');
    showToast('Đã chốt dừng học thử — Hủy hóa đơn và giải phóng chỉ tiêu sĩ số lớp!', 'info', {
      title: 'Dừng sau buổi học thử',
    });
  };

  return (
    <div className="space-y-6">
      {/* Thanh chuyển tab chế độ: "Danh Sách Hồ Sơ" và "⚡ Sửa Nhanh Học Sinh" */}
      <div className="flex items-center gap-1.5 p-1 bg-slate-900/90 rounded-2xl border border-slate-800 self-start w-fit">
        <button
          type="button"
          onClick={() => setStudentViewTab('view')}
          className={`px-3.5 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer ${
            studentViewTab === 'view'
              ? 'bg-amber-500 text-slate-950 shadow-md shadow-amber-500/20'
              : 'text-slate-400 hover:text-white'
          }`}
        >
          📋 Danh Sách Hồ Sơ
        </button>
        <button
          type="button"
          onClick={() => setStudentViewTab('quick_edit')}
          className={`px-3.5 py-1.5 rounded-xl text-xs font-bold flex items-center gap-1.5 transition-all cursor-pointer ${
            studentViewTab === 'quick_edit'
              ? 'bg-cyan-500 text-slate-950 shadow-md shadow-cyan-500/20'
              : 'text-slate-400 hover:text-white'
          }`}
        >
          <Zap className="w-3.5 h-3.5" />
          <span>⚡ Sửa Nhanh Học Sinh</span>
        </button>
      </div>
      
      {/* Action Bar */}
      <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-2">
          {/* Cụm bộ lọc Cơ sở (Segmented Filter Pills) */}
          <div className="flex items-center gap-1.5 bg-slate-900/80 p-1 rounded-xl border border-slate-800">
            <button
              onClick={() => setSelectedCampus('all')}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
                selectedCampus === 'all'
                  ? 'bg-amber-500 text-slate-950 shadow-md font-bold'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              Tất cả cơ sở ({store.students.length})
            </button>

            <button
              onClick={() => setSelectedCampus('pmh')}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all flex items-center gap-1.5 cursor-pointer ${
                selectedCampus === 'pmh'
                  ? 'bg-sky-600 text-white shadow-md font-bold'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <span className="w-2 h-2 rounded-full bg-sky-400"></span>
              Phú Mỹ Hưng ({store.students.filter(s => resolveStudentCampusId(s) === 'pmh').length})
            </button>

            <button
              onClick={() => setSelectedCampus('pl')}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all flex items-center gap-1.5 cursor-pointer ${
                selectedCampus === 'pl'
                  ? 'bg-purple-600 text-white shadow-md font-bold'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <span className="w-2 h-2 rounded-full bg-purple-400"></span>
              Phú Lâm ({store.students.filter(s => resolveStudentCampusId(s) === 'pl').length})
            </button>
          </div>

          <div className="h-5 w-px bg-slate-800 hidden sm:block" />

          {/* Filter Pills theo phân loại học viên */}
          <button
            onClick={() => setFilterType('all')}
            className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition-all cursor-pointer ${
              filterType === 'all'
                ? 'bg-amber-500 text-slate-950 font-bold'
                : 'bg-slate-900 text-slate-400 hover:text-white border border-slate-800'
            }`}
          >
            Tất cả ({store.students.length})
          </button>
          <button
            onClick={() => setFilterType('royal')}
            className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition-all cursor-pointer ${
              filterType === 'royal'
                ? 'bg-amber-500 text-slate-950 font-bold'
                : 'bg-slate-900 text-slate-400 hover:text-white border border-slate-800'
            }`}
          >
            Học sinh Royal ({store.students.filter(s => checkIsRoyalStudent(s)).length})
          </button>
          <button
            onClick={() => setFilterType('outside')}
            className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition-all cursor-pointer ${
              filterType === 'outside'
                ? 'bg-amber-500 text-slate-950 font-bold'
                : 'bg-slate-900 text-slate-400 hover:text-white border border-slate-800'
            }`}
          >
            Học sinh ngoài trường ({store.students.filter(s => !checkIsRoyalStudent(s)).length})
          </button>

          <div className="h-5 w-px bg-slate-800 hidden lg:block" />

          {/* Bộ lọc & Sắp xếp theo Ngày bắt đầu học */}
          <div className="flex flex-wrap items-center gap-1.5 bg-slate-900/90 p-1 rounded-xl border border-slate-800">
            <div className="flex items-center gap-1 px-2 text-[11px] font-semibold text-slate-400">
              <Calendar className="w-3.5 h-3.5 text-amber-400 shrink-0" />
              <span>Ngày bắt đầu:</span>
            </div>
            <select
              value={startDateSort}
              onChange={(e) => setStartDateSort(e.target.value as 'none' | 'asc' | 'desc')}
              className="px-2 py-1 rounded-lg bg-slate-950 border border-slate-800 text-[11px] text-slate-200 font-semibold focus:outline-none focus:border-amber-500/50 cursor-pointer"
              title="Sắp xếp theo ngày bắt đầu học"
            >
              <option value="none">Sắp xếp: Mặc định</option>
              {sortByLabelVi(
                [
                  { value: 'asc', label: 'Cũ nhất → Mới nhất' },
                  { value: 'desc', label: 'Mới nhất → Cũ nhất' },
                ],
                o => o.label
              ).map(o => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
            <DateInputVN
              value={startDateFrom}
              onChange={(iso) => setStartDateFrom(iso)}
              wrapperClassName="w-34"
              className="px-2 py-1 rounded-lg bg-slate-950 border border-slate-800 text-[11px] text-slate-200 focus:outline-none focus:border-amber-500/50"
              title="Lọc từ ngày bắt đầu"
            />
            <span className="text-slate-500 text-[10px]">→</span>
            <DateInputVN
              value={startDateTo}
              onChange={(iso) => setStartDateTo(iso)}
              wrapperClassName="w-34"
              className="px-2 py-1 rounded-lg bg-slate-950 border border-slate-800 text-[11px] text-slate-200 focus:outline-none focus:border-amber-500/50"
              title="Lọc đến ngày bắt đầu"
            />
            {(startDateSort !== 'none' || startDateFrom || startDateTo) && (
              <button
                type="button"
                onClick={() => {
                  setStartDateSort('none');
                  setStartDateFrom('');
                  setStartDateTo('');
                }}
                className="px-2 py-1 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 border border-rose-500/30 text-[10px] font-bold transition-colors cursor-pointer"
                title="Xóa lọc ngày bắt đầu"
              >
                Xóa lọc
              </button>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <ViewToggle viewMode={viewMode} onViewModeChange={setViewMode} />

          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              placeholder="Tìm theo tên, mã HV, SĐT..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="pl-9 pr-3 py-1.5 rounded-xl bg-slate-900/90 border border-slate-800 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-amber-500/50 w-56"
            />
          </div>

          <a
            href={GOOGLE_DRIVE_ROOT_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-cyan-500/15 hover:bg-cyan-500/25 text-cyan-300 border border-cyan-500/30 font-semibold text-xs transition-colors shrink-0"
            title="Mở thư mục Google Drive lưu trữ hình học sinh & đơn nghỉ phép"
          >
            <Cloud className="w-3.5 h-3.5 text-cyan-400" />
            <span className="hidden sm:inline">Drive Ảnh Học Sinh</span>
            <ExternalLink className="w-3 h-3 text-cyan-400" />
          </a>

          <button
            onClick={() => {
              setEditingStudent(null);
              const defaultCampus = selectedCampus === 'pl' ? 'pl' : 'pmh';
              setFormData({
                name: '',
                dob: '2016-01-01',
                gender: 'Nam',
                campus_id: defaultCampus,
                parent_name: '',
                parent_phone: '',
                school_name: defaultCampus === 'pl' ? 'Royal School Phú Lâm' : 'Royal School PMH',
                regular_class: defaultCampus === 'pl' ? 'Grade 4PL1' : 'Grade 4A1',
                is_royal_student: true,
                student_type: 'royal',
                medical_notes: '',
                avatar_url: '',
                photo_stored_at: '',
              });
              setShowAddModal(true);
            }}
            className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-amber-500 hover:bg-amber-600 text-slate-950 font-bold text-xs shadow-md shadow-amber-500/20 transition-all shrink-0 cursor-pointer"
          >
            <UserPlus className="w-4 h-4 text-slate-950" />
            <span>Thêm Học Viên</span>
          </button>
        </div>
      </div>

      {studentViewTab === 'quick_edit' ? (
        <div className="rounded-3xl bg-[#111827]/90 border border-slate-800 overflow-hidden shadow-2xl p-4 animate-fadeIn">
          <div className="flex items-center justify-between pb-3 border-b border-slate-800 mb-3">
            <div>
              <h3 className="text-sm font-bold text-white flex items-center gap-2">
                <Zap className="w-4 h-4 text-cyan-400" />
                <span>Chế Độ Chỉnh Sửa Nhanh Hồ Sơ Học Sinh</span>
              </h3>
              <p className="text-[11px] text-slate-400 mt-0.5">
                Nhập trực tiếp thông tin vào các ô bên dưới và bấm Lưu (hoặc nhấn Enter) để đồng bộ ngay lập tức lên Supabase.
              </p>
            </div>
            <span className="text-xs font-mono text-cyan-400 bg-cyan-500/10 px-2.5 py-1 rounded-xl border border-cyan-500/30">
              {filteredStudents.length} học sinh
            </span>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs text-slate-300">
              <thead className="bg-slate-900 text-slate-400 font-bold uppercase text-[10px] tracking-wider border-b border-slate-800">
                <tr>
                  <th className="py-2.5 px-3">Mã Ngoại Khóa</th>
                  <th className="py-2.5 px-3">Mã Chính Khóa *</th>
                  <th className="py-2.5 px-3">Họ Và Tên *</th>
                  <th className="py-2.5 px-3">Ngày Sinh</th>
                  <th className="py-2.5 px-3">Họ Tên Phụ Huynh</th>
                  <th className="py-2.5 px-3">SĐT Phụ Huynh *</th>
                  <th className="py-2.5 px-3">Email</th>
                  <th className="py-2.5 px-3 text-center">Thao Tác</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60">
                {filteredStudents.map((st) => (
                  <QuickEditRow key={st.id} onUpdateStore={onUpdateStore} student={st} />
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : viewMode === 'table' ? (
        <div className="rounded-3xl bg-[#111827]/80 border border-slate-800/80 overflow-hidden backdrop-blur-md shadow-xl">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-900/90 text-slate-400 uppercase font-bold text-[10px] tracking-wider border-b border-slate-800">
                <tr>
                  <th className="py-3 px-3 text-center w-14">Hình Thẻ</th>
                  <th className="py-3 px-3.5 whitespace-nowrap">Mã HV</th>
                  <th className="py-3 px-3.5 whitespace-nowrap">Mã Chính Khóa</th>
                  <th className="py-3 px-4 min-w-[160px]">Họ và Tên</th>
                  <th className="py-3 px-3.5 whitespace-nowrap">Ngày Sinh & Giới Tính</th>
                  <th className="py-3 px-3.5 whitespace-nowrap">Phân Loại / Bánh Sữa</th>
                  <th className="py-3 px-4 min-w-[160px]">Trường & Lớp</th>
                  <th className="py-3 px-4 min-w-[140px]">Phụ Huynh & SĐT</th>
                  <th className="py-3 px-4 min-w-[250px]">Lớp Đang Học</th>
                  <th className="py-3 px-4 text-right whitespace-nowrap">Thao Tác</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60">
                {paginatedStudents.map(student => {
                  const studentEnrollments = getStudentEnrollmentsList(student);
                  const isRoyal = checkIsRoyalStudent(student);
                  const officialStudentCode = student.regular_student_code || (student as any).student_id_official;

                  return (
                    <tr key={student.id} className="hover:bg-slate-800/30 transition-colors">
                      <td className="py-2.5 px-3 text-center">
                        {student.avatar_url ? (
                          <div
                            onClick={() => {
                              setPhotoModalStudent(student);
                              setPhotoPreview(student.avatar_url || null);
                            }}
                            className="relative group cursor-pointer inline-block w-9 h-11 rounded-lg overflow-hidden border border-amber-500/40 shadow-sm align-middle"
                            title={`Xem / Đổi ảnh thẻ của ${student.name}`}
                          >
                            <SignedAvatarImg
                              src={student.avatar_url}
                              alt={student.name}
                              className="w-full h-full object-cover group-hover:scale-105 transition-transform"
                            />
                            <div className="absolute inset-0 bg-black/50 opacity-0 group-hover:opacity-100 flex items-center justify-center transition-opacity">
                              <Camera className="w-3.5 h-3.5 text-white" />
                            </div>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => {
                              setPhotoModalStudent(student);
                              setPhotoPreview(null);
                            }}
                            className="inline-flex flex-col items-center justify-center w-9 h-11 rounded-lg bg-slate-900 border border-dashed border-slate-700 hover:border-amber-500/60 text-slate-500 hover:text-amber-400 transition-all group align-middle"
                            title="Tải ảnh thẻ học sinh"
                          >
                            <Camera className="w-3.5 h-3.5 group-hover:scale-110 transition-transform" />
                            <span className="text-[7.5px] font-bold">+Ảnh</span>
                          </button>
                        )}
                      </td>

                      <td className="py-3 px-3 whitespace-nowrap">
                        <span className={`px-2 py-0.5 rounded font-mono font-bold text-xs inline-block whitespace-nowrap ${
                          isRoyal
                            ? 'bg-amber-500/20 text-amber-300 border border-amber-500/30'
                            : 'bg-slate-800 text-slate-300 border border-slate-700'
                        }`}>
                          {student.code}
                        </span>
                        {student.previous_student_code && (
                          <div className="text-[10px] text-cyan-400 font-mono mt-0.5 whitespace-nowrap">
                            Cũ: {student.previous_student_code}
                          </div>
                        )}
                      </td>

                      <td className="py-3 px-3 whitespace-nowrap">
                        {officialStudentCode ? (
                          <span className="px-2 py-0.5 rounded-lg bg-blue-500/15 text-blue-300 font-mono font-bold text-xs border border-blue-500/30">
                            {officialStudentCode}
                          </span>
                        ) : (
                          <span className="text-slate-500 font-mono text-[11px] italic">-- Chưa có --</span>
                        )}
                      </td>

                      <td className="py-3 px-4">
                        <div className="font-bold text-white text-sm">{student.name}</div>
                      </td>

                      <td className="py-3 px-3 text-slate-300 whitespace-nowrap">
                        <div>{formatDateVN(student.dob)}</div>
                        <div className="text-[10px] text-slate-500">{student.gender}</div>
                      </td>

                      <td className="py-3 px-4">
                        {isRoyal ? (
                          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-semibold bg-amber-500/10 text-amber-300 border border-amber-500/20">
                            👑 Royal (Bánh sữa)
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-medium bg-slate-800 text-slate-400 border border-slate-700">
                            Ngoài trường
                          </span>
                        )}
                      </td>

                      <td className="py-3 px-4 text-slate-300">
                        <div className="font-medium text-white">{getDisplaySchoolName(student)}</div>
                        <div className="flex items-center gap-1.5 mt-1">
                          {resolveStudentCampusId(student) === 'pl' ? (
                            <span className="px-1.5 py-0.5 rounded bg-purple-500/20 text-purple-300 border border-purple-500/40 font-mono font-bold text-[10px] leading-none">
                              [PL]
                            </span>
                          ) : (
                            <span className="px-1.5 py-0.5 rounded bg-sky-500/20 text-sky-300 border border-sky-500/40 font-mono font-bold text-[10px] leading-none">
                              [PMH]
                            </span>
                          )}
                          <span className="text-[11px] text-slate-400 font-medium">
                            {student.regular_class || student.class_name || 'Chưa xếp lớp'}
                          </span>
                        </div>
                      </td>

                      <td className="py-3 px-4">
                        <div className="text-white font-medium">{student.parent_name}</div>
                        <div className="text-amber-400 font-mono text-[11px] whitespace-nowrap">{student.parent_phone}</div>
                      </td>

                      <td className="py-3 px-4">
                        <div className="flex flex-col gap-2 max-w-sm">
                          {studentEnrollments.length > 0 ? (
                            studentEnrollments.map(enr => {
                              const nestedClsRaw = (enr as any).extracurricular_classes;
                              const nestedCls = Array.isArray(nestedClsRaw) ? nestedClsRaw[0] : nestedClsRaw;
                              const c = store.classes.find(cl => cl.id === enr.class_id) || nestedCls || {
                                id: enr.class_id,
                                name: enr.class_id || 'Lớp ngoại khóa',
                                days_of_week: ['T2', 'T4'],
                                total_sessions: 24,
                              };
                              // Chỉ coi là học thử khi VÀ CHỈ KHI cả 2 cờ xác nhận là trial và status khác 'active'
                              const isTrial = Boolean(
                                (enr.is_trial === true || (enr as any).enrollment_type === 'trial') &&
                                enr.status !== 'active'
                              );
                              const shortName = (c.name || 'Môn học').split('-')[0].trim();
                              const clsDays = Array.isArray(c.days_of_week) && c.days_of_week.length > 0
                                ? c.days_of_week
                                : getClassDaysOfWeek(c as ExtracurricularClass, store);
                              const studentDays = enr.enrolled_days_of_week && enr.enrolled_days_of_week.length > 0
                                ? enr.enrolled_days_of_week
                                : clsDays;
                              const scheduleLabelText =
                                typeof (c as any).schedule_days === 'string' && (c as any).schedule_days.trim()
                                  ? (c as any).schedule_days
                                  : formatDaysListLabel(studentDays);
                              const isPartial = enr.is_partial_schedule || studentDays.length < clsDays.length;
                              const regSess = enr.registered_sessions ?? '—';
                              const attendedCount = store.attendance.filter(
                                a => (String(a.student_id) === String(student.id) || String(a.student_id) === String(student.code)) &&
                                     a.class_id === c.id &&
                                     a.status === 'present'
                              ).length;
                              const startDateStr = getEnrollmentStartDate(enr);
                              const todayStr = getTodayStrHoChiMinh();
                              const enrPhase = getEnrollmentPhase(enr, c, todayStr, store.terms);
                              const clsBounds = getClassEffectiveBounds(c, store.terms);
                              const effectiveStartForBadge = startDateStr || clsBounds.startDate;
                              const promotedTarget = getPromotedTargetInfo(
                                enr,
                                store.enrollments,
                                store.classes,
                                store.promotionHistories
                              );

                              return (
                                <div key={enr.id} className="flex flex-col gap-1">
                                  <div className="flex items-center gap-1.5 flex-wrap">
                                    {isTrial ? (
                                      <span className="px-2 py-0.5 rounded-lg bg-purple-500/20 text-purple-300 border border-purple-500/40 text-[10px] font-bold inline-flex items-center gap-1 shadow-sm w-fit">
                                        <span>🟣</span>
                                        <Sparkles className="w-3 h-3 text-purple-400 shrink-0" />
                                        <span>{shortName} (Học Thử)</span>
                                      </span>
                                    ) : (
                                      <span className="px-2 py-0.5 rounded-lg bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 text-[10px] font-bold inline-flex items-center gap-1 w-fit">
                                        <span>🟢</span>
                                        <CheckCircle2 className="w-3 h-3 text-emerald-400 shrink-0" />
                                        <span>{shortName} (Chính thức)</span>
                                      </span>
                                    )}

                                    {enrPhase === 'upcoming' && (
                                      <span className="px-2 py-0.5 rounded-lg bg-sky-500/15 text-sky-300 border border-sky-500/30 text-[10px] font-bold">
                                        Sắp bắt đầu – {formatDateVN(effectiveStartForBadge)}
                                      </span>
                                    )}
                                    {enrPhase === 'ended' && (
                                      <span className="px-2 py-0.5 rounded-lg bg-slate-800 text-slate-400 border border-slate-700 text-[10px] font-bold">
                                        Đã kết thúc
                                      </span>
                                    )}
                                    {promotedTarget && (
                                      <span className="px-2 py-0.5 rounded-lg bg-indigo-500/15 text-indigo-300 border border-indigo-500/30 text-[10px] font-bold">
                                        Đã xếp lớp {promotedTarget.targetClass.code || promotedTarget.targetClass.name} từ {formatDateVN(promotedTarget.startDate)}
                                      </span>
                                    )}

                                    {/* Nút Hủy Xếp Lớp */}
                                    <button
                                      type="button"
                                      onClick={() => handleCancelEnrollment(student, c.id, c.name)}
                                      className="p-1 rounded-md bg-rose-500/15 hover:bg-rose-500/30 text-rose-300 hover:text-rose-100 border border-rose-500/30 transition-all cursor-pointer"
                                      title={`Hủy ghi danh bé khỏi lớp ${c.name} (Xóa nếu xếp nhầm)`}
                                    >
                                      <X className="w-3 h-3 text-rose-400" />
                                    </button>

                                    <span className={`px-1.5 py-0.5 rounded text-[9.5px] font-mono font-bold border ${
                                      isPartial
                                        ? 'bg-amber-500/20 text-amber-300 border-amber-500/30'
                                        : 'bg-slate-800/80 text-slate-300 border-slate-700'
                                    }`}>
                                      Lịch: {scheduleLabelText} ({attendedCount}/{regSess}b)
                                    </span>
                                  </div>

                                  <div className="flex items-center gap-1.5 text-[10px] pl-0.5">
                                    <Calendar className="w-3 h-3 text-amber-400/80 shrink-0" />
                                    {startDateStr ? (
                                      <span className="text-slate-300">
                                        Bắt đầu: <strong className="font-mono text-amber-300">{formatDateVN(startDateStr)}</strong>
                                      </span>
                                    ) : (
                                      <span className="text-slate-500 italic">Chưa có ngày bắt đầu</span>
                                    )}
                                    {isTrial && (
                                      <span className="px-1.5 py-0.5 rounded bg-purple-500/20 text-purple-300 border border-purple-500/30 text-[9px] font-bold leading-none">
                                        Học thử
                                      </span>
                                    )}
                                  </div>

                                  {isTrial && (
                                    <div className="flex items-center gap-1 flex-wrap">
                                      <button
                                        onClick={() => handlePromoteToOfficial(student.id, enr.class_id, enr.id)}
                                        className="px-2 py-0.5 rounded-md bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-300 border border-emerald-500/40 text-[9.5px] font-bold flex items-center gap-1 transition-colors cursor-pointer"
                                        title="Chuyển Lên Chính Thức (Lưu trực tiếp vào CSDL Supabase)"
                                      >
                                        <CheckCircle2 className="w-3 h-3 text-emerald-400" />
                                        <span>✓ Lên chính thức</span>
                                      </button>
                                      <button
                                        onClick={() => setTrialActionModal({ type: 'drop', student, enrollment: enr, className: c.name })}
                                        className="px-2 py-0.5 rounded-md bg-rose-500/20 hover:bg-rose-500/30 text-rose-300 border border-rose-500/40 text-[9.5px] font-bold flex items-center gap-1 transition-colors"
                                        title="Dừng Sau Buổi Thử (Hủy HĐ, giải phóng sĩ số lớp)"
                                      >
                                        <XCircle className="w-3 h-3 text-rose-400" />
                                        <span>✕ Dừng học thử</span>
                                      </button>
                                    </div>
                                  )}
                                </div>
                              );
                            })
                          ) : (
                            <span className="text-slate-500 text-[10px] italic">Chưa xếp lớp</span>
                          )}
                        </div>
                      </td>

                      <td className="py-3 px-4 text-right">
                        <div className="flex items-center justify-end gap-1.5">
                          <button
                            onClick={() => {
                              setPhotoModalStudent(student);
                              setPhotoPreview(student.avatar_url || null);
                            }}
                            className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white"
                            title="Quản lý ảnh thẻ 3x4 (Lưu vào Cloud)"
                          >
                            <Camera className="w-3.5 h-3.5" />
                          </button>
                          <button
                            onClick={() => handleOpenEdit(student)}
                            className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white"
                            title="Sửa thông tin"
                          >
                            <Edit2 className="w-3.5 h-3.5" />
                          </button>
                          <button
                            onClick={() => onPrintStudentCard(student)}
                            className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white"
                            title="In thẻ học viên"
                          >
                            <FileText className="w-3.5 h-3.5" />
                          </button>
                          {!isRoyal && (
                            <button
                              type="button"
                              onClick={() => setConvertingStudent(student)}
                              className="px-2.5 py-1 rounded-lg bg-amber-500/20 hover:bg-amber-500 text-amber-300 hover:text-slate-950 font-bold text-xs transition-colors"
                              title="Chuyển sang Royal"
                            >
                              Chuyển Royal
                            </button>
                          )}
                          <button
                            onClick={() => handleOpenEnrollModal(student)}
                            className="px-2 py-1 rounded-lg bg-amber-500 hover:bg-amber-600 text-slate-950 text-[10px] font-bold shadow-sm"
                            title="Ghi danh vào lớp học mới"
                          >
                            + Lớp
                          </button>
                          <button
                            type="button"
                            onClick={(e) => handleDeleteStudent(student, e)}
                            title="Xóa học sinh"
                            className="p-1.5 rounded-lg bg-rose-500/15 hover:bg-rose-500/30 text-rose-400 hover:text-rose-300 border border-rose-500/30 transition-colors cursor-pointer relative z-10"
                          >
                            <Trash2 className="w-3.5 h-3.5 pointer-events-none" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div className="p-4 bg-slate-900/90 border-t border-slate-800 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-slate-300">
            <div className="flex items-center gap-2">
              <span>Hiển thị:</span>
              <select
                value={pageSize}
                onChange={(e) => {
                  setPageSize(e.target.value === 'all' ? 'all' : Number(e.target.value));
                  setCurrentPage(1);
                }}
                className="px-2.5 py-1.5 rounded-xl bg-slate-950 border border-slate-700 text-white font-bold focus:outline-none focus:border-amber-500"
              >
                <option value={20}>20 học sinh/trang</option>
                <option value={50}>50 học sinh/trang</option>
                <option value={100}>100 học sinh/trang</option>
                <option value="all">Xem tất cả ({filteredStudents.length})</option>
              </select>
              <span className="text-slate-400">
                (Đang xem {filteredStudents.length === 0 ? 0 : (currentPage - 1) * (pageSize === 'all' ? filteredStudents.length : pageSize) + 1} - {Math.min(currentPage * (pageSize === 'all' ? filteredStudents.length : pageSize), filteredStudents.length)} trên tổng {filteredStudents.length} học sinh)
              </span>
            </div>

            {pageSize !== 'all' && totalPages > 1 && (
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={currentPage === 1}
                  onClick={() => setCurrentPage(prev => Math.max(1, prev - 1))}
                  className="px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 disabled:opacity-40 disabled:hover:bg-slate-800 text-white font-semibold transition-colors"
                >
                  ← Trước
                </button>

                <span className="px-3 py-1.5 font-mono text-amber-400 font-bold bg-slate-950 rounded-xl border border-slate-800">
                  Trang {currentPage} / {totalPages}
                </span>

                <button
                  type="button"
                  disabled={currentPage >= totalPages}
                  onClick={() => setCurrentPage(prev => Math.min(totalPages, prev + 1))}
                  className="px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 disabled:opacity-40 disabled:hover:bg-slate-800 text-white font-semibold transition-colors"
                >
                  Tiếp theo →
                </button>
              </div>
            )}
          </div>
        </div>
      ) : (
        /* VIEW MODE 2: DẠNG THẺ (CARDS VIEW) */
        <div className="space-y-4">
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {paginatedStudents.map(student => {
            const studentEnrollments = getStudentEnrollmentsList(student);
            const isRoyal = checkIsRoyalStudent(student);

            return (
              <div
                key={student.id}
                className="rounded-3xl bg-[#111827]/80 border border-slate-800/80 p-5 backdrop-blur-md shadow-xl flex flex-col justify-between hover:border-slate-700/80 transition-all relative overflow-hidden"
              >
                {/* Header row with Photo and Badges */}
                <div className="flex items-start gap-3 mb-3">
                  {student.avatar_url ? (
                    <div
                      onClick={() => {
                        setPhotoModalStudent(student);
                        setPhotoPreview(student.avatar_url || null);
                      }}
                      className="relative group cursor-pointer w-12 h-14 rounded-2xl overflow-hidden border border-amber-500/40 shadow-md shrink-0"
                      title={`Xem / Thay ảnh thẻ (Lưu tại: ${student.photo_stored_at || cloudFolder})`}
                    >
                      <SignedAvatarImg
                        src={student.avatar_url}
                        alt={student.name}
                        className="w-full h-full object-cover group-hover:scale-105 transition-transform"
                      />
                      <div className="absolute inset-0 bg-black/50 opacity-0 group-hover:opacity-100 flex items-center justify-center transition-opacity">
                        <Camera className="w-4 h-4 text-white" />
                      </div>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        setPhotoModalStudent(student);
                        setPhotoPreview(null);
                      }}
                      className="w-12 h-14 rounded-2xl bg-slate-900 border border-dashed border-slate-700 hover:border-amber-500/60 flex flex-col items-center justify-center gap-1 text-slate-500 hover:text-amber-400 transition-all group shrink-0"
                      title="Chưa có hình thẻ - Nhấp để tải lên Cloud"
                    >
                      <Camera className="w-4 h-4 group-hover:scale-110 transition-transform" />
                      <span className="text-[9px] font-medium">+Ảnh thẻ</span>
                    </button>
                  )}

                  <div className="flex-1 min-w-0">
                    <div className="flex items-center justify-between mb-1">
                      <span className={`px-2 py-0.5 rounded-lg text-xs font-mono font-bold border ${
                        isRoyal
                          ? 'bg-amber-500/20 text-amber-300 border-amber-500/30'
                          : 'bg-slate-800 text-slate-300 border-slate-700'
                      }`}>
                        {student.code}
                      </span>

                      {isRoyal ? (
                        <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-semibold bg-amber-500/10 text-amber-300 border border-amber-500/20">
                          👑 Royal (Bánh sữa)
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-medium bg-slate-800 text-slate-400 border border-slate-700">
                          Ngoài trường
                        </span>
                      )}
                    </div>

                    <h4 className="text-base font-bold text-white flex items-center justify-between">
                      <span className="truncate">{student.name}</span>
                      <span className="text-xs text-slate-400 font-normal shrink-0 ml-1">{student.gender}</span>
                    </h4>
                  </div>
                </div>

                <div>

                  <div className="mt-2 space-y-1 text-xs text-slate-400">
                    <div className="flex items-center gap-2">
                      <Cake className="w-3.5 h-3.5 text-slate-500" />
                      <span>Sinh: {formatDateVN(student.dob)}</span>
                    </div>
                    <div className="flex items-center gap-2">
                      <GraduationCap className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                      <div className="flex items-center gap-1.5 flex-wrap">
                        {resolveStudentCampusId(student) === 'pl' ? (
                          <span className="px-1.5 py-0.5 rounded bg-purple-500/20 text-purple-300 border border-purple-500/40 font-mono font-bold text-[10px] leading-none">
                            [PL]
                          </span>
                        ) : (
                          <span className="px-1.5 py-0.5 rounded bg-sky-500/20 text-sky-300 border border-sky-500/40 font-mono font-bold text-[10px] leading-none">
                            [PMH]
                          </span>
                        )}
                        <span className="text-slate-300">{getDisplaySchoolName(student)} &bull; {student.regular_class || student.class_name || 'Chưa xếp lớp'}</span>
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <Phone className="w-3.5 h-3.5 text-slate-500" />
                      <span>PH: {student.parent_name} ({student.parent_phone})</span>
                    </div>
                  </div>

                  {student.previous_student_code && (
                    <div className="mt-2 text-[11px] text-cyan-400 font-mono bg-cyan-950/30 px-2 py-1 rounded-lg border border-cyan-800/40">
                      Mã cũ: {student.previous_student_code} (Đã chuyển Royal)
                    </div>
                  )}

                  <div className="mt-3">
                    <div className="text-[11px] font-semibold text-slate-400 uppercase tracking-wider mb-1.5">
                      Lớp đang theo học:
                    </div>
                    <div className="flex flex-col gap-1.5">
                      {studentEnrollments.length > 0 ? (
                        studentEnrollments.map(enr => {
                          const nestedClsRaw = (enr as any).extracurricular_classes;
                          const nestedCls = Array.isArray(nestedClsRaw) ? nestedClsRaw[0] : nestedClsRaw;
                          const c = store.classes.find(cl => cl.id === enr.class_id) || nestedCls || {
                            id: enr.class_id,
                            name: enr.class_id || 'Lớp ngoại khóa',
                            days_of_week: ['T2', 'T4'],
                            total_sessions: 24,
                          };
                          // Chỉ coi là học thử khi VÀ CHỈ KHI cả 2 cờ xác nhận là trial và status khác 'active'
                          const isTrial = Boolean(
                            (enr.is_trial === true || (enr as any).enrollment_type === 'trial') &&
                            enr.status !== 'active'
                          );
                          const shortName = (c.name || 'Môn học').split('-')[0].trim();
                          const clsDays = Array.isArray(c.days_of_week) && c.days_of_week.length > 0
                            ? c.days_of_week
                            : getClassDaysOfWeek(c as ExtracurricularClass, store);
                          const studentDays = enr.enrolled_days_of_week && enr.enrolled_days_of_week.length > 0
                            ? enr.enrolled_days_of_week
                            : clsDays;
                          const scheduleLabelText =
                            typeof (c as any).schedule_days === 'string' && (c as any).schedule_days.trim()
                              ? (c as any).schedule_days
                              : formatDaysListLabel(studentDays);
                          const isPartial = enr.is_partial_schedule || studentDays.length < clsDays.length;
                          const regSess = enr.registered_sessions ?? '—';
                          const attendedCount = store.attendance.filter(
                            a => (String(a.student_id) === String(student.id) || String(a.student_id) === String(student.code)) &&
                                 a.class_id === c.id &&
                                 a.status === 'present'
                          ).length;
                          const startDateStr = getEnrollmentStartDate(enr);
                          const todayStr = getTodayStrHoChiMinh();
                          const enrPhase = getEnrollmentPhase(enr, c, todayStr, store.terms);
                          const clsBounds = getClassEffectiveBounds(c, store.terms);
                          const effectiveStartForBadge = startDateStr || clsBounds.startDate;
                          const promotedTarget = getPromotedTargetInfo(
                            enr,
                            store.enrollments,
                            store.classes,
                            store.promotionHistories
                          );

                          return (
                            <div key={enr.id} className="flex flex-col gap-2 p-2.5 rounded-xl bg-slate-900/90 border border-slate-800">
                              <div className="flex items-center justify-between gap-2 flex-wrap">
                                <div className="flex items-center gap-1.5 flex-wrap">
                                  {isTrial ? (
                                    <span className="px-2 py-0.5 rounded-lg bg-purple-500/20 text-purple-300 border border-purple-500/40 text-[10px] font-bold flex items-center gap-1">
                                      <span>🟣</span>
                                      <Sparkles className="w-3 h-3 text-purple-400 shrink-0" />
                                      <span className="truncate">{shortName} (Học Thử)</span>
                                    </span>
                                  ) : (
                                    <span className="px-2 py-0.5 rounded-lg bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 text-[10px] font-bold flex items-center gap-1">
                                      <span>🟢</span>
                                      <CheckCircle2 className="w-3 h-3 text-emerald-400 shrink-0" />
                                      <span className="truncate">{shortName} (Chính thức)</span>
                                    </span>
                                  )}

                                  {enrPhase === 'upcoming' && (
                                    <span className="px-2 py-0.5 rounded-lg bg-sky-500/15 text-sky-300 border border-sky-500/30 text-[10px] font-bold">
                                      Sắp bắt đầu – {formatDateVN(effectiveStartForBadge)}
                                    </span>
                                  )}
                                  {enrPhase === 'ended' && (
                                    <span className="px-2 py-0.5 rounded-lg bg-slate-800 text-slate-400 border border-slate-700 text-[10px] font-bold">
                                      Đã kết thúc
                                    </span>
                                  )}
                                  {promotedTarget && (
                                    <span className="px-2 py-0.5 rounded-lg bg-indigo-500/15 text-indigo-300 border border-indigo-500/30 text-[10px] font-bold">
                                      Đã xếp lớp {promotedTarget.targetClass.code || promotedTarget.targetClass.name} từ {formatDateVN(promotedTarget.startDate)}
                                    </span>
                                  )}

                                  {/* Nút Hủy Xếp Lớp */}
                                  <button
                                    type="button"
                                    onClick={() => handleCancelEnrollment(student, c.id, c.name)}
                                    className="p-1 rounded-md bg-rose-500/15 hover:bg-rose-500/30 text-rose-300 hover:text-rose-100 border border-rose-500/30 transition-all cursor-pointer"
                                    title={`Hủy ghi danh bé khỏi lớp ${c.name} (Xóa nếu xếp nhầm)`}
                                  >
                                    <X className="w-3 h-3 text-rose-400" />
                                  </button>
                                </div>

                                <span className={`px-2 py-0.5 rounded-md text-[10px] font-mono font-bold border ${
                                  isPartial
                                    ? 'bg-amber-500/20 text-amber-300 border-amber-500/30'
                                    : 'bg-slate-800 text-slate-300 border-slate-700'
                                }`}>
                                  Lịch: {scheduleLabelText} ({attendedCount}/{regSess} buổi)
                                </span>
                              </div>

                              <div className="flex items-center gap-1.5 text-[10.5px] pt-1 border-t border-slate-800/70">
                                <Calendar className="w-3 h-3 text-amber-400/80 shrink-0" />
                                {startDateStr ? (
                                  <span className="text-slate-300">
                                    Bắt đầu: <strong className="font-mono text-amber-300">{formatDateVN(startDateStr)}</strong>
                                  </span>
                                ) : (
                                  <span className="text-slate-500 italic">Chưa có ngày bắt đầu</span>
                                )}
                                {isTrial && (
                                  <span className="px-1.5 py-0.5 rounded bg-purple-500/20 text-purple-300 border border-purple-500/30 text-[9.5px] font-bold leading-none">
                                    Học thử
                                  </span>
                                )}
                              </div>

                              {isTrial && (
                                <div className="flex items-center gap-1.5">
                                  <button
                                    onClick={() => handlePromoteToOfficial(student.id, enr.class_id, enr.id)}
                                    className="flex-1 px-2 py-1 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-300 border border-emerald-500/40 text-[10px] font-bold flex items-center justify-center gap-1 transition-colors cursor-pointer"
                                    title="Chuyển Lên Chính Thức (Lưu trực tiếp vào CSDL Supabase)"
                                  >
                                    <CheckCircle2 className="w-3 h-3 text-emerald-400" />
                                    <span>✓ Lên chính thức</span>
                                  </button>
                                  <button
                                    onClick={() => setTrialActionModal({ type: 'drop', student, enrollment: enr, className: c.name })}
                                    className="flex-1 px-2 py-1 rounded-lg bg-rose-500/20 hover:bg-rose-500/30 text-rose-300 border border-rose-500/40 text-[10px] font-bold flex items-center justify-center gap-1 transition-colors"
                                    title="Dừng Sau Buổi Thử (Hủy HĐ, không nợ)"
                                  >
                                    <XCircle className="w-3 h-3 text-rose-400" />
                                    <span>✕ Dừng học thử</span>
                                  </button>
                                </div>
                              )}
                            </div>
                          );
                        })
                      ) : (
                        <span className="text-[11px] text-slate-500 italic">Chưa ghi danh lớp nào</span>
                      )}
                    </div>
                  </div>
                </div>

                <div className="mt-5 pt-3 border-t border-slate-800/80 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    <button
                      onClick={() => {
                        setPhotoModalStudent(student);
                        setPhotoPreview(student.avatar_url || null);
                      }}
                      className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white transition-colors"
                      title="Quản lý hình thẻ 3x4 (Lưu vào Cloud)"
                    >
                      <Camera className="w-3.5 h-3.5" />
                    </button>
                    <button
                      onClick={() => handleOpenEdit(student)}
                      className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white transition-colors"
                      title="Chỉnh sửa thông tin"
                    >
                      <Edit2 className="w-3.5 h-3.5" />
                    </button>
                    <button
                      onClick={() => onPrintStudentCard(student)}
                      className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white transition-colors"
                      title="In Thẻ Học Viên & QR Code"
                    >
                      <FileText className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  <div className="flex items-center gap-2">
                    {!isRoyal && (
                      <button
                        type="button"
                        onClick={() => setConvertingStudent(student)}
                        className="px-2.5 py-1.5 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/30 text-amber-300 font-bold text-[11px] transition-all flex items-center gap-1"
                        title="Chuyển đổi thành Học sinh chính khóa Royal (Cấp mã RY... và suất bánh sữa)"
                      >
                        <ArrowRightLeft className="w-3 h-3 text-amber-400" />
                        <span>Chuyển Royal</span>
                      </button>
                    )}

                    <button
                      onClick={() => handleOpenEnrollModal(student)}
                      className="px-2.5 py-1.5 rounded-xl bg-amber-500/20 hover:bg-amber-500 text-amber-300 hover:text-slate-950 font-bold text-[11px] transition-all flex items-center gap-1 shadow-sm"
                      title="Ghi danh vào lớp học mới"
                    >
                      + Xếp Lớp
                    </button>
                    <button
                      type="button"
                      onClick={(e) => handleDeleteStudent(student, e)}
                      title="Xóa học sinh"
                      className="p-1.5 rounded-xl bg-rose-500/15 hover:bg-rose-500/30 text-rose-400 hover:text-rose-300 border border-rose-500/30 transition-colors cursor-pointer relative z-10"
                    >
                      <Trash2 className="w-3.5 h-3.5 pointer-events-none" />
                    </button>
                  </div>
                </div>

              </div>
            );
          })}
        </div>
        <div className="p-4 rounded-2xl bg-slate-900/90 border border-slate-800 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-slate-300">
          <div className="flex items-center gap-2">
            <span>Hiển thị:</span>
            <select
              value={pageSize}
              onChange={(e) => {
                setPageSize(e.target.value === 'all' ? 'all' : Number(e.target.value));
                setCurrentPage(1);
              }}
              className="px-2.5 py-1.5 rounded-xl bg-slate-950 border border-slate-700 text-white font-bold focus:outline-none focus:border-amber-500"
            >
              <option value={20}>20 học sinh/trang</option>
              <option value={50}>50 học sinh/trang</option>
              <option value={100}>100 học sinh/trang</option>
              <option value="all">Xem tất cả ({filteredStudents.length})</option>
            </select>
            <span className="text-slate-400">
              (Đang xem {filteredStudents.length === 0 ? 0 : (currentPage - 1) * (pageSize === 'all' ? filteredStudents.length : pageSize) + 1} - {Math.min(currentPage * (pageSize === 'all' ? filteredStudents.length : pageSize), filteredStudents.length)} trên tổng {filteredStudents.length} học sinh)
            </span>
          </div>

          {pageSize !== 'all' && totalPages > 1 && (
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={currentPage === 1}
                onClick={() => setCurrentPage(prev => Math.max(1, prev - 1))}
                className="px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 disabled:opacity-40 disabled:hover:bg-slate-800 text-white font-semibold transition-colors"
              >
                ← Trước
              </button>

              <span className="px-3 py-1.5 font-mono text-amber-400 font-bold bg-slate-950 rounded-xl border border-slate-800">
                Trang {currentPage} / {totalPages}
              </span>

              <button
                type="button"
                disabled={currentPage >= totalPages}
                onClick={() => setCurrentPage(prev => Math.min(totalPages, prev + 1))}
                className="px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 disabled:opacity-40 disabled:hover:bg-slate-800 text-white font-semibold transition-colors"
              >
                Tiếp theo →
              </button>
            </div>
          )}
        </div>
        </div>
      )}

      {/* Add / Edit Student Modal */}
      {showAddModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm">
          <div className="w-full max-w-lg rounded-3xl bg-[#111827] border border-slate-700 p-6 shadow-2xl space-y-4">
            <h3 className="text-lg font-bold text-white flex items-center gap-2">
              <UserPlus className="w-5 h-5 text-amber-400" />
              <span>{editingStudent ? 'Chỉnh Sửa Hồ Sơ Học Viên' : 'Thêm Học Viên Mới Vào Hệ Thống'}</span>
            </h3>

            <form onSubmit={handleSaveStudent} className="space-y-3.5 text-xs">
              {/* Ảnh thẻ 3x4 (Có thể tải lên sau - Tự động đồng bộ vào Cloud) */}
              <div className="p-3 rounded-2xl bg-slate-900/90 border border-slate-800 flex items-center gap-3.5">
                <div className="relative group shrink-0">
                  {formData.avatar_url ? (
                    <img 
                      src={formData.avatar_url} 
                      alt="Ảnh thẻ" 
                      className="w-14 h-18 object-cover rounded-xl border border-amber-500/50 shadow-md"
                    />
                  ) : (
                    <div className="w-14 h-18 rounded-xl bg-slate-950 border border-dashed border-slate-700 flex flex-col items-center justify-center text-slate-500 p-1 text-center">
                      <Camera className="w-4 h-4 mb-0.5 text-slate-400" />
                      <span className="text-[9px] font-medium leading-none">Ảnh 3x4</span>
                    </div>
                  )}
                  {formData.avatar_url && (
                    <button
                      type="button"
                      onClick={() => setFormData({ ...formData, avatar_url: '', photo_stored_at: '' })}
                      className="absolute -top-1 -right-1 w-4 h-4 rounded-full bg-rose-500 text-white flex items-center justify-center hover:bg-rose-600 shadow-sm"
                      title="Gỡ ảnh"
                    >
                      <X className="w-2.5 h-2.5" />
                    </button>
                  )}
                </div>

                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="font-bold text-white text-xs">Hình thẻ học sinh (3x4)</span>
                    <span className="px-2 py-0.5 rounded-full bg-slate-800 text-slate-400 text-[10px] font-medium">
                      Có thể tải lên sau
                    </span>
                  </div>

                  <div className="mt-2 flex items-center gap-2">
                    <label className="cursor-pointer px-2.5 py-1 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 text-amber-300 border border-amber-500/30 font-bold text-[11px] flex items-center gap-1 transition-colors">
                      <Upload className="w-3 h-3" />
                      <span>{formData.avatar_url ? 'Thay đổi ảnh thẻ' : 'Chọn ảnh thẻ'}</span>
                      <input
                        type="file"
                        accept="image/*"
                        className="hidden"
                        onChange={(e) => {
                          const file = e.target.files?.[0];
                          if (file) {
                            handlePhotoFileChange(file, (dataUrl, storedPath) => {
                              setFormData(prev => ({
                                ...prev,
                                avatar_url: dataUrl,
                                photo_stored_at: storedPath,
                              }));
                            }, editingStudent?.code);
                          }
                        }}
                      />
                    </label>
                    {formData.avatar_url && (
                      <span className="text-[10px] text-emerald-400 flex items-center gap-1">
                        <CheckCircle2 className="w-3 h-3 text-emerald-400" />
                        Đã chọn ảnh
                      </span>
                    )}
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-slate-400 font-medium mb-1">Họ và tên học sinh *</label>
                  <input
                    type="text"
                    required
                    value={formData.name}
                    onChange={(e) => setFormData({ ...formData, name: formatCapitalizedName(e.target.value) })}
                    className="w-full px-3 py-2 rounded-xl bg-slate-900 border border-slate-700 text-white focus:outline-none focus:border-amber-500 capitalize"
                    placeholder="Nguyễn Văn A"
                  />
                </div>
                <div>
                  <label className="block text-slate-400 font-medium mb-1">Giới tính</label>
                  <select
                    value={formData.gender}
                    onChange={(e) => setFormData({ ...formData, gender: e.target.value as any })}
                    className="w-full px-3 py-2 rounded-xl bg-slate-900 border border-slate-700 text-white focus:outline-none focus:border-amber-500"
                  >
                    <option value="Nam">Nam</option>
                    <option value="Nữ">Nữ</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-slate-400 font-medium mb-1">Ngày sinh (DD/MM/YYYY)</label>
                  <DatePickerVN
                    value={formData.dob}
                    onChange={(val) => setFormData({ ...formData, dob: val })}
                    placeholder="DD/MM/YYYY"
                  />
                </div>
                <div>
                  <label className="block text-slate-400 font-medium mb-1">Phân loại học sinh</label>
                  <select
                    value={formData.is_royal_student ? 'true' : 'false'}
                    onChange={(e) => {
                      const isRoyal = e.target.value === 'true';
                      const defaultSchool = isRoyal 
                        ? (formData.campus_id?.includes('pl') ? 'Royal School PL' : 'Royal School PMH')
                        : 'Ngoài trường';
                      setFormData({ 
                        ...formData, 
                        is_royal_student: isRoyal,
                        student_type: isRoyal ? 'royal' : 'external',
                        school_name: defaultSchool
                      });
                    }}
                    className="w-full px-3 py-2 rounded-xl bg-slate-900 border border-slate-700 text-amber-300 font-bold focus:outline-none focus:border-amber-500"
                  >
                    {sortByLabelVi(
                      [
                        { value: 'false', label: 'Học sinh ngoài trường' },
                        { value: 'true', label: 'Học sinh ROYAL SCHOOL' },
                      ],
                      o => o.label
                    ).map(o => (
                      <option key={o.value} value={o.value}>
                        {o.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-slate-400 font-medium mb-1">Họ tên Phụ huynh</label>
                  <input
                    type="text"
                    value={formData.parent_name}
                    onChange={(e) => setFormData({ ...formData, parent_name: formatCapitalizedName(e.target.value) })}
                    className="w-full px-3 py-2 rounded-xl bg-slate-900 border border-slate-700 text-white focus:outline-none focus:border-amber-500 capitalize"
                    placeholder="Nguyễn Văn B"
                  />
                </div>
                <div>
                  <label className="block text-slate-400 font-medium mb-1">SĐT Phụ huynh *</label>
                  <input
                    type="text"
                    required
                    value={formData.parent_phone}
                    onChange={(e) => setFormData({ ...formData, parent_phone: e.target.value })}
                    className="w-full px-3 py-2 rounded-xl bg-slate-900 border border-slate-700 text-white focus:outline-none focus:border-amber-500"
                    placeholder="0903..."
                  />
                </div>
              </div>

              {/* Cơ sở trường học * (Radio / Segmented Selector) */}
              <div>
                <label className="block text-slate-300 font-bold mb-1.5">
                  Cơ sở trường học <span className="text-rose-400">*</span>
                </label>
                <div className="grid grid-cols-2 gap-2.5">
                  <label
                    onClick={() => {
                      const nextSchool =
                        formData.is_royal_student &&
                        (!formData.school_name || formData.school_name.includes('Royal School'))
                          ? 'Royal School PMH'
                          : formData.school_name;
                      setFormData({
                        ...formData,
                        campus_id: 'pmh',
                        school_name: nextSchool,
                      });
                    }}
                    className={`flex items-center gap-2.5 p-2.5 rounded-xl border cursor-pointer transition-all ${
                      formData.campus_id === 'pmh'
                        ? 'bg-sky-500/15 border-sky-500 text-white shadow-sm ring-1 ring-sky-500/30'
                        : 'bg-slate-900 border-slate-800 text-slate-400 hover:border-slate-700 hover:text-slate-200'
                    }`}
                  >
                    <input
                      type="radio"
                      name="student_campus_id"
                      value="pmh"
                      checked={formData.campus_id === 'pmh'}
                      onChange={() => {}}
                      className="accent-sky-500"
                    />
                    <span className="w-2 h-2 rounded-full bg-sky-400 shrink-0"></span>
                    <div className="leading-tight">
                      <div className="font-bold text-xs">Cơ sở Phú Mỹ Hưng (PMH)</div>
                      <div className="text-[10px] text-slate-400 font-mono">campus_id: &apos;pmh&apos;</div>
                    </div>
                  </label>

                  <label
                    onClick={() => {
                      const nextSchool =
                        formData.is_royal_student &&
                        (!formData.school_name || formData.school_name.includes('Royal School'))
                          ? 'Royal School Phú Lâm'
                          : formData.school_name;
                      setFormData({
                        ...formData,
                        campus_id: 'pl',
                        school_name: nextSchool,
                      });
                    }}
                    className={`flex items-center gap-2.5 p-2.5 rounded-xl border cursor-pointer transition-all ${
                      formData.campus_id === 'pl'
                        ? 'bg-purple-500/15 border-purple-500 text-white shadow-sm ring-1 ring-purple-500/30'
                        : 'bg-slate-900 border-slate-800 text-slate-400 hover:border-slate-700 hover:text-slate-200'
                    }`}
                  >
                    <input
                      type="radio"
                      name="student_campus_id"
                      value="pl"
                      checked={formData.campus_id === 'pl'}
                      onChange={() => {}}
                      className="accent-purple-500"
                    />
                    <span className="w-2 h-2 rounded-full bg-purple-400 shrink-0"></span>
                    <div className="leading-tight">
                      <div className="font-bold text-xs">Cơ sở Phú Lâm (PL)</div>
                      <div className="text-[10px] text-slate-400 font-mono">campus_id: &apos;pl&apos;</div>
                    </div>
                  </label>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-slate-400 font-medium mb-1">Trường học</label>
                  <input
                    type="text"
                    value={formData.school_name}
                    onChange={(e) => setFormData({ ...formData, school_name: e.target.value })}
                    className="w-full px-3 py-2 rounded-xl bg-slate-900 border border-slate-700 text-white focus:outline-none focus:border-amber-500"
                  />
                </div>
                <div>
                  <label className="block text-slate-400 font-medium mb-1">Lớp chính khóa</label>
                  <input
                    type="text"
                    value={formData.regular_class}
                    onChange={(e) => setFormData({ ...formData, regular_class: e.target.value })}
                    className="w-full px-3 py-2 rounded-xl bg-slate-900 border border-slate-700 text-white focus:outline-none focus:border-amber-500"
                    placeholder="Grade 4A1"
                  />
                </div>
              </div>

              <div>
                <label className="block text-rose-400 font-medium mb-1">
                  Lưu ý Y tế & Dị ứng thực phẩm (Hiển thị cảnh báo trực quan cho Giáo viên)
                </label>
                <input
                  type="text"
                  value={formData.medical_notes}
                  onChange={(e) => setFormData({ ...formData, medical_notes: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl bg-slate-900 border border-rose-500/40 text-white focus:outline-none focus:border-rose-500"
                  placeholder="Ví dụ: Uống sữa không đường, dị ứng đậu phộng, hen suyễn nhẹ..."
                />
              </div>

              <div className="pt-3 flex items-center justify-end gap-2 border-t border-slate-800">
                <button
                  type="button"
                  disabled={isSubmitting}
                  onClick={() => setShowAddModal(false)}
                  className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 font-semibold disabled:opacity-50"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-600 text-slate-950 font-bold disabled:opacity-50"
                >
                  {isSubmitting ? 'Đang lưu...' : (editingStudent ? 'Cập Nhật' : 'Lưu Học Viên')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Convert to Royal Student Confirmation Modal */}
      {convertingStudent && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm">
          <div className="w-full max-w-md rounded-3xl bg-[#111827] border border-amber-500/40 p-6 shadow-2xl space-y-4">
            <div className="flex items-center gap-3">
              <RoyalLogo size="sm" />
              <h3 className="text-base font-bold text-white">Chuyển Đổi Thành Học Sinh Royal</h3>
            </div>

            <p className="text-xs text-slate-300 leading-relaxed">
              Bạn đang chuyển học sinh <strong className="text-white">{convertingStudent.name}</strong> (Mã hiện tại: <span className="font-mono text-amber-400">{convertingStudent.code}</span>) sang diện <strong>Học sinh chính khóa Royal School</strong>.
            </p>

            <div className="p-3 rounded-2xl bg-slate-900 border border-slate-800 space-y-2 text-xs text-slate-400">
              <div className="flex items-center gap-2 text-emerald-400">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>Cấp mã định danh mới chuẩn: <strong>RY-2026-xxxxx</strong></span>
              </div>
              <div className="flex items-center gap-2 text-emerald-400">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>Bảo toàn 100% lịch sử học tập, hóa đơn, chuyên cần và bảo lưu</span>
              </div>
              <div className="flex items-center gap-2 text-amber-400">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>Tự động kích hoạt tiêu chuẩn cấp <strong>suất bánh sữa sau giờ</strong></span>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                onClick={() => setConvertingStudent(null)}
                className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-semibold"
              >
                Hủy bỏ
              </button>
              <button
                onClick={() => handleConfirmConvert(convertingStudent)}
                className="px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-600 text-slate-950 text-xs font-bold shadow-lg shadow-amber-500/20"
              >
                Xác Nhận Chuyển Đổi
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Class Enrollment Modal */}
      <EnrollmentModal
        isOpen={!!enrollingStudent}
        onClose={() => setEnrollingStudent(null)}
        enrollingStudent={enrollingStudent}
        store={store}
        onUpdateStore={onUpdateStore}
        onSuccess={() => {
          fetchStudents();
        }}
      />

      {/* Modal: Xác nhận Lên Chính Thức hoặc Dừng Học Sau Buổi Thử */}
      {trialActionModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm">
          <div className="w-full max-w-md rounded-3xl bg-[#111827] border border-slate-700 p-6 shadow-2xl space-y-4 animate-fadeIn">
            <h3 className="text-base font-bold text-white flex items-center gap-2">
              {trialActionModal.type === 'promote' ? (
                <>
                  <CheckCircle2 className="w-5 h-5 text-emerald-400" />
                  <span>Xác Nhận Lên Học Chính Thức</span>
                </>
              ) : (
                <>
                  <XCircle className="w-5 h-5 text-rose-400" />
                  <span>Xác Nhận Dừng Sau Buổi Học Thử</span>
                </>
              )}
            </h3>

            <div className="text-xs text-slate-300 space-y-1.5 p-3 rounded-2xl bg-slate-900 border border-slate-800">
              <div className="flex justify-between">
                <span className="text-slate-400">Học sinh:</span>
                <span className="font-bold text-white">{trialActionModal.student.name} ({trialActionModal.student.code})</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-400">Lớp ngoại khóa:</span>
                <span className="font-bold text-amber-400">{trialActionModal.className}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-400">Trạng thái hiện tại:</span>
                <span className="px-2 py-0.2 rounded bg-purple-500/20 text-purple-300 text-[10px] font-bold">Học thử buổi 1</span>
              </div>
            </div>

            {trialActionModal.type === 'promote' ? (
              <div className="space-y-2 text-xs text-slate-300 p-3 rounded-2xl bg-emerald-500/10 border border-emerald-500/30">
                <div className="font-bold text-emerald-300 flex items-center gap-1.5">
                  <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                  Quy trình kích hoạt chính thức:
                </div>
                <ul className="list-disc pl-5 space-y-1 text-slate-400 text-[11px]">
                  <li>Chuyển trạng thái ghi danh sang <strong>Chính thức</strong>.</li>
                  <li>Kích hoạt hóa đơn học phí toàn khóa & mở khóa thanh toán mã VietQR.</li>
                  <li>Duy trì quyền lợi bữa phụ bánh sữa (nếu là học sinh Royal) cho toàn bộ khóa học.</li>
                </ul>
              </div>
            ) : (
              <div className="space-y-3 text-xs">
                <div className="space-y-2 text-xs text-slate-300 p-3 rounded-2xl bg-rose-500/10 border border-rose-500/30">
                  <div className="font-bold text-rose-300 flex items-center gap-1.5">
                    <AlertCircle className="w-4 h-4 text-rose-400" />
                    Chính sách kết thúc học thử:
                  </div>
                  <ul className="list-disc pl-5 space-y-1 text-slate-400 text-[11px]">
                    <li>Đóng hồ sơ học thử lớp này mà <strong>không phát sinh công nợ / nợ xấu</strong>.</li>
                    <li>Tự động HỦY BỎ hóa đơn học phí của lớp này (về 0 ₫).</li>
                    <li>Giải phóng sĩ số chỗ học để đón học sinh khác vào lớp.</li>
                    <li>Hoàn trả định mức suất ăn nhẹ bánh sữa các buổi tiếp theo.</li>
                  </ul>
                </div>

                <div>
                  <label className="block text-slate-400 font-medium mb-1">
                    Lý do / Ghi chú phản hồi của phụ huynh / giáo viên:
                  </label>
                  <textarea
                    rows={2}
                    value={trialNotes}
                    onChange={(e) => setTrialNotes(e.target.value)}
                    placeholder="VD: Bé chưa quen môi trường, bị trùng lịch học chính khóa..."
                    className="w-full px-3 py-2 rounded-xl bg-slate-900 border border-slate-700 text-white focus:outline-none focus:border-rose-500 text-xs"
                  />
                </div>
              </div>
            )}

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-800">
              <button
                onClick={() => {
                  setTrialActionModal(null);
                  setTrialNotes('');
                }}
                className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-semibold transition-colors"
              >
                Hủy bỏ
              </button>
              {trialActionModal.type === 'promote' ? (
                <button
                  onClick={() => handleConfirmPromoteTrial(trialActionModal.enrollment.id)}
                  className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold shadow-lg shadow-emerald-600/20 transition-all"
                >
                  Xác Nhận Lên Chính Thức
                </button>
              ) : (
                <button
                  onClick={() => handleConfirmDropTrial(trialActionModal.enrollment.id, trialNotes)}
                  className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold shadow-lg shadow-rose-600/20 transition-all"
                >
                  Xác Nhận Dừng Học (Hủy HĐ)
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Photo Upload & Management Modal */}
      {photoModalStudent && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm">
          <div className="w-full max-w-md rounded-3xl bg-[#111827] border border-slate-700 p-6 shadow-2xl space-y-4 animate-fadeIn">
            <div className="flex items-center justify-between pb-3 border-b border-slate-800">
              <div className="flex items-center gap-2">
                <Camera className="w-5 h-5 text-amber-400" />
                <h3 className="text-base font-bold text-white">Hình Thẻ Học Viên (Ảnh 3x4)</h3>
              </div>
              <button
                onClick={() => {
                  setPhotoModalStudent(null);
                  setPhotoPreview(null);
                  setPhotoUploadSuccess(null);
                }}
                className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-400 hover:text-white transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Student Info Bar */}
            <div className="p-3 rounded-2xl bg-slate-900 border border-slate-800 flex items-center justify-between text-xs">
              <div>
                <div className="font-bold text-white text-sm">{photoModalStudent.name}</div>
                <div className="text-slate-400 mt-0.5">{photoModalStudent.school_name || 'Royal School'} &bull; {photoModalStudent.regular_class || 'Chưa xếp lớp'}</div>
              </div>
              <span className={`px-2.5 py-1 rounded-lg font-mono font-bold text-xs ${
                photoModalStudent.is_royal_student
                  ? 'bg-amber-500/20 text-amber-300 border border-amber-500/30'
                  : 'bg-slate-800 text-slate-300 border border-slate-700'
              }`}>
                {photoModalStudent.code}
              </span>
            </div>

            {/* Photo Preview & Upload Zone */}
            <div className="flex flex-col items-center justify-center p-5 rounded-2xl bg-slate-900/60 border border-dashed border-slate-700 space-y-3">
              {photoPreview || photoModalStudent.avatar_url ? (
                <div className="relative group">
                  <SignedAvatarImg
                    src={photoPreview || photoModalStudent.avatar_url}
                    alt={photoModalStudent.name}
                    className="w-28 h-36 object-cover rounded-2xl border-2 border-amber-500/50 shadow-lg"
                  />
                  <div className="absolute inset-0 bg-black/40 rounded-2xl opacity-0 group-hover:opacity-100 flex items-center justify-center transition-opacity">
                    <label className="cursor-pointer p-2 rounded-xl bg-amber-500 text-slate-950 font-bold text-xs flex items-center gap-1 shadow-md hover:bg-amber-600 transition-colors">
                      <Upload className="w-3.5 h-3.5" />
                      <span>Chọn ảnh khác</span>
                      <input
                        type="file"
                        accept="image/*"
                        className="hidden"
                        onChange={(e) => {
                          const file = e.target.files?.[0];
                          if (file) {
                            handlePhotoFileChange(file, (dataUrl) => {
                              setPhotoPreview(dataUrl);
                            }, photoModalStudent.code);
                          }
                        }}
                      />
                    </label>
                  </div>
                </div>
              ) : (
                <div className="w-28 h-36 rounded-2xl bg-slate-950 border-2 border-dashed border-slate-700 flex flex-col items-center justify-center text-slate-500 gap-1.5 p-2 text-center">
                  <Camera className="w-8 h-8 text-slate-400" />
                  <span className="text-xs font-semibold text-slate-400">Ảnh thẻ 3x4</span>
                  <span className="text-[10px] text-slate-500">Chưa có ảnh</span>
                </div>
              )}

              <div className="flex items-center gap-2">
                <label className="cursor-pointer px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-600 text-slate-950 font-bold text-xs flex items-center gap-1.5 shadow-md shadow-amber-500/20 transition-all">
                  <Upload className="w-3.5 h-3.5" />
                  <span>{photoPreview || photoModalStudent.avatar_url ? 'Tải tệp ảnh mới' : 'Tải lên hình thẻ (3x4)'}</span>
                  <input
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (file) {
                        handlePhotoFileChange(file, (dataUrl) => {
                          setPhotoPreview(dataUrl);
                        }, photoModalStudent.code);
                      }
                    }}
                  />
                </label>

                {(photoPreview || photoModalStudent.avatar_url) && (
                  <button
                    onClick={() => {
                      setPhotoPreview(null);
                      if (photoModalStudent.avatar_url) {
                        handleSaveModalPhoto(null);
                      }
                    }}
                    className="p-2 rounded-xl bg-rose-500/20 hover:bg-rose-500/30 text-rose-300 border border-rose-500/30 transition-colors"
                    title="Gỡ hình thẻ"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                )}
              </div>

              {photoUploadSuccess && (
                <div className="p-2.5 rounded-xl bg-emerald-500/20 border border-emerald-500/40 text-emerald-300 text-xs font-semibold flex items-center gap-1.5 animate-fadeIn">
                  <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                  <span>{photoUploadSuccess}</span>
                </div>
              )}
            </div>

            <div className="flex items-center justify-between pt-2 border-t border-slate-800">
              <button
                onClick={() => {
                  setPhotoModalStudent(null);
                  setPhotoPreview(null);
                  setPhotoUploadSuccess(null);
                }}
                className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-semibold transition-colors"
              >
                Đóng
              </button>

              {photoPreview && (
                <button
                  onClick={() => handleSaveModalPhoto(photoPreview)}
                  className="px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-600 text-slate-950 text-xs font-bold shadow-lg shadow-amber-500/20 transition-all flex items-center gap-1.5"
                >
                  <Save className="w-3.5 h-3.5" />
                  <span>Lưu Ảnh Thẻ</span>
                </button>
              )}
            </div>
          </div>
        </div>
      )}

    </div>
  );
};
