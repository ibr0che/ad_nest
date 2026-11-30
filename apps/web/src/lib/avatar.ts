import { AVATAR_BUCKET } from '@adnest/shared';
import { env } from '@/config/env';

/** The picture's public address in Supabase Storage, or null when there is none. */
export function avatarUrl(path: string | null | undefined): string | null {
  if (!path) return null;
  const encoded = path.split('/').map(encodeURIComponent).join('/');
  return `${env.VITE_SUPABASE_URL}/storage/v1/object/public/${AVATAR_BUCKET}/${encoded}`;
}

/** The size the picture is stored at: a square, sharp at twice the largest size shown. */
export const AVATAR_SIZE = 256;
/** The largest file a person may pick; it is shrunk well below the API's limit before upload. */
export const AVATAR_PICK_MAX_BYTES = 15_000_000;

export class AvatarPictureError extends Error {}

/**
 * Turns the picture a person picked into a small square: the middle of the picture, cropped
 * and shrunk to AVATAR_SIZE, as WebP (or PNG where the browser cannot write WebP). Re-drawing
 * also drops everything but the pixels, such as the camera's location data.
 */
export async function shrinkPicture(file: File): Promise<Blob> {
  if (!file.type.startsWith('image/')) {
    throw new AvatarPictureError('Choose a picture file (PNG, JPEG or WebP).');
  }
  if (file.size > AVATAR_PICK_MAX_BYTES) {
    throw new AvatarPictureError('That picture is too large. Choose one under 15 MB.');
  }

  let image: ImageBitmap;
  try {
    image = await createImageBitmap(file);
  } catch {
    throw new AvatarPictureError('That picture could not be read. Try a PNG, JPEG or WebP file.');
  }

  const side = Math.min(image.width, image.height);
  const canvas = document.createElement('canvas');
  canvas.width = AVATAR_SIZE;
  canvas.height = AVATAR_SIZE;
  const context = canvas.getContext('2d');
  if (!context) throw new AvatarPictureError('This browser cannot prepare the picture.');
  context.imageSmoothingQuality = 'high';
  context.drawImage(
    image,
    (image.width - side) / 2,
    (image.height - side) / 2,
    side,
    side,
    0,
    0,
    AVATAR_SIZE,
    AVATAR_SIZE,
  );
  image.close();

  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, 'image/webp', 0.85),
  );
  if (!blob) throw new AvatarPictureError('This browser cannot prepare the picture.');
  // A browser that cannot write WebP returns PNG instead, which the API also accepts.
  return blob;
}
