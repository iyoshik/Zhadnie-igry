import type {
  ActionCategory,
  PlayerState,
  ProofTierId,
  QuickActionDomain,
  QuickActionPolarity,
  ResourceDeltas,
  StatKey,
} from '../types/rpg';
import {
  calculateActionScore,
  getRelapseMultiplier,
  getSleepMultiplier,
  getStreakMultiplier,
  STAT_META,
} from './engine';
import { getLocalDateKey } from './pillarsCalendar';

export interface QuickActionPreset {
  id: string;
  title: string;
  shortHint: string;
  domain: QuickActionDomain;
  polarity: QuickActionPolarity;
  category: ActionCategory;
  baseXp: number; // Always 0 for negative actions
  difficultyC: number;
  statWeights: Partial<Record<StatKey, number>>;
  negativeStatDeltas?: Partial<Record<StatKey, number>>;
  resourceDeltas: ResourceDeltas;
  buffDebuffLabel: string;
  keywords: string[];
}

export interface QuickActionDomainMeta {
  id: QuickActionDomain;
  label: string;
  shortLabel: string;
  defaultPolarity: QuickActionPolarity;
  defaultCategory: ActionCategory;
  defaultBaseXp: number;
  defaultDifficultyC: number;
  defaultPositiveWeights: Partial<Record<StatKey, number>>;
  defaultNegativeDeltas: Partial<Record<StatKey, number>>;
  defaultPositiveResources: ResourceDeltas;
  defaultNegativeResources: ResourceDeltas;
  defaultBuffLabel: string;
  defaultDebuffLabel: string;
  description: string;
}

export const QUICK_ACTION_DOMAINS: Record<QuickActionDomain, QuickActionDomainMeta> = {
  home_order: {
    id: 'home_order',
    label: 'Быт и порядок',
    shortLabel: 'Быт',
    defaultPolarity: 'positive',
    defaultCategory: 'meditation_thoughts',
    defaultBaseXp: 16,
    defaultDifficultyC: 0.8,
    defaultPositiveWeights: { discipline: 0.55, focus: 0.25, resilience: 0.2 },
    defaultNegativeDeltas: { discipline: -0.2, focus: -0.15 },
    defaultPositiveResources: { spirit: 3, mana: 2 },
    defaultNegativeResources: { spirit: -3, mana: -2 },
    defaultBuffLabel: 'Бафф порядка: чистая среда снижает фоновый шум',
    defaultDebuffLabel: 'Дебафф беспорядка: фоновая утечка фокуса',
    description: 'Микро-дисциплина среды: постель, уборка, посуда, стирка, рабочий стол',
  },
  recovery_body: {
    id: 'recovery_body',
    label: 'Восстановление и тело',
    shortLabel: 'Тело / отдых',
    defaultPolarity: 'positive',
    defaultCategory: 'yoga_stretch',
    defaultBaseXp: 18,
    defaultDifficultyC: 0.9,
    defaultPositiveWeights: { endurance: 0.4, flexibility: 0.3, resilience: 0.3 },
    defaultNegativeDeltas: { endurance: -0.25, resilience: -0.2 },
    defaultPositiveResources: { hp: 5, mana: 3, spirit: 2 },
    defaultNegativeResources: { hp: -6, mana: -4 },
    defaultBuffLabel: 'Бафф восстановления: пополнение HP/Mana',
    defaultDebuffLabel: 'Дебафф усталости: просадка ресурса тела',
    description: 'Дневной отдых, разминка, прогулка, вода, нормальный приём пищи',
  },
  work_study_content: {
    id: 'work_study_content',
    label: 'Учёба, работа, контент',
    shortLabel: 'Работа / контент',
    defaultPolarity: 'positive',
    defaultCategory: 'sales_finance',
    defaultBaseXp: 28,
    defaultDifficultyC: 1.0,
    defaultPositiveWeights: { mastery: 0.4, focus: 0.35, intelligence: 0.25 },
    defaultNegativeDeltas: { focus: -0.25, mastery: -0.15 },
    defaultPositiveResources: { spirit: 4, mana: -2 },
    defaultNegativeResources: { mana: -5, spirit: -4 },
    defaultBuffLabel: 'Бафф созидания: прямой вклад в цель и доход',
    defaultDebuffLabel: 'Дебафф расфокуса: потеря продуктивного блока',
    description: 'Фокус-сессия, английский, сценарий/заметка, шаг по продукту и деньгам',
  },
  proof_artifacts: {
    id: 'proof_artifacts',
    label: 'Подтверждения (факты)',
    shortLabel: 'Подтверждения',
    defaultPolarity: 'positive',
    defaultCategory: 'youtube',
    defaultBaseXp: 22,
    defaultDifficultyC: 1.0,
    defaultPositiveWeights: { discipline: 0.4, charisma: 0.35, mastery: 0.25 },
    defaultNegativeDeltas: { discipline: -0.2 },
    defaultPositiveResources: { spirit: 4 },
    defaultNegativeResources: { spirit: -3 },
    defaultBuffLabel: 'Бафф прозрачности: подтверждённый артефакт для хроники и кадра',
    defaultDebuffLabel: 'Нет подтверждения: риск самообмана',
    description: 'Снятое видео-подтверждение, фото/чек, замер и фиксация прогресса',
  },
  distractions_habits: {
    id: 'distractions_habits',
    label: 'Отвлечения и привычки (−)',
    shortLabel: 'Отвлечения (−)',
    defaultPolarity: 'negative',
    defaultCategory: 'meditation_thoughts',
    defaultBaseXp: 0,
    defaultDifficultyC: 0,
    defaultPositiveWeights: { resilience: 0.5, discipline: 0.5 },
    defaultNegativeDeltas: { discipline: -0.3, focus: -0.25, resilience: -0.15 },
    defaultPositiveResources: { spirit: 3 },
    defaultNegativeResources: { hp: -4, mana: -6, spirit: -5 },
    defaultBuffLabel: 'Удержание контура: победа над импульсом',
    defaultDebuffLabel: 'Дебафф привычки: 0 XP, отток ресурсов и статов (честный учёт)',
    description: 'Курение, залипание/игры/прокрастинация, импульсивная трата, сбой режима',
  },
};

export const QUICK_ACTION_DOMAIN_LIST: QuickActionDomain[] = [
  'home_order',
  'recovery_body',
  'work_study_content',
  'proof_artifacts',
  'distractions_habits',
];

export const QUICK_ACTION_CATALOG: QuickActionPreset[] = [
  // 1. Быт и порядок
  {
    id: 'qa_make_bed',
    title: 'Застелил постель',
    shortHint: 'Утренний старт порядка · ДИС / ФОК',
    domain: 'home_order',
    polarity: 'positive',
    category: 'meditation_thoughts',
    baseXp: 14,
    difficultyC: 0.8,
    statWeights: { discipline: 0.65, focus: 0.2, resilience: 0.15 },
    resourceDeltas: { spirit: 3, mana: 1 },
    buffDebuffLabel: 'Бафф утреннего порядка: закрыт первый микро-цикл дня',
    keywords: ['постел', 'кроват', 'застел', 'убрал постель'],
  },
  {
    id: 'qa_room_clean',
    title: 'Уборка комнаты / квартиры',
    shortHint: 'Порядок в пространстве · ДИС / УСТ',
    domain: 'home_order',
    polarity: 'positive',
    category: 'road_3km',
    baseXp: 24,
    difficultyC: 1.0,
    statWeights: { discipline: 0.5, resilience: 0.25, endurance: 0.25 },
    resourceDeltas: { spirit: 5, mana: 2 },
    buffDebuffLabel: 'Бафф чистой базы: меньше визуального шума и усталости',
    keywords: ['уборк', 'убрал', 'пылесос', 'подмел', 'вымыл пол', 'прибрал'],
  },
  {
    id: 'qa_dishes',
    title: 'Мытьё посуды',
    shortHint: 'Закрыт бытовой хвост · ДИС / ФОК',
    domain: 'home_order',
    polarity: 'positive',
    category: 'meditation_thoughts',
    baseXp: 15,
    difficultyC: 0.8,
    statWeights: { discipline: 0.6, focus: 0.2, resilience: 0.2 },
    resourceDeltas: { spirit: 3, mana: 1 },
    buffDebuffLabel: 'Бафф закрытого хвоста: кухня готова к следующему приёму пищи',
    keywords: ['посуд', 'помыл тарелк', 'раковин', 'кухн'],
  },
  {
    id: 'qa_laundry',
    title: 'Стирка / разбор вещей',
    shortHint: 'Уход за экипировкой · ДИС / ХАР',
    domain: 'home_order',
    polarity: 'positive',
    category: 'meditation_thoughts',
    baseXp: 18,
    difficultyC: 0.9,
    statWeights: { discipline: 0.55, charisma: 0.25, resilience: 0.2 },
    resourceDeltas: { spirit: 3 },
    buffDebuffLabel: 'Бафф экипировки: чистая одежда для выхода и кадра',
    keywords: ['стирк', 'постир', 'развесил бель', 'вещ', 'шкаф', 'поглад'],
  },
  {
    id: 'qa_desk_order',
    title: 'Порядок на рабочем месте',
    shortHint: 'Подготовка к Deep Work · ФОК / ДИС',
    domain: 'home_order',
    polarity: 'positive',
    category: 'meditation_thoughts',
    baseXp: 16,
    difficultyC: 0.85,
    statWeights: { focus: 0.5, discipline: 0.35, intelligence: 0.15 },
    resourceDeltas: { mana: 4, spirit: 2 },
    buffDebuffLabel: 'Бафф рабочего места: быстрый вход в фокус без отвлечений',
    keywords: ['рабоч', 'стол', 'ноутбук', 'провод', 'порядок на столе', 'закладки'],
  },
  {
    id: 'qa_trash_errands',
    title: 'Вынес мусор / мелкие бытовые дела',
    shortHint: 'Бытовой минимум · ДИС / УСТ',
    domain: 'home_order',
    polarity: 'positive',
    category: 'road_3km',
    baseXp: 14,
    difficultyC: 0.8,
    statWeights: { discipline: 0.55, endurance: 0.25, resilience: 0.2 },
    resourceDeltas: { spirit: 2, hp: 1 },
    buffDebuffLabel: 'Бафф дисциплины: быт не копится в долг',
    keywords: ['мусор', 'бытов', 'сходил в магазин', 'покупк', 'оплатил коммун'],
  },

  // 2. Восстановление и тело
  {
    id: 'qa_nap_rest',
    title: 'Дневной сон / осознанный отдых (20–30 мин)',
    shortHint: 'Перезагрузка ЦНС · HP / Mana',
    domain: 'recovery_body',
    polarity: 'positive',
    category: 'yoga_stretch',
    baseXp: 18,
    difficultyC: 0.9,
    statWeights: { resilience: 0.45, focus: 0.35, endurance: 0.2 },
    resourceDeltas: { hp: 8, mana: 8, spirit: 3 },
    buffDebuffLabel: 'Бафф перезагрузки: восстановлены HP (+8) и Mana (+8)',
    keywords: ['дневной сон', 'подремал', 'поспал днем', 'отдых', 'отдохнул', 'тихий час', 'перезагрузк'],
  },
  {
    id: 'qa_warmup',
    title: 'Разминка / суставная гимнастика / растяжка',
    shortHint: 'Мобильность и кровь · ГИБ / ВЫН',
    domain: 'recovery_body',
    polarity: 'positive',
    category: 'yoga_stretch',
    baseXp: 22,
    difficultyC: 1.0,
    statWeights: { flexibility: 0.55, endurance: 0.25, resilience: 0.2 },
    resourceDeltas: { hp: 6, mana: 3, spirit: 2 },
    buffDebuffLabel: 'Бафф мобильности: сняты зажимы, ускорено восстановление',
    keywords: ['разминк', 'растяжк', 'зарядк', 'сустав', 'йог', 'планк', 'отжиман', 'спин'],
  },
  {
    id: 'qa_walk',
    title: 'Прогулка на свежем воздухе',
    shortHint: 'Аэробный тонус · ВЫН / УСТ',
    domain: 'recovery_body',
    polarity: 'positive',
    category: 'road_3km',
    baseXp: 24,
    difficultyC: 1.0,
    statWeights: { endurance: 0.5, resilience: 0.3, focus: 0.2 },
    resourceDeltas: { hp: 5, mana: 5, spirit: 3 },
    buffDebuffLabel: 'Бафф кислорода: свежая голова и аэробный тонус',
    keywords: ['прогулк', 'погулял', 'прошелся', 'свежий воздух', 'ходьб', 'шагов'],
  },
  {
    id: 'qa_water',
    title: 'Выпил воды / гидратация',
    shortHint: 'База обмена веществ · HP / ФОК',
    domain: 'recovery_body',
    polarity: 'positive',
    category: 'yoga_stretch',
    baseXp: 10,
    difficultyC: 0.8,
    statWeights: { endurance: 0.4, focus: 0.35, discipline: 0.25 },
    resourceDeltas: { hp: 4, mana: 2 },
    buffDebuffLabel: 'Бафф гидратации: поддержка энергии и ясности',
    keywords: ['вод', 'стакан воды', 'попил воды', 'гидратац', 'электролит'],
  },
  {
    id: 'qa_meal',
    title: 'Полноценный приём пищи по плану',
    shortHint: 'Топливо для массы и мозга · HP / СИЛ',
    domain: 'recovery_body',
    polarity: 'positive',
    category: 'yoga_stretch',
    baseXp: 16,
    difficultyC: 0.85,
    statWeights: { strength: 0.35, endurance: 0.35, discipline: 0.3 },
    resourceDeltas: { hp: 7, spirit: 2 },
    buffDebuffLabel: 'Бафф питания: топливо для набора сухой массы',
    keywords: ['поел', 'прием пищи', 'приём пищи', 'завтрак', 'обед', 'ужин', 'перекус', 'каш', 'белок', 'творог', 'яйц'],
  },
  {
    id: 'qa_shower',
    title: 'Контрастный душ / уход за собой',
    shortHint: 'Бодрость и подача · УСТ / ХАР',
    domain: 'recovery_body',
    polarity: 'positive',
    category: 'yoga_stretch',
    baseXp: 15,
    difficultyC: 0.85,
    statWeights: { resilience: 0.45, charisma: 0.35, discipline: 0.2 },
    resourceDeltas: { hp: 4, mana: 4, spirit: 3 },
    buffDebuffLabel: 'Бафф тонуса: сброс сонливости и свежесть в кадре',
    keywords: ['душ', 'контрастн', 'умыл', 'побрил', 'усы', 'уход'],
  },

  // 3. Учёба / работа / контент
  {
    id: 'qa_focus_session',
    title: 'Фокус-сессия (Deep Work 25–50 мин)',
    shortHint: 'Глубокая работа без телефона · ФОК / МАС',
    domain: 'work_study_content',
    polarity: 'positive',
    category: 'sales_finance',
    baseXp: 34,
    difficultyC: 1.15,
    statWeights: { focus: 0.45, mastery: 0.35, intelligence: 0.2 },
    resourceDeltas: { spirit: 5, mana: -3 },
    buffDebuffLabel: 'Бафф глубокого фокуса: защищённый блок без отвлечений',
    keywords: ['фокус', 'deep work', 'помодоро', 'работал над кодом', 'программир', 'разработк', 'сосредоточ'],
  },
  {
    id: 'qa_english',
    title: 'Английский (Shadowing / слова / практика)',
    shortHint: 'Прокачка A2 → B1 · ИНТ / ДИС',
    domain: 'work_study_content',
    polarity: 'positive',
    category: 'english',
    baseXp: 28,
    difficultyC: 1.0,
    statWeights: { intelligence: 0.6, focus: 0.2, discipline: 0.2 },
    resourceDeltas: { spirit: 3, mana: -1 },
    buffDebuffLabel: 'Бафф языка: ежедневный сдвиг к B1',
    keywords: ['английск', 'english', 'shadowing', 'шадоуинг', 'слова', 'аудирован', 'перевод'],
  },
  {
    id: 'qa_script_note',
    title: 'Заметка / сценарий / идея для контента',
    shortHint: 'База для «Усатый.ЖиФ» · ХАР / МАС',
    domain: 'work_study_content',
    polarity: 'positive',
    category: 'youtube',
    baseXp: 24,
    difficultyC: 1.0,
    statWeights: { charisma: 0.4, mastery: 0.35, intelligence: 0.25 },
    resourceDeltas: { spirit: 4, mana: 1 },
    buffDebuffLabel: 'Бафф контента: заготовка для ролика или Shorts',
    keywords: ['заметк', 'сценарий', 'идея', 'контент', 'хук', 'youtube', 'ютуб', 'шортс', 'монтаж', 'пост'],
  },
  {
    id: 'qa_product_money_step',
    title: 'Шаг по продукту / деньгам / отклик',
    shortHint: 'Прямой рычаг к $1 000/мес · МАС / ХАР',
    domain: 'work_study_content',
    polarity: 'positive',
    category: 'sales_finance',
    baseXp: 36,
    difficultyC: 1.2,
    statWeights: { mastery: 0.45, charisma: 0.3, resilience: 0.25 },
    resourceDeltas: { spirit: 6, mana: -2 },
    buffDebuffLabel: 'Бафф рычага: шаг к деньгам, клиентам или продукту',
    keywords: ['продукт', 'деньг', 'доход', 'клиент', 'отклик', 'продаж', 'оффер', 'резюме', 'проект', 'ai-ассистент', 'портфолио'],
  },
  {
    id: 'qa_study_reading',
    title: 'Учёба / чтение / разбор статьи с выводом',
    shortHint: 'Осмысленное изучение · ИНТ / ФОК',
    domain: 'work_study_content',
    polarity: 'positive',
    category: 'english',
    baseXp: 24,
    difficultyC: 1.0,
    statWeights: { intelligence: 0.55, focus: 0.25, mastery: 0.2 },
    resourceDeltas: { spirit: 3, mana: 1 },
    buffDebuffLabel: 'Бафф знаний: переведено в практику и выводы',
    keywords: ['учеб', 'учёб', 'читал', 'книг', 'стать', 'конспект', 'курс', 'лекц', 'документац'],
  },

  // 4. Подтверждения
  {
    id: 'qa_video_proof',
    title: 'Снято видео-подтверждение',
    shortHint: 'Факт на камеру для хроники / Shorts · ХАР / ДИС',
    domain: 'proof_artifacts',
    polarity: 'positive',
    category: 'youtube',
    baseXp: 24,
    difficultyC: 1.05,
    statWeights: { charisma: 0.45, discipline: 0.35, mastery: 0.2 },
    resourceDeltas: { spirit: 5 },
    buffDebuffLabel: 'Бафф видео-факта: материал готов к монтажу и доказательству',
    keywords: ['видео', 'снял видео', 'снято видео', 'записал ролик', 'кадр', 'подтверждение на камеру'],
  },
  {
    id: 'qa_photo_receipt',
    title: 'Фото-факт / чек / скриншот результата',
    shortHint: 'Документальная фиксация · ДИС / УСТ',
    domain: 'proof_artifacts',
    polarity: 'positive',
    category: 'youtube',
    baseXp: 18,
    difficultyC: 0.95,
    statWeights: { discipline: 0.5, resilience: 0.25, mastery: 0.25 },
    resourceDeltas: { spirit: 3 },
    buffDebuffLabel: 'Бафф артефакта: факт зафиксирован документально',
    keywords: ['фото', 'чек', 'скрин', 'скриншот', 'снимок', 'подтвержд', 'отчет', 'отчёт', 'замер'],
  },

  // 5. Отвлечения и привычки (−) — строго 0 XP!
  {
    id: 'qa_smoking',
    title: 'Курение / никотин',
    shortHint: 'Минус к телу и дисциплине · 0 XP',
    domain: 'distractions_habits',
    polarity: 'negative',
    category: 'meditation_thoughts',
    baseXp: 0,
    difficultyC: 0,
    statWeights: {},
    negativeStatDeltas: { endurance: -0.35, discipline: -0.3, resilience: -0.15 },
    resourceDeltas: { hp: -8, mana: -3, spirit: -4 },
    buffDebuffLabel: 'Дебафф никотина: 0 XP, −8 HP, −4 Дух, удар по выносливости',
    keywords: ['кур', 'сигарет', 'покурил', 'никотин', 'вейп', 'айкос', 'табак', 'перекур'],
  },
  {
    id: 'qa_procrastination',
    title: 'Залипание / игры / прокрастинация',
    shortHint: 'Потеря времени и фокуса · 0 XP',
    domain: 'distractions_habits',
    polarity: 'negative',
    category: 'meditation_thoughts',
    baseXp: 0,
    difficultyC: 0,
    statWeights: {},
    negativeStatDeltas: { focus: -0.35, discipline: -0.3, resilience: -0.15 },
    resourceDeltas: { mana: -10, spirit: -6 },
    buffDebuffLabel: 'Дебафф дофаминовой ямы: 0 XP, −10 Mana, −6 Дух, просадка фокуса',
    keywords: ['залип', 'игр', 'поиграл', 'прокрастин', 'скролл', 'лент', 'тикток', 'рилс', 'ютуб залип', 'бездельн', 'откладывал'],
  },
  {
    id: 'qa_impulse_spend',
    title: 'Импульсивная трата',
    shortHint: 'Удар по финансовому плану · 0 XP',
    domain: 'distractions_habits',
    polarity: 'negative',
    category: 'sales_finance',
    baseXp: 0,
    difficultyC: 0,
    statWeights: {},
    negativeStatDeltas: { discipline: -0.35, resilience: -0.25 },
    resourceDeltas: { spirit: -7, mana: -3 },
    buffDebuffLabel: 'Дебафф импульсивной траты: 0 XP, −7 Дух, просадка дисциплины',
    keywords: ['импульсивн', 'лишн трат', 'потратил зря', 'купил ерунд', 'ставка', 'донат', 'транжир', 'трата'],
  },
  {
    id: 'qa_late_sleep_break',
    title: 'Сбой режима / поздний отбой / экран ночью',
    shortHint: 'Удар по восстановлению · 0 XP',
    domain: 'distractions_habits',
    polarity: 'negative',
    category: 'yoga_stretch',
    baseXp: 0,
    difficultyC: 0,
    statWeights: {},
    negativeStatDeltas: { discipline: -0.25, focus: -0.25, endurance: -0.2 },
    resourceDeltas: { hp: -7, mana: -8, spirit: -4 },
    buffDebuffLabel: 'Дебафф сбоя режима: 0 XP, −7 HP, −8 Mana, риск недосыпа',
    keywords: ['поздно лег', 'не выспал', 'сбой режима', 'сидел до ночи', 'экран ночью', 'фастфуд', 'сорвался на сладкое', 'алкогол', 'пиво'],
  },
];

export interface QuickActionClassification {
  presetId: string;
  actionKey: string;
  domain: QuickActionDomain;
  polarity: QuickActionPolarity;
  category: ActionCategory;
  baseXp: number;
  difficultyC: number;
  statWeights: Partial<Record<StatKey, number>>;
  negativeStatDeltas: Partial<Record<StatKey, number>>;
  resourceDeltas: ResourceDeltas;
  buffDebuffLabel: string;
  matchedRule: string;
}

const DOMAIN_EXTRA_KEYWORDS: Record<QuickActionDomain, string[]> = {
  distractions_habits: [
    'курил',
    'сигарет',
    'вейп',
    'никотин',
    'залип',
    'игр',
    'прокраст',
    'скролл',
    'тикток',
    'рилс',
    'импульсив',
    'трат',
    'сорвал',
    'срыв',
    'фастфуд',
    'алкогол',
    'пиво',
    'поздно лег',
    'лень',
    'отвлек',
    'отвлёк',
  ],
  proof_artifacts: [
    'видео',
    'фото',
    'чек',
    'скрин',
    'подтвержд',
    'снял',
    'записал',
    'отчет',
    'отчёт',
    'замер',
  ],
  work_study_content: [
    'фокус',
    'deep work',
    'код',
    'програм',
    'английск',
    'english',
    'shadowing',
    'сценари',
    'заметк',
    'монтаж',
    'youtube',
    'ютуб',
    'продукт',
    'деньг',
    'клиент',
    'отклик',
    'продаж',
    'книг',
    'стать',
    'учеб',
    'учёб',
    'работ',
    'проект',
  ],
  recovery_body: [
    'сон',
    'дрем',
    'отдых',
    'отдохн',
    'разминк',
    'растяжк',
    'зарядк',
    'прогулк',
    'ходьб',
    'вод',
    'поел',
    'завтрак',
    'обед',
    'ужин',
    'каш',
    'еда',
    'душ',
    'тренировк',
    'отжиман',
    'подтяг',
    'присед',
  ],
  home_order: [
    'постел',
    'уборк',
    'посуд',
    'стирк',
    'рабоч',
    'стол',
    'порядок',
    'мусор',
    'квартир',
    'комнат',
    'кухн',
    'вещ',
    'быт',
    'магазин',
  ],
};

function normalizeText(value: string): string {
  return value.toLowerCase().replace(/ё/g, 'е').trim();
}

export function buildCustomActionKey(domain: QuickActionDomain, title: string): string {
  const norm = normalizeText(title)
    .replace(/[^a-zа-я0-9]+/gi, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 32);
  return norm ? `custom_${domain}_${norm}` : `custom_${domain}`;
}

/**
 * Deterministic auto-classifier for presets and arbitrary free-text actions.
 * Negative habits are checked first so a text like «залип в YouTube на 2 часа»
 * is honestly classified as a distraction (−) rather than productive content (+).
 */
export function classifyQuickAction(
  text: string,
  selectedPreset?: QuickActionPreset | null
): QuickActionClassification {
  if (selectedPreset) {
    return {
      presetId: selectedPreset.id,
      actionKey: selectedPreset.id,
      domain: selectedPreset.domain,
      polarity: selectedPreset.polarity,
      category: selectedPreset.category,
      baseXp: selectedPreset.polarity === 'negative' ? 0 : selectedPreset.baseXp,
      difficultyC: selectedPreset.polarity === 'negative' ? 0 : selectedPreset.difficultyC,
      statWeights: selectedPreset.statWeights,
      negativeStatDeltas:
        selectedPreset.negativeStatDeltas ??
        QUICK_ACTION_DOMAINS[selectedPreset.domain].defaultNegativeDeltas,
      resourceDeltas: selectedPreset.resourceDeltas,
      buffDebuffLabel: selectedPreset.buffDebuffLabel,
      matchedRule: `Каталог → ${QUICK_ACTION_DOMAINS[selectedPreset.domain].label}`,
    };
  }

  const norm = normalizeText(text);
  if (!norm) {
    const def = QUICK_ACTION_DOMAINS.home_order;
    return {
      presetId: 'custom',
      actionKey: 'custom_home_order',
      domain: 'home_order',
      polarity: def.defaultPolarity,
      category: def.defaultCategory,
      baseXp: def.defaultBaseXp,
      difficultyC: def.defaultDifficultyC,
      statWeights: def.defaultPositiveWeights,
      negativeStatDeltas: def.defaultNegativeDeltas,
      resourceDeltas: def.defaultPositiveResources,
      buffDebuffLabel: def.defaultBuffLabel,
      matchedRule: 'Ожидание ввода текста (по умолчанию: Быт и порядок)',
    };
  }

  // 1. Check negative presets first so «залип в ютуб» / «импульсивная трата» is never mis-rewarded
  const negativePresets = QUICK_ACTION_CATALOG.filter((p) => p.polarity === 'negative');
  for (const preset of negativePresets) {
    const hit = preset.keywords.find((kw) => norm.includes(normalizeText(kw)));
    if (hit) {
      return {
        presetId: 'custom',
        actionKey: buildCustomActionKey(preset.domain, text),
        domain: preset.domain,
        polarity: 'negative',
        category: preset.category,
        baseXp: 0,
        difficultyC: 0,
        statWeights: {},
        negativeStatDeltas:
          preset.negativeStatDeltas ?? QUICK_ACTION_DOMAINS.distractions_habits.defaultNegativeDeltas,
        resourceDeltas: preset.resourceDeltas,
        buffDebuffLabel: preset.buffDebuffLabel,
        matchedRule: `Авто-классификатор: ключ «${hit}» → ${QUICK_ACTION_DOMAINS[preset.domain].label} (−)`,
      };
    }
  }

  // 2. Check general negative domain keywords
  const negHit = DOMAIN_EXTRA_KEYWORDS.distractions_habits.find((kw) =>
    norm.includes(normalizeText(kw))
  );
  if (negHit) {
    const meta = QUICK_ACTION_DOMAINS.distractions_habits;
    return {
      presetId: 'custom',
      actionKey: buildCustomActionKey('distractions_habits', text),
      domain: 'distractions_habits',
      polarity: 'negative',
      category: meta.defaultCategory,
      baseXp: 0,
      difficultyC: 0,
      statWeights: {},
      negativeStatDeltas: meta.defaultNegativeDeltas,
      resourceDeltas: meta.defaultNegativeResources,
      buffDebuffLabel: meta.defaultDebuffLabel,
      matchedRule: `Авто-классификатор: ключ «${negHit}» → ${meta.label} (−)`,
    };
  }

  // 3. Check positive presets by keyword
  const positivePresets = QUICK_ACTION_CATALOG.filter((p) => p.polarity === 'positive');
  for (const preset of positivePresets) {
    const hit = preset.keywords.find((kw) => norm.includes(normalizeText(kw)));
    if (hit) {
      return {
        presetId: 'custom',
        actionKey: buildCustomActionKey(preset.domain, text),
        domain: preset.domain,
        polarity: 'positive',
        category: preset.category,
        baseXp: preset.baseXp,
        difficultyC: preset.difficultyC,
        statWeights: preset.statWeights,
        negativeStatDeltas: QUICK_ACTION_DOMAINS[preset.domain].defaultNegativeDeltas,
        resourceDeltas: preset.resourceDeltas,
        buffDebuffLabel: preset.buffDebuffLabel,
        matchedRule: `Авто-классификатор: ключ «${hit}» → ${QUICK_ACTION_DOMAINS[preset.domain].label} (+)`,
      };
    }
  }

  // 4. Fallback domain keyword sweep
  const checkOrder: QuickActionDomain[] = [
    'proof_artifacts',
    'work_study_content',
    'recovery_body',
    'home_order',
  ];
  for (const domain of checkOrder) {
    const hit = DOMAIN_EXTRA_KEYWORDS[domain].find((kw) => norm.includes(normalizeText(kw)));
    if (hit) {
      const meta = QUICK_ACTION_DOMAINS[domain];
      return {
        presetId: 'custom',
        actionKey: buildCustomActionKey(domain, text),
        domain,
        polarity: 'positive',
        category: meta.defaultCategory,
        baseXp: meta.defaultBaseXp,
        difficultyC: meta.defaultDifficultyC,
        statWeights: meta.defaultPositiveWeights,
        negativeStatDeltas: meta.defaultNegativeDeltas,
        resourceDeltas: meta.defaultPositiveResources,
        buffDebuffLabel: meta.defaultBuffLabel,
        matchedRule: `Авто-классификатор: ключ «${hit}» → ${meta.label} (+)`,
      };
    }
  }

  // 5. Neutral fallback when no keyword matched
  const fallback = QUICK_ACTION_DOMAINS.home_order;
  return {
    presetId: 'custom',
    actionKey: buildCustomActionKey('home_order', text),
    domain: 'home_order',
    polarity: 'positive',
    category: fallback.defaultCategory,
    baseXp: fallback.defaultBaseXp,
    difficultyC: fallback.defaultDifficultyC,
    statWeights: fallback.defaultPositiveWeights,
    negativeStatDeltas: fallback.defaultNegativeDeltas,
    resourceDeltas: fallback.defaultPositiveResources,
    buffDebuffLabel: fallback.defaultBuffLabel,
    matchedRule: 'Точного ключа нет → «Быт и порядок (+)» (можно изменить вручную ниже)',
  };
}

export function applyManualClassificationOverride(
  auto: QuickActionClassification,
  overrideDomain: QuickActionDomain | null,
  overridePolarity: QuickActionPolarity | null
): {
  classification: QuickActionClassification;
  manualOverride: boolean;
} {
  const domain = overrideDomain ?? auto.domain;
  const polarity = overridePolarity ?? auto.polarity;
  const domainChanged = overrideDomain !== null && overrideDomain !== auto.domain;
  const polarityChanged = overridePolarity !== null && overridePolarity !== auto.polarity;
  const manualOverride = domainChanged || polarityChanged;

  if (!manualOverride) {
    return { classification: auto, manualOverride: false };
  }

  const meta = QUICK_ACTION_DOMAINS[domain];
  const isNegative = polarity === 'negative';

  return {
    manualOverride: true,
    classification: {
      ...auto,
      actionKey: polarityChanged ? `${auto.actionKey}__${polarity}` : auto.actionKey,
      domain,
      polarity,
      category: domainChanged ? meta.defaultCategory : auto.category,
      baseXp: isNegative ? 0 : domainChanged ? meta.defaultBaseXp : Math.max(14, auto.baseXp || meta.defaultBaseXp),
      difficultyC: isNegative
        ? 0
        : domainChanged
          ? meta.defaultDifficultyC
          : auto.difficultyC > 0
            ? auto.difficultyC
            : meta.defaultDifficultyC,
      statWeights: isNegative
        ? {}
        : domainChanged || Object.keys(auto.statWeights).length === 0
          ? meta.defaultPositiveWeights
          : auto.statWeights,
      negativeStatDeltas: isNegative
        ? domainChanged || Object.keys(auto.negativeStatDeltas).length === 0
          ? meta.defaultNegativeDeltas
          : auto.negativeStatDeltas
        : meta.defaultNegativeDeltas,
      resourceDeltas: isNegative
        ? domainChanged
          ? meta.defaultNegativeResources
          : auto.polarity === 'negative'
            ? auto.resourceDeltas
            : meta.defaultNegativeResources
        : domainChanged
          ? meta.defaultPositiveResources
          : auto.polarity === 'positive'
            ? auto.resourceDeltas
            : meta.defaultPositiveResources,
      buffDebuffLabel: isNegative ? meta.defaultDebuffLabel : meta.defaultBuffLabel,
      matchedRule: `Ручной выбор: ${meta.label} (${isNegative ? '−' : '+'})`,
    },
  };
}

function getPreviousIsoDate(dateKey: string): string {
  const parts = dateKey.split('-').map(Number);
  if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) {
    return '';
  }
  const d = new Date(parts[0], parts[1] - 1, parts[2]);
  d.setDate(d.getDate() - 1);
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

export function formatStatDeltasSummary(statDeltas: Partial<Record<StatKey, number>>): string {
  const parts = (Object.entries(statDeltas) as [StatKey, number][])
    .filter(([, val]) => typeof val === 'number' && val !== 0)
    .map(([k, val]) => `${STAT_META[k].short} ${val > 0 ? '+' : ''}${val.toFixed(2)}`);
  return parts.join(' · ');
}

export function formatResourceDeltasSummary(res: ResourceDeltas): string {
  const parts: string[] = [];
  if (typeof res.hp === 'number' && res.hp !== 0) {
    parts.push(`HP ${res.hp > 0 ? '+' : ''}${res.hp}`);
  }
  if (typeof res.mana === 'number' && res.mana !== 0) {
    parts.push(`Mana ${res.mana > 0 ? '+' : ''}${res.mana}`);
  }
  if (typeof res.spirit === 'number' && res.spirit !== 0) {
    parts.push(`Дух ${res.spirit > 0 ? '+' : ''}${res.spirit}`);
  }
  return parts.join(' · ');
}

export interface QuickActionEvaluation {
  title: string;
  domain: QuickActionDomain;
  domainLabel: string;
  polarity: QuickActionPolarity;
  category: ActionCategory;
  actionKey: string;
  presetId: string;
  manualOverride: boolean;
  classificationReason: string;
  xpDelta: number;
  statDeltas: Partial<Record<StatKey, number>>;
  resourceDeltas: ResourceDeltas;
  buffDebuffLabel: string;
  actionStreak: number;
  actionStreakBonusMult: number;
  repeatTodayCount: number;
  antiFarmMultiplier: number;
  effectiveDifficultyC: number;
  proofTier?: ProofTierId;
  proofTierLabel?: string;
  proofTierMult?: number;
  semanticActionTag?: string;
  causalFormula: string;
  shortEffectSummary: string;
}

/**
 * Unified causal evaluator for Quick Actions.
 * Uses the exact same engine multipliers (Sleep, Morale, Global Streak, Relapse, Cascade,
 * Proof-of-Action Tier, and EventLog-backed Cross-Screen Anti-Farm) and strictly 0 XP for negative habits.
 */
export function evaluateQuickActionOutcome(
  state: PlayerState,
  input: {
    title: string;
    note?: string;
    artifactUrl?: string;
    classification: QuickActionClassification;
    manualOverride: boolean;
    todayDateKey?: string;
  }
): QuickActionEvaluation {
  const todayKey = input.todayDateKey ?? getLocalDateKey();
  const { classification } = input;
  const domainMeta = QUICK_ACTION_DOMAINS[classification.domain];
  const actionKey = classification.actionKey;

  const existingToday = state.quickActionTodayCounts?.[actionKey];
  const prevRepeatsToday = existingToday && existingToday.date === todayKey ? existingToday.count : 0;
  const nextRepeatNumber = prevRepeatsToday + 1;

  const existingStreak = state.quickActionStreaks?.[actionKey];
  const yesterdayKey = getPreviousIsoDate(todayKey);

  // Strict rule: Negative actions NEVER grant XP, NEVER grant positive stats, NEVER grow positive streaks
  if (classification.polarity === 'negative') {
    const statDeltas: Partial<Record<StatKey, number>> = {};
    for (const [k, rawVal] of Object.entries(classification.negativeStatDeltas) as [
      StatKey,
      number,
    ][]) {
      if (typeof rawVal === 'number' && rawVal !== 0) {
        const negativeVal = -Math.abs(rawVal);
        statDeltas[k] = Number(negativeVal.toFixed(2));
      }
    }

    const resourceDeltas: ResourceDeltas = {
      hp:
        typeof classification.resourceDeltas.hp === 'number' && classification.resourceDeltas.hp !== 0
          ? -Math.abs(Math.round(classification.resourceDeltas.hp))
          : undefined,
      mana:
        typeof classification.resourceDeltas.mana === 'number' &&
        classification.resourceDeltas.mana !== 0
          ? -Math.abs(Math.round(classification.resourceDeltas.mana))
          : undefined,
      spirit:
        typeof classification.resourceDeltas.spirit === 'number' &&
        classification.resourceDeltas.spirit !== 0
          ? -Math.abs(Math.round(classification.resourceDeltas.spirit))
          : undefined,
    };

    const statsStr = formatStatDeltasSummary(statDeltas);
    const resStr = formatResourceDeltasSummary(resourceDeltas);
    const effectParts = ['0 XP (вредные привычки без наград)', statsStr, resStr].filter(Boolean);

    const repeatLabel =
      nextRepeatNumber > 1 ? `Повтор за сегодня #${nextRepeatNumber}` : 'Первая фиксация за день';
    const causalFormula = `${classification.matchedRule} | ${repeatLabel} | Правило: 0 XP → ${effectParts.join(' · ')}`;

    return {
      title: input.title.trim(),
      domain: classification.domain,
      domainLabel: domainMeta.label,
      polarity: 'negative',
      category: classification.category,
      actionKey,
      presetId: classification.presetId,
      manualOverride: input.manualOverride,
      classificationReason: classification.matchedRule,
      xpDelta: 0,
      statDeltas,
      resourceDeltas,
      buffDebuffLabel: classification.buffDebuffLabel,
      actionStreak: 0,
      actionStreakBonusMult: 1,
      repeatTodayCount: nextRepeatNumber,
      antiFarmMultiplier: 1,
      effectiveDifficultyC: 0,
      causalFormula,
      shortEffectSummary: effectParts.join(' · '),
    };
  }

  // Positive action: compute per-action streak across distinct days
  let nextActionStreak = 1;
  if (existingStreak) {
    if (existingStreak.lastDate === todayKey) {
      nextActionStreak = Math.max(1, existingStreak.count);
    } else if (existingStreak.lastDate === yesterdayKey) {
      nextActionStreak = existingStreak.count + 1;
    } else {
      nextActionStreak = 1;
    }
  }

  // Modest transparent habit streak bonus: +5% per consecutive day from day 2, capped at +15% (1.15x)
  const actionStreakBonusMult =
    nextActionStreak >= 2
      ? Number(Math.min(1.15, 1 + (nextActionStreak - 1) * 0.05).toFixed(2))
      : 1.0;

  // Unified engine breakdown (sleep, morale, global streak, cross-screen EventLog anti-farm, cascade, relapse ramp, Proof Tier)
  const engineScore = calculateActionScore(
    state,
    classification.baseXp,
    classification.category,
    classification.difficultyC,
    {
      title: input.title.trim(),
      proofText: input.note?.trim() || input.title.trim(),
      artifactUrl: input.artifactUrl,
      extraActionRepeatsToday: prevRepeatsToday,
    }
  );

  // Combine unified engine score with modest per-action multi-day streak bonus
  const combinedAntiFarm = engineScore.antiFarmMult;
  const hardZero = engineScore.hardCappedToZero || prevRepeatsToday >= 4;
  const rawFinalXp = engineScore.finalXp * actionStreakBonusMult;
  const finalXp = hardZero ? 0 : Math.max(1, Math.round(rawFinalXp));

  // Distribute stat deltas across domain-specific statWeights so e.g. «Застелил постель» genuinely boosts ДИС/ФОК
  const statPool = (finalXp / 45) * engineScore.statGrowthMult;
  const statDeltas: Partial<Record<StatKey, number>> = {};
  const weights =
    Object.keys(classification.statWeights).length > 0
      ? classification.statWeights
      : domainMeta.defaultPositiveWeights;

  for (const [k, weight] of Object.entries(weights) as [StatKey, number][]) {
    if (typeof weight === 'number' && weight > 0 && finalXp > 0) {
      const delta = Number((statPool * weight).toFixed(2));
      if (delta > 0) {
        statDeltas[k] = delta;
      }
    }
  }

  // Resources scale down with cross-screen anti-farm so tapping «Выпил воды» 10 times across screens doesn't farm infinite HP
  const scaleResource = (val?: number): number | undefined => {
    if (typeof val !== 'number' || val === 0) return undefined;
    if (val < 0) return Math.round(val);
    if (hardZero) return 0;
    const scaled = Math.round(val * combinedAntiFarm);
    return scaled > 0 ? scaled : undefined;
  };

  const resourceDeltas: ResourceDeltas = {
    hp: scaleResource(classification.resourceDeltas.hp),
    mana: scaleResource(classification.resourceDeltas.mana),
    spirit: scaleResource(classification.resourceDeltas.spirit),
  };

  const sleepMult = getSleepMultiplier(state.owner.sleepHours).multiplier;
  const streakMult = getStreakMultiplier(state.streakDays);
  const relapseMult = getRelapseMultiplier(state.relapseControl).multiplier;

  const statsStr = formatStatDeltasSummary(statDeltas);
  const resStr = formatResourceDeltasSummary(resourceDeltas);
  const effectParts = [`+${finalXp} XP`, statsStr, resStr].filter(Boolean);

  const antiFarmNote = engineScore.antiFarmSummary;

  const streakNote =
    nextActionStreak >= 2
      ? `Серия действия ${nextActionStreak} дн. (${actionStreakBonusMult.toFixed(2)}×) · Общ. серия ${streakMult.toFixed(2)}×`
      : `Серия действия 1 дн. · Общ. серия ${streakMult.toFixed(2)}×`;

  const causalFormula = `${classification.matchedRule} | База ${classification.baseXp} × C ${classification.difficultyC.toFixed(2)}× × Сон ${sleepMult.toFixed(2)}× × Срыв ${relapseMult.toFixed(2)}× × ${engineScore.proofTierLabel} | ${streakNote} | ${antiFarmNote} → ${effectParts.join(' · ')}`;

  return {
    title: input.title.trim(),
    domain: classification.domain,
    domainLabel: domainMeta.label,
    polarity: 'positive',
    category: classification.category,
    actionKey,
    presetId: classification.presetId,
    manualOverride: input.manualOverride,
    classificationReason: classification.matchedRule,
    xpDelta: finalXp,
    statDeltas,
    resourceDeltas,
    buffDebuffLabel:
      hardZero
        ? 'Анти-фарм: факт записан в Хронику без дополнительного XP'
        : classification.buffDebuffLabel,
    actionStreak: nextActionStreak,
    actionStreakBonusMult,
    repeatTodayCount: nextRepeatNumber,
    antiFarmMultiplier: combinedAntiFarm,
    effectiveDifficultyC: classification.difficultyC,
    proofTier: engineScore.proofTier,
    proofTierLabel: engineScore.proofTierLabel,
    proofTierMult: engineScore.proofTierMult,
    semanticActionTag: engineScore.semanticActionTag,
    causalFormula,
    shortEffectSummary: effectParts.join(' · '),
  };
}
