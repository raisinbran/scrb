/** UTF-8 or UTF-16 text, else the Windows encoding that older programs save. */
export function decodeText(bytes: Uint8Array): string {
  const utf16 =
    bytes[0] === 0xff && bytes[1] === 0xfe
      ? 'utf-16le'
      : bytes[0] === 0xfe && bytes[1] === 0xff
        ? 'utf-16be'
        : null;
  if (utf16) return new TextDecoder(utf16).decode(bytes);
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    text = new TextDecoder('windows-1252').decode(bytes);
  }
  if (text.includes('\0')) throw new Error('not a text file');
  return text;
}

/** Drops heading and bold marks, which are not part of the words. */
export const markdownText = (text: string) =>
  text.replace(/^#{1,6}[^\S\n]+/gm, '').replace(/\*\*(?=\S)(.+?)(?<=\S)\*\*/g, '$1');
