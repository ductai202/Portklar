import { unzipSync } from 'fflate';

export type ArchiveSecurityErrorCode =
  | 'PATH_TRAVERSAL'
  | 'MAX_DEPTH_EXCEEDED'
  | 'MAX_SIZE_EXCEEDED'
  | 'INVALID_ARCHIVE';

export class ArchiveSecurityError extends Error {
  public readonly code: ArchiveSecurityErrorCode;

  constructor(code: ArchiveSecurityErrorCode, message: string) {
    super(message);
    this.name = 'ArchiveSecurityError';
    this.code = code;
    Object.setPrototypeOf(this, ArchiveSecurityError.prototype);
  }
}

export interface UnpackedFile {
  /** Logical path inside the archive hierarchy (e.g. "outer.zip/sub/Hóa đơn.pdf") */
  path: string;
  /** Basename decoded as UTF-8 (e.g. "Hóa đơn_Đèn LED.pdf") */
  name: string;
  /** Raw uncompressed file bytes */
  bytes: Uint8Array;
  /** Byte length of the uncompressed file */
  sizeBytes: number;
  /** Best-effort MIME content type inferred from extension */
  contentType: string;
}

export interface UnpackArchiveOptions {
  /** Maximum recursive nesting depth for `.zip` inside `.zip` (default: 3) */
  maxDepth?: number;
  /** Maximum total uncompressed bytes across all extracted files (default: 50 MB) */
  maxTotalBytes?: number;
}

const DEFAULT_MAX_DEPTH = 3;
const DEFAULT_MAX_TOTAL_BYTES = 50_000_000;

const utf8FatalDecoder = new TextDecoder('utf-8', { fatal: true });
const latin1Decoder = new TextDecoder('iso-8859-1');

function decodeZipFilename(encoded: Uint8Array): string {
  try {
    return utf8FatalDecoder.decode(encoded);
  } catch {
    return latin1Decoder.decode(encoded);
  }
}

function isUnsafeEntryPath(entryPath: string): boolean {
  if (!entryPath || entryPath.includes('\0')) {
    return true;
  }
  // Reject absolute Unix paths, UNC paths, and Windows drive-letter paths
  if (entryPath.startsWith('/') || entryPath.startsWith('\\')) {
    return true;
  }
  if (/^[a-zA-Z]:/.test(entryPath)) {
    return true;
  }
  // Normalize slashes and inspect every segment for ".."
  const segments = entryPath.replace(/\\/g, '/').split('/');
  for (const segment of segments) {
    if (segment === '..') {
      return true;
    }
  }
  return false;
}

function isZipFileName(name: string): boolean {
  return name.toLowerCase().endsWith('.zip');
}

function isIgnoredMetadataEntry(normalizedPath: string): boolean {
  const parts = normalizedPath.split('/');
  return parts.includes('__MACOSX') || normalizedPath.endsWith('.DS_Store');
}

function extractBaseName(normalizedPath: string): string {
  const parts = normalizedPath.split('/').filter((p) => p.length > 0);
  return parts.length > 0 ? parts[parts.length - 1] : normalizedPath;
}

function inferContentType(fileName: string): string {
  const lower = fileName.toLowerCase();
  if (lower.endsWith('.pdf')) return 'application/pdf';
  if (lower.endsWith('.xlsx')) {
    return 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
  }
  if (lower.endsWith('.xls')) return 'application/vnd.ms-excel';
  if (lower.endsWith('.csv')) return 'text/csv';
  if (lower.endsWith('.xml')) return 'application/xml';
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.txt')) return 'text/plain; charset=utf-8';
  return 'application/octet-stream';
}

function isValidZipMagic(bytes: Uint8Array): boolean {
  if (bytes.byteLength < 4) return false;
  // Standard ZIP signatures: PK\x03\x04 (local header), PK\x05\x06 (empty EOCD), PK\x07\x08 (spanned)
  return (
    bytes[0] === 0x50 &&
    bytes[1] === 0x4b &&
    ((bytes[2] === 0x03 && bytes[3] === 0x04) ||
      (bytes[2] === 0x05 && bytes[3] === 0x06) ||
      (bytes[2] === 0x07 && bytes[3] === 0x08))
  );
}

interface UnpackState {
  totalBytes: number;
  maxDepth: number;
  maxTotalBytes: number;
  results: UnpackedFile[];
}

function unpackRecursive(
  fileBytes: Uint8Array,
  prefixPath: string,
  depth: number,
  state: UnpackState,
): void {
  if (depth > state.maxDepth) {
    throw new ArchiveSecurityError(
      'MAX_DEPTH_EXCEEDED',
      `Độ sâu giải nén vượt giới hạn cho phép (${state.maxDepth} lớp): ${prefixPath}`,
    );
  }

  if (!isValidZipMagic(fileBytes)) {
    throw new ArchiveSecurityError(
      'INVALID_ARCHIVE',
      `Tệp nén không hợp lệ hoặc bị hỏng: ${prefixPath}`,
    );
  }

  let extracted: Record<string, Uint8Array>;
  let plannedBytes = state.totalBytes;
  try {
    extracted = unzipSync(fileBytes, {
      filenameDecoder: decodeZipFilename,
      filter(file) {
        if (isUnsafeEntryPath(file.name)) {
          throw new ArchiveSecurityError(
            'PATH_TRAVERSAL',
            `Phát hiện đường dẫn không an toàn trong tệp nén: ${file.name}`,
          );
        }

        const normalized = file.name.replace(/\\/g, '/');
        if (normalized.endsWith('/') || isIgnoredMetadataEntry(normalized)) {
          return false;
        }

        if (
          !isZipFileName(extractBaseName(normalized)) &&
          typeof file.originalSize === 'number' &&
          file.originalSize >= 0
        ) {
          plannedBytes += file.originalSize;
          if (plannedBytes > state.maxTotalBytes) {
            throw new ArchiveSecurityError(
              'MAX_SIZE_EXCEEDED',
              `Tổng dung lượng giải nén vượt giới hạn ${state.maxTotalBytes} byte`,
            );
          }
        }

        return true;
      },
    });
  } catch (err) {
    if (err instanceof ArchiveSecurityError) {
      throw err;
    }
    throw new ArchiveSecurityError(
      'INVALID_ARCHIVE',
      `Không thể đọc tệp nén "${prefixPath}": ${err instanceof Error ? err.message : String(err)}`,
    );
  }

  for (const [rawEntryName, entryBytes] of Object.entries(extracted)) {
    if (isUnsafeEntryPath(rawEntryName)) {
      throw new ArchiveSecurityError(
        'PATH_TRAVERSAL',
        `Phát hiện đường dẫn không an toàn trong tệp nén: ${rawEntryName}`,
      );
    }

    const normalized = rawEntryName.replace(/\\/g, '/');
    const logicalPath = prefixPath ? `${prefixPath}/${normalized}` : normalized;
    const baseName = extractBaseName(normalized);

    if (isZipFileName(baseName)) {
      // Nested zip: check depth before recursing (do not double-count zip container bytes)
      if (depth >= state.maxDepth) {
        throw new ArchiveSecurityError(
          'MAX_DEPTH_EXCEEDED',
          `Độ sâu giải nén vượt giới hạn cho phép (${state.maxDepth} lớp): ${logicalPath}`,
        );
      }
      unpackRecursive(entryBytes, logicalPath, depth + 1, state);
      continue;
    }

    state.totalBytes += entryBytes.byteLength;
    if (state.totalBytes > state.maxTotalBytes) {
      throw new ArchiveSecurityError(
        'MAX_SIZE_EXCEEDED',
        `Tổng dung lượng giải nén vượt giới hạn ${state.maxTotalBytes} byte`,
      );
    }

    state.results.push({
      path: logicalPath,
      name: baseName,
      bytes: entryBytes,
      sizeBytes: entryBytes.byteLength,
      contentType: inferContentType(baseName),
    });
  }
}

export async function unpackArchiveSafe(
  fileBytes: Uint8Array,
  fileName: string,
  opts?: UnpackArchiveOptions,
): Promise<UnpackedFile[]> {
  const maxDepth = opts?.maxDepth ?? DEFAULT_MAX_DEPTH;
  const maxTotalBytes = opts?.maxTotalBytes ?? DEFAULT_MAX_TOTAL_BYTES;

  const state: UnpackState = {
    totalBytes: 0,
    maxDepth,
    maxTotalBytes,
    results: [],
  };

  unpackRecursive(fileBytes, fileName, 0, state);
  return state.results;
}
