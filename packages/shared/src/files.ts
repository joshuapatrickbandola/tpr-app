import { z } from 'zod';

/** What each module comes with, in this order. */
export const FILE_KINDS = ['tutor_copy', 'student_copy', 'play_activity'] as const;
export const fileKindSchema = z.enum(FILE_KINDS);
export type FileKind = z.infer<typeof fileKindSchema>;

/** 20 MB. Tutors keep these on their phones. */
export const LARGEST_PDF = 20 * 1024 * 1024;

/** The newest PDF of each kind. A new upload gets a new ID. */
export const moduleFilesSchema = z.array(z.object({ id: z.number(), kind: fileKindSchema, uploadedAt: z.string() }));
export type ModuleFiles = z.infer<typeof moduleFilesSchema>;

/** Whether the file really starts like a PDF, whatever its name says. */
export function looksLikePdf(bytes: Uint8Array): boolean {
  return String.fromCharCode(...bytes.subarray(0, 1024)).includes('%PDF-');
}
