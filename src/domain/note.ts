/**
 * 便签配色：像纸质便签一样固定色，不跟随应用主题。
 * 正文墨色跟着底色走，保证浅色底上的对比度。
 */
export const NOTE_COLOR_IDS = [
  'yellow',
  'green',
  'pink',
  'purple',
  'blue',
  'orange',
  'gray',
] as const;

export type NoteColor = (typeof NOTE_COLOR_IDS)[number];

export interface NoteColorSpec {
  id: NoteColor;
  bg: string;
  ink: string;
}

export const NOTE_COLORS: readonly NoteColorSpec[] = [
  { id: 'yellow', bg: '#fdf2b8', ink: '#4a4330' },
  { id: 'green', bg: '#dcf3cf', ink: '#33452c' },
  { id: 'pink', bg: '#fbd9e4', ink: '#4d3038' },
  { id: 'purple', bg: '#e7dcfb', ink: '#3c3450' },
  { id: 'blue', bg: '#d7eafa', ink: '#2f3f4d' },
  { id: 'orange', bg: '#fde3c4', ink: '#4c3a28' },
  { id: 'gray', bg: '#e9e7e1', ink: '#3f3d38' },
];

export function isNoteColor(value: unknown): value is NoteColor {
  return (
    typeof value === 'string' &&
    (NOTE_COLOR_IDS as readonly string[]).includes(value)
  );
}

export function noteColorSpec(value: string | null | undefined): NoteColorSpec {
  return (
    NOTE_COLORS.find((item) => item.id === value) ??
    (NOTE_COLORS[0] as NoteColorSpec)
  );
}

/** 新建便签时默认用黄色，和纸质便签的直觉一致。 */
export function defaultNoteColor(): NoteColor {
  return 'yellow';
}
