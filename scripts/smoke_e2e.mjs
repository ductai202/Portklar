#!/usr/bin/env node
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ExcelJS from 'exceljs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

/**
 * Minimal in-memory QueryExecutor covering the SQL statements executed by
 * identity, masterdata, shipments, rules, AI orchestrator, and export routes.
 */
function createInMemoryDb() {
  const tenants = [];
  const users = [];
  const clients = [];
  const tariffItems = new Map();
  const tenantMemory = [];
  const shipments = [];
  const documents = [];
  const lineItems = [];
  const warnings = [];

  const nowIso = () => new Date().toISOString();

  return {
    async query(sql, params = []) {
      const normalized = sql.replace(/\s+/g, ' ').trim();

      // --- Identity ---
      if (normalized.startsWith('SELECT id FROM identity.users WHERE email = $1')) {
        const email = String(params[0]).toLowerCase();
        return users.filter((u) => u.email.toLowerCase() === email).map((u) => ({ id: u.id }));
      }

      if (normalized.startsWith('WITH new_tenant AS ( INSERT INTO identity.tenants')) {
        const tenantRow = {
          id: params[0],
          name: params[1],
          tax_code: params[2] ?? null,
          created_at: nowIso(),
        };
        tenants.push(tenantRow);
        const userRow = {
          id: params[3],
          tenant_id: params[0],
          email: params[4],
          password_hash: params[5],
          full_name: params[6] ?? null,
          role: params[7] ?? 'Admin',
          created_at: nowIso(),
        };
        users.push(userRow);
        return [userRow];
      }

      if (normalized.startsWith('INSERT INTO identity.tenants')) {
        const row = {
          id: params[0],
          name: params[1],
          tax_code: params[2] ?? null,
          created_at: nowIso(),
        };
        tenants.push(row);
        return [row];
      }

      if (normalized.startsWith('INSERT INTO identity.users')) {
        const row = {
          id: params[0],
          tenant_id: params[1],
          email: params[2],
          password_hash: params[3],
          full_name: params[4] ?? null,
          role: params[5] ?? 'Admin',
          created_at: nowIso(),
        };
        users.push(row);
        return [row];
      }

      if (normalized.startsWith('SELECT id FROM identity.clients WHERE tenant_id = $1 AND tax_code = $2')) {
        return clients
          .filter((c) => c.tenant_id === params[0] && c.tax_code === params[1])
          .map((c) => ({ id: c.id }));
      }

      if (normalized.startsWith('INSERT INTO identity.clients')) {
        const row = {
          id: params[0],
          tenant_id: params[1],
          name: params[2],
          tax_code: params[3],
          address: params[4] ?? null,
          contact_email: params[5] ?? null,
          created_at: nowIso(),
        };
        clients.push(row);
        return [row];
      }

      if (normalized.startsWith('SELECT id FROM identity.clients WHERE id = $1 AND tenant_id = $2')) {
        return clients
          .filter((c) => c.id === params[0] && c.tenant_id === params[1])
          .map((c) => ({ id: c.id }));
      }

      // --- Masterdata ---
      if (normalized.startsWith('INSERT INTO shared.tariff_items')) {
        // Multi-row upsert: 8 params per row
        for (let i = 0; i < params.length; i += 8) {
          const hs8 = String(params[i]);
          let ftaRates = params[i + 6];
          if (typeof ftaRates === 'string') {
            try {
              ftaRates = JSON.parse(ftaRates);
            } catch {
              ftaRates = {};
            }
          }
          tariffItems.set(hs8, {
            hs8,
            description_vi: params[i + 1],
            description_en: params[i + 2] ?? null,
            unit: params[i + 3] ?? null,
            mfn_rate: params[i + 4] ?? null,
            vat_rate: params[i + 5] ?? null,
            fta_rates: ftaRates ?? {},
            version_year: params[i + 7],
            updated_at: nowIso(),
          });
        }
        return [];
      }

      if (normalized.includes('FROM shared.tariff_items WHERE hs8 = ANY($1)')) {
        const wanted = Array.isArray(params[0]) ? params[0] : [];
        return wanted
          .map((code) => tariffItems.get(code))
          .filter(Boolean)
          .map((t) => ({
            hs8: t.hs8,
            mfn_rate: t.mfn_rate,
            vat_rate: t.vat_rate,
            fta_rates: t.fta_rates,
          }));
      }

      if (normalized.includes('FROM shared.tariff_items') && normalized.includes('LIMIT')) {
        return Array.from(tariffItems.values()).slice(0, 10).map((t) => ({
          ...t,
          rank_score: 0.9,
        }));
      }

      if (normalized.includes('FROM shared.compliance_rules')) {
        return [];
      }

      if (normalized.includes('FROM tenant_memory.entries')) {
        const tenantId = params[0];
        return tenantMemory
          .filter((m) => m.tenant_id === tenantId)
          .slice(0, 10)
          .map((m) => ({ ...m, score: 0.9 }));
      }

      if (normalized.startsWith('INSERT INTO tenant_memory.entries')) {
        for (let i = 0; i < params.length; i += 12) {
          tenantMemory.push({
            id: params[i],
            tenant_id: params[i + 1],
            client_id: params[i + 2],
            source_type: params[i + 3],
            declaration_no: params[i + 4],
            direction: params[i + 5],
            regime_code: params[i + 6],
            product_description: params[i + 7],
            normalized_text: params[i + 8],
            hs8: params[i + 9],
            mfn_rate: params[i + 10],
            vat_rate: params[i + 11],
            created_at: nowIso(),
          });
        }
        return [];
      }

      // --- Shipments ---
      if (normalized.startsWith('INSERT INTO shipments.shipments')) {
        const row = {
          id: params[0],
          tenant_id: params[1],
          client_id: params[2],
          reference_no: params[3],
          direction: params[4],
          regime_code: params[5],
          status: params[6],
          incoterms: params[7] ?? null,
          currency: params[8],
          exchange_rate: null,
          header_data: {},
          progress_pct: params[9] ?? 0,
          created_by: params[10] ?? null,
          approved_by: null,
          approved_at: null,
          created_at: nowIso(),
          updated_at: nowIso(),
        };
        shipments.push(row);
        return [row];
      }

      if (
        normalized.startsWith('SELECT id FROM shipments.shipments WHERE id = $1 AND tenant_id = $2')
      ) {
        return shipments
          .filter((s) => s.id === params[0] && s.tenant_id === params[1])
          .map((s) => ({ id: s.id }));
      }

      if (
        normalized.includes('FROM shipments.shipments') &&
        normalized.includes('WHERE id = $1 AND tenant_id = $2')
      ) {
        return shipments.filter((s) => s.id === params[0] && s.tenant_id === params[1]);
      }

      if (normalized.startsWith('INSERT INTO shipments.documents')) {
        const row = {
          id: params[0],
          tenant_id: params[1],
          shipment_id: params[2],
          file_name: params[3],
          r2_key: params[4],
          content_type: params[5],
          size_bytes: params[6],
          doc_group: params[7],
          doc_type: params[8],
          parsed_data: null,
          created_at: nowIso(),
        };
        documents.push(row);
        return [row];
      }

      if (normalized.includes('FROM shipments.documents WHERE shipment_id = $1 AND tenant_id = $2')) {
        return documents.filter((d) => d.shipment_id === params[0] && d.tenant_id === params[1]);
      }

      if (normalized.startsWith('UPDATE shipments.shipments SET status = \'UPLOADED\'')) {
        const s = shipments.find((x) => x.id === params[2] && x.tenant_id === params[3]);
        if (s) {
          s.status = 'UPLOADED';
          s.progress_pct = params[0];
          s.header_data = JSON.parse(params[1]);
          s.updated_at = nowIso();
        }
        return [];
      }

      if (normalized.startsWith('UPDATE shipments.shipments SET status = \'PROCESSING\'')) {
        const s = shipments.find((x) => x.id === params[2] && x.tenant_id === params[3]);
        if (s) {
          s.status = 'PROCESSING';
          s.progress_pct = params[0];
          s.header_data = JSON.parse(params[1]);
          s.updated_at = nowIso();
        }
        return [];
      }

      if (normalized.startsWith('UPDATE shipments.shipments SET status = \'READY_FOR_REVIEW\'')) {
        const s = shipments.find((x) => x.id === params[6] && x.tenant_id === params[7]);
        if (s) {
          s.status = 'READY_FOR_REVIEW';
          s.progress_pct = params[0];
          s.regime_code = params[1];
          s.incoterms = params[2];
          s.currency = params[3];
          s.exchange_rate = params[4];
          s.header_data = JSON.parse(params[5]);
          s.updated_at = nowIso();
        }
        return [];
      }

      if (normalized.startsWith('UPDATE shipments.shipments SET status = \'APPROVED\'')) {
        const s = shipments.find((x) => x.id === params[1] && x.tenant_id === params[2]);
        if (s) {
          s.status = 'APPROVED';
          s.approved_by = params[0];
          s.approved_at = nowIso();
          s.updated_at = nowIso();
        }
        return [];
      }

      if (normalized.startsWith('UPDATE shipments.shipments SET status = \'EXPORTED\'')) {
        const s = shipments.find(
          (x) => x.id === params[0] && x.tenant_id === params[1] && x.status === 'APPROVED',
        );
        if (s) {
          s.status = 'EXPORTED';
          s.updated_at = nowIso();
        }
        return [];
      }

      if (normalized.startsWith('DELETE FROM shipments.warnings WHERE shipment_id = $1 AND tenant_id = $2')) {
        for (let i = warnings.length - 1; i >= 0; i--) {
          if (warnings[i].shipment_id === params[0] && warnings[i].tenant_id === params[1]) {
            warnings.splice(i, 1);
          }
        }
        return [];
      }

      if (normalized.startsWith('DELETE FROM shipments.line_items WHERE shipment_id = $1 AND tenant_id = $2')) {
        for (let i = lineItems.length - 1; i >= 0; i--) {
          if (lineItems[i].shipment_id === params[0] && lineItems[i].tenant_id === params[1]) {
            lineItems.splice(i, 1);
          }
        }
        return [];
      }

      if (normalized.startsWith('INSERT INTO shipments.line_items')) {
        for (let i = 0; i < params.length; i += 21) {
          lineItems.push({
            id: params[i],
            tenant_id: params[i + 1],
            shipment_id: params[i + 2],
            line_no: params[i + 3],
            description_raw: params[i + 4],
            description_vi: params[i + 5],
            origin_country: params[i + 6],
            quantity: params[i + 7],
            unit: params[i + 8],
            unit_price: params[i + 9],
            invoice_value: params[i + 10],
            currency: params[i + 11],
            allocated_charge_vnd: params[i + 12],
            hs8_proposed: params[i + 13],
            hs8_final: params[i + 14],
            mfn_rate: params[i + 15],
            vat_rate: params[i + 16],
            fta_code: null,
            classification_tier: params[i + 17],
            confidence: params[i + 18],
            rationale: params[i + 19],
            metadata: JSON.parse(params[i + 20]),
            created_at: nowIso(),
            updated_at: nowIso(),
          });
        }
        return [];
      }

      if (normalized.startsWith('INSERT INTO shipments.warnings')) {
        for (let i = 0; i < params.length; i += 8) {
          warnings.push({
            id: params[i],
            tenant_id: params[i + 1],
            shipment_id: params[i + 2],
            line_item_id: params[i + 3],
            code: params[i + 4],
            severity: params[i + 5],
            message_vi: params[i + 6],
            legal_basis: params[i + 7],
            resolved: false,
            created_at: nowIso(),
          });
        }
        return [];
      }

      if (normalized.includes('FROM shipments.line_items WHERE shipment_id = $1 AND tenant_id = $2')) {
        return lineItems
          .filter((l) => l.shipment_id === params[0] && l.tenant_id === params[1])
          .sort((a, b) => a.line_no - b.line_no);
      }

      if (normalized.includes('FROM shipments.warnings WHERE shipment_id = $1 AND tenant_id = $2')) {
        return warnings.filter((w) => w.shipment_id === params[0] && w.tenant_id === params[1]);
      }

      console.error('Unhandled SQL in smoke_e2e InMemoryDb:', normalized);
      throw new Error(`Unhandled SQL in smoke_e2e InMemoryDb: ${normalized}`);
    },
  };
}

function createDeterministicMockLlm() {
  return {
    async embed(texts) {
      return texts.map(() => [0.1, 0.2, 0.3, 0.4]);
    },
    async generateJson(req) {
      const attachmentName = req.attachments?.[0]?.filename ?? '';
      if (attachmentName.includes('1C26TYY')) {
        return {
          items: [
            {
              invoiceNo: '00001234',
              description: 'Phí THC + D/O + Cước nội địa (1C26TYY)',
              amountVnd: 2540000,
              vatVnd: 203200,
            },
          ],
        };
      }
      if (req.attachments && req.attachments.length > 0) {
        return {
          header: {
            invoiceNo: 'INV-E2E-2026-001',
            incoterms: 'EXW',
            currency: 'USD',
            exchangeRate: 25400,
          },
          lines: [
            {
              lineNo: 1,
              partNumber: 'LED-PANEL-40W',
              rawDescription: 'LED Panel Light 40W 220V indoor luminaire',
              originCountry: 'CN',
              quantity: 100,
              unit: 'PCE',
              unitPrice: 12,
              invoiceValue: 1200,
            },
          ],
        };
      }
      return {
        standardDescriptionVi: 'Đèn LED chiếu sáng trong nhà công suất 40W, điện áp 220V, mới 100%',
        selectedHs8: '94054290',
        top3Hs: [
          { hs8: '94054290', descriptionVi: 'Đèn LED và bộ đèn LED khác', score: 0.94 },
          { hs8: '85395200', descriptionVi: 'Bóng đèn LED', score: 0.81 },
        ],
        regimeCode: 'A11',
        confidenceScore: 0.94,
        evidenceSource: 'shared_tariff',
        llmComplianceNotes: ['Kiểm tra QCVN 19:2019/BKHCN cho đèn LED chiếu sáng'],
        rationale: 'Đèn LED dạng tấm hoàn chỉnh thuộc nhóm 9405.42.90',
        hsHierarchy: { hs2: '94', hs4: '9405', hs6: '940542', hs8: '94054290' },
      };
    },
  };
}

async function buildSampleTariffXlsx() {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('AHTN');
  ws.addRow([
    'HS8',
    'Description VI',
    'Description EN',
    'Unit',
    'MFN Rate',
    'VAT Rate',
    'ACFTA',
  ]);
  ws.addRow(['94054290', 'Đèn LED và bộ đèn LED chiếu sáng khác', 'Other LED luminaires', 'PCE', 10, 8, 0]);
  ws.addRow(['85395200', 'Bóng đèn đi-ốt phát quang (LED)', 'Light-emitting diode (LED) lamps', 'PCE', 0, 8, 0]);
  return Buffer.from(await wb.xlsx.writeBuffer());
}

async function buildSampleInvoiceXlsx() {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Commercial Invoice');
  ws.addRow(['Invoice No', 'INV-E2E-2026-001', 'Incoterms', 'EXW', 'Currency', 'USD']);
  ws.addRow([
    'Line No',
    'Part Number',
    'Description',
    'Origin',
    'Quantity',
    'Unit',
    'Unit Price',
    'Amount',
    'Currency',
  ]);
  ws.addRow([
    1,
    'LED-PANEL-40W',
    'LED Panel Light 40W 220V indoor luminaire',
    'CN',
    100,
    'PCE',
    12,
    1200,
    'USD',
  ]);
  return Buffer.from(await wb.xlsx.writeBuffer());
}

function buildMinimalLocalChargePdf() {
  const streamContent = [
    'BT',
    '/F1 12 Tf',
    '50 740 Td',
    '(HOA DON GTGT / VAT INVOICE - Mau so: 1C26TYY - So: 00001234) Tj',
    '0 -20 Td',
    '(Noi dung: Phi THC + D/O + Cuoc van chuyen noi dia) Tj',
    '0 -20 Td',
    '(Thanh tien: 2,540,000 VND | Thue GTGT 8%: 203,200 VND) Tj',
    'ET',
  ].join('\n');

  const objects = [
    '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
    '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n',
    '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>\nendobj\n',
    `4 0 obj\n<< /Length ${Buffer.byteLength(streamContent, 'utf8')} >>\nstream\n${streamContent}\nendstream\nendobj\n`,
    '5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n',
  ];

  let pdf = '%PDF-1.4\n';
  const offsets = [0];
  for (const obj of objects) {
    offsets.push(Buffer.byteLength(pdf, 'utf8'));
    pdf += obj;
  }
  const xrefOffset = Buffer.byteLength(pdf, 'utf8');
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objects.length; i++) {
    pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  return Buffer.from(pdf, 'utf8');
}

async function buildInProcessFetcher() {
  const { build } = await import('esbuild');
  const cacheBase = path.join(ROOT_DIR, 'node_modules', '.cache');
  await fs.mkdir(cacheBase, { recursive: true });
  const tmpDir = await fs.mkdtemp(path.join(cacheBase, 'portklar-e2e-'));
  const entryOut = path.join(tmpDir, 'worker-bundle.mjs');

  const wrapperEntry = `
    export { createApp } from ${JSON.stringify(path.join(ROOT_DIR, 'src/worker/src/index.ts'))};
    export { InMemoryObjectStorage } from ${JSON.stringify(path.join(ROOT_DIR, 'src/worker/src/modules/shipments/storage.ts'))};
  `;

  await build({
    stdin: {
      contents: wrapperEntry,
      resolveDir: ROOT_DIR,
      loader: 'ts',
    },
    bundle: true,
    platform: 'node',
    format: 'esm',
    packages: 'external',
    outfile: entryOut,
    logLevel: 'silent',
  });

  const { createApp, InMemoryObjectStorage } = await import(pathToFileURL(entryOut).href);
  const app = createApp({
    db: createInMemoryDb(),
    storage: new InMemoryObjectStorage(),
    llm: createDeterministicMockLlm(),
    jwtSecret: 'portklar-e2e-smoke-secret-32-chars!!',
  });

  const apiFetch = (urlPath, init = {}) => {
    const url = urlPath.startsWith('http') ? urlPath : `http://portklar.local${urlPath}`;
    return app.request(url, init);
  };

  return {
    apiFetch,
    cleanup: () => fs.rm(tmpDir, { recursive: true, force: true }),
  };
}

async function run() {
  const liveBaseUrl = process.env.PORTKLAR_BASE_URL?.replace(/\/+$/, '');
  const runner = liveBaseUrl
    ? {
        apiFetch: (urlPath, init) => fetch(`${liveBaseUrl}${urlPath}`, init),
        cleanup: async () => {},
      }
    : await buildInProcessFetcher();

  try {
    const { apiFetch } = runner;

    // 1. Health check
    const healthRes = await apiFetch('/api/health');
    assert.equal(healthRes.status, 200, 'GET /api/health must return 200');
    const healthJson = await healthRes.json();
    assert.equal(healthJson.status, 'ok');

    // 2. Register tenant + Admin user
    const uniqueSuffix = crypto.randomBytes(4).toString('hex');
    const regRes = await apiFetch('/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        tenantName: `Portklar E2E Logistics ${uniqueSuffix}`,
        taxCode: '0319999999',
        email: `e2e-${uniqueSuffix}@portklar.local`,
        password: 'E2eSmokePassword123!',
        fullName: 'E2E Smoke Admin',
      }),
    });
    assert.equal(regRes.status, 201, 'POST /api/auth/register must return 201');
    const regJson = await regRes.json();
    assert.ok(regJson.token, 'register must return JWT token');
    const authHeader = { Authorization: `Bearer ${regJson.token}` };

    // 3. Create client
    const clientRes = await apiFetch('/api/clients', {
      method: 'POST',
      headers: { ...authHeader, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Công ty TNHH Chiếu Sáng E2E',
        taxCode: `031888${uniqueSuffix}`,
        address: 'TP. Hồ Chí Minh',
      }),
    });
    assert.equal(clientRes.status, 201, 'POST /api/clients must return 201');
    const clientJson = await clientRes.json();
    const clientId = clientJson.client?.id;
    assert.ok(clientId, 'clientId must be returned');

    // 4. Import sample AHTN tariff
    const tariffBuf = await buildSampleTariffXlsx();
    const tariffForm = new FormData();
    tariffForm.append(
      'file',
      new Blob([tariffBuf], {
        type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      }),
      'ahtn-sample.xlsx',
    );
    const tariffRes = await apiFetch('/api/masterdata/tariff/import?versionYear=2026', {
      method: 'POST',
      headers: authHeader,
      body: tariffForm,
    });
    assert.equal(tariffRes.status, 200, 'POST /api/masterdata/tariff/import must return 200');
    const tariffJson = await tariffRes.json();
    assert.ok(tariffJson.imported >= 2, 'at least 2 tariff items must be imported');

    // 5. Create Import shipment
    const shipRes = await apiFetch('/api/shipments', {
      method: 'POST',
      headers: { ...authHeader, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        clientId,
        referenceNo: `E2E-IMP-${uniqueSuffix}`,
        direction: 'IMPORT',
        regimeCode: 'A11',
        incoterms: 'EXW',
        currency: 'USD',
      }),
    });
    assert.equal(shipRes.status, 201, 'POST /api/shipments must return 201');
    const shipJson = await shipRes.json();
    const shipmentId = shipJson.id ?? shipJson.shipment?.id;
    assert.ok(shipmentId, 'shipmentId must be returned');

    // 6. Upload Invoice (.xlsx) + 1C26TYY VAT invoice (.pdf)
    const invoiceBuf = await buildSampleInvoiceXlsx();
    const localChargePdfBuf = buildMinimalLocalChargePdf();
    const docsForm = new FormData();
    docsForm.append(
      'files',
      new Blob([invoiceBuf], {
        type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      }),
      'commercial_invoice_led.xlsx',
    );
    docsForm.append(
      'files',
      new Blob([localChargePdfBuf], {
        type: 'application/pdf',
      }),
      '1C26TYY_local_charge.pdf',
    );
    const uploadRes = await apiFetch(`/api/shipments/${shipmentId}/documents`, {
      method: 'POST',
      headers: authHeader,
      body: docsForm,
    });
    assert.equal(uploadRes.status, 201, 'POST /api/shipments/:id/documents must return 201');
    const uploadJson = await uploadRes.json();
    assert.equal(uploadJson.documents.length, 2);

    // 7. Run /analyze
    const analyzeRes = await apiFetch(`/api/shipments/${shipmentId}/analyze`, {
      method: 'POST',
      headers: authHeader,
    });
    if (analyzeRes.status !== 200) {
      throw new Error(`POST /api/shipments/:id/analyze returned ${analyzeRes.status}: ${await analyzeRes.text()}`);
    }
    const analyzeJson = await analyzeRes.json();
    assert.equal(analyzeJson.status, 'READY_FOR_REVIEW');
    assert.ok(analyzeJson.totalLocalChargeVnd > 0, 'local charge VND must be > 0');

    // 8. Verify line item local-charge allocation + KTCN LED warning
    const detailRes = await apiFetch(`/api/shipments/${shipmentId}`, { headers: authHeader });
    assert.equal(detailRes.status, 200);
    const detailJson = await detailRes.json();
    assert.ok(detailJson.lineItems.length >= 1, 'must have >= 1 line item');
    assert.ok(
      detailJson.lineItems[0].allocatedChargeVnd > 0,
      'allocatedChargeVnd must be > 0 on line item',
    );
    const hasLedWarning = detailJson.warnings.some(
      (w) => w.code === 'KTCN_LED_REQUIRED' || w.code === 'KTCN_LAMP_ENERGY_REQUIRED',
    );
    assert.ok(hasLedWarning, 'KTCN LED warning must be present');

    // 9. Approve shipment
    const approveRes = await apiFetch(`/api/shipments/${shipmentId}/approve`, {
      method: 'POST',
      headers: authHeader,
    });
    assert.equal(approveRes.status, 200, 'POST /api/shipments/:id/approve must return 200');
    const approveJson = await approveRes.json();
    assert.equal(approveJson.status, 'APPROVED');

    // 10. Download ECUS Excel & verify 25 columns A..Y
    const excelRes = await apiFetch(`/api/shipments/${shipmentId}/export/ecus-excel`, {
      headers: authHeader,
    });
    assert.equal(excelRes.status, 200, 'GET /export/ecus-excel must return 200');
    const excelBuf = Buffer.from(await excelRes.arrayBuffer());
    const outWb = new ExcelJS.Workbook();
    await outWb.xlsx.load(excelBuf);
    const outWs = outWb.worksheets[0];
    assert.ok(outWs, 'ECUS workbook must have a worksheet');
    const headerValues = outWs.getRow(1).values.slice(1, 26);
    assert.equal(headerValues.length, 25, 'ECUS Excel must have 25 columns A..Y');
    assert.equal(headerValues[0], 'STT');
    assert.equal(headerValues[16], 'Mã biếu thuế TTĐB');
    assert.ok(outWs.rowCount >= 2, 'ECUS Excel must contain at least 1 data row');

    // 11. Download Portklar Open XML & verify root tag
    const xmlRes = await apiFetch(`/api/shipments/${shipmentId}/export/portklar-xml`, {
      headers: authHeader,
    });
    assert.equal(xmlRes.status, 200, 'GET /export/portklar-xml must return 200');
    const xmlText = await xmlRes.text();
    assert.ok(
      xmlText.includes('<PortklarDeclaration version="1.0">'),
      'Portklar XML must contain <PortklarDeclaration version="1.0">',
    );
    assert.ok(xmlText.includes('94054290'), 'Portklar XML must contain HS8 94054290');

    console.log('E2E OK');
  } finally {
    await runner.cleanup();
  }
}

run().catch((err) => {
  console.error('E2E FAILED:', err);
  process.exit(1);
});
