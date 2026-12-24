/** Kept apart from the readers, so asking what can be opened does not load them. */
export const DOCUMENT_EXTENSIONS = ['docx', 'pdf', 'eml', 'html', 'htm', 'md', 'txt'] as const;
export type DocumentExtension = (typeof DOCUMENT_EXTENSIONS)[number];
