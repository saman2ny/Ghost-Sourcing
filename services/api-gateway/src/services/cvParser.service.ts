import pdfParse from 'pdf-parse';
import mammoth from 'mammoth';

export async function extractCvText(buffer: Buffer, originalName: string, mimeType?: string): Promise<string> {
  const lower = originalName.toLowerCase();

  if (lower.endsWith('.pdf') || mimeType === 'application/pdf') {
    const parsed = await pdfParse(buffer);
    return parsed.text.trim();
  }

  if (
    lower.endsWith('.docx') ||
    mimeType === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  ) {
    const result = await mammoth.extractRawText({ buffer });
    return result.value.trim();
  }

  return buffer.toString('utf8').trim();
}
