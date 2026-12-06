import React, { useEffect, useMemo, useRef, useState } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import {
  Backpack,
  Calendar,
  ChevronLeft,
  ChevronRight,
  Dumbbell,
  Flame,
  GitBranch,
  Shield,
  Target,
  Wallet,
  Workflow,
} from 'lucide-react';
import { soundEngine } from '../utils/sound';
import type { DrawerGroupId, DrawerTabId } from './StitchHudShell';

export interface CarouselNavItem {
  id: string;
  label: string;
  group: DrawerGroupId | 'hub';
  tab?: DrawerTabId;
  Icon: React.FC<{ className?: string }>;
}

const CAROUSEL_ITEMS: CarouselNavItem[] = [
  { id: 'hub', label: 'Хаб', group: 'hub', Icon: Shield },
  { id: 'day', label: 'День', group: 'day', tab: 'day_season', Icon: Calendar },
  { id: 'tree', label: 'Дерево', group: 'system', tab: 'tree_stats', Icon: GitBranch },
  { id: 'habits', label: 'Связки', group: 'system', tab: 'habits_streaks', Icon: Flame },
  { id: 'body', label: 'Тело', group: 'body', tab: 'trainer_food', Icon: Dumbbell },
  { id: 'finance', label: 'Финансы', group: 'finance', tab: 'finance', Icon: Wallet },
  { id: 'gear', label: 'Вещи', group: 'system', tab: 'inventory', Icon: Backpack },
  { id: 'flow', label: 'Flow', group: 'chronicle', tab: 'flow_studio', Icon: Workflow },
  { id: 'chronicle', label: 'Хроника', group: 'chronicle', tab: 'cause_log', Icon: Target },
];

interface BottomCarouselNavProps {
  activeDrawerTab: DrawerTabId | null;
  onSelectHub: () => void;
  onOpenSection: (group: DrawerGroupId, tab: DrawerTabId) => void;
}

export const BottomCarouselNav: React.FC<BottomCarouselNavProps> = ({
  activeDrawerTab,
  onSelectHub,
  onOpenSection,
}) => {
  const prefersReducedMotion = useReducedMotion();
  const trackRef = useRef<HTMLDivElement | null>(null);
  const itemRefs = useRef<Record<string, HTMLButtonElement | null>>({});

  const resolvedActiveId = useMemo(() => {
    if (!activeDrawerTab) return 'hub';
    switch (activeDrawerTab) {
      case 'day_season':
        return 'day';
      case 'tree_stats':
        return 'tree';
      case 'habits_streaks':
        return 'habits';
      case 'trainer_food':
      case 'avatar_3d':
        return 'body';
      case 'finance':
        return 'finance';
      case 'inventory':
      case 'profession_books':
        return 'gear';
      case 'flow_studio':
        return 'flow';
      case 'cause_log':
      case 'goals_lore':
      case 'ai_hq':
      default:
        return 'chronicle';
    }
  }, [activeDrawerTab]);

  const [focusedId, setFocusedId] = useState<string>(resolvedActiveId);

  useEffect(() => {
    setFocusedId(resolvedActiveId);
  }, [resolvedActiveId]);

  // Smoothly center the focused/active cloud pill inside the horizontal carousel
  useEffect(() => {
    const el = itemRefs.current[focusedId];
    if (el && typeof el.scrollIntoView === 'function') {
      el.scrollIntoView({
        behavior: prefersReducedMotion ? 'auto' : 'smooth',
        inline: 'center',
        block: 'nearest',
      });
    }
  }, [focusedId, prefersReducedMotion]);

  const activateItem = (item: CarouselNavItem) => {
    soundEngine.playClick();
    setFocusedId(item.id);
    if (item.group === 'hub') {
      onSelectHub();
    } else if (item.tab) {
      onOpenSection(item.group, item.tab);
    }
  };

  const stepCarousel = (delta: -1 | 1) => {
    soundEngine.playClick();
    const idx = CAROUSEL_ITEMS.findIndex((i) => i.id === focusedId);
    const nextIdx = (idx + delta + CAROUSEL_ITEMS.length) % CAROUSEL_ITEMS.length;
    const nextItem = CAROUSEL_ITEMS[nextIdx];
    setFocusedId(nextItem.id);
  };

  return (
    <nav
      aria-label="Горизонтальная карусель разделов RPG OS"
      data-bottom-carousel="true"
      className="w-full max-w-3xl mx-auto flex items-center gap-1.5 pointer-events-auto"
    >
      {/* Left Bronze Step Button */}
      <button
        type="button"
        onClick={() => stepCarousel(-1)}
        aria-label="Прокрутить карусель влево"
        className="shrink-0 w-9 h-9 rounded-full stitch-cloud-pill border-[#C88A3B]/80 text-[#E6B566] flex items-center justify-center hover:border-[#E6B566] active:scale-92 transition-transform"
      >
        <ChevronLeft className="w-4.5 h-4.5" />
      </button>

      {/* Scroll-Snap Horizontal Cloud-Pill Track with Soft Edge Fade */}
      <div
        ref={trackRef}
        className="flex-1 min-w-0 flex items-center gap-2 overflow-x-auto no-scrollbar snap-x snap-mandatory py-1.5 px-2 carousel-edge-fade"
      >
        {CAROUSEL_ITEMS.map((item) => {
          const { id, label, Icon } = item;
          const isActive = id === resolvedActiveId;
          const isFocused = id === focusedId;

          return (
            <motion.button
              key={id}
              ref={(node) => {
                itemRefs.current[id] = node;
              }}
              type="button"
              onClick={() => activateItem(item)}
              aria-current={isActive ? 'page' : undefined}
              data-carousel-item={id}
              whileTap={prefersReducedMotion ? undefined : { scale: 0.94 }}
              animate={
                prefersReducedMotion
                  ? undefined
                  : {
                      y: isActive || isFocused ? -2 : 0,
                      scale: isActive ? 1.05 : isFocused ? 1.02 : 0.95,
                    }
              }
              transition={{ type: 'spring', stiffness: 420, damping: 28 }}
              className={`relative shrink-0 snap-center min-h-[46px] px-3.5 py-1.5 rounded-full flex items-center gap-2 transition-colors ${
                isActive
                  ? 'stitch-cloud-pill-active text-[#E6B566]'
                  : isFocused
                    ? 'stitch-cloud-pill border-[#E6B566]/80 text-[#F4EFE6]'
                    : 'stitch-cloud-pill border-[#C88A3B]/55 text-[#CFE2D7]/88 hover:text-[#F4EFE6]'
              }`}
            >
              {isActive && (
                <motion.span
                  layoutId="carousel-cloud-halo"
                  aria-hidden="true"
                  className="pointer-events-none absolute -inset-[2px] rounded-full border border-[#E6B566] shadow-[0_0_18px_rgba(230,181,102,0.45)]"
                  transition={{ type: 'spring', stiffness: 400, damping: 30 }}
                />
              )}
              <Icon
                className={`relative z-10 w-4 h-4 shrink-0 ${
                  isActive ? 'text-[#E6B566]' : 'text-[#C88A3B]'
                }`}
              />
              <span className="relative z-10 text-[12.5px] font-bold tracking-wide whitespace-nowrap">
                {label}
              </span>
              {isActive && (
                <span
                  aria-hidden="true"
                  className="relative z-10 w-1.5 h-1.5 rounded-full bg-[#34D399] shadow-[0_0_6px_#34D399]"
                />
              )}
            </motion.button>
          );
        })}
      </div>

      {/* Right Bronze Step Button */}
      <button
        type="button"
        onClick={() => stepCarousel(1)}
        aria-label="Прокрутить карусель вправо"
        className="shrink-0 w-9 h-9 rounded-full stitch-cloud-pill border-[#C88A3B]/80 text-[#E6B566] flex items-center justify-center hover:border-[#E6B566] active:scale-92 transition-transform"
      >
        <ChevronRight className="w-4.5 h-4.5" />
      </button>
    </nav>
  );
};
