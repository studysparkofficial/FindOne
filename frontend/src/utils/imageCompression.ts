/**
 * Compresses and optionally center-crops an image file on an offscreen canvas
 * so uploads remain fast on slower mobile connections.
 */
export async function compressImageBlob(
  source: HTMLImageElement | File,
  options: {
    maxDimension?: number;
    quality?: number;
    cropRect?: { sx: number; sy: number; sw: number; sh: number };
  } = {},
): Promise<{ blob: Blob; dataUrl: string }> {
  const maxDimension = options.maxDimension ?? 512;
  const quality = options.quality ?? 0.85;

  const img =
    source instanceof HTMLImageElement
      ? source
      : await new Promise<HTMLImageElement>((resolve, reject) => {
          const el = new Image();
          const url = URL.createObjectURL(source);
          el.onload = () => {
            URL.revokeObjectURL(url);
            resolve(el);
          };
          el.onerror = () => {
            URL.revokeObjectURL(url);
            reject(new Error('Failed to load image'));
          };
          el.src = url;
        });

  const sx = options.cropRect?.sx ?? 0;
  const sy = options.cropRect?.sy ?? 0;
  const sw = options.cropRect?.sw ?? img.naturalWidth;
  const sh = options.cropRect?.sh ?? img.naturalHeight;

  const scale = Math.min(1, maxDimension / Math.max(sw, sh));
  const targetW = Math.max(1, Math.round(sw * scale));
  const targetH = Math.max(1, Math.round(sh * scale));

  const canvas = document.createElement('canvas');
  canvas.width = targetW;
  canvas.height = targetH;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D context unavailable');

  ctx.drawImage(img, sx, sy, sw, sh, 0, 0, targetW, targetH);

  const mimeType = 'image/webp';
  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error('Image compression failed'))),
      mimeType,
      quality,
    );
  });

  const dataUrl = canvas.toDataURL(mimeType, quality);
  return { blob, dataUrl };
}
