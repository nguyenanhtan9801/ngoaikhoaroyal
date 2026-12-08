import * as XLSX from 'xlsx';

export interface PartnershipReportItem {
  stt: number;
  studentCode: string;
  studentName: string;
  regularClass: string;
  subjectName: string;
  sessions: number | null;
  attendedSessions: number;
  absentExcusedCount?: number;
  absentUnexcusedCount?: number;
  ratePerSession: number;
  tuitionBySessions: number | null;
  paidAmount: number;
  remainingDebt: number | null;
  overpaidAmount?: number;
  invoiceCount: number;
  hasMultipleInvoices: boolean;
  missingRegisteredSessions: boolean;
  // Tương thích ngược nếu caller cũ truyền standardCourseFee / actualPaidAmount
  standardCourseFee?: number;
  actualPaidAmount?: number;
  note: string;
}

const formatVNDPlain = (amount: number): string =>
  `${new Intl.NumberFormat('vi-VN').format(Math.round(amount || 0))} đ`;

export function exportPartnershipExcel(params: {
  campusName: string;
  campusCode?: string;
  subjectName: string;
  termName: string;
  termPeriodText: string;
  fromDateVN?: string;
  toDateVN?: string;
  academicYear: string;
  classScheduleGroup: string; // VD: "LỚP THỨ 2 - THỨ 4"
  items: PartnershipReportItem[];
  ratioA?: number; // 0.5 (50%)
  ratioB?: number; // 0.5 (50%)
  standardSessionsCount?: number;
  partyAName?: string;
  partyBName?: string;
  fileName?: string;
}) {
  const ratioA = params.ratioA ?? 0.5;
  const ratioB = params.ratioB ?? 0.5;
  const pctA = Math.round(ratioA * 10000) / 100;
  const pctB = Math.round(ratioB * 10000) / 100;

  const dateRangeHeadline =
    params.fromDateVN && params.toDateVN
      ? `TỪ NGÀY ${params.fromDateVN} ĐẾN NGÀY ${params.toDateVN}`
      : `${params.termName.toUpperCase()}, TỪ ${params.termPeriodText} - TẠI ROYAL SCHOOL (NH ${params.academicYear})`;

  const rows: any[][] = [
    ['CÔNG TY CP ĐT PT GD QUỐC TẾ HOÀNG GIA'],
    ['TRUNG TÂM QUẢN LÝ HỌC VỤ - DỊCH VỤ'],
    [],
    [
      `DANH SÁCH HỌC SINH NGOẠI KHOÁ PHỔ THÔNG MÔN ${params.subjectName.toUpperCase()} - ${params.campusName.toUpperCase()}`,
    ],
    [dateRangeHeadline],
    [],
    [params.classScheduleGroup],
    [
      'STT',
      'MSHS',
      'HỌ TÊN',
      'LỚP',
      'MÔN',
      'SỐ BUỔI HỌC',
      'ĐÃ HỌC',
      'HỌC PHÍ/BUỔI',
      'HP THEO SỐ BUỔI',
      'ĐÃ THU',
      'CÒN NỢ',
      'GHI CHÚ',
    ],
  ];

  let totalTuitionBySessions = 0;
  let totalPaid = 0;
  let totalDebt = 0;
  let totalOverpaid = 0;

  params.items.forEach((item, index) => {
    const hasSessions = item.sessions !== null && item.sessions !== undefined;
    const tuition =
      hasSessions && item.tuitionBySessions !== null
        ? Number(item.tuitionBySessions) || 0
        : null;
    const paid = Number(item.paidAmount) || 0;
    const rawDiff = tuition !== null ? tuition - paid : null;
    const debt =
      rawDiff !== null
        ? item.remainingDebt !== null
          ? Math.max(0, Number(item.remainingDebt) || 0)
          : Math.max(0, rawDiff)
        : null;
    const overpaid =
      rawDiff !== null
        ? item.overpaidAmount !== undefined
          ? Math.max(0, Number(item.overpaidAmount) || 0)
          : Math.max(0, -rawDiff)
        : 0;

    if (tuition !== null) totalTuitionBySessions += tuition;
    totalPaid += paid;
    if (debt !== null) totalDebt += debt;
    totalOverpaid += overpaid;

    const attendedLabel = `${Number(item.attendedSessions) || 0}/${hasSessions ? item.sessions : '—'}`;
    const noteText =
      overpaid > 0 && !String(item.note || '').toLowerCase().includes('thu dư')
        ? [item.note, `Thu dư ${formatVNDPlain(overpaid)}`].filter(Boolean).join(' • ')
        : item.note || '';

    rows.push([
      index + 1,
      item.studentCode,
      item.studentName,
      item.regularClass,
      item.subjectName,
      hasSessions ? Number(item.sessions) : '—',
      attendedLabel,
      Number(item.ratePerSession) || 0,
      tuition !== null ? tuition : '—',
      paid,
      debt !== null ? debt : '—',
      noteText,
    ]);
  });

  const amountA = Math.round(totalPaid * ratioA);
  const amountB = Math.round(totalPaid * ratioB);

  // Chân bảng tổng kết
  rows.push([]);
  rows.push([
    '',
    '',
    '',
    '',
    '',
    '',
    '',
    'TỔNG',
    totalTuitionBySessions,
    totalPaid,
    totalDebt,
    totalOverpaid > 0 ? `Tổng thu dư: ${formatVNDPlain(totalOverpaid)}` : '',
  ]);
  rows.push([
    '',
    '',
    '',
    '',
    '',
    '',
    '',
    '',
    `SỐ TIỀN ${params.partyAName || 'BÊN A'} ĐƯỢC HƯỞNG (${pctA}%)`,
    amountA,
    '',
    '',
  ]);
  rows.push([
    '',
    '',
    '',
    '',
    '',
    '',
    '',
    '',
    `SỐ TIỀN ${params.partyBName || 'BÊN B'} ĐƯỢC HƯỞNG (${pctB}%)`,
    amountB,
    '',
    '',
  ]);

  const ws = XLSX.utils.aoa_to_sheet(rows);

  // Gộp ô cho các dòng tiêu đề báo cáo
  ws['!merges'] = [
    { s: { r: 0, c: 0 }, e: { r: 0, c: 4 } },
    { s: { r: 1, c: 0 }, e: { r: 1, c: 4 } },
    { s: { r: 3, c: 0 }, e: { r: 3, c: 11 } },
    { s: { r: 4, c: 0 }, e: { r: 4, c: 11 } },
    { s: { r: 6, c: 0 }, e: { r: 6, c: 11 } },
  ];

  // Định dạng số có dấu phân cách hàng nghìn cho các cột số
  const dataStartRow = 8; // Dòng đầu tiên của danh sách học sinh (0-indexed)
  const totalEndRow = rows.length - 1;
  for (let r = dataStartRow; r <= totalEndRow; r++) {
    for (const c of [5, 7, 8, 9, 10]) {
      const cellRef = XLSX.utils.encode_cell({ r, c });
      const cell = ws[cellRef];
      if (cell && typeof cell.v === 'number') {
        cell.z = '#,##0';
      }
    }
  }

  // Đặt độ rộng cột tương ứng
  ws['!cols'] = [
    { wch: 6 },  // STT
    { wch: 15 }, // MSHS
    { wch: 26 }, // HỌ TÊN
    { wch: 10 }, // LỚP
    { wch: 18 }, // MÔN
    { wch: 13 }, // SỐ BUỔI HỌC
    { wch: 11 }, // ĐÃ HỌC
    { wch: 15 }, // HỌC PHÍ/BUỔI
    { wch: 18 }, // HP THEO SỐ BUỔI
    { wch: 16 }, // ĐÃ THU
    { wch: 16 }, // CÒN NỢ
    { wch: 38 }, // GHI CHÚ
  ];

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Đối Soát Quyết Toán');

  let resolvedFileName = params.fileName;
  if (!resolvedFileName) {
    const campusSlug = params.campusCode || (params.campusName || 'RoyalSchool').replace(/\s+/g, '_');
    const fromDash = (params.fromDateVN || '').replace(/\//g, '-');
    const toDash = (params.toDateVN || '').replace(/\//g, '-');
    resolvedFileName =
      fromDash && toDash
        ? `DoiSoat_${campusSlug}_${fromDash}_${toDash}.xlsx`
        : `DoiSoat_${campusSlug}.xlsx`;
  }

  XLSX.writeFile(wb, resolvedFileName);
}
