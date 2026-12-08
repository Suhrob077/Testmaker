import mammoth from 'mammoth';
import pdfParse from 'pdf-parse/lib/pdf-parse.js';

export async function extractTextFromBuffer(buffer, fileName = '') {
  const lower = fileName.toLowerCase();
  if (lower.endsWith('.pdf')) {
    const res = await pdfParse(buffer);
    return res.text || '';
  }
  if (lower.endsWith('.docx')) {
    const res = await mammoth.extractRawText({ buffer });
    return res.value || '';
  }
  if (lower.endsWith('.txt') || lower.endsWith('.md')) {
    return buffer.toString('utf8');
  }
  throw new Error("Faqat .pdf, .docx yoki .txt fayllar qo'llab-quvvatlanadi.");
}
