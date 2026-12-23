/** Reads documents a user picked. Untrusted input: run it in a worker with a time and memory limit. */
import { docxText } from './docx.ts';
import { emailText } from './email.ts';
import type { DocumentExtension } from './extensions.ts';
import { htmlText } from './html.ts';
import { pdfText } from './pdf.ts';
import { decodeText, markdownText } from './plain.ts';

type Reader = (bytes: Uint8Array) => string | Promise<string>;

const READERS: Record<DocumentExtension, Reader> = {
  docx: docxText,
  pdf: pdfText,
  eml: emailText,
  html: (bytes) => htmlText(decodeText(bytes)),
  htm: (bytes) => htmlText(decodeText(bytes)),
  md: (bytes) => markdownText(decodeText(bytes)),
  txt: decodeText,
};

/** The document's text, one item per line, with its marks and indentation. Rejects when it cannot be read. */
export async function readDocument(fileName: string, bytes: Uint8Array): Promise<string> {
  const extension = /\.([^.]+)$/.exec(fileName)?.[1]?.toLowerCase();
  const reader = Object.entries(READERS).find(([name]) => name === extension)?.[1];
  if (!reader) throw new Error('unsupported file type');
  const text = await reader(bytes);
  return text
    .replace(/\r\n?/g, '\n')
    .replace(/[^\S\n]+$/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/^\n+|\n+$/g, '');
}
