import type { ArchiveSecurityErrorCode } from './archiveUnpacker';

/**
 * Translates technical errors (network failures, HTTP status codes, raw API errors)
 * into plain, actionable Vietnamese guidance for non-technical customs staff.
 */
export function toFriendlyError(err: unknown, fallback: string): string {
  if (!err) return fallback;

  const status =
    typeof err === 'object' && err !== null && 'status' in err
      ? Number((err as { status?: unknown }).status)
      : undefined;

  const rawMessage = err instanceof Error ? err.message : String(err);
  const lower = rawMessage.toLowerCase();

  // Common network / connectivity failures
  if (
    lower.includes('failed to fetch') ||
    lower.includes('networkerror') ||
    lower.includes('network request failed') ||
    lower.includes('load failed')
  ) {
    return 'Không kết nối được với máy chủ. Vui lòng kiểm tra đường truyền mạng và thử lại.';
  }

  if (lower.includes('timeout') || lower.includes('aborted')) {
    return 'Thao tác mất quá nhiều thời gian. Vui lòng thử lại sau ít phút.';
  }

  // Friendly handling by HTTP status code
  if (status === 401 || lower.includes('http 401') || lower.includes('unauthorized')) {
    if (lower.includes('password') || lower.includes('credential') || lower.includes('invalid')) {
      return 'Email hoặc mật khẩu chưa đúng. Vui lòng kiểm tra và thử lại.';
    }
    return 'Phiên đăng nhập đã hết hạn hoặc thông tin chưa đúng. Vui lòng đăng nhập lại.';
  }

  if (status === 403 || lower.includes('http 403') || lower.includes('forbidden')) {
    return 'Bạn không có quyền thực hiện thao tác này. Vui lòng liên hệ quản trị viên của công ty.';
  }

  if (status === 404 || lower.includes('http 404') || lower.includes('not found')) {
    return 'Không tìm thấy dữ liệu cần xem. Có thể hồ sơ đã bị xóa hoặc mã tra cứu chưa đúng.';
  }

  if (status === 409 || lower.includes('http 409') || lower.includes('already exists') || lower.includes('conflict')) {
    return 'Thông tin này đã tồn tại trên hệ thống (ví dụ: email hoặc mã số thuế bị trùng). Vui lòng kiểm tra lại.';
  }

  if (status === 413 || lower.includes('http 413')) {
    return 'File tải lên quá lớn. Vui lòng nén nhỏ lại hoặc tách bớt chứng từ (tối đa 50 MB).';
  }

  if (status === 429 || lower.includes('http 429')) {
    return 'Hệ thống đang bận do có nhiều thao tác liên tiếp. Vui lòng chờ vài giây rồi thử lại.';
  }

  if ((status && status >= 500) || /http 5\d\d/.test(lower) || lower.includes('internal server error')) {
    return 'Hệ thống đang gặp sự cố tạm thời. Vui lòng thử lại sau ít phút.';
  }

  // Auth-specific English messages from backend
  if (lower.includes('invalid email or password') || lower.includes('wrong password')) {
    return 'Email hoặc mật khẩu chưa đúng. Vui lòng kiểm tra lại.';
  }
  if (lower.includes('invalid token') || lower.includes('jwt') || lower.includes('bearer')) {
    return 'Phiên đăng nhập không hợp lệ hoặc đã hết hạn. Vui lòng đăng nhập lại.';
  }

  // Hide raw "HTTP XXX" or unexpected English stack-like strings
  if (/^http \d{3}$/i.test(rawMessage.trim())) {
    return fallback;
  }

  // Strip trailing "(HTTP xxx)" if any backend/client message appended it
  const cleaned = rawMessage.replace(/\s*\(HTTP\s*\d{3}\)/gi, '').trim();

  // If the message already contains Vietnamese characters, display it directly
  if (/[àáảãạăắằẳẵặâấầẩẫậèéẻẽẹêếềểễệìíỉĩịòóỏõọôốồổỗộơớờởỡợùúủũụưứừửữựỳýỷỹỵđ]/i.test(cleaned)) {
    return cleaned;
  }

  // Otherwise fall back to a clear Vietnamese message
  return fallback;
}

/**
 * Translates ZIP archive validation errors into plain Vietnamese guidance.
 */
export function toFriendlyArchiveError(code: ArchiveSecurityErrorCode, fileName: string): string {
  switch (code) {
    case 'MAX_DEPTH_EXCEEDED':
      return `File nén "${fileName}" có quá nhiều thư mục/file .zip lồng nhau (tối đa 3 lớp). Vui lòng giải nén bớt rồi tải lên lại.`;
    case 'MAX_SIZE_EXCEEDED':
      return `File nén "${fileName}" sau khi mở vượt quá 50 MB. Vui lòng tách nhỏ chứng từ hoặc nén giảm dung lượng.`;
    case 'PATH_TRAVERSAL':
      return `File nén "${fileName}" chứa đường dẫn không an toàn nên hệ thống đã từ chối. Vui lòng tải lên từng file chứng từ riêng lẻ.`;
    case 'INVALID_ARCHIVE':
    default:
      return `Không mở được file nén "${fileName}". File có thể bị hỏng hoặc không phải định dạng .zip chuẩn.`;
  }
}

/**
 * Formats a MIME type into a friendly document type label for non-technical staff.
 */
export function friendlyFileType(contentType: string, fileName: string): string {
  const lower = fileName.toLowerCase();
  if (contentType === 'application/pdf' || lower.endsWith('.pdf')) return 'PDF';
  if (lower.endsWith('.xlsx') || lower.endsWith('.xls') || contentType.includes('spreadsheet') || contentType.includes('excel')) {
    return 'Excel';
  }
  if (lower.endsWith('.csv') || contentType === 'text/csv') return 'Bảng tính CSV';
  if (lower.endsWith('.xml') || contentType.includes('xml')) return 'File Portklar (.xml)';
  if (contentType.startsWith('image/') || /\.(png|jpe?g|webp|gif|bmp)$/i.test(lower)) return 'Hình ảnh';
  if (lower.endsWith('.doc') || lower.endsWith('.docx')) return 'Word';
  return 'Chứng từ';
}
