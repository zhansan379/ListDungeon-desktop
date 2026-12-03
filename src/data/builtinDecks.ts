import { XIAOLIN_INTERVIEW_DECKS } from './builtinDecksXiaolin';

export interface BuiltinCard {
  front: string;
  back: string;
  /** 内置牌组的章节名；添加时按首次出现顺序创建章节 */
  chapter?: string;
}

export interface BuiltinDeck {
  id: string;
  name: string;
  description: string;
  category: string;
  subcategory: string;
  /** 收藏数展示；没有真实数据的内置牌组可以不填 */
  stars?: string;
  /** 内置内容版本，用于判断是否需要更新 */
  version?: number;
  cards: BuiltinCard[];
}

export interface BuiltinCategory {
  key: string;
  label: string;
  subs: Array<{ key: string; label: string }>;
}

export const BUILTIN_CATEGORIES: BuiltinCategory[] = [
  { key: 'all', label: '全部', subs: [{ key: 'all', label: '全部' }] },
  {
    key: 'code',
    label: '编程',
    subs: [
      { key: 'all', label: '全部' },
      { key: 'java', label: 'Java' },
      { key: 'cpp', label: 'C++' },
      { key: 'golang', label: 'Go' },
      { key: 'python', label: 'Python' },
    ],
  },
  {
    key: 'testing',
    label: '测试',
    subs: [
      { key: 'all', label: '全部' },
      { key: 'business', label: '业务测试' },
      { key: 'automation', label: '自动化测试' },
      { key: 'performance', label: '性能测试' },
    ],
  },
  {
    key: 'os',
    label: '操作系统',
    subs: [
      { key: 'all', label: '全部' },
      { key: 'os-theory', label: '原理' },
      { key: 'linux', label: 'Linux' },
    ],
  },
  {
    key: 'db',
    label: '数据库',
    subs: [
      { key: 'all', label: '全部' },
      { key: 'mysql', label: 'MySQL' },
      { key: 'redis', label: 'Redis' },
    ],
  },
  {
    key: 'network',
    label: '计算机网络',
    subs: [{ key: 'all', label: '全部' }],
  },
  {
    key: 'algo',
    label: '算法',
    subs: [{ key: 'all', label: '全部' }],
  },
  {
    key: 'arch',
    label: '架构',
    subs: [
      { key: 'all', label: '全部' },
      { key: 'mq', label: '消息队列' },
      { key: 'distributed', label: '分布式' },
      { key: 'systemdesign', label: '系统设计' },
    ],
  },
  {
    key: 'tools',
    label: '工具',
    subs: [
      { key: 'all', label: '全部' },
      { key: 'git', label: 'Git' },
      { key: 'docker', label: 'Docker' },
    ],
  },
];

export const BUILTIN_DECKS: BuiltinDeck[] = [...XIAOLIN_INTERVIEW_DECKS];
