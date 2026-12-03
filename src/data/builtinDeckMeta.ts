/**
 * 内置牌组轻量元数据：只给 stores/skill.ts 做来源回填，
 * 完整卡片内容见 builtinDecksXiaolin.ts（按需加载）。
 */
export interface BuiltinDeckMeta {
  id: string;
  name: string;
  version: number;
}

export const BUILTIN_DECK_META: BuiltinDeckMeta[] = [
  { id: 'builtin-xiaolin-java', name: 'Java基础面试题', version: 1 },
  { id: 'builtin-xiaolin-collections', name: 'Java集合面试题', version: 1 },
  { id: 'builtin-xiaolin-juc', name: 'Java并发编程面试题', version: 1 },
  { id: 'builtin-xiaolin-jvm', name: 'Java虚拟机面试题', version: 1 },
  { id: 'builtin-xiaolin-spring', name: 'Spring面试题', version: 1 },
  { id: 'builtin-xiaolin-cpp', name: 'C++ 面试题', version: 1 },
  { id: 'builtin-xiaolin-golang', name: 'Golang面试题', version: 1 },
  { id: 'builtin-xiaolin-python', name: 'Python面试题', version: 1 },
  { id: 'builtin-xiaolin-mysql', name: 'MySQL 面试题', version: 1 },
  { id: 'builtin-xiaolin-redis', name: 'Redis面试题', version: 1 },
  { id: 'builtin-xiaolin-network', name: '计算机网络面试题', version: 1 },
  { id: 'builtin-xiaolin-os', name: '操作系统面试题', version: 1 },
  { id: 'builtin-xiaolin-data', name: '数据结构与算法面试题', version: 1 },
  { id: 'builtin-xiaolin-mq', name: '消息队列面试题', version: 1 },
  { id: 'builtin-xiaolin-cap', name: '分布式面试题', version: 1 },
  { id: 'builtin-xiaolin-systemdesign', name: '系统设计面试题', version: 1 },
  { id: 'builtin-xiaolin-linux', name: 'Linux 命令面试题', version: 1 },
  { id: 'builtin-xiaolin-git', name: 'Git 面试题', version: 1 },
  { id: 'builtin-xiaolin-docker', name: 'docker面试题', version: 1 },
  {
    id: 'builtin-xiaolin-business_testing',
    name: '业务测试面试题',
    version: 1,
  },
  {
    id: 'builtin-xiaolin-python_automation',
    name: 'Python自动化测试面试题',
    version: 1,
  },
  {
    id: 'builtin-xiaolin-java_automation',
    name: 'Java自动化测试面试题',
    version: 1,
  },
  {
    id: 'builtin-xiaolin-performance_testing',
    name: '性能测试面试题',
    version: 1,
  },
];
