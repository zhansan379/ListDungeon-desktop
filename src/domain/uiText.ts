/**
 * 界面文案的两套说法 × 两种语言：
 * - plain：普通待办，默认；不出现冒险/委托/经验/等级等游戏化用语
 * - adventure：冒险模式；保留原来的西幻叙事与经验等级
 * - zh-CN / en-US：中文与英文
 *
 * 只影响展示，经验、等级、统计等数据照常记录。
 */
export type UiMode = 'plain' | 'adventure';
export type UiLocale = 'zh-CN' | 'en-US';

export interface UiText {
  /** 是否显示经验与等级 */
  xpEnabled: boolean;

  // 导航
  questsNav: string;
  notesNav: string;
  skillsNav: string;
  townNav: string;
  reviewNav: string;
  growthNav: string;
  settingsNav: string;
  xpLabel: string;
  levelWord: string;

  // 任务
  appTitle: string;
  appName: string;
  taskSection: string;
  addTask: string;
  newTaskTitle: string;
  continueAction: string;
  backToTasks: string;
  reminderTitle: string;
  emptyTasks: string;
  difficultyLabel: string;
  mergeNote: (taskCount: number, cardCount: number) => string;

  // 卡组 / 卡片
  deck: string;
  deckLibrary: string;
  myDecks: string;
  builtinDeck: string;
  newDeck: string;
  renameDeck: string;
  deleteDeck: string;
  deckName: string;
  /** 牌组（改牌组名等旧文案） */
  deckTrack: string;
  deckUnit: string;
  groupBack: string;
  unnamedDeck: string;
  newCopy: string;
  addedDeck: string;
  addedCopy: string;
  copyName: (name: string) => string;
  flashcard: string;
  skipCard: string;
  skippedLabel: string;
  skippedToast: string;
  removedToast: string;
  allDecks: string;
  noDecks: string;
  noDeckMatch: string;
  noDeckInGroup: string;
  loadingDecks: string;
  searchDecks: string;
  searchBuiltinDecks: string;
  ungroupedNote: (count: number) => string;
  groupDeleteMessage: (name: string) => string;
  deleteDeckMessage: (name: string, cardCount: number) => string;
  deckMissing: string;
  emptyDeck: string;
  allCardsInStudy: string;
  favoritesSub: string;
  goDeckLibrary: string;
  backToDeckLibrary: string;
  reviewEmptyHint: string;
  removeStudyMessage: string;
  noBuiltinMatch: string;

  // 成长
  studyTab: string;
  emptyStudyRecords: string;
  growthCta: string;
  growthFooter: string;
  firstRecord: string;

  // 专注
  flow: string;
  flowShort: string;
  flowing: string;
  flowMode: string;
  flowEntered: string;
  flow60: string;
  flowResult: (time: string) => string;

  // 提示与杂项
  doneToast: (xp: number) => string;
  undoToast: (xp: number) => string;
  reviewedToast: (xp: number) => string;
  alreadyRecorded: string;
  previewXp: (rewarded: boolean, xp: number) => string;
  knownConfirm: string;
  calendarInfo: (
    date: string,
    taskCount: number,
    reviewCount: number,
    xp: number,
  ) => string;
}

const PLAIN_ZH: UiText = {
  xpEnabled: false,

  questsNav: '任务',
  notesNav: '便签',
  skillsNav: '卡组',
  townNav: '地图',
  reviewNav: '复习',
  growthNav: '成长',
  settingsNav: '设置',
  xpLabel: '经验',
  levelWord: '等级',

  appTitle: '待办任务Todo',
  appName: '待办任务',
  taskSection: '任务',
  addTask: '新建任务',
  newTaskTitle: '新建任务',
  continueAction: '继续',
  backToTasks: '回到任务',
  reminderTitle: '任务提醒',
  emptyTasks: '没有待办。点下面「＋ 新建任务」，写下第一件事。',
  difficultyLabel: '难度',
  mergeNote: (taskCount, cardCount) =>
    `将合并 ${taskCount} 个任务、${cardCount} 张卡。重复记录不会重复计算。`,

  deck: '卡组',
  deckLibrary: '卡组库',
  myDecks: '我的卡组',
  builtinDeck: '内置卡组',
  newDeck: '新建卡组',
  renameDeck: '重命名卡组',
  deleteDeck: '删除卡组',
  deckName: '卡组名称',
  deckTrack: '卡组',
  deckUnit: '个卡组',
  groupBack: '← 卡组',
  unnamedDeck: '未命名卡组',
  newCopy: '新建卡组',
  addedDeck: '已添加卡组',
  addedCopy: '已添加卡组',
  copyName: (name) => name,
  flashcard: '卡片',
  skipCard: '跳过这张',
  skippedLabel: '已跳过',
  skippedToast: '已跳过，下一轮仍会出现',
  removedToast: '已移出学习，卡片仍在原卡组',
  allDecks: '全部卡组',
  noDecks: '还没有卡组',
  noDeckMatch: '没有匹配的卡组。',
  noDeckInGroup: '这个分组还没有卡组。',
  loadingDecks: '正在加载卡组…',
  searchDecks: '搜索卡组',
  searchBuiltinDecks: '搜索内置卡组',
  ungroupedNote: (count) => `未分组的 ${count} 个卡组不在这里显示`,
  groupDeleteMessage: (name) =>
    `「${name}」里的卡组会回到未分组；卡片、复习历史与记录保留。`,
  deleteDeckMessage: (name, cardCount) =>
    `将删除「${name}」和 ${cardCount} 张卡片；复习历史与记录保留。`,
  deckMissing: '没有找到这个内置卡组。',
  emptyDeck: '这个卡组还没有卡片。',
  allCardsInStudy: '这个卡组的卡片都已加入学习。',
  favoritesSub: '从不同卡组里挑出来的重点卡片。',
  goDeckLibrary: '去卡组库挑几张',
  backToDeckLibrary: '返回卡组库',
  reviewEmptyHint: '可以先回卡组库添加几张，或者下一轮再继续。',
  removeStudyMessage: '卡片仍留在原卡组，之后可以重新加入学习卡池。',
  noBuiltinMatch: '没有匹配的内置卡组。',

  studyTab: '卡片学习',
  emptyStudyRecords: '还没有卡片学习记录，去卡组库开始第一轮复习。',
  growthCta: '去添加任务',
  growthFooter: '完成任务，记住要点',
  firstRecord: '完成第一个任务，或复习第一张卡片，这里就会开始记录。',

  flow: '延长专注',
  flowShort: '延长',
  flowing: '延长中',
  flowMode: '延长专注',
  flowEntered: '已超过计划时间，可以继续或休息',
  flow60: '已超过计划时间 60 分钟，记得休息',
  flowResult: (time) => `其中延长 +${time}`,

  doneToast: () => '已完成',
  undoToast: () => '已取消完成',
  reviewedToast: () => '已记录',
  alreadyRecorded: '本轮已记录',
  previewXp: (rewarded) => (rewarded ? '本周期已记录' : '已记录'),
  knownConfirm: '这张卡会排到 180 天后，本轮不再出现。此操作不计入本轮记录。',
  calendarInfo: (date, taskCount, reviewCount) =>
    `${date} · ${taskCount + reviewCount} 项`,
};

const PLAIN_EN: UiText = {
  xpEnabled: false,

  questsNav: 'Tasks',
  notesNav: 'Notes',
  skillsNav: 'Decks',
  townNav: 'Map',
  reviewNav: 'Review',
  growthNav: 'Growth',
  settingsNav: 'Settings',
  xpLabel: 'XP',
  levelWord: 'Level',

  appTitle: 'Todo',
  appName: 'Todo',
  taskSection: 'Tasks',
  addTask: 'New task',
  newTaskTitle: 'New task',
  continueAction: 'Continue',
  backToTasks: 'Back to tasks',
  reminderTitle: 'Task reminder',
  emptyTasks:
    'No tasks yet. Tap “+ New task” below and write down the first one.',
  difficultyLabel: 'Difficulty',
  mergeNote: (taskCount, cardCount) =>
    `Will merge ${taskCount} tasks and ${cardCount} cards. Duplicate records are not counted twice.`,

  deck: 'Deck',
  deckLibrary: 'Deck library',
  myDecks: 'My decks',
  builtinDeck: 'Built-in decks',
  newDeck: 'New deck',
  renameDeck: 'Rename deck',
  deleteDeck: 'Delete deck',
  deckName: 'Deck name',
  deckTrack: 'Deck',
  deckUnit: 'decks',
  groupBack: '← Decks',
  unnamedDeck: 'Untitled deck',
  newCopy: 'New deck',
  addedDeck: 'Deck added',
  addedCopy: 'Deck added',
  copyName: (name) => name,
  flashcard: 'Card',
  skipCard: 'Skip this card',
  skippedLabel: 'Skipped',
  skippedToast: 'Skipped — it will appear again next round',
  removedToast: 'Removed from study; the card stays in its deck',
  allDecks: 'All decks',
  noDecks: 'No decks yet',
  noDeckMatch: 'No matching decks.',
  noDeckInGroup: 'This group has no decks yet.',
  loadingDecks: 'Loading decks…',
  searchDecks: 'Search decks',
  searchBuiltinDecks: 'Search built-in decks',
  ungroupedNote: (count) => `${count} ungrouped decks are hidden here`,
  groupDeleteMessage: (name) =>
    `Decks in “${name}” will return to Ungrouped; cards, review history and records are kept.`,
  deleteDeckMessage: (name, cardCount) =>
    `Will delete “${name}” and ${cardCount} cards; review history and records are kept.`,
  deckMissing: 'This built-in deck was not found.',
  emptyDeck: 'This deck has no cards yet.',
  allCardsInStudy: 'All cards in this deck are already in study.',
  favoritesSub: 'Key cards picked from different decks.',
  goDeckLibrary: 'Pick some from the deck library',
  backToDeckLibrary: 'Back to deck library',
  reviewEmptyHint:
    'Add a few from the deck library, or continue in the next round.',
  removeStudyMessage:
    'The card stays in its deck and can be added to the study pool again later.',
  noBuiltinMatch: 'No matching built-in decks.',

  studyTab: 'Card study',
  emptyStudyRecords:
    'No card study records yet. Start your first round in the deck library.',
  growthCta: 'Add a task',
  growthFooter: 'Finish tasks, remember what matters',
  firstRecord:
    'Complete your first task or review your first card, and records will start here.',

  flow: 'Extended focus',
  flowShort: 'Extend',
  flowing: 'Extending',
  flowMode: 'Extended focus',
  flowEntered: 'You are past the planned time — continue or take a break',
  flow60: '60 minutes past the plan — remember to rest',
  flowResult: (time) => `incl. extension +${time}`,

  doneToast: () => 'Done',
  undoToast: () => 'Marked as not done',
  reviewedToast: () => 'Recorded',
  alreadyRecorded: 'Already recorded this round',
  previewXp: (rewarded) => (rewarded ? 'Recorded this cycle' : 'Recorded'),
  knownConfirm:
    'This card will be scheduled 180 days out and won’t appear again this round. This action is not counted in this round’s record.',
  calendarInfo: (date, taskCount, reviewCount) =>
    `${date} · ${taskCount + reviewCount} items`,
};

const ADVENTURE_ZH: UiText = {
  xpEnabled: true,

  questsNav: '冒险任务',
  notesNav: '便签',
  skillsNav: '技能书',
  townNav: '城镇',
  reviewNav: '闪卡训练',
  growthNav: '成长',
  settingsNav: '设置',
  xpLabel: '经验',
  levelWord: '等级',

  appTitle: '冒险任务Todo',
  appName: '冒险任务',
  taskSection: '冒险任务',
  addTask: '接受委托',
  newTaskTitle: '新增冒险任务',
  continueAction: '继续冒险',
  backToTasks: '回到冒险任务',
  reminderTitle: '冒险任务提醒',
  emptyTasks: '没有待办。点下面「＋ 接受委托」，写下第一件事。',
  difficultyLabel: '难度与经验',
  mergeNote: (taskCount, cardCount) =>
    `将合并 ${taskCount} 个任务、${cardCount} 张卡。重复记录不会重复发经验。`,

  deck: '技能系',
  deckLibrary: '技能库',
  myDecks: '我的技能系',
  builtinDeck: '内置技能系',
  newDeck: '新建技能系',
  renameDeck: '重命名技能系',
  deleteDeck: '删除技能系',
  deckName: '技能系名称',
  deckTrack: '牌组',
  deckUnit: '个技能系',
  groupBack: '← 技能系',
  unnamedDeck: '未命名技能系',
  newCopy: '新建副本',
  addedDeck: '已添加技能系',
  addedCopy: '已添加副本',
  copyName: (name) => `${name} 副本`,
  flashcard: '闪卡',
  skipCard: '跳过闪卡',
  skippedLabel: '跳过闪卡',
  skippedToast: '已跳过闪卡，下一轮仍会出现',
  removedToast: '已移出学习，卡片仍在原技能系',
  allDecks: '全部技能系',
  noDecks: '还没有技能系',
  noDeckMatch: '没有匹配的技能系。',
  noDeckInGroup: '这个分组还没有技能系。',
  loadingDecks: '正在加载技能库…',
  searchDecks: '搜索技能系',
  searchBuiltinDecks: '搜索内置技能系',
  ungroupedNote: (count) => `未分组的 ${count} 个技能系不在这里显示`,
  groupDeleteMessage: (name) =>
    `「${name}」里的技能系会回到未分组；卡片、复习历史与经验保留。`,
  deleteDeckMessage: (name, cardCount) =>
    `将删除「${name}」和 ${cardCount} 张卡片；复习历史与经验保留。`,
  deckMissing: '没有找到这个内置技能系。',
  emptyDeck: '这个技能系还没有卡片。',
  allCardsInStudy: '这个技能系的卡片都已加入学习。',
  favoritesSub: '从不同技能系里挑出来的重点卡片。',
  goDeckLibrary: '去技能库挑几张',
  backToDeckLibrary: '返回技能库',
  reviewEmptyHint: '可以先回技能库添加几张，或者下一轮再继续。',
  removeStudyMessage: '卡片仍留在原技能系，之后可以重新加入学习卡池。',
  noBuiltinMatch: '没有匹配的内置技能系。',

  studyTab: '闪卡学习',
  emptyStudyRecords: '还没有闪卡学习记录，去技能页开始第一轮复习。',
  growthCta: '去冒险',
  growthFooter: '做完有经验，记住有成长',
  firstRecord: '完成第一个任务，或复习第一张技能卡，这里就会开始记录。',

  flow: '心流',
  flowShort: '心流',
  flowing: '心流中',
  flowMode: '心流模式',
  flowEntered: '已进入心流，可以继续或休息',
  flow60: '心流已超过 60 分钟，记得休息',
  flowResult: (time) => `其中心流 +${time}`,

  doneToast: (xp) => `+${xp} XP`,
  undoToast: (xp) => `经验已回退 ${xp}`,
  reviewedToast: (xp) => `+${xp} XP`,
  alreadyRecorded: '本周期已结算，不重复计经验',
  previewXp: (rewarded, xp) => (rewarded ? '本周期已结算' : `+${xp} XP`),
  knownConfirm: '这张卡会排到 180 天后，本轮不再出现。此操作不发 XP。',
  calendarInfo: (date, _taskCount, _reviewCount, xp) => `${date} · ${xp} XP`,
};

const ADVENTURE_EN: UiText = {
  xpEnabled: true,

  questsNav: 'Quests',
  notesNav: 'Notes',
  skillsNav: 'Skill book',
  townNav: 'Town',
  reviewNav: 'Training',
  growthNav: 'Growth',
  settingsNav: 'Settings',
  xpLabel: 'XP',
  levelWord: 'Level',

  appTitle: 'Quest Log',
  appName: 'Quests',
  taskSection: 'Quests',
  addTask: 'Accept quest',
  newTaskTitle: 'New quest',
  continueAction: 'Continue quest',
  backToTasks: 'Back to quests',
  reminderTitle: 'Quest reminder',
  emptyTasks:
    'No quests yet. Tap “+ Accept quest” below and begin your first one.',
  difficultyLabel: 'Difficulty & XP',
  mergeNote: (taskCount, cardCount) =>
    `Will merge ${taskCount} quests and ${cardCount} cards. Duplicate records won’t grant XP twice.`,

  deck: 'Skill deck',
  deckLibrary: 'Skill library',
  myDecks: 'My skill decks',
  builtinDeck: 'Built-in skill decks',
  newDeck: 'New skill deck',
  renameDeck: 'Rename skill deck',
  deleteDeck: 'Delete skill deck',
  deckName: 'Skill deck name',
  deckTrack: 'Deck',
  deckUnit: 'skill decks',
  groupBack: '← Skill decks',
  unnamedDeck: 'Untitled skill deck',
  newCopy: 'New copy',
  addedDeck: 'Skill deck added',
  addedCopy: 'Copy added',
  copyName: (name) => `${name} copy`,
  flashcard: 'Flashcard',
  skipCard: 'Skip flashcard',
  skippedLabel: 'Skipped',
  skippedToast: 'Flashcard skipped — it will appear again next round',
  removedToast: 'Removed from study; the card stays in its skill deck',
  allDecks: 'All skill decks',
  noDecks: 'No skill decks yet',
  noDeckMatch: 'No matching skill decks.',
  noDeckInGroup: 'This group has no skill decks yet.',
  loadingDecks: 'Loading skill library…',
  searchDecks: 'Search skill decks',
  searchBuiltinDecks: 'Search built-in skill decks',
  ungroupedNote: (count) => `${count} ungrouped skill decks are hidden here`,
  groupDeleteMessage: (name) =>
    `Skill decks in “${name}” will return to Ungrouped; cards, review history and XP are kept.`,
  deleteDeckMessage: (name, cardCount) =>
    `Will delete “${name}” and ${cardCount} cards; review history and XP are kept.`,
  deckMissing: 'This built-in skill deck was not found.',
  emptyDeck: 'This skill deck has no cards yet.',
  allCardsInStudy: 'All cards in this skill deck are already in study.',
  favoritesSub: 'Key cards picked from different skill decks.',
  goDeckLibrary: 'Pick some from the skill library',
  backToDeckLibrary: 'Back to skill library',
  reviewEmptyHint:
    'Add a few from the skill library, or continue in the next round.',
  removeStudyMessage:
    'The card stays in its skill deck and can be added to the study pool again later.',
  noBuiltinMatch: 'No matching built-in skill decks.',

  studyTab: 'Flashcard study',
  emptyStudyRecords:
    'No flashcard study records yet. Start your first round on the Skills page.',
  growthCta: 'Go on a quest',
  growthFooter: 'Quests grant XP, memory builds growth',
  firstRecord:
    'Complete your first quest or review your first skill card, and records will start here.',

  flow: 'Flow',
  flowShort: 'Flow',
  flowing: 'In flow',
  flowMode: 'Flow mode',
  flowEntered: 'You’re in flow — continue or take a break',
  flow60: 'Flow has passed 60 minutes — remember to rest',
  flowResult: (time) => `incl. flow +${time}`,

  doneToast: (xp) => `+${xp} XP`,
  undoToast: (xp) => `XP reverted ${xp}`,
  reviewedToast: (xp) => `+${xp} XP`,
  alreadyRecorded: 'Already settled this cycle; XP is not counted twice',
  previewXp: (rewarded, xp) => (rewarded ? 'Settled this cycle' : `+${xp} XP`),
  knownConfirm:
    'This card will be scheduled 180 days out and won’t appear again this round. This action grants no XP.',
  calendarInfo: (date, _taskCount, _reviewCount, xp) => `${date} · ${xp} XP`,
};

export const UI_TEXT: Record<UiMode, Record<UiLocale, UiText>> = {
  plain: { 'zh-CN': PLAIN_ZH, 'en-US': PLAIN_EN },
  adventure: { 'zh-CN': ADVENTURE_ZH, 'en-US': ADVENTURE_EN },
};

export function textFor(mode: UiMode, locale: UiLocale = 'zh-CN'): UiText {
  return UI_TEXT[mode]?.[locale] ?? PLAIN_ZH;
}
