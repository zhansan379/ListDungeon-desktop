/**
 * 便签图片：统一转成 data URL 存进正文，跟随便签一起备份导出。
 * 粘贴截图往往很大，先按 1600px 长边压缩一档，避免数据库被几张图撑爆。
 */

const MAX_EDGE = 1600;
const MAX_RAW_BYTES = 900 * 1024;

function readAsDataUrl(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.onerror = () => reject(new Error('IMAGE_READ_FAILED'));
    reader.readAsDataURL(file);
  });
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('IMAGE_LOAD_FAILED'));
    image.src = src;
  });
}

/** 小图原样保留；GIF 保留动画；其余缩到长边 1600 再编码。 */
export async function compressNoteImage(dataUrl: string): Promise<string> {
  if (!/^data:image\//i.test(dataUrl)) return dataUrl;
  if (/^data:image\/gif;/i.test(dataUrl)) return dataUrl;
  const approxBytes = Math.floor((dataUrl.length * 3) / 4);
  if (approxBytes <= MAX_RAW_BYTES) return dataUrl;

  try {
    const image = await loadImage(dataUrl);
    const longest = Math.max(image.width, image.height);
    const scale = longest > MAX_EDGE ? MAX_EDGE / longest : 1;
    const width = Math.max(1, Math.round(image.width * scale));
    const height = Math.max(1, Math.round(image.height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d');
    if (!context) return dataUrl;
    context.drawImage(image, 0, 0, width, height);
    const isPng = /^data:image\/png;/i.test(dataUrl);
    const output = isPng
      ? canvas.toDataURL('image/png')
      : canvas.toDataURL('image/jpeg', 0.86);
    return output.length < dataUrl.length ? output : dataUrl;
  } catch {
    return dataUrl;
  }
}

export async function fileToNoteImage(file: Blob): Promise<string | null> {
  try {
    return await compressNoteImage(await readAsDataUrl(file));
  } catch {
    return null;
  }
}

/** 从剪贴板事件里找出第一张图片。 */
export function clipboardImageFile(event: ClipboardEvent): File | null {
  const items = event.clipboardData?.items;
  if (!items) return null;
  for (const item of Array.from(items)) {
    if (!item.type.startsWith('image/')) continue;
    const file = item.getAsFile();
    if (file) return file;
  }
  return null;
}
