import { strToU8, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { ArchiveSecurityError, unpackArchiveSafe } from '../utils/archiveUnpacker';

function makeZip(entries: Record<string, Uint8Array>): Uint8Array {
  return zipSync(entries, { level: 0 });
}

describe('unpackArchiveSafe', () => {
  it('rejects zip-slip path traversal entries (../../evil.txt) with ArchiveSecurityError("PATH_TRAVERSAL")', async () => {
    const zipBytes = makeZip({
      '../../evil.txt': strToU8('pwned'),
    });

    await expect(unpackArchiveSafe(zipBytes, 'bad.zip')).rejects.toMatchObject({
      name: 'ArchiveSecurityError',
      code: 'PATH_TRAVERSAL',
    });

    const absUnixZip = makeZip({
      '/etc/passwd': strToU8('root:x:0:0'),
    });
    await expect(unpackArchiveSafe(absUnixZip, 'abs.zip')).rejects.toBeInstanceOf(
      ArchiveSecurityError,
    );
    await expect(unpackArchiveSafe(absUnixZip, 'abs.zip')).rejects.toMatchObject({
      code: 'PATH_TRAVERSAL',
    });

    const absWinZip = makeZip({
      'C:\\Windows\\System32\\evil.dll': strToU8('bad'),
    });
    await expect(unpackArchiveSafe(absWinZip, 'win.zip')).rejects.toMatchObject({
      code: 'PATH_TRAVERSAL',
    });
  });

  it('enforces maxTotalBytes and maxDepth with ArchiveSecurityError', async () => {
    // 1. maxTotalBytes guard
    const largeZip = makeZip({
      'invoice.bin': new Uint8Array(2048),
      'packing.bin': new Uint8Array(2048),
    });

    await expect(
      unpackArchiveSafe(largeZip, 'large.zip', { maxTotalBytes: 3000 }),
    ).rejects.toMatchObject({
      name: 'ArchiveSecurityError',
      code: 'MAX_SIZE_EXCEEDED',
    });

    // 2. maxDepth guard (depth 0 -> 1 -> 2 -> 3 exceeds maxDepth = 2)
    const d3 = makeZip({ 'leaf.txt': strToU8('deep') });
    const d2 = makeZip({ 'level3.zip': d3 });
    const d1 = makeZip({ 'level2.zip': d2 });
    const d0 = makeZip({ 'level1.zip': d1 });

    await expect(
      unpackArchiveSafe(d0, 'root.zip', { maxDepth: 2 }),
    ).rejects.toMatchObject({
      name: 'ArchiveSecurityError',
      code: 'MAX_DEPTH_EXCEEDED',
    });
  });

  it('extracts nested zip preserving Vietnamese UTF-8 filenames ("Hóa đơn_Đèn LED.pdf")', async () => {
    const innerPdfBytes = strToU8('%PDF-1.4 fake invoice content');
    const innerZip = makeZip({
      'Hóa đơn_Đèn LED.pdf': innerPdfBytes,
      'Bảng kê_Chi tiết.xlsx': strToU8('fake-xlsx'),
    });
    const outerZip = makeZip({
      'Hồ sơ lô hàng/Bộ chứng từ.zip': innerZip,
      'Vận đơn_BL001.pdf': strToU8('%PDF-1.4 fake bl'),
    });

    const unpacked = await unpackArchiveSafe(outerZip, 'Lô hàng_2026.zip');

    expect(unpacked).toHaveLength(3);
    const names = unpacked.map((f) => f.name);
    expect(names).toContain('Hóa đơn_Đèn LED.pdf');
    expect(names).toContain('Bảng kê_Chi tiết.xlsx');
    expect(names).toContain('Vận đơn_BL001.pdf');

    const invoice = unpacked.find((f) => f.name === 'Hóa đơn_Đèn LED.pdf');
    expect(invoice).toBeDefined();
    expect(Array.from(invoice!.bytes)).toEqual(Array.from(innerPdfBytes));
    expect(invoice?.contentType).toBe('application/pdf');
    expect(invoice?.path).toContain('Hồ sơ lô hàng/Bộ chứng từ.zip');
  });

  it('rejects multi-entry zip whose combined uncompressed size exceeds maxTotalBytes before decompression', async () => {
    const multiEntryZip = makeZip({
      'part1.bin': new Uint8Array(1200),
      'part2.bin': new Uint8Array(1200),
      'part3.bin': new Uint8Array(1200),
    });

    await expect(
      unpackArchiveSafe(multiEntryZip, 'multi-bomb.zip', { maxTotalBytes: 3000 }),
    ).rejects.toMatchObject({
      name: 'ArchiveSecurityError',
      code: 'MAX_SIZE_EXCEEDED',
    });
  });

  it('rejects corrupt/invalid archive bytes with ArchiveSecurityError("INVALID_ARCHIVE")', async () => {
    const garbage = strToU8('this is not a zip archive');
    await expect(unpackArchiveSafe(garbage, 'broken.zip')).rejects.toMatchObject({
      name: 'ArchiveSecurityError',
      code: 'INVALID_ARCHIVE',
    });
  });
});
