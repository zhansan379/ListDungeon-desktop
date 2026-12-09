import type { EditorState, Extension, Range } from '@codemirror/state';
import type { SyntaxNode } from '@lezer/common';
import { syntaxTree } from '@codemirror/language';
import {
  Decoration,
  EditorView,
  ViewPlugin,
  WidgetType,
  type DecorationSet,
  type ViewUpdate,
} from '@codemirror/view';

/**
 * 行内实时渲染：光标所在行保留 Markdown 源码，其他行隐藏标记并按富文本显示。
 * 只做展示装饰，文档内容始终是原始 Markdown，保存/同步不受影响。
 */

interface BuildContext {
  state: EditorState;
  activeLines: Set<number>;
  ranges: Range<Decoration>[];
  lineKeys: Set<string>;
}

const strongMark = Decoration.mark({ class: 'cm-md-strong' });
const emphasisMark = Decoration.mark({ class: 'cm-md-em' });
const strikeMark = Decoration.mark({ class: 'cm-md-strike' });
const codeMark = Decoration.mark({ class: 'cm-md-code' });
const linkMark = Decoration.mark({ class: 'cm-md-link' });
const highlightMark = Decoration.mark({ class: 'cm-md-highlight' });
const clozeMark = Decoration.mark({ class: 'cm-md-cloze' });

function activeLineNumbers(state: EditorState): Set<number> {
  const lines = new Set<number>();
  for (const range of state.selection.ranges) {
    const first = state.doc.lineAt(range.from).number;
    const last = state.doc.lineAt(range.to).number;
    for (let line = first; line <= last; line += 1) lines.add(line);
  }
  return lines;
}

function touchesActiveLine(
  ctx: BuildContext,
  from: number,
  to: number,
): boolean {
  const first = ctx.state.doc.lineAt(from).number;
  const last = ctx.state.doc.lineAt(to).number;
  for (let line = first; line <= last; line += 1) {
    if (ctx.activeLines.has(line)) return true;
  }
  return false;
}

function addMark(
  ctx: BuildContext,
  from: number,
  to: number,
  decoration: Decoration,
): void {
  if (from < to) ctx.ranges.push(decoration.range(from, to));
}

/** 隐藏 Markdown 标记；replace 装饰不能跨行，跨行时放弃隐藏。 */
function hide(ctx: BuildContext, from: number, to: number): void {
  if (from >= to) return;
  const start = ctx.state.doc.lineAt(from);
  const end = ctx.state.doc.lineAt(to);
  if (start.number !== end.number) return;
  ctx.ranges.push(Decoration.replace({}).range(from, to));
}

/** 把 `#` / `>` 后面的空格一起藏掉，避免行首多出一个空格。 */
function hideWithLeadingSpace(
  ctx: BuildContext,
  from: number,
  to: number,
): void {
  const lineEnd = ctx.state.doc.lineAt(from).to;
  let end = to;
  while (end < lineEnd) {
    const ch = ctx.state.doc.sliceString(end, end + 1);
    if (ch !== ' ' && ch !== '\t') break;
    end += 1;
  }
  hide(ctx, from, end);
}

function lineDecoration(
  ctx: BuildContext,
  from: number,
  to: number,
  className: string,
): void {
  const first = ctx.state.doc.lineAt(from).number;
  const last = ctx.state.doc.lineAt(to).number;
  for (let number = first; number <= last; number += 1) {
    const line = ctx.state.doc.line(number);
    const key = `${className}:${line.from}`;
    if (ctx.lineKeys.has(key)) continue;
    ctx.lineKeys.add(key);
    ctx.ranges.push(Decoration.line({ class: className }).range(line.from));
  }
}

function childNodes(node: SyntaxNode, name: string): SyntaxNode[] {
  const result: SyntaxNode[] = [];
  for (let child = node.firstChild; child; child = child.nextSibling) {
    if (child.name === name) result.push(child);
  }
  return result;
}

function handleEmphasis(
  ctx: BuildContext,
  node: SyntaxNode,
  markName: string,
  decoration: Decoration,
): void {
  const marks = childNodes(node, markName);
  const from = marks[0]?.to ?? node.from;
  const to = marks[marks.length - 1]?.from ?? node.to;
  addMark(ctx, from, to, decoration);
  if (touchesActiveLine(ctx, node.from, node.to)) return;
  for (const mark of marks) hide(ctx, mark.from, mark.to);
}

function handleInlineCode(ctx: BuildContext, node: SyntaxNode): void {
  const marks = childNodes(node, 'CodeMark');
  const from = marks[0]?.to ?? node.from;
  const to = marks[marks.length - 1]?.from ?? node.to;
  addMark(ctx, from, to, codeMark);
  if (touchesActiveLine(ctx, node.from, node.to)) return;
  for (const mark of marks) hide(ctx, mark.from, mark.to);
}

function handleLink(ctx: BuildContext, node: SyntaxNode): void {
  const marks = childNodes(node, 'LinkMark');
  const textFrom = marks[0]?.to ?? node.from;
  const textTo = marks[1]?.from ?? node.to;
  addMark(ctx, textFrom, textTo, linkMark);
  if (touchesActiveLine(ctx, node.from, node.to)) return;
  for (const mark of marks) hide(ctx, mark.from, mark.to);
  for (const url of childNodes(node, 'URL')) hide(ctx, url.from, url.to);
}

class ImageWidget extends WidgetType {
  constructor(
    readonly src: string,
    readonly alt: string,
  ) {
    super();
  }

  override eq(other: ImageWidget): boolean {
    return other.src === this.src && other.alt === this.alt;
  }

  override toDOM(): HTMLElement {
    const image = document.createElement('img');
    image.className = 'cm-md-image';
    image.src = this.src;
    image.alt = this.alt;
    image.loading = 'lazy';
    image.decoding = 'async';
    return image;
  }

  override ignoreEvent(): boolean {
    return false;
  }
}

function handleImage(ctx: BuildContext, node: SyntaxNode): void {
  const marks = childNodes(node, 'LinkMark');
  const altFrom = marks[1]?.to ?? node.from;
  const altTo = marks[2]?.from ?? node.to;
  if (touchesActiveLine(ctx, node.from, node.to)) {
    addMark(ctx, altFrom, altTo, linkMark);
    return;
  }
  const url = childNodes(node, 'URL')[0];
  if (!url) return;
  const src = ctx.state.doc.sliceString(url.from, url.to);
  if (!src) return;
  if (
    ctx.state.doc.lineAt(node.from).number !==
    ctx.state.doc.lineAt(node.to).number
  ) {
    return;
  }
  const alt = ctx.state.doc.sliceString(altFrom, altTo);
  ctx.ranges.push(
    Decoration.replace({ widget: new ImageWidget(src, alt) }).range(
      node.from,
      node.to,
    ),
  );
}

function handleHeading(
  ctx: BuildContext,
  node: SyntaxNode,
  level: number,
): void {
  lineDecoration(ctx, node.from, node.to, `cm-md-h${level}`);
  if (touchesActiveLine(ctx, node.from, node.to)) return;
  for (const mark of childNodes(node, 'HeaderMark')) {
    hideWithLeadingSpace(ctx, mark.from, mark.to);
  }
}

function handleBlockquote(ctx: BuildContext, node: SyntaxNode): void {
  lineDecoration(ctx, node.from, node.to, 'cm-md-quote');
  if (touchesActiveLine(ctx, node.from, node.to)) return;
  for (const mark of childNodes(node, 'QuoteMark')) {
    hideWithLeadingSpace(ctx, mark.from, mark.to);
  }
}

function handleFencedCode(ctx: BuildContext, node: SyntaxNode): void {
  // 代码围栏保留原样：直接藏掉会留下空行，反而破坏排版。
  lineDecoration(ctx, node.from, node.to, 'cm-md-codeblock');
}

function handleNode(ctx: BuildContext, node: SyntaxNode): void {
  switch (node.name) {
    case 'StrongEmphasis':
      handleEmphasis(ctx, node, 'EmphasisMark', strongMark);
      return;
    case 'Emphasis':
      handleEmphasis(ctx, node, 'EmphasisMark', emphasisMark);
      return;
    case 'Strikethrough':
      handleEmphasis(ctx, node, 'StrikethroughMark', strikeMark);
      return;
    case 'InlineCode':
      handleInlineCode(ctx, node);
      return;
    case 'Link':
      handleLink(ctx, node);
      return;
    case 'Image':
      handleImage(ctx, node);
      return;
    case 'ATXHeading1':
    case 'ATXHeading2':
    case 'ATXHeading3':
    case 'ATXHeading4':
    case 'ATXHeading5':
    case 'ATXHeading6':
      handleHeading(ctx, node, Number(node.name.slice(-1)));
      return;
    case 'Blockquote':
      handleBlockquote(ctx, node);
      return;
    case 'FencedCode':
      handleFencedCode(ctx, node);
      return;
    default:
      return;
  }
}

/** 应用里额外的富文本语法：==高亮== 与 {{挖空}}，以及单独一行的答案分隔。 */
function handleLineSyntax(ctx: BuildContext, visibleLines: Set<number>): void {
  const pattern = /==([^=\n]+)==|\{\{([^{}\n]+)\}\}/g;
  const doc = ctx.state.doc;
  for (const number of visibleLines) {
    const line = doc.line(number);
    if (line.text.trim() === '?') {
      ctx.ranges.push(
        Decoration.line({ class: 'cm-md-answer-line' }).range(line.from),
      );
      continue;
    }
    if (touchesActiveLine(ctx, line.from, line.to)) continue;
    pattern.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = pattern.exec(line.text)) !== null) {
      const from = line.from + match.index;
      const to = from + match[0].length;
      if (match[1] !== undefined) {
        addMark(ctx, from + 2, to - 2, highlightMark);
        hide(ctx, from, from + 2);
        hide(ctx, to - 2, to);
      } else if (match[2] !== undefined) {
        addMark(ctx, from + 2, to - 2, clozeMark);
        hide(ctx, from, from + 2);
        hide(ctx, to - 2, to);
      }
    }
  }
}

function buildDecorations(view: EditorView): DecorationSet {
  const ctx: BuildContext = {
    state: view.state,
    activeLines: activeLineNumbers(view.state),
    ranges: [],
    lineKeys: new Set(),
  };
  const visibleLines = new Set<number>();
  for (const range of view.visibleRanges) {
    const first = view.state.doc.lineAt(range.from).number;
    const last = view.state.doc.lineAt(range.to).number;
    for (let number = first; number <= last; number += 1) {
      visibleLines.add(number);
    }
    syntaxTree(view.state).iterate({
      from: range.from,
      to: range.to,
      enter: (node) => handleNode(ctx, node.node),
    });
  }
  handleLineSyntax(ctx, visibleLines);
  return Decoration.set(ctx.ranges, true);
}

const previewPlugin = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;

    constructor(view: EditorView) {
      this.decorations = buildDecorations(view);
    }

    update(update: ViewUpdate): void {
      if (update.docChanged || update.selectionSet || update.viewportChanged) {
        this.decorations = buildDecorations(update.view);
      }
    }
  },
  { decorations: (instance) => instance.decorations },
);

export function livePreview(): Extension {
  return previewPlugin;
}
