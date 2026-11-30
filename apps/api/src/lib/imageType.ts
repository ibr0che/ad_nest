import type { AvatarContentType } from '@adnest/shared';

/**
 * The picture type a file really is, read from its first bytes, never from the name or the
 * Content-Type the browser sent. Null when it is none of the types AdNest accepts.
 */
export function imageTypeOf(bytes: Uint8Array): AvatarContentType | null {
  const starts = (...expected: number[]) => expected.every((byte, index) => bytes[index] === byte);
  // PNG: \x89 P N G \r \n \x1a \n
  if (starts(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return 'image/png';
  // JPEG: FF D8 FF
  if (starts(0xff, 0xd8, 0xff)) return 'image/jpeg';
  // WebP: "RIFF" <size> "WEBP"
  const ascii = (from: number, to: number) => String.fromCharCode(...bytes.subarray(from, to));
  if (bytes.length >= 12 && ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') return 'image/webp';
  return null;
}

export const IMAGE_EXTENSIONS: Record<AvatarContentType, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
};
