export type SystemRole =
  | 'super_admin'         // Quản trị viên cấp cao (Toàn quyền)
  | 'campus_manager'      // Quản lý cơ sở (PMH hoặc Phú Lâm)
  | 'academic'            // Giáo vụ / Học vụ (Lớp học, Điểm danh, Lịch giảng dạy)
  | 'admissions'          // Tuyển sinh (Tiếp nhận đơn, Ghi danh, Xếp lớp)
  | 'accountant'          // Kế toán (Học phí, VietQR, Phiếu bảo lưu, Quyết toán thù lao)
  | 'teacher'             // Giáo viên (Chỉ xem lịch dạy và điểm danh lớp của mình)
  | 'nanny'               // Bảo mẫu (Check-in QR & Điểm danh các lớp trong buổi tại cơ sở)
  | 'supervisor'          // Quản sinh (Check-in QR & Điểm danh các lớp trong buổi tại cơ sở)
  | 'academic_accountant' // Học vụ kiêm Kế toán
  | 'academic_admissions' // Học vụ kiêm Tuyển sinh
  | 'academic_affairs'    // Giáo vụ / Học vụ
  | 'academic_staff'
  | 'admissions_staff';

export type UserRole = SystemRole;

export interface UserPermissionMatrix {
  can_manage_classes: boolean;        // Quản lý tạo/sửa lớp học
  can_take_attendance: boolean;       // Điểm danh & tải minh chứng
  can_manage_enrollment: boolean;     // Tiếp nhận & xếp lớp học sinh
  can_manage_finance: boolean;        // Xem và duyệt thanh toán hóa đơn
  can_manage_credits: boolean;        // Lập & cấn trừ phiếu bảo lưu
  can_settle_payroll: boolean;        // Quyết toán thù lao giáo viên
  can_config_system: boolean;         // Cấu hình học phí, định mức thù lao, cơ sở
  can_manage_users: boolean;          // Thêm, sửa, xóa, phân quyền tài khoản
  // Các quyền chi tiết bổ trợ trong Modal Ma Trận Quyền Hạn 4 nhóm:
  can_view_classes?: boolean;         // Xem lớp học
  can_view_registrations?: boolean;   // Xem danh sách đăng ký
  can_manage_trial?: boolean;         // Học thử 1 buổi
  can_config_payroll_rates?: boolean; // Cài đặt mức thù lao cơ hữu/thỉnh giảng
  can_manage_teachers?: boolean;      // Quản lý hồ sơ giáo viên, chuyển ngạch & hợp đồng
  can_scan_teacher_checkin?: boolean; // Quét mã QR check-in giáo viên & theo dõi ca dạy hôm nay
  can_view_kpi?: boolean;             // Xem màn hình Tổng Quan Hiệu Suất & Thống Kê (KPI)
  can_attend_all_classes?: boolean;   // Điểm danh toàn bộ lớp học trong buổi tại cơ sở (Bảo mẫu / Quản sinh)
  view_assigned_classes?: boolean;    // Giáo viên xem các lớp được phân công
  view_own_payroll?: boolean;         // Giáo viên xem thù lao của mình
}

export type AttendanceStatus = 'present' | 'absent_excused' | 'absent_unexcused';
export type ClassItem = ExtracurricularClass;
export type Attendance = AttendanceRecord;
export type NotificationItem = SystemNotification;

export interface PricingRule {
  id: string;
  campus_id: string;
  term_id: string;
  subject_id: string;
  base_price?: number;
  discount_type?: 'percentage' | 'fixed_amount';
  discount_value?: number;
  custom_session_rate?: number;
  final_price: number;
  total_sessions: number;
  session_rate: number;
}

export interface AppUser {
  id: string;                                         // UUID
  code?: string;                                      // Mã nhân sự (VD: NV-ADMIN-001)
  username: string;                                   // Tên đăng nhập duy nhất
  password?: string;                                  // Mật khẩu (bị lược bỏ ở phía client/session)
  password_hash?: string;                             // Chuỗi mật khẩu mã hóa trên Supabase
  name?: string;                                      // Tên hiển thị ngắn gọn
  full_name: string;                                  // ThS. Nguyễn Hoàng Long, Cô Lê Thị Kim Cúc...
  phone: string;                                      // Số điện thoại liên hệ
  email: string;                                      // Email công vụ (@royal.edu.vn)
  avatar_url?: string;
  role: SystemRole;                                   // Vai trò chính
  department: string;                                 // Phòng ban: Ban Giám Hiệu, Kế Toán, Tuyển Sinh, Tổ Bộ Môn...
  campus_id: 'all' | 'pmh' | 'pl' | 'camp_pmh' | 'camp_pl' | string; // Phạm vi cơ sở được phép truy cập
  status: 'active' | 'locked';                        // Trạng thái tài khoản (Đang hoạt động / Bị khóa)
  permissions?: UserPermissionMatrix | string[];      // Bộ quyền chi tiết RBAC hoặc ['*']
  linked_teacher_id?: string;                         // FK liên kết bảng Teacher (nếu là giáo viên)
  teacher_id?: string;                                // Tương thích ngược với linked_teacher_id
  created_at: string;
  last_login?: string;
}

export interface Campus {
  id: string;
  code: string;
  name: string;
  address: string;
  phone: string;
  bank_name: string;
  bank_account: string;
  bank_owner: string;
  status: 'active' | 'inactive';
}

export type TermStatus = 'draft' | 'open_enrollment' | 'in_progress' | 'closed';

export interface AcademicTerm {
  id: string;
  code: string;
  name: string;
  academic_year: string;
  start_date: string;
  end_date: string;
  total_weeks?: number;
  is_active: boolean;
  status: TermStatus;
  backfill_until?: string | null;
  description?: string;
}

export interface SubjectCategory {
  id: string;
  code: string;
  name: string;
  icon?: string;
  color?: string;
  description?: string;
  status: 'active' | 'inactive';
  order?: number;
  subject_count?: number;
}

export interface Subject {
  id: string;
  code: string;
  name: string;
  category: string;
  category_code?: string;
  category_id?: string;
  standard_duration?: string;
  standard_sessions?: number;
  standard_course_fee?: number;
  standard_session_rate?: number;
  duration_minutes?: number;
  description?: string;
  required_room_type?: string;
  is_active?: boolean;
}

export type SubjectMaster = Subject;

export interface CampusSubjectFee {
  id: string;                     // PK: term_id + campus_id + subject_id
  term_id: string;                // FK -> AcademicTerm.id
  campus_id: string;              // FK -> Campus.id
  subject_id: string;             // FK -> SubjectMaster.id
  standard_sessions: number;      // Số buổi chuẩn (VD: 24 buổi)
  price_per_session: number;      // Đơn giá 1 buổi Ceil chuẩn của cơ sở (VD: 166.250 đ)
  full_package_fee: number;       // standard_sessions * price_per_session
  is_activated: boolean;          // Đã kích hoạt tuyển sinh tại cơ sở này hay chưa
}

export type DiscountType = 'none' | 'percentage' | 'fixed_amount';

// 1. Cấu hình Môn Học theo Khóa Học (Cấp Khóa Học)
export interface TermSubjectConfig {
  id: string;
  term_id: string;
  subject_id: string;
  is_active: boolean; // Môn có được mở trong khóa học này không
  standard_sessions: number; // Số buổi chuẩn của khóa cho môn này
  standard_course_fee: number; // Học phí trọn khóa chuẩn (gốc)
  standard_session_rate: number; // Đơn giá buổi chuẩn làm tròn lên
  discount_type?: DiscountType; // Chính sách ưu đãi khóa
  discount_value?: number; // % hoặc số tiền mặt
  discount_reason?: string; // Tên chương trình ưu đãi / lý do
  notes?: string;
}

// 2. Biểu phí theo Cơ Sở (Cấp Cơ Sở - Kế thừa hoặc Ghi đè biểu phí Khóa)
export interface CampusTermPricing {
  id: string;
  term_id: string;
  campus_id: string;
  subject_id: string;
  override_pricing: boolean; // false: Kế thừa từ TermSubjectConfig; true: Ghi đè biểu phí riêng cơ sở
  custom_course_fee?: number; // Học phí riêng của cơ sở (gốc)
  custom_sessions?: number; // Số buổi riêng của cơ sở
  custom_session_rate?: number; // Đơn giá buổi riêng làm tròn lên
  is_offered_at_campus: boolean; // Cơ sở có tổ chức môn này không
  discount_type?: DiscountType; // Ưu đãi riêng cơ sở
  discount_value?: number; // % hoặc số tiền mặt
  discount_reason?: string; // Tên chương trình ưu đãi riêng cơ sở
  notes?: string;
}

// Kết quả tính học phí có hiệu lực theo thứ tự ưu tiên: Cơ sở > Khóa > Mặc định
export interface EffectivePricingResult {
  source: 'campus_override' | 'term_standard' | 'subject_default';
  is_offered: boolean;
  total_sessions: number;
  base_course_fee: number; // Học phí gốc trước ưu đãi
  course_fee: number; // Học phí áp dụng thực tế sau ưu đãi
  session_rate: number; // Đơn giá buổi làm tròn lên trên học phí áp dụng
  override_pricing: boolean;
  discount_type: DiscountType;
  discount_value: number;
  discount_amount: number; // Số tiền được giảm trừ cụ thể
  discount_reason?: string;
  notes?: string;
}

// Giữ tương thích ngược với cấu hình pricing cũ
export interface TermCampusSubjectPricing {
  id: string;
  term_id: string;
  campus_id: string;
  subject_id: string;
  base_price?: number;
  discount_type?: 'percentage' | 'fixed_amount';
  discount_value?: number;
  final_price: number;
  total_sessions: number;
  session_rate: number;
  custom_session_rate?: number;
  override_pricing?: boolean;
  custom_course_fee?: number;
  custom_sessions?: number;
  is_offered_at_campus?: boolean;
}

export interface Facility {
  id: string;
  code?: string;
  name: string;
  campus_id: string;
  capacity: number;
  room_type?: 'classroom' | 'sports_hall' | 'pool' | 'art_music' | string;
  type?: 'classroom' | 'sports_hall' | 'pool' | 'art_music' | 'field' | 'studio' | 'hall' | 'music_hall' | 'art_studio' | string;
  floor_building?: string;
  equipment?: string;
  is_locked?: boolean;
  is_active?: boolean;
  note?: string;
  created_at?: string;
  updated_at?: string;
}

export interface TimeSlot {
  id: string;
  code: string;
  name: string;
  start_time: string;
  end_time: string;
  duration_minutes: number;
  days_of_week: string[];
  campus_id?: string;
  status: 'active' | 'inactive';
  notes?: string;
  slot_type?: 'after_school' | 'weekend' | string;
}

export type TeacherType = 'permanent' | 'visiting' | 'partner';

export type TeacherPayModel = 'per_session' | 'revenue_share' | 'none';

export interface TeacherContract {
  id: string; // uuid
  teacher_id: string;
  teacher_type: TeacherType;
  pay_model: TeacherPayModel;
  effective_from: string; // YYYY-MM-DD
  rate_per_period?: number;
  periods_per_session?: number;
  session_rate?: number;
  percentage_rate?: number;
  weekend_multiplier?: number;
  custom_subject_rates?: {
    subject_id: string;
    rate_per_period: number;
  }[];
  duration_rates?: Record<string, number>;
  note?: string;
  created_by?: string;
  created_at?: string;
}

export interface Teacher {
  id: string;
  user_id?: string;
  username?: string;
  code?: string; // Mã GV (VD: GV-PMH-001)
  name: string;
  phone: string;
  email: string;
  campus_id?: string; // Cơ sở hoạt động chính ('camp_pmh' | 'camp_pl' | 'all')
  type?: TeacherType; // Cơ hữu (Permanent) | Thỉnh giảng (Visiting) | Đối tác (Partner)
  teacher_type: TeacherType;
  default_rate_per_period?: number; // Định mức thù lao chuẩn 1 tiết (VD: 150,000 VNĐ/tiết)
  periods_per_session?: number; // Số tiết quy đổi trên 1 buổi học chuẩn (Mặc định: 2 tiết = 90 phút)
  weekend_multiplier?: number; // Hệ số phụ cấp ca cuối tuần T7/CN (Mặc định: 1.0, ví dụ 1.2 = +20%)
  custom_subject_rates?: {
    subject_id: string;
    rate_per_period: number; // Đơn giá tiết riêng nếu dạy môn đặc thù (VD: STEM/Robotics)
  }[];
  duration_rates?: Record<string, number>;
  bank_account?: {
    bank_name: string;
    account_number: string;
    account_holder: string;
  };
  fixed_rate_per_session: number; // for permanent (= default_rate_per_period * periods_per_session)
  percentage_rate: number; // for visiting (e.g. 60%)
  hire_date?: string; // Ngày vào làm (YYYY-MM-DD)
  notes?: string; // Ghi chú hồ sơ
  updated_at?: string;
  status: 'active' | 'inactive';
  subjects?: string[];
}

export interface TeacherAttendanceRecord {
  id: string;
  class_id: string;
  term_id: string;
  campus_id: string;
  session_date: string; // YYYY-MM-DD
  session_number: number; // Buổi thứ mấy của lớp
  periods_count: number; // Số tiết thực dạy trong buổi (Mặc định: 2 tiết)
  assigned_teacher_id: string; // Giáo viên phân công chính thức của lớp
  actual_teacher_id: string; // Giáo viên thực tế đứng lớp (chính thức hoặc dạy thay)
  is_substitute: boolean; // true nếu là ca dạy thay
  substitute_reason?: string; // Lý do dạy thay
  status: 'present' | 'late' | 'absent_excused' | 'absent_unexcused' | 'substitute';
  late_minutes?: number; // Số phút đi muộn (nếu status === 'late')
  check_in_time?: string; // Giờ vào lớp thực tế (VD: '16:55')
  rate_per_period: number; // Đơn giá tiết áp dụng tại thời điểm chấm công
  rate_applied?: number; // Đơn giá 1 buổi áp dụng theo định mức chuẩn (Cơ hữu: 300.000đ, Thỉnh giảng: 270.000đ)
  earned_amount?: number; // Thù lao ca dạy = 1 buổi * rate_applied
  recalculated_at?: string; // Thời điểm đồng bộ hồi tố
  total_payout: number; // Thành tiền buổi dạy
  verified_by?: string; // Học vụ xác nhận
  notes?: string; // Ghi chú (VD: "Cô Hương nghỉ ốm, Thầy Tuấn dạy thay 1 buổi")
  check_in_id?: string | null;
  check_in_method?: 'qr' | 'manual' | null;
  check_in_at?: string | null;
}

export interface TeacherCheckin {
  id: string;
  teacher_id: string;
  campus_id?: string | null;
  class_id?: string | null;
  session_date: string;
  checked_in_at: string;
  scheduled_start?: string | null;
  late_minutes?: number;
  status: 'on_time' | 'late' | 'no_class';
  method: 'qr' | 'manual';
  scanned_by?: string | null;
  scanner_name?: string | null;
  token_jti?: string | null;
  note?: string | null;
  created_at?: string;
}

export interface ExtracurricularClass {
  id: string;
  name: string;
  code?: string;
  term_id: string; // Khóa học gốc mở lớp (VD: Thu 2026)
  spanning_term_id?: string; // Khóa học vắt tiếp theo (VD: Xuân 2027)
  is_cross_term?: boolean; // Đánh dấu lớp vắt qua 2 khóa
  term_distribution?: {
    primary_term_sessions: number; // Số buổi ở khóa 1 (VD: 14)
    spanning_term_sessions: number; // Số buổi ở khóa 2 (VD: 10)
    secondary_teacher_1?: string;
    secondary_teacher_2?: string;
    secondary_teacher_3?: string;
    nanny_name?: string;
    supervisor_name?: string;
    medical_staff_name?: string;
  };
  campus_id: string;
  subject_id: string;
  facility_id: string;
  room_id?: string;
  time_slot_id: string;
  time_slot?: string;
  start_time?: string;
  end_time?: string;
  schedule?: string;
  schedules?: Array<{
    day_of_week?: number | string;
    start_time?: string;
    end_time?: string;
  }>;
  days_of_week?: string[]; // e.g. ['T2', 'T4'] - Exactly 2 days per class
  start_date?: string; // Ngày bắt đầu mở lớp (YYYY-MM-DD)
  end_date?: string; // Ngày kết thúc dự kiến (YYYY-MM-DD)
  standard_sessions?: number; // Số buổi chuẩn ban đầu của môn học trong khóa (VD: 24)
  primary_teacher_id: string;
  secondary_teacher_1?: string;
  secondary_teacher_2?: string;
  secondary_teacher_3?: string;
  nanny_name?: string;
  supervisor_name?: string;
  medical_staff_name?: string;
  max_students: number;
  current_students?: number;
  total_sessions: number; // Số buổi thực tế của lớp (VD: 18 hoặc 24)
  full_course_fee: number; // Học phí theo số buổi thực tế
  tuition_fee?: number; // Học phí chuẩn theo số buổi thực tế (tương thích schema)
  price_per_session: number;
  status: 'active' | 'completed' | 'canceled';
  allow_over_quota?: boolean;
}

export interface Student {
  id: string;
  code: string; // RY-2026-xxxxx or EXT-2026-xxxxx
  regular_student_code?: string; // Mã HS Chính Khóa (VD: RY2026-...)
  student_id_official?: string;
  previous_student_code?: string;
  name: string;
  normalized_name?: string;
  dob: string;
  birth_date?: string;
  date_of_birth?: string;
  grade_level?: string;
  student_type?: 'royal' | 'external';
  has_snack?: boolean; // Bánh sữa
  campus_id?: 'pmh' | 'pl'; // MÃ CƠ SỞ CHÍNH THỨC: 'pmh' | 'pl'
  gender: 'Nam' | 'Nữ';
  parent_name: string;
  parent_phone: string;
  parent_email?: string;
  email?: string;
  grade?: string;
  school_name?: string; // Royal School PMH / Royal School PL
  regular_class?: string; // 3A1, 2A1...
  class_name?: string; // 3A1, 2A1...
  is_royal_student: boolean; // true = eligible for snacks
  medical_notes?: string; // e.g. "Dị ứng đậu phộng, uống sữa không đường"
  current_classes?: string[];
  avatar_url?: string; // Hình thẻ học sinh 3x4 (URL hoặc base64, có thể tải lên sau)
  photo_stored_at?: string; // Vị trí thư mục Google Drive (VD: Google Drive: RoyalSchool_Drive_Storage_2026/01_TheHocVien/RY-2026-00001.jpg)
  drive_url?: string; // Link mở tệp trực tiếp trên Google Drive
  drive_file_id?: string; // Mã file Google Drive
  photo_updated_at?: string; // Ngày cập nhật hình thẻ
  status: 'active' | 'graduated' | 'dropped';
  created_at: string;
}

export type TeacherWorkSession = TeacherAttendanceRecord;

export type EnrollmentEndReason =
  | 'promoted'
  | 'finished'
  | 'dropped'
  | 'transferred'
  | 'canceled';

export interface Enrollment {
  id: string;
  student_id: string;
  class_id: string;
  registered_sessions: number | null;
  joined_date: string;
  start_date?: string | null;
  dropped_date?: string | null;
  end_date?: string | null;
  ended_on?: string | null;
  end_reason?: EnrollmentEndReason | null;
  enrolled_days_of_week?: string[];     // Mảng các thứ bé thực học (VD: ['T2'] thay vì ['T2', 'T4'])
  is_partial_schedule?: boolean;        // Đánh dấu học bán phần theo tuần (1 phần buổi trong tuần)
  status: 'trial' | 'active' | 'trial_dropped' | 'transferred' | 'completed' | 'dropped' | 'canceled' | 'cancelled';
  is_trial?: boolean;                    // Đánh dấu lớp này bắt đầu bằng học thử
  trial_session_date?: string;          // Ngày diễn ra buổi học thử đầu tiên
  trial_attended?: boolean;             // Buổi thử đã được điểm danh hay chưa
  trial_completed_action?: 'promoted' | 'dropped'; // Kết quả xử lý sau buổi thử
  trial_outcome?: 'promoted' | 'dropped'; // Kết quả sau buổi thử (tương thích ngược)
  trial_notes?: string;                 // Ghi chú đánh giá sau buổi học thử
  enrollment_type?: 'trial' | 'official';
  promoted_from_enrollment_id?: string;
  promoted_from_class_id?: string;
  promotion_batch_id?: string;
}

export interface InvoicePaymentRecord {
  id: string;
  payment_date: string;          // Ngày nộp tiền
  amount: number;                // Số tiền nộp trong đợt này
  payment_method: 'bank_transfer' | 'cash'; // Chuyển khoản / Tiền mặt
  payment_reference: string;     // Mã giao dịch ngân hàng / Mã sao kê
  receipt_drive_url?: string;    // Link chứng từ/sao kê lưu trên Google Drive
  receipt_stored_at?: string;    // Vị trí lưu trữ trên Google Drive: 04_HoaDonHocPhi
  verified_by: string;           // Kế toán xác nhận
  notes?: string;                // Ghi chú đợt đóng (VD: Đóng đợt 1 - 2.000.000đ)
}

export interface TuitionInvoice {
  id: string;
  invoice_code: string;
  student_id: string;
  class_id: string;
  gross_amount: number;
  credit_deducted: number; // deducted from makeup credit
  discount_amount?: number; // Số tiền ưu đãi giảm trừ (nếu có)
  net_payable: number;
  paid_amount: number;
  outstanding_amount: number;
  payment_status: 'paid' | 'partial' | 'unpaid' | 'cancelled' | 'trial_pending';
  due_date: string;
  vietqr_url?: string;
  payment_reference?: string;
  proof_image_url?: string;
  verified_by?: string;
  verified_at?: string;
  created_at: string;
  is_trial_pending?: boolean; // Tạm hoãn thu toàn khóa cho đến khi qua buổi học thử
  trial_fee?: number;         // Đơn giá 1 buổi thử (mặc định 0 nếu miễn phí thử)
  registered_sessions?: number; // Số buổi thực tế học sinh đăng ký
  total_class_sessions?: number; // Tổng số buổi chuẩn toàn khóa của lớp
  session_rate?: number;      // Đơn giá 1 buổi (Ceil) áp dụng
  start_date?: string;        // Ngày bắt đầu học chính thức (YYYY-MM-DD)
  enrolled_days_of_week?: string[]; // Mảng các thứ học sinh thực học (VD: ['T2'])
  is_partial_schedule?: boolean;    // Đánh dấu học bán phần theo tuần
  is_prorated?: boolean;      // Đánh dấu hóa đơn tính theo số buổi còn lại hoặc lịch riêng
  prorated_note?: string;     // Ghi chú minh bạch trên hóa đơn
  prepaid_deducted?: number;  // Số tiền trả trước được khấu trừ khi lên lớp
  is_manual_override?: boolean; // Đánh dấu chỉnh tay học phí / số buổi
  manual_override_reason?: string; // Lý do chỉnh tay học phí
  promotion_batch_id?: string; // Mã đợt lên lớp
  payment_history?: InvoicePaymentRecord[]; // Lịch sử các lần đóng tiền
}

export interface ClassSession {
  id: string;
  class_id: string;
  term_id?: string; // Ghi nhận chính xác buổi này thuộc Khóa nào (VD: Thu 2026 hoặc Xuân 2027)
  session_date: string;
  session_number: number;
  actual_teacher_id: string;
  is_substitute: boolean;
  snacks_allocated: number; // count of Royal students
  snacks_consumed: number; // Present Royal + Absent Unexcused Royal
  snacks_returned: number; // Absent Excused Royal
  status: 'scheduled' | 'completed' | 'canceled';
  recorded_by?: string;
  recorded_by_role?: string;
  session_note?: string;
  support_staff_duty?: {
    nanny_name?: string;
    nanny_status?: 'present' | 'absent' | 'substitute';
    nanny_substitute_name?: string;
    supervisor_name?: string;
    supervisor_status?: 'present' | 'absent' | 'substitute';
    supervisor_note?: string;
    medical_staff_name?: string;
    medical_status?: 'present' | 'absent' | 'substitute';
    medical_note?: string;
  };
}

export interface AttendanceRecord {
  id: string;
  session_id: string;
  class_id: string;
  student_id: string;
  session_date: string;
  status: 'present' | 'absent_excused' | 'absent_unexcused';
  note?: string;
  proof_file_name?: string;     // Tên file gốc (VD: don_xin_nghi_phep.jpg)
  proof_url?: string;           // URL xem ảnh cố định (Supabase Storage hoặc Drive link công khai)
  proof_base64?: string;        // Dữ liệu ảnh nén base64 lưu dự phòng nội bộ
  uploaded_at?: string;         // Thời gian upload
  uploaded_by?: string;         // Giáo viên/Nhân viên thực hiện
  recorded_by?: string;         // ID người thực hiện điểm danh
  recorded_by_role?: string;    // Vai trò người thực hiện điểm danh (teacher | nanny | supervisor...)
}

export interface CreditRedeemedInfo {
  target_term_id: string;        // Khóa sau được cấn trừ
  target_class_id: string;       // Lớp sau
  redemption_type: 'by_sessions' | 'by_amount'; // 'by_sessions' nếu rate_old >= rate_new, 'by_amount' nếu rate_old < rate_new
  applied_sessions?: number;     // Số buổi được bảo lưu (nếu rate_old >= rate_new)
  deducted_amount: number;       // Số tiền thực tế giảm trừ trên hóa đơn mới
  remaining_balance_due: number; // Số tiền phụ huynh cần đóng thêm (nếu có)
  redeemed_at: string;
  invoice_id?: string;
  invoice_code?: string;
}

export interface CreditNote {
  id: string;
  credit_code: string;                  // CRE-YYYY-XXXX
  student_id: string;
  student_name?: string;
  source_class_id: string;              // Lớp nguồn
  source_term_id?: string;              // Khóa học nguồn
  subject_id: string;
  term_id: string;
  consecutive_absent_sessions?: number; // Số buổi vắng liên tiếp (Bắt buộc >= 3)
  consecutive_absent_count: number;     // Số buổi vắng liên tiếp (Bắt buộc >= 3)
  absent_dates?: string[];              // Danh sách các ngày nghỉ liên tiếp
  consecutive_dates: string[];          // Danh sách các ngày nghỉ liên tiếp
  unit_price_old?: number;              // Đơn giá buổi cũ
  source_rate: number;                  // Đơn giá buổi cũ
  credit_rule: 'monetary' | 'sessions';
  total_credit_amount: number;          // Tổng tiền bảo lưu = Số buổi x unit_price_old
  transferred_sessions: number;
  issue_date: string;
  expiry_date: string;                  // 1 year from issue
  expires_at?: string;                  // Hạn 365 ngày
  status: 'available' | 'used' | 'expired' | 'cancelled' | 'issued' | 'applied';
  applied_class_id?: string;
  applied_at?: string;
  note?: string;
  // Dữ liệu khi cấn trừ vào khóa sau:
  redeemed_info?: CreditRedeemedInfo;
}

export type MakeupCredit = CreditNote;

export interface ClassTransfer {
  id: string;
  transfer_code?: string;
  student_id: string;
  from_class_id: string;
  to_class_id: string;
  remaining_sessions: number;
  old_session_rate: number;
  new_session_rate: number;
  surcharge_amount: number;
  surplus_amount?: number;
  surplus_handling?: 'standard_no_refund' | 'issue_credit_note' | 'convert_sessions';
  converted_sessions?: number;
  credit_note_id?: string;
  invoice_id?: string;
  reason?: string;
  notes?: string;
  transfer_date: string;
  created_by: string;
}

export type TransferRecord = ClassTransfer;

export interface TeacherPayrollSettlement {
  id: string;
  teacher_id: string;
  class_id: string; // Có thể lưu class_id cụ thể hoặc 'all' khi chốt toàn khóa
  term_id: string;
  campus_id?: string;
  taught_sessions: number;
  substitute_sessions: number;
  total_periods?: number;
  substitute_periods_added?: number;
  absent_periods_deducted?: number;
  class_revenue: number;
  calculation_type: 'fixed' | 'percentage' | 'period_rate' | 'session_rate';
  total_payroll: number;
  settled_date: string;
  is_settled: boolean;
  verified_by?: string;
  bank_reference?: string;
  notes?: string;
}

export interface RegisteredSubjectItem {
  subject_id: string;
  subject_name?: string;
  time_slot: string; // e.g. 'after_school' | 'sat_morning' | 'sat_afternoon' | 'sun_morning' | 'sun_afternoon'
  time_slot_label: string;
  estimated_fee: number;
}

export interface ParentRegistration {
  id: string;
  registration_code?: string;
  code?: string; // alias for registration_code
  reg_code?: string; // Supabase column name
  parent_name: string;
  parent_phone: string;
  parent_email?: string;
  student_name: string;
  student_dob: string;
  dob?: string; // alias for student_dob
  student_grade?: string;
  student_type?: 'royal' | 'external';
  current_school?: string; // current school of student
  current_class?: string; // alias for regular class
  desired_campus_id: string;
  campus_id?: string; // alias for desired_campus_id
  desired_term_id?: string;
  term_name?: string;
  desired_subject_id: string; // Primary subject for backward compat
  preferred_subject_id?: string; // alias for desired_subject_id
  desired_time_slot_type: 'after_school' | 'weekend';
  preferred_time_slot_id?: string; // alias
  registered_subjects?: RegisteredSubjectItem[]; // Multi-subject registrations with separate time slots
  selected_subjects?: any[]; // Multi-subject registrations JSON column in Supabase
  is_royal_student: boolean;
  is_royal?: boolean; // alias for is_royal_student
  medical_notes?: string;
  notes?: string;
  parent_notes?: string;
  estimated_fee?: number;
  total_estimated_fee?: number;
  discount_policy?: string;
  status: 'pending' | 'contacted' | 'enrolled' | 'partially_enrolled' | 'canceled';
  contact_notes?: string;
  student_id?: string;
  assigned_student_id?: string;
  linked_student_id?: string;
  assigned_class_id?: string;
  assigned_class_ids?: string[];
  assigned_student_code?: string;
  is_duplicate_lead?: boolean;
  duplicate_of_lead_id?: string;
  attachment_file_name?: string;
  attachment_url?: string;        // Link chứng từ đính kèm (giấy khai sinh, học bạ) trên Google Drive
  attachment_stored_at?: string;  // Vị trí lưu trữ Google Drive: 03_DonTuyenSinh
  created_at: string;
  submitted_at?: string;
}

export interface SystemNotification {
  id: string;
  type: 'debt_warning' | 'credit_expiring' | 'consecutive_absence' | 'enrollment_over_quota' | 'new_lead_registration' | 'drop_alert' | 'absence_alert' | 'new_registration';
  title: string;
  message: string;
  date: string;
  severity?: 'low' | 'medium' | 'high';
  read: boolean;
  metadata?: Record<string, any>;
}

export interface GoogleDriveSubfolders {
  student_photos: string;        // '01_TheHocVien' (Ảnh thẻ học viên 3x4)
  attendance_proofs: string;     // '02_MinhChungDiemDanh' (Minh chứng phép & y tế)
  admissions: string;            // '03_DonTuyenSinh' (Hồ sơ đăng ký từ phụ huynh)
  tuition_invoices: string;      // '04_HoaDonHocPhi' (Hóa đơn & chứng từ chuyển khoản)
  reports: string;               // '05_BaoCaoThongKe' (Báo cáo, thù lao & Excel xuất)
  backups: string;               // '06_SaoLuuHeThong' (Snapshot sao lưu hệ thống)
}

export interface CloudStorageConfig {
  provider: 'internal_base64' | 'google_drive' | 'onedrive' | 'local'; // Phương thức lưu trữ chính (Khuyên dùng: internal_base64)
  storage_mode?: 'internal_base64' | 'google_drive_webapp' | 'google_drive_folder';
  google_script_url?: string;      // Google Apps Script Web App Endpoint vượt rào cản auth
  drive_folder_id?: string;        // ID thư mục gốc Google Drive
  drive_folder_name: string;       // Tên thư mục gốc
  drive_root_url?: string;         // Link xem thư mục gốc trên Google Drive
  drive_storage_quota?: {
    used_bytes: number;
    total_bytes: number;
    used_label: string;
    total_label: string;
  };
  subfolders: GoogleDriveSubfolders;
  onedrive_folder_url?: string;    // Tương thích ngược
  auto_create_subfolders: boolean; // Tự động tạo thư mục con theo Tháng/Khóa học
  updated_at?: string;
  updated_by?: string;
}

export type LogActionType = 
  | 'AUTH_LOGIN_SUCCESS'      // Đăng nhập thành công
  | 'AUTH_LOGIN_FAILED'       // Đăng nhập thất bại (sai pass/bị khóa)
  | 'AUTH_LOGOUT'             // Đăng xuất
  | 'STUDENT_CREATE'          // Tạo hồ sơ học sinh
  | 'STUDENT_UPDATE'          // Cập nhật thông tin học sinh
  | 'STUDENT_DELETE'          // Xóa học sinh
  | 'CLASS_ASSIGN'            // Xếp lớp / ghi danh
  | 'CLASS_CREATE'            // Tạo lớp mới
  | 'CLASS_UPDATE'            // Cập nhật lớp học
  | 'ATTENDANCE_SAVE'         // Lưu điểm danh buổi
  | 'INVOICE_PAYMENT_COLLECT' // Gạch nợ / Thu học phí
  | 'CREDIT_ISSUE'            // Lập phiếu bảo lưu
  | 'CLASS_TRANSFER'          // Biến động chuyển lớp
  | 'DATABASE_RESET'          // Dọn sạch / Reset database
  | 'EXCEL_IMPORT'            // Import Master Excel
  | 'USER_CREATE'             // Tạo tài khoản nhân sự
  | 'USER_UPDATE'             // Cập nhật thông tin tài khoản
  | 'USER_LOCK'               // Khóa tài khoản nhân sự
  | 'USER_UNLOCK'             // Mở khóa tài khoản nhân sự
  | 'USER_DELETE'             // Xóa tài khoản nhân sự
  | 'USER_PERMISSION_UPDATE'  // Phân quyền RBAC tài khoản
  | 'USER_PASSWORD_CHANGE'    // Đổi mật khẩu
  | 'STORAGE_CONFIG_UPDATE'   // Cập nhật cấu hình lưu trữ Cloud
  | 'TEACHER_RATE_UPDATE'     // Cập nhật định mức thù lao tiết dạy giáo viên
  | 'TEACHER_PAYROLL_SETTLE'  // Xác nhận quyết toán chi trả thù lao giáo viên
  | 'TEACHER_CREATE'          // Thêm mới hồ sơ giáo viên
  | 'TEACHER_UPDATE'          // Cập nhật hồ sơ giáo viên
  | 'TEACHER_LOCK'            // Khóa hồ sơ & tài khoản giáo viên
  | 'TEACHER_UNLOCK'          // Mở khóa hồ sơ & tài khoản giáo viên
  | 'TEACHER_DELETE'          // Xóa hồ sơ giáo viên
  | 'TEACHER_CONTRACT_CHANGE' // Chuyển ngạch / Đổi mức lương giáo viên
  | 'TEACHER_ASSIGN_CLASSES'  // Phân công / Gỡ lớp giảng dạy cho giáo viên
  | 'TIME_SLOT_CREATE'        // Thêm khung giờ học
  | 'TIME_SLOT_UPDATE'        // Cập nhật khung giờ học
  | 'TIME_SLOT_DELETE'        // Xóa khung giờ học
  | 'TEACHER_CHECKIN_SCAN'    // Quét mã QR check-in giáo viên
  | 'TEACHER_CHECKIN_MANUAL'  // Check-in thủ công giáo viên
  | 'CLASS_PROMOTION'         // Lên lớp / Chuyển học sinh sang khóa mới
  | 'TUITION_MANUAL_OVERRIDE' // Sửa tay số buổi / học phí khi lên lớp
  | 'PAYROLL_REOPEN'          // Mở lại kỳ quyết toán lương GV để chỉnh sửa hồi tố
  | 'BACKUP_EXPORT';          // Sao lưu dữ liệu hệ thống

export interface ClassPromotionStudentItem {
  student_id: string;
  student_code: string;
  student_name: string;
  source_enrollment_id: string;
  new_enrollment_id?: string;
  invoice_id?: string;
  invoice_code?: string;
  action_status: 'promoted' | 'already_enrolled' | 'skipped_already_enrolled' | 'pending' | 'dropped';
  selected_days: string[];
  is_partial_schedule: boolean;
  start_date: string;
  end_date: string;
  calculated_sessions: number;
  final_sessions: number;
  session_rate: number;
  is_full_course_fee: boolean;
  calculated_gross_amount: number;
  final_gross_amount: number;
  discount_amount: number;
  credit_deducted: number;
  applied_credit_note_id?: string;
  prepaid_deducted: number;
  net_payable: number;
  is_manual_override: boolean;
  manual_override_reason?: string;
  old_term_debt_amount: number;
  has_active_reserve: boolean;
  formula_label: string;
}

export interface ClassPromotionHistoryRecord {
  id: string;
  batch_code: string;
  campus_id: string;
  source_term_id: string;
  source_class_id: string;
  source_class_name: string;
  target_term_id: string;
  target_class_id: string;
  target_class_name: string;
  subject_id: string;
  promoted_count: number;
  dropped_count: number;
  skipped_count: number;
  total_gross_amount: number;
  total_discount_amount: number;
  total_credit_deducted: number;
  total_prepaid_deducted: number;
  total_net_payable: number;
  items: ClassPromotionStudentItem[];
  created_by: string;
  created_by_name: string;
  created_by_role?: string;
  created_at: string;
}

export interface AuditLogRecord {
  id: string;
  timestamp: string;          // Thời gian chính xác (ISO String & Giờ VN)
  user_id: string;            // ID người thực hiện
  username: string;           // Tên đăng nhập (VD: 'admin', 'ketoan_pl')
  user_role: string;          // Vai trò (Super Admin, Kế toán, Giáo viên...)
  full_name: string;          // Tên đầy đủ nhân sự
  action: LogActionType;      // Mã hành động
  category: 'AUTH' | 'ACADEMIC' | 'FINANCE' | 'SYSTEM'; // Phân nhóm nghiệp vụ
  target_entity: string;      // Thực thể bị tác động (Học sinh, Lớp học, Hóa đơn...)
  target_id?: string;         // ID của đối tượng bị tác động (Mã HV, Mã Lớp, Số Hóa đơn...)
  description: string;        // Mô tả chi tiết hành động đọc được bằng tiếng Việt
  details?: {
    before?: any;             // Dữ liệu trước khi sửa (nếu là hành động Update/Delete)
    after?: any;              // Dữ liệu sau khi sửa
    ip_address?: string;      // Địa chỉ IP hoặc User-Agent thiết bị
    status?: 'success' | 'failed';
    [key: string]: any;
  };
}

export interface AttendanceEditLogRecord {
  id: string;
  class_id: string;
  session_date: string;
  student_id: string | null;
  target: 'student' | 'teacher';
  old_value: Record<string, any> | null;
  new_value: Record<string, any> | null;
  reason: string;
  class_ended: boolean;
  impact?: Record<string, any> | null;
  edited_by_name: string;
  created_at?: string;
}

export interface PayrollRateConfig {
  permanent_session_rate?: number;   // Đơn giá chuẩn / buổi cho GV Cơ Hữu (Mặc định: 300.000 đ/buổi)
  visiting_session_rate?: number;    // Đơn giá chuẩn / buổi cho GV Thỉnh Giảng (Mặc định: 270.000 đ/buổi)
  permanent_rate_per_period: number; // Đơn giá / tiết quy đổi cho GV Cơ Hữu (VD: 150.000 đ)
  visiting_rate_per_period: number;  // Đơn giá / tiết quy đổi cho GV Thỉnh Giảng (VD: 135.000 đ)
  periods_per_session: number;       // Số tiết chuẩn 1 buổi (Mặc định: 2 tiết)
  updated_at?: string;
  updated_by?: string;
}

export interface Holiday {
  id: string;
  title: string;
  start_date: string;
  end_date: string;
  campus_id: string | null; // null = Toàn trường, 'camp_pmh' = Phú Mỹ Hưng, 'camp_pl' = Phú Lâm
  academic_year: string;
  is_recurring: boolean;
  description: string;
  status: 'active' | 'inactive';
  created_at?: string;
  updated_at?: string;
}

export interface AppStore {
  users: AppUser[];
  campuses: Campus[];
  terms: AcademicTerm[];
  subjectCategories: SubjectCategory[];
  subjects: Subject[];
  termSubjects: TermSubjectConfig[];
  campusPricings: CampusTermPricing[];
  pricings: TermCampusSubjectPricing[];
  facilities: Facility[];
  holidays?: Holiday[];
  timeSlots: TimeSlot[];
  teachers: Teacher[];
  teacherContracts?: TeacherContract[];
  classes: ExtracurricularClass[];
  students: Student[];
  enrollments: Enrollment[];
  invoices: TuitionInvoice[];
  sessions: ClassSession[];
  teacherAttendance?: TeacherAttendanceRecord[];
  teacherCheckins?: TeacherCheckin[];
  attendance: AttendanceRecord[];
  attendanceRecords?: AttendanceRecord[];
  makeupCredits: MakeupCredit[];
  transfers: ClassTransfer[];
  promotionHistories?: ClassPromotionHistoryRecord[];
  payrollSettlements: TeacherPayrollSettlement[];
  payrollRateConfig?: PayrollRateConfig;
  parentRegistrations: ParentRegistration[];
  notifications: SystemNotification[];
  auditLogs: AuditLogRecord[];
  attendanceEditLogs?: AttendanceEditLogRecord[];
  telecomConfig: {
    zaloZnsEnabled: boolean;
    smsBrandnameEnabled: boolean;
    emailEnabled: boolean;
    brandName: string;
  };
  supabaseConfig: {
    url: string;
    anonKey: string;
    isConnected: boolean;
  };
  cloudStorageConfig?: CloudStorageConfig;
}

