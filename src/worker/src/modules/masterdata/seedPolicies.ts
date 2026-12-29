import type { QueryExecutor } from '../../db/client';
import type { ComplianceRule, RegimeCode } from './types';

export const MVP_REGIMES: RegimeCode[] = [
  {
    code: 'A11',
    direction: 'IMPORT',
    nameVi: 'Nhập kinh doanh tiêu dùng',
    descriptionVi: 'Hàng hóa nhập khẩu để tiêu dùng hoặc kinh doanh thương mại (MVP Phase 1).',
    isMvpEnabled: true,
  },
  {
    code: 'A12',
    direction: 'IMPORT',
    nameVi: 'Nhập kinh doanh sản xuất',
    descriptionVi: 'Nguyên liệu, vật tư, máy móc nhập khẩu phục vụ sản xuất trong nước (MVP Phase 1).',
    isMvpEnabled: true,
  },
  {
    code: 'B11',
    direction: 'EXPORT',
    nameVi: 'Xuất kinh doanh',
    descriptionVi: 'Hàng hóa xuất khẩu theo hợp đồng mua bán thương mại (MVP Phase 1).',
    isMvpEnabled: true,
  },
];

export const MVP_COMPLIANCE_RULES: ComplianceRule[] = [
  {
    id: 'rule-led-qcvn19',
    hsPrefix: '9405',
    ruleType: 'QUALITY_INSPECTION',
    authority: 'Bộ Khoa học và Công nghệ (BKHCN)',
    legalBasis: 'QCVN 19:2019/BKHCN & QĐ 04/2017/QĐ-TTg',
    titleVi: 'Kiểm tra chất lượng & dán nhãn năng lượng đèn LED',
    requirementVi:
      'Sản phẩm chiếu sáng LED thuộc nhóm 9405 phải chứng nhận hợp quy tương thích điện từ (QCVN 19:2019/BKHCN) và kiểm tra hiệu suất năng lượng tối thiểu trước khi thông quan.',
    severity: 'WARNING',
    keywords: ['led', 'đèn', 'luminaire', 'chiếu sáng'],
    active: true,
  },
  {
    id: 'rule-lamp-8539',
    hsPrefix: '8539',
    ruleType: 'ENERGY_EFFICIENCY',
    authority: 'Bộ Công Thương / BKHCN',
    legalBasis: 'QCVN 19:2019/BKHCN & Thông tư 36/2016/TT-BCT',
    titleVi: 'Dán nhãn năng lượng & hợp quy bóng đèn LED',
    requirementVi:
      'Bóng đèn LED và đèn huỳnh quang compact nhóm 8539 cần thử nghiệm hiệu suất năng lượng và công bố dán nhãn năng lượng.',
    severity: 'WARNING',
    keywords: ['led', 'lamp', 'bóng đèn'],
    active: true,
  },
  {
    id: 'rule-power-8504',
    hsPrefix: '8504',
    ruleType: 'ELECTRICAL_SAFETY',
    authority: 'Bộ Khoa học và Công nghệ (BKHCN)',
    legalBasis: 'QCVN 4:2009/BKHCN & QĐ 2711/QĐ-BKHCN',
    titleVi: 'Kiểm tra an toàn điện thiết bị nguồn / biến áp',
    requirementVi:
      'Kiểm tra xem bộ nguồn / biến áp nhóm 8504 có thuộc danh mục hàng hóa nhóm 2 phải kiểm tra chất lượng theo QCVN 4:2009/BKHCN.',
    severity: 'INFO',
    keywords: ['adapter', 'driver', 'nguồn', 'transformer'],
    active: true,
  },
  {
    id: 'rule-measuring-9027',
    hsPrefix: '9027',
    ruleType: 'METROLOGY',
    authority: 'Tổng cục Tiêu chuẩn Đo lường Chất lượng',
    legalBasis: 'Thông tư 23/2013/TT-BKHCN & Thông tư 07/2019/TT-BKHCN',
    titleVi: 'Phê duyệt mẫu / kiểm định phương tiện đo phân tích lý hóa',
    requirementVi:
      'Thiết bị phân tích lý hóa nhóm 9027 nếu thuộc danh mục phương tiện đo nhóm 2 cần thực hiện phê duyệt mẫu hoặc kiểm định đo lường.',
    severity: 'WARNING',
    keywords: ['spectrometer', 'analyzer', 'quang phổ', 'phân tích'],
    active: true,
  },
  {
    id: 'rule-measuring-9030',
    hsPrefix: '9030',
    ruleType: 'METROLOGY',
    authority: 'Tổng cục Tiêu chuẩn Đo lường Chất lượng',
    legalBasis: 'Thông tư 23/2013/TT-BKHCN',
    titleVi: 'Kiểm tra đo lường thiết bị đo điện tử',
    requirementVi:
      'Thiết bị đo lường đại lượng điện nhóm 9030 cần đối chiếu danh mục phương tiện đo nhóm 2 phải kiểm định/hiệu chuẩn.',
    severity: 'INFO',
    keywords: ['oscilloscope', 'multimeter', 'đo điện'],
    active: true,
  },
  {
    id: 'rule-measuring-9031',
    hsPrefix: '9031',
    ruleType: 'METROLOGY',
    authority: 'Tổng cục Tiêu chuẩn Đo lường Chất lượng',
    legalBasis: 'Thông tư 23/2013/TT-BKHCN',
    titleVi: 'Kiểm tra đo lường dụng cụ đo kiểm cơ khí / quang học',
    requirementVi:
      'Dụng cụ, máy đo kiểm nhóm 9031 cần kiểm tra yêu cầu phê duyệt mẫu phương tiện đo (nếu áp dụng).',
    severity: 'INFO',
    keywords: ['measuring', 'gauge', 'đo kiểm'],
    active: true,
  },
  {
    id: 'rule-used-machinery-qd18',
    hsPrefix: '84',
    ruleType: 'USED_MACHINERY',
    authority: 'Bộ Khoa học và Công nghệ (BKHCN)',
    legalBasis: 'Quyết định 18/2019/QĐ-TTg',
    titleVi: 'Điều kiện nhập khẩu máy móc, thiết bị đã qua sử dụng',
    requirementVi:
      'Nếu hàng hóa là máy móc đã qua sử dụng: tuổi thiết bị không vượt quá 10 năm và phải có chứng thư giám định của tổ chức giám định được chỉ định theo QĐ 18/2019/QĐ-TTg.',
    severity: 'BLOCKER',
    keywords: ['used', 'second-hand', 'đã qua sử dụng', 'cũ'],
    active: true,
  },
  {
    id: 'rule-labeling-nd43',
    hsPrefix: '*',
    ruleType: 'LABELING',
    authority: 'Tổng cục Hải quan / Quản lý thị trường',
    legalBasis: 'Nghị định 43/2017/NĐ-CP & Nghị định 111/2021/NĐ-CP',
    titleVi: 'Quy định ghi nhãn hàng hóa nhập khẩu',
    requirementVi:
      'Hàng hóa nhập khẩu phải có nhãn gốc và nhãn phụ tiếng Việt thể hiện tên hàng, xuất xứ hàng hóa, tên/địa chỉ tổ chức chịu trách nhiệm trước khi lưu thông.',
    severity: 'INFO',
    keywords: [],
    active: true,
  },
];

export function findMatchingComplianceRules(
  hs8: string,
  rules: ComplianceRule[] = MVP_COMPLIANCE_RULES,
): ComplianceRule[] {
  return rules.filter(
    (rule) =>
      rule.active &&
      (rule.hsPrefix === '' || rule.hsPrefix === '*' || hs8.startsWith(rule.hsPrefix)),
  );
}

/**
 * Seeds MVP regimes and compliance rules into shared.regime_codes and shared.compliance_rules.
 */
export async function seedMvpPolicies(db: QueryExecutor): Promise<void> {
  for (const regime of MVP_REGIMES) {
    await db.query(
      `INSERT INTO shared.regime_codes (code, direction, name_vi, description_vi, is_mvp_enabled)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (code) DO UPDATE SET
         direction = EXCLUDED.direction,
         name_vi = EXCLUDED.name_vi,
         description_vi = EXCLUDED.description_vi,
         is_mvp_enabled = EXCLUDED.is_mvp_enabled`,
      [regime.code, regime.direction, regime.nameVi, regime.descriptionVi, regime.isMvpEnabled],
    );
  }

  for (const rule of MVP_COMPLIANCE_RULES) {
    await db.query(
      `INSERT INTO shared.compliance_rules (
         id, hs_prefix, rule_type, authority, legal_basis, title_vi, requirement_vi, severity, keywords, active, updated_at
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10, NOW())
       ON CONFLICT (id) DO UPDATE SET
         hs_prefix = EXCLUDED.hs_prefix,
         rule_type = EXCLUDED.rule_type,
         authority = EXCLUDED.authority,
         legal_basis = EXCLUDED.legal_basis,
         title_vi = EXCLUDED.title_vi,
         requirement_vi = EXCLUDED.requirement_vi,
         severity = EXCLUDED.severity,
         keywords = EXCLUDED.keywords,
         active = EXCLUDED.active,
         updated_at = NOW()`,
      [
        rule.id,
        rule.hsPrefix,
        rule.ruleType,
        rule.authority,
        rule.legalBasis,
        rule.titleVi,
        rule.requirementVi,
        rule.severity,
        JSON.stringify(rule.keywords),
        rule.active,
      ],
    );
  }
}
