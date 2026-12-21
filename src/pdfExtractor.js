/**
 * PDF 텍스트 추출 래퍼 (pdf-parse v2 / pdfjs-dist 기반)
 * 업로드된 PDF 파일은 메모리에서만 처리하며 디스크에 저장하지 않는다.
 */

const MAX_PDF_BYTES = 20 * 1024 * 1024;
const DEFAULT_MAX_PAGES = 80;
const PDF_EXTRACT_TIMEOUT_MS = 25_000;

function hasPdfHeader(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 5) return false;
  return buffer.subarray(0, 5).toString('latin1') === '%PDF-';
}

function cleanExtractedText(text) {
  return String(text || '')
    .replace(/\r\n?/g, '\n')
    .replace(/\u0000/g, '')
    .replace(/\n*--\s*\d+\s+of\s+\d+\s*--\n*/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function normalizePdfError(error) {
  const name = String(error?.name || '');
  const message = String(error?.message || '');
  if (name === 'PasswordException' || /password/i.test(message)) {
    return { code: 'PDF_PASSWORD', error: '암호가 설정된 PDF는 분석할 수 없습니다. 암호를 해제한 PDF로 올려주세요.' };
  }
  if (name === 'InvalidPDFException' || name === 'FormatError' || /invalid pdf|format error/i.test(message)) {
    return { code: 'PDF_INVALID', error: 'PDF 파일 형식이 올바르지 않거나 손상되었습니다.' };
  }
  return { code: 'PDF_EXTRACT_FAILED', error: 'PDF에서 텍스트를 추출하지 못했습니다.' };
}

async function extractPdfText(buffer, options = {}) {
  if (!Buffer.isBuffer(buffer) || !buffer.length) {
    return { ok: false, code: 'PDF_EMPTY', error: 'PDF 파일이 비어 있습니다.' };
  }
  if (buffer.length > MAX_PDF_BYTES) {
    return { ok: false, code: 'PDF_TOO_LARGE', error: 'PDF 파일은 20MB 이하만 업로드할 수 있습니다.' };
  }
  if (!hasPdfHeader(buffer)) {
    return { ok: false, code: 'PDF_INVALID', error: 'PDF 파일이 아닙니다. PDF 형식의 파일을 올려주세요.' };
  }

  let PDFParse;
  try {
    ({ PDFParse } = require('pdf-parse'));
  } catch (_) {
    return { ok: false, code: 'PDF_ENGINE_UNAVAILABLE', error: '서버 PDF 텍스트 추출 모듈을 불러오지 못했습니다.' };
  }

  const maxPages = Math.max(1, Math.min(300, Number(options.maxPages) || DEFAULT_MAX_PAGES));
  const timeoutMs = Math.max(1000, Number(options.timeoutMs) || PDF_EXTRACT_TIMEOUT_MS);
  const parser = new PDFParse({ data: new Uint8Array(buffer) });
  let timer = null;

  try {
    const result = await Promise.race([
      parser.getText({ first: maxPages }),
      new Promise((_, reject) => {
        timer = setTimeout(() => {
          const error = new Error('PDF extract timeout');
          error.name = 'TimeoutError';
          reject(error);
        }, timeoutMs);
      }),
    ]);

    const totalPages = Number(result.total) || (Array.isArray(result.pages) ? result.pages.length : 0);
    const parsedPages = Array.isArray(result.pages) ? result.pages : [];
    const rawText = parsedPages.length
      ? parsedPages.map((page) => page.text || '').join('\n')
      : result.text;
    const text = cleanExtractedText(rawText);

    return {
      ok: true,
      text,
      pages: parsedPages.length || totalPages,
      totalPages,
      truncatedPages: totalPages > (parsedPages.length || totalPages),
    };
  } catch (error) {
    if (error?.name === 'TimeoutError') {
      return { ok: false, code: 'PDF_EXTRACT_TIMEOUT', error: 'PDF 텍스트 추출 시간이 초과되었습니다. 용량이 작은 PDF로 다시 시도해주세요.' };
    }
    const normalized = normalizePdfError(error);
    return { ok: false, code: normalized.code, error: normalized.error };
  } finally {
    if (timer) clearTimeout(timer);
    try {
      await parser.destroy?.();
    } catch (_) {
      // 정리 실패는 응답에 영향을 주지 않는다.
    }
  }
}

module.exports = {
  extractPdfText,
  hasPdfHeader,
  cleanExtractedText,
  MAX_PDF_BYTES,
  DEFAULT_MAX_PAGES,
};
