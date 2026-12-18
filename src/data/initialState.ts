import type {
  ActionCategory,
  BookItem,
  InventoryItem,
  PlayerState,
  Quest,
  RelapseCategory,
  WorkoutProgramDay,
} from '../types/rpg';
import { DEFAULT_AVATAR_3D_SETTINGS } from '../utils/avatarMorphs';
import { createDefaultStarterHabits } from '../utils/habitsAndBlindSpots';
import { getLocalDateKey } from '../utils/pillarsCalendar';
import { PLAYER_STATE_SCHEMA_VERSION } from '../utils/storageGuard';

export const STORAGE_KEY = 'greedy_games_rpg_os_v1';

export interface FoodPreset {
  id: string;
  name: string;
  grams: number;
  calories: number;
  protein: number;
  fat: number;
  carbs: number;
  note: string;
}

export const FOOD_PRESETS: FoodPreset[] = [
  {
    id: 'fp_oats_eggs',
    name: 'Овсянка + 3 яйца (завтрак)',
    grams: 340,
    calories: 520,
    protein: 28,
    fat: 21,
    carbs: 54,
    note: 'Базовый плотный завтрак для ровной энергии без скачков сахара.',
  },
  {
    id: 'fp_buckwheat_chicken',
    name: 'Гречка + куриное филе (обед)',
    grams: 380,
    calories: 560,
    protein: 48,
    fat: 9,
    carbs: 68,
    note: 'Чистый белок + сложные углеводы на набор сухой массы.',
  },
  {
    id: 'fp_rice_eggs_veggies',
    name: 'Рис + 3 яйца + овощи',
    grams: 360,
    calories: 510,
    protein: 24,
    fat: 18,
    carbs: 62,
    note: 'Быстрый бюджетный приём пищи дома.',
  },
  {
    id: 'fp_cottage_cheese',
    name: 'Творог 5% + банан / мёд',
    grams: 280,
    calories: 360,
    protein: 32,
    fat: 10,
    carbs: 34,
    note: 'Медленный белок вечером для восстановления мышц во сне.',
  },
  {
    id: 'fp_chicken_pasta',
    name: 'Макароны тв. сортов + курица',
    grams: 400,
    calories: 620,
    protein: 44,
    fat: 11,
    carbs: 84,
    note: 'Топливо после маршрута 3 км и силовой на площадке.',
  },
  {
    id: 'fp_herring_potato',
    name: 'Сельдь / скумбрия + картофель',
    grams: 350,
    calories: 540,
    protein: 34,
    fat: 24,
    carbs: 46,
    note: 'Омега-3 и калории для зимнего восстановления.',
  },
  {
    id: 'fp_peanut_bread',
    name: 'Хлеб + арахисовая паста / орехи',
    grams: 120,
    calories: 440,
    protein: 14,
    fat: 24,
    carbs: 42,
    note: 'Компактный добор калорий, когда нет времени готовить.',
  },
  {
    id: 'fp_kefir_banana',
    name: 'Кефир 500 мл + банан',
    grams: 620,
    calories: 340,
    protein: 16,
    fat: 12,
    carbs: 42,
    note: 'Лёгкий перекус между блоками работы.',
  },
];

export const RELAPSE_CATEGORY_META: Record<
  RelapseCategory,
  { label: string; hint: string }
> = {
  distractions: {
    label: 'Отвлечения / думскроллинг',
    hint: 'Бесцельный YouTube, ленты, новости, перепрыгивание между вкладками вместо главного шага.',
  },
  gambling: {
    label: 'Азарт / импульсивные траты',
    hint: 'Любая попытка быстрого дофамина через ставки, игры на деньги или незапланированные траты.',
  },
  substances: {
    label: 'Алкоголь / никотин / стимуляторы',
    hint: 'Всё, что просаживает восстановление, сон и ясность головы на следующий день.',
  },
  sleep_routine: {
    label: 'Сбой режима сна',
    hint: 'Засиделся глубоко за полночь без критической причины, сбил подъём и утреннее окно.',
  },
  other: {
    label: 'Другое нарушение контура',
    hint: 'Честная фиксация любого отката от выбранных правил без самообмана.',
  },
};

export interface QuestTemplate {
  title: string;
  subtitle: string;
  category: ActionCategory;
  baseXp: number;
  tag: string;
}

export const QUEST_GENERATOR_POOL: QuestTemplate[] = [
  {
    title: 'Дорога 3 км до площадки и обратно',
    subtitle: 'Бодрый шаг без залипания в экран + 10 мин разминки на турнике',
    category: 'road_3km',
    baseXp: 40,
    tag: 'Выносливость',
  },
  {
    title: 'Подводящие к подтягиваниям (4 подхода)',
    subtitle: 'Австралийские подтягивания + негативы + активный вис',
    category: 'strength_workout',
    baseXp: 45,
    tag: 'Турник 0→5',
  },
  {
    title: 'Утренняя мобилизация и растяжка (15 мин)',
    subtitle: 'Плечи, грудной отдел, тазобедренные и поясница после ноутбука',
    category: 'yoga_stretch',
    baseXp: 30,
    tag: 'Подвижность',
  },
  {
    title: 'Shadowing 20 мин (English A2→B1)',
    subtitle: 'Повторение вслух за носителем + 5 живых фраз в конспект',
    category: 'english',
    baseXp: 35,
    tag: 'English',
  },
  {
    title: '5 живых касаний бизнесу без звонков',
    subtitle: 'Персональные текстовые сообщения с разбором боли и мини-оффером',
    category: 'sales_finance',
    baseXp: 50,
    tag: 'Доход AI',
  },
  {
    title: 'Собрать 1 мини-демо AI-ассистента',
    subtitle: 'Рабочий сценарий/промпт под реальную нишу + скрин или ссылка',
    category: 'sales_finance',
    baseXp: 55,
    tag: 'Артефакт',
  },
  {
    title: 'Честный кадр / хук для «Усатый.ЖиФ»',
    subtitle: 'Записать 30–60 сек живого материала в светлое окно до 15:00',
    category: 'youtube',
    baseXp: 45,
    tag: 'YouTube',
  },
  {
    title: 'Тишина 15 мин + разбор мыслей',
    subtitle: 'Без телефона: выгрузить тревоги на лист и зафиксировать 1 шаг',
    category: 'meditation_thoughts',
    baseXp: 30,
    tag: 'Фокус',
  },
  {
    title: 'Черновой монтаж 2 мин выпуска',
    subtitle: 'Отобрать кадры, вырезать паузы, проверить звук и темп',
    category: 'youtube',
    baseXp: 45,
    tag: 'Монтаж',
  },
  {
    title: 'Отжимания + приседания дома (3 круга)',
    subtitle: 'Техничная база в день без выхода на площадку',
    category: 'strength_workout',
    baseXp: 35,
    tag: 'База тела',
  },
];

const STARTER_BOOKS: BookItem[] = [
  {
    id: 'bk_1',
    title: 'Атомные привычки',
    author: 'Джеймс Клир',
    kind: 'book',
    status: 'not_started',
    progress: 0,
    completed: false,
    bonuses: { discipline: 3, focus: 2 },
    takeaway: 'Малые ежедневные системы и настройка среды сильнее разовых рывков мотивации.',
  },
  {
    id: 'bk_2',
    title: 'Спроси маму',
    author: 'Роб Фитцпатрик',
    kind: 'book',
    status: 'not_started',
    progress: 0,
    completed: false,
    bonuses: { charisma: 3, mastery: 2 },
    takeaway: 'В переговорах спрашивать о реальных проблемах и прошлых тратах клиента, а не просить комплименты идее.',
  },
  {
    id: 'bk_3',
    title: 'В работу с головой (Deep Work)',
    author: 'Кэл Ньюпорт',
    kind: 'book',
    status: 'not_started',
    progress: 0,
    completed: false,
    bonuses: { focus: 4, intelligence: 2 },
    takeaway: 'Ценный результат рождается в защищённых блоках глубокой концентрации без переключений.',
  },
  {
    id: 'bk_4',
    title: 'Предложение на $100M ($100M Offers)',
    author: 'Алекс Хормози',
    kind: 'book',
    status: 'not_started',
    progress: 0,
    completed: false,
    bonuses: { mastery: 3, resilience: 2 },
    takeaway: 'Усиливать ценность оффера через конкретный измеримый результат, скорость и снятие риска.',
  },
  {
    id: 'bk_5',
    title: 'Prompt Engineering Guide (Anthropic / OpenAI)',
    author: 'Документация и практика',
    kind: 'article',
    status: 'not_started',
    progress: 0,
    completed: false,
    bonuses: { intelligence: 3, mastery: 2 },
    takeaway: 'Структурированные системные промпты, примеры few-shot и проверка граничных случаев.',
  },
];

export const STARTER_BOOK_IDS: ReadonlySet<string> = new Set(STARTER_BOOKS.map((b) => b.id));

const STARTER_INVENTORY: InventoryItem[] = [
  {
    id: 'inv_compaq_cq57',
    name: 'Compaq Presario CQ57 (Ubuntu/LXQt)',
    category: 'Рабочий инструмент',
    rarity: 'gray',
    colorName: 'Серый старт',
    colorHex: '#94a3b8',
    description: 'Стартовый ноутбук (~1.7 ГБ ОЗУ с zram). Ограничение по железу, которое дисциплинирует писать лёгкий код.',
    owned: true,
    equipped: true,
    bonuses: { intelligence: 2, resilience: 2 },
  },
  {
    id: 'inv_iphone_se',
    name: 'iPhone SE (камера «Усатый.ЖиФ»)',
    category: 'Съёмка',
    rarity: 'green',
    colorName: 'Изумруд',
    colorHex: '#34d399',
    description: 'Компактная камера для живых документальных кадров и Shorts без сложного продакшена.',
    owned: true,
    equipped: true,
    bonuses: { charisma: 2, mastery: 1 },
  },
  {
    id: 'inv_bands',
    name: 'Резинки для турника и растяжки',
    category: 'Спорт',
    rarity: 'green',
    colorName: 'Спорт',
    colorHex: '#10b981',
    description: 'Помогают отработать полную амплитуду подтягиваний на пути 0 → 5 и разминку плеч.',
    owned: true,
    equipped: true,
    bonuses: { strength: 2, flexibility: 2 },
  },
  {
    id: 'inv_running_shoes',
    name: 'Кроссовки для маршрута 3 км',
    category: 'Спорт',
    rarity: 'blue',
    colorName: 'Синий',
    colorHex: '#38bdf8',
    description: 'Базовая экипировка на дорогу до спортивной площадки и прогулки в светлое окно.',
    owned: true,
    equipped: false,
    bonuses: { endurance: 3, resilience: 1 },
  },
  {
    id: 'inv_workstation_pc',
    name: 'Рабочий ПК / Ноутбук (Цель фонда)',
    category: 'Апгрейд',
    rarity: 'purple',
    colorName: 'Эпик',
    colorHex: '#c084fc',
    description: 'Следующий уровень производительности для быстрого монтажа и AI-разработки без лагов.',
    owned: false,
    equipped: false,
    bonuses: { mastery: 5, focus: 4, intelligence: 3 },
  },
  {
    id: 'inv_mic_pro',
    name: 'Петличка / Чистый звук для канала',
    category: 'Съёмка',
    rarity: 'blue',
    colorName: 'Редкий',
    colorHex: '#60a5fa',
    description: 'Разборчивый голос на улице и в помещении — ключ к удержанию зрителей.',
    owned: false,
    equipped: false,
    bonuses: { charisma: 4, mastery: 2 },
  },
  {
    id: 'inv_iphone_upgrade',
    name: 'Новый iPhone (Цель фонда)',
    category: 'Апгрейд',
    rarity: 'gold',
    colorName: 'Легенда',
    colorHex: '#f5d77f',
    description: 'Стабилизация, автономность и съёмка в слабом зимнем свете для «Усатый.ЖиФ».',
    owned: false,
    equipped: false,
    bonuses: { charisma: 5, mastery: 4, resilience: 2 },
  },
];

const STARTER_WORKOUT_PROGRAM: WorkoutProgramDay[] = [
  {
    id: 'wp_pull_core',
    title: 'День А · Турник 0→5 + Спина и кор',
    gear: 'Турник, резинка, площадка',
    category: 'strength_workout',
    baseXp: 55,
    exercises: [
      {
        id: 'ex_a1',
        name: 'Активный вис + сведение лопаток',
        targetSets: '3',
        targetReps: '20–30 сек',
        equipment: 'Турник',
        note: 'Опустить плечи вниз от ушей, спокойное дыхание.',
      },
      {
        id: 'ex_a2',
        name: 'Негативные подтягивания (медленный спуск 4–5 сек)',
        targetSets: '4',
        targetReps: '3–5 повт',
        equipment: 'Турник / резинка',
        note: 'Запрыгивай в верхнюю точку и держи контроль вниз.',
      },
      {
        id: 'ex_a3',
        name: 'Австралийские подтягивания на низкой перекладине',
        targetSets: '4',
        targetReps: '8–12 повт',
        equipment: 'Низкий турник',
      },
      {
        id: 'ex_a4',
        name: 'Планка с подтянутым тазом',
        targetSets: '3',
        targetReps: '40–60 сек',
        equipment: 'Свой вес',
      },
    ],
  },
  {
    id: 'wp_push_legs',
    title: 'День Б · Отжимания, брусья и ноги',
    gear: 'Пол / брусья / площадка',
    category: 'strength_workout',
    baseXp: 50,
    exercises: [
      {
        id: 'ex_b1',
        name: 'Отжимания от пола (полная амплитуда)',
        targetSets: '4',
        targetReps: '6–10 повт',
        equipment: 'Свой вес',
        note: 'Локти под 45°, корпус ровной линией.',
      },
      {
        id: 'ex_b2',
        name: 'Приседания в ровном темпе',
        targetSets: '4',
        targetReps: '15–20 повт',
        equipment: 'Свой вес',
      },
      {
        id: 'ex_b3',
        name: 'Упор на брусьях / полуотжимания на брусьях',
        targetSets: '3',
        targetReps: '6–8 повт',
        equipment: 'Брусья',
      },
      {
        id: 'ex_b4',
        name: 'Выпады на месте',
        targetSets: '3',
        targetReps: '10 на ногу',
        equipment: 'Свой вес',
      },
    ],
  },
  {
    id: 'wp_road_mobility',
    title: 'День В · Дорога 3 км + Мобильность',
    gear: 'Кроссовки, коврик / пол',
    category: 'road_3km',
    baseXp: 40,
    exercises: [
      {
        id: 'ex_c1',
        name: 'Бодрая ходьба 3 км (туда-обратно)',
        targetSets: '1',
        targetReps: '35–45 мин',
        equipment: 'Улица',
        note: 'Светлое окно до 15:00, ровный шаг.',
      },
      {
        id: 'ex_c2',
        name: 'Растяжка плеч и грудного отдела с резинкой',
        targetSets: '3',
        targetReps: '10–12 повт',
        equipment: 'Резинка',
      },
      {
        id: 'ex_c3',
        name: 'Мобилизация тазобедренных и задней поверхности бедра',
        targetSets: '2',
        targetReps: '45 сек/сторона',
        equipment: 'Свой вес',
      },
    ],
  },
];

const STARTER_QUESTS: Quest[] = [
  {
    id: 'q_daily_body',
    title: 'Тело: разминка / турник / маршрут 3 км',
    subtitle: 'Подтвердить реальный объём: подходы, минуты или дистанцию',
    category: 'strength_workout',
    baseXp: 45,
    completedCount: 0,
    completedToday: false,
    isDaily: true,
    tag: 'База дня',
  },
  {
    id: 'q_daily_ai_sales',
    title: 'AI-разработка или 3–5 касаний клиентам',
    subtitle: 'Осязаемый артефакт: рабочий скрипт, демо или отправленные сообщения',
    category: 'sales_finance',
    baseXp: 50,
    completedCount: 0,
    completedToday: false,
    isDaily: true,
    tag: 'Доход',
  },
  {
    id: 'q_daily_youtube',
    title: 'Канал «Усатый.ЖиФ»: кадр, сценарий или монтаж',
    subtitle: 'Хотя бы 1 реальный шаг к следующему выпуску без перфекционизма',
    category: 'youtube',
    baseXp: 45,
    completedCount: 0,
    completedToday: false,
    isDaily: true,
    tag: 'YouTube',
  },
  {
    id: 'q_daily_english',
    title: 'Английский A2→B1: 20 мин практики',
    subtitle: 'Shadowing, чтение документации или разбор реальных диалогов',
    category: 'english',
    baseXp: 35,
    completedCount: 0,
    completedToday: false,
    isDaily: true,
    tag: 'English',
  },
];

export const PROD_CLEAN_START_DATE = '2026-12-18';
const PROD_CLEAN_START_ISO = '2026-12-18T00:00:00.000Z';

export function createInitialState(): PlayerState {
  const todayKey = getLocalDateKey();
  const effectiveStartDate = todayKey >= PROD_CLEAN_START_DATE ? todayKey : PROD_CLEAN_START_DATE;
  const habits = createDefaultStarterHabits(effectiveStartDate);

  return {
    version: 1,
    schemaVersion: PLAYER_STATE_SCHEMA_VERSION,
    owner: {
      name: 'Владимир',
      age: 35,
      startDate: PROD_CLEAN_START_DATE,
      heightCm: 183,
      weightKg: 75.3,
      sleepHours: 7.5,
      sleepWindow: '23:30 → 07:30',
      blackoutMode: false,
    },
    personalProfile: {
      pointASummary:
        '35 лет, 183 см, 75.3 кг, Compaq CQ57 (~1.7 ГБ ОЗУ), стартовые долги 1 050 грн, 0 подтягиваний. Цель — честная система выхода в плюс без самообмана.',
      focusMission:
        'Закрыть Босса «Чистый ноль» (1 050 грн), выйти на стабильный доход от AI-решений ($1 000/мес), развить тело до 5+ подтягиваний и построить документальный канал «Усатый.ЖиФ».',
      constraints: [
        'Слабое железо (Compaq CQ57) — только лёгкие инструменты и облачные процессы',
        'Зимний короткий световой день и возможные отключения света',
        'Никакого инфошума и фейковых галочек — только подтверждённые факты',
      ],
      priorities: [
        '1. Режим сна и чистый контур (без срывов и думскроллинга)',
        '2. Доход через AI-интеграции и текстовые касания без звонков',
        '3. Тело (турник 0→5, маршрут 3 км, питание 2 600+ ккал)',
        '4. Канал «Усатый.ЖиФ» — честная фиксация пути',
      ],
      interests: [
        'AI-автоматизация и прикладной софт',
        'Документальный сторителлинг и монтаж',
        'Калистеника (турник, брусья, мобильность)',
        'Английский A2 → B1',
      ],
      beacons: [
        {
          id: 'b_zero',
          horizon: 'Ближайший рубеж',
          title: 'Босс «Чистый ноль»',
          detail: 'Полностью закрыть три долга: Вода 200 грн + Магазин 250 грн + Сосед 600 грн = 1 050 грн.',
        },
        {
          id: 'b_body',
          horizon: '90 дней',
          title: '5 чистых подтягиваний и 78–80 кг',
          detail: 'Регулярный маршрут 3 км, 3 тренировки в неделю и честный учёт белка/калорий.',
        },
        {
          id: 'b_income',
          horizon: '6 месяцев',
          title: 'Стабильные $1 000/мес на AI-разработке',
          detail: 'Повторяемые мини-демо, текстовая воронка касаний и реальные внедрения для бизнеса.',
        },
        {
          id: 'b_yt',
          horizon: 'Сезон «Усатый.ЖиФ»',
          title: '1 000 подписчиков и 4 000 часов просмотра',
          detail: 'Честные выпуски «Было → Стало» на реальных цифрах и фактах из Хроники.',
        },
      ],
    },
    relapseControl: {
      debuffActive: false,
      penaltyMultiplier: 0.75,
      activeRelapseId: null,
      cleanDaysStreak: 0,
      lastCleanDayDate: null,
      totalRelapsesCount: 0,
      history: [],
    },
    avatarMode: 'starter',
    avatarViewMode: 'classic_avatar',
    activeEquippedItemId: null,
    recordingMode: false,
    goalPreviewStr75: false,
    soundEnabled: true,
    lastAutoDifficulty: {
      factSummary: 'Точка А зафиксирована · ожидание первого подтверждённого действия',
      c: 1.0,
      tierLabel: 'База (1.0×)',
      category: 'strength_workout',
    },
    todayWalkingMinutes: 0,
    moraleBoostActive: false,
    streakDays: 0,
    totalXp: 0,
    resources: {
      hp: 80,
      mana: 80,
      spirit: 75,
    },
    baseStats: {
      strength: 28,
      flexibility: 34,
      endurance: 32,
      intelligence: 71,
      focus: 44,
      discipline: 38,
      resilience: 46,
      charisma: 54,
      mastery: 42,
    },
    todayCategoryCounts: {
      strength_workout: 0,
      road_3km: 0,
      yoga_stretch: 0,
      meditation_thoughts: 0,
      english: 0,
      sales_finance: 0,
      youtube: 0,
    },
    lastActiveDate: effectiveStartDate,
    benchmarks: {
      pullups: 0,
      pullupsGoal: 5,
      pushups: 8,
      squats60s: 25,
    },
    weightHistory: [
      {
        id: 'w_point_a',
        date: PROD_CLEAN_START_DATE,
        weightKg: 75.3,
        note: 'Точка А · чистый старт сезона',
      },
    ],
    workoutProgram: STARTER_WORKOUT_PROGRAM.map((day) => ({
      ...day,
      exercises: day.exercises.map((ex) => ({ ...ex })),
    })),
    workoutHistory: [],
    lastOutcomeCard: null,
    quests: STARTER_QUESTS.map((q) => ({ ...q })),
    thoughts: [],
    inventory: STARTER_INVENTORY.map((item) => ({
      ...item,
      bonuses: { ...item.bonuses },
    })),
    profession: {
      title: 'AI-разработчик и системный автоматизатор',
      rank: 'Новичок · Точка А',
      skills: [
        {
          id: 'sk_prompt',
          name: 'Промпт-инжиниринг и сценарии',
          level: 1,
          xp: 0,
          maxXp: 120,
          description: 'Системные инструкции, структурированные ответы и рабочие шаблоны под ниши.',
          category: 'sales_finance',
        },
        {
          id: 'sk_api',
          name: 'API, боты и интеграции',
          level: 1,
          xp: 0,
          maxXp: 140,
          description: 'Вебхуки, Telegram-боты, Google Sheets/Drive и лёгкие скрипты автоматизации.',
          category: 'sales_finance',
        },
        {
          id: 'sk_assist',
          name: 'AI-ассистенты и мини-демо',
          level: 1,
          xp: 0,
          maxXp: 140,
          description: 'Прототипы ассистентов для заявок, поддержки клиентов и личных систем.',
          category: 'sales_finance',
        },
        {
          id: 'sk_sales',
          name: 'Текстовые продажи и офферы',
          level: 1,
          xp: 0,
          maxXp: 120,
          description: 'Поиск болей бизнеса, короткие разборы и переписки без холодных звонков.',
          category: 'sales_finance',
        },
      ],
    },
    books: STARTER_BOOKS.map((book) => ({
      ...book,
      bonuses: { ...book.bonuses },
    })),
    foodLog: [],
    finance: {
      cashUah: 0,
      monthlyIncomeUsd: 0,
      monthlyIncomeGoalUsd: 1000,
      debts: [
        { id: 'debt_water', creditor: 'Вода', total: 200, remaining: 200 },
        { id: 'debt_shop', creditor: 'Магазин', total: 250, remaining: 250 },
        { id: 'debt_neighbor', creditor: 'Сосед', total: 600, remaining: 600 },
      ],
      funds: [
        { id: 'fund_pc', name: 'Фонд: Рабочий ПК / Ноутбук', saved: 0, target: 25000, currency: 'UAH' },
        { id: 'fund_iphone', name: 'Фонд: iPhone для съёмки', saved: 0, target: 20000, currency: 'UAH' },
        { id: 'fund_pillow', name: 'Подушка безопасности', saved: 0, target: 500, currency: 'USD' },
      ],
      quests: [
        {
          id: 'fq_zero_boss',
          title: 'Победить Босса «Чистый ноль» (1 050 грн)',
          description: 'Погасить все три стартовых долга (Вода 200 / Магазин 250 / Сосед 600).',
          completed: false,
          baseXp: 150,
        },
        {
          id: 'fq_first_demo',
          title: 'Собрать первое коммерческое AI-демо',
          description: 'Готовый рабочий прототип, который можно показать клиенту ссылкой или скрином.',
          completed: false,
          baseXp: 80,
        },
        {
          id: 'fq_first_client',
          title: 'Первая оплата за AI-внедрение',
          description: 'Закрыть первый реальный чек и зафиксировать факт оплаты.',
          completed: false,
          baseXp: 120,
        },
      ],
    },
    youtube: {
      channelName: 'Усатый.ЖиФ',
      subscribers: 0,
      subscribersGoal: 1000,
      watchHours: 0,
      watchHoursGoal: 4000,
      deadline: '2027-06-01',
    },
    eventLog: [
      {
        id: 'ev_point_a_init',
        timestamp: '18.12, 00:00',
        isoDate: PROD_CLEAN_START_DATE,
        recordedAt: PROD_CLEAN_START_ISO,
        title: 'Точка А зафиксирована (18.12.2026)',
        detail: 'Чистый старт: 75.3 кг, 0 подтягиваний, Босс «Чистый ноль» 1 050 грн (Вода 200 / Магазин 250 / Сосед 600). Цели и 4 Столпа активны.',
        formula: 'Чистый старт PROD «Жадные Игры — RPG OS» (0 XP, без тестовых хвостов)',
        xpDelta: 0,
        type: 'system',
      },
    ],
    dailyPillarsByDate: {},
    mainStepByDate: {},
    customPillarTasks: {},
    sleepByDate: {},
    dec1SleepAndFoodApplied: true,
    booksHonestResetDone: true,
    quickActionLog: [],
    quickActionStreaks: {},
    quickActionTodayCounts: {},
    habits,
    avatar3d: { ...DEFAULT_AVATAR_3D_SETTINGS },
    quarantine: [],
    lastSavedAt: PROD_CLEAN_START_ISO,
  };
}
