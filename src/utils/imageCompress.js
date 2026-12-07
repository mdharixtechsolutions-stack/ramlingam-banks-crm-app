/**
 * Client-side image compression helper using HTML5 Canvas.
 * Resizes large photos to <= maxWidth x maxHeight and re-encodes as JPEG
 * so uploads, previews, and table thumbnails load fast.
 */
export async function compressImageFile(
  file,
  { maxWidth = 1200, maxHeight = 1200, quality = 0.78, minBytesToCompress = 60 * 1024 } = {}
) {
  if (!file || typeof file !== 'object') {
    return { file, dataUrl: '' };
  }

  const readOriginal = () =>
    new Promise((resolve) => {
      const reader = new FileReader();
      reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
      reader.onerror = () => resolve('');
      reader.readAsDataURL(file);
    });

  // Skip SVGs or already-tiny images
  const type = String(file.type || '').toLowerCase();
  if (!type.startsWith('image/') || type.includes('svg') || (file.size && file.size < minBytesToCompress)) {
    const dataUrl = await readOriginal();
    return { file, dataUrl };
  }

  const srcDataUrl = await readOriginal();
  if (!srcDataUrl) return { file, dataUrl: '' };

  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      try {
        let { width, height } = img;
        if (!width || !height) {
          resolve({ file, dataUrl: srcDataUrl });
          return;
        }
        const ratio = Math.min(maxWidth / width, maxHeight / height, 1);
        const targetW = Math.max(1, Math.round(width * ratio));
        const targetH = Math.max(1, Math.round(height * ratio));

        const canvas = document.createElement('canvas');
        canvas.width = targetW;
        canvas.height = targetH;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve({ file, dataUrl: srcDataUrl });
          return;
        }

        // Fill white background for transparent PNGs converted to JPEG
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, targetW, targetH);
        ctx.drawImage(img, 0, 0, targetW, targetH);

        const outMime = type === 'image/png' && file.size < 250 * 1024 ? 'image/png' : 'image/jpeg';
        const compressedDataUrl = canvas.toDataURL(outMime, quality);

        canvas.toBlob(
          (blob) => {
            if (!blob || blob.size >= file.size) {
              resolve({ file, dataUrl: srcDataUrl });
              return;
            }
            const ext = outMime === 'image/png' ? 'png' : 'jpg';
            const baseName = String(file.name || 'photo').replace(/\.[^.]+$/, '');
            const compressedFile = new File([blob], `${baseName}.${ext}`, {
              type: outMime,
              lastModified: Date.now()
            });
            resolve({ file: compressedFile, dataUrl: compressedDataUrl });
          },
          outMime,
          quality
        );
      } catch {
        resolve({ file, dataUrl: srcDataUrl });
      }
    };
    img.onerror = () => resolve({ file, dataUrl: srcDataUrl });
    img.src = srcDataUrl;
  });
}
