/**
 * 便签正文的 HTML 白名单清洗与预览。
 *
 * 便签只允许：粗体、斜体、下划线、删除线、换行/段落和图片。
 * contenteditable 与剪贴板都可能带进 style/script/外链图片，统一在读写时过一遍，
 * 既避免坏 HTML 把编辑器搞乱，也避免粘贴内容里的脚本进入渲染树。
 */

/** 便签正文的三档字号，对应 <font size> 的 2/3/5。 */
export const NOTE_FONT_SIZES = ['2', '3', '5'] as const;

export type NoteFontSize = (typeof NOTE_FONT_SIZES)[number];

export function isNoteFontSize(value: unknown): value is NoteFontSize {
  return (
    typeof value === 'string' &&
    (NOTE_FONT_SIZES as readonly string[]).includes(value)
  );
}

const ALLOWED_TAGS = new Set([
  'B',
  'STRONG',
  'I',
  'EM',
  'U',
  'S',
  'STRIKE',
  'DEL',
  'FONT',
  'BR',
  'DIV',
  'P',
  'IMG',
]);

const DROPPED_TAGS = new Set([
  'SCRIPT',
  'STYLE',
  'IFRAME',
  'OBJECT',
  'EMBED',
  'LINK',
  'META',
  'SVG',
  'MATH',
  'FORM',
  'INPUT',
  'BUTTON',
  'AUDIO',
  'VIDEO',
]);

const DATA_IMAGE =
  /^data:image\/(?:png|jpe?g|gif|webp);base64,[a-z0-9+/=\s]+$/i;

function appendText(parent: Node, text: string): void {
  if (text) parent.appendChild(document.createTextNode(text));
}

function walk(node: Node, target: Node): void {
  if (node.nodeType === Node.TEXT_NODE) {
    const text = node.textContent ?? '';
    // 丢弃粘贴 HTML 里只用于缩进的换行空白；普通空格和正文换行保留。
    if (!/\S/.test(text) && /[\r\n]/.test(text)) return;
    appendText(target, text);
    return;
  }
  if (node.nodeType !== Node.ELEMENT_NODE) return;

  const element = node as HTMLElement;
  const tag = element.tagName.toUpperCase();
  if (DROPPED_TAGS.has(tag)) return;

  if (tag === 'IMG') {
    const src = element.getAttribute('src') ?? '';
    if (!DATA_IMAGE.test(src)) return;
    const image = document.createElement('img');
    image.src = src;
    // 只保留拖拽调整后的宽度；高度由 CSS 按比例计算。
    const width = Number.parseInt(element.getAttribute('width') ?? '', 10);
    if (Number.isFinite(width) && width >= 24 && width <= 4096) {
      image.setAttribute('width', String(width));
    }
    target.appendChild(image);
    return;
  }

  if (tag === 'FONT') {
    const size = element.getAttribute('size');
    // 只保留编辑器提供的三档字号，颜色/字体名等旧属性一律丢掉。
    if (!isNoteFontSize(size)) {
      for (const child of Array.from(element.childNodes)) walk(child, target);
      return;
    }
    const clone = document.createElement('font');
    clone.setAttribute('size', size);
    for (const child of Array.from(element.childNodes)) walk(child, clone);
    target.appendChild(clone);
    return;
  }

  if (ALLOWED_TAGS.has(tag)) {
    const mapped =
      tag === 'STRONG'
        ? 'B'
        : tag === 'EM'
          ? 'I'
          : tag === 'STRIKE' || tag === 'DEL'
            ? 'S'
            : tag;
    const clone = document.createElement(mapped.toLowerCase());
    for (const child of Array.from(element.childNodes)) walk(child, clone);
    target.appendChild(clone);
    return;
  }

  // 其它标签（span/font/table…）只保留里面的文字和允许的子节点。
  for (const child of Array.from(element.childNodes)) walk(child, target);
}

export function sanitizeNoteHtml(raw: string | null | undefined): string {
  const source = String(raw ?? '');
  if (!source) return '';
  // 纯文本（没有标签）直接返回，避免为了 500KB 的普通文字做 DOM 解析和重建。
  if (!source.includes('<')) return source;
  if (typeof document === 'undefined') {
    return source.replace(/<[^>]*>/g, '');
  }
  const template = document.createElement('template');
  template.innerHTML = source;
  const output = document.createElement('div');
  for (const child of Array.from(template.content.childNodes)) {
    walk(child, output);
  }
  return output.innerHTML;
}

const ENTITY_MAP: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
};

function decodeEntities(text: string): string {
  return text.replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (match, body: string) => {
    if (body.startsWith('#x') || body.startsWith('#X')) {
      const code = Number.parseInt(body.slice(2), 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : match;
    }
    if (body.startsWith('#')) {
      const code = Number.parseInt(body.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : match;
    }
    return ENTITY_MAP[body.toLowerCase()] ?? match;
  });
}

/** 去掉标签后只剩文字，不含「图片」占位。 */
function noteTextOnly(source: string): string {
  return decodeEntities(
    source
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/(div|p)>/gi, '\n')
      .replace(/<[^>]*>/g, ''),
  )
    .replace(/\u00a0/g, ' ')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{2,}/g, '\n')
    .trim();
}

/** 用于列表预览：图片算作「图片」，其余只留文字。 */
export function notePlainText(html: string | null | undefined): string {
  const source = String(html ?? '');
  if (!source) return '';
  const text = noteTextOnly(source);
  if (text) return text;
  return /<img\b/i.test(source) ? '图片' : '';
}

const PREVIEW_SAMPLE = 4000;
const PARTIAL_TAG = /<[^>]*$/;
const PARTIAL_ENTITY = /&(?:#x?[0-9a-f]*|[a-z]*)$/i;

function countImages(source: string): number {
  return (source.match(/<img\b/gi) ?? []).length;
}

function firstImageSrc(source: string): string | null {
  const tag = /<img\b[^>]*>/i.exec(source);
  if (!tag) return null;
  const src = /\bsrc\s*=\s*"([^"]+)"/i.exec(tag[0])?.[1];
  return src && DATA_IMAGE.test(src) ? src : null;
}

export interface NotePreviewInfo {
  text: string;
  images: number;
  thumb: string | null;
}

/**
 * 列表预览：有文字就显示文字，没有文字但有图片就带回第一张图做缩略图。
 * 图片的 data URL 常比采样长度还长，先截断会把半截标签当成正文，所以截完再补一刀。
 */
export function notePreviewInfo(
  html: string | null | undefined,
  max = 90,
): NotePreviewInfo {
  const source = String(html ?? '');
  if (!source) return { text: '', images: 0, thumb: null };
  const sample = source
    .slice(0, PREVIEW_SAMPLE)
    .replace(PARTIAL_TAG, '')
    .replace(PARTIAL_ENTITY, '');
  const text = noteTextOnly(sample).replace(/\s+/g, ' ').trim();
  if (text) {
    return {
      text: text.length > max ? `${text.slice(0, max)}…` : text,
      images: 0,
      thumb: null,
    };
  }
  const images = countImages(source);
  return {
    text: '',
    images,
    thumb: images > 0 ? firstImageSrc(source) : null,
  };
}

export function notePreview(html: string | null | undefined, max = 90): string {
  const info = notePreviewInfo(html, max);
  if (info.text) return info.text;
  return info.images > 0 ? '图片' : '';
}

export function noteHasContent(html: string | null | undefined): boolean {
  return notePlainText(html).length > 0;
}
