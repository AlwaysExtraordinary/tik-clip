import React, { memo, useCallback } from 'react';
import { Icon } from '@iconify/react';
import {
  Autocomplete,
  EmptyState,
  ListBox,
  SearchField,
  Separator,
  Tabs,
  useFilter,
} from '@heroui/react';
import { useTranslation } from 'react-i18next';
import { CoverflowActorOption, ViewMode } from './types';
import { cn } from '@/utils/cn';

interface CoverflowNavbarProps {
  viewMode: ViewMode;
  onViewModeChange: (mode: ViewMode) => void;
  selectedActor?: string | null;
  onSelectActor?: (actor: string | null) => void;
  actors?: CoverflowActorOption[];
  totalCount?: number;
  isHidden?: boolean;
}

interface ViewModeItem {
  key: ViewMode;
  icon: string;
  labelKey: string;
  defaultLabel: string;
  customClass?: string;
}

// 内部保留键，用于区分「全部演员」项与真实演员名
const ALL_ACTORS_KEY = '__tikclip_all_actors__';

// 演员数量超过该阈值时在下拉面板顶部展示搜索框
const ACTOR_SEARCH_THRESHOLD = 6;

// 视图模式选项配置
const VIEW_MODES: ViewModeItem[] = [
  {
    key: 'front',
    icon: 'lucide:gallery-horizontal',
    labelKey: 'coverflow.frontView',
    defaultLabel: '正面',
  },
  {
    key: 'angled',
    icon: 'lucide:gallery-horizontal-end',
    labelKey: 'coverflow.angledView',
    defaultLabel: '斜角',
  },
  {
    key: 'vertical',
    icon: 'lucide:columns-3',
    labelKey: 'coverflow.verticalView',
    defaultLabel: '侧面',
  },
];

/**
 * Coverflow 顶部导航栏组件
 * 提供可搜索的演员筛选器与视图模式切换（正面、斜角、侧面），保持控件高度与胶囊视觉统一
 */
export const CoverflowNavbar: React.FC<CoverflowNavbarProps> = memo(
  ({
    viewMode,
    onViewModeChange,
    selectedActor = null,
    onSelectActor,
    actors = [],
    totalCount,
    isHidden = false,
  }) => {
    const { t } = useTranslation();
    const { contains } = useFilter({ sensitivity: 'base' });
    const showActorFilter = actors.length > 0 && Boolean(onSelectActor);
    const showSearch = actors.length > ACTOR_SEARCH_THRESHOLD;

    // 演员切换回调，滤除相同值触发的无效重绘
    const handleActorSelectionChange = useCallback(
      (key: React.Key | null) => {
        const targetActor = !key || key === ALL_ACTORS_KEY ? null : String(key);
        if (targetActor === selectedActor) return;
        onSelectActor?.(targetActor);
      },
      [selectedActor, onSelectActor]
    );

    // 视图模式切换回调
    const handleViewModeSelectionChange = useCallback(
      (key: React.Key) => {
        const targetMode = key as ViewMode;
        if (targetMode === viewMode) return;
        onViewModeChange(targetMode);
      },
      [viewMode, onViewModeChange]
    );

    // 渲染演员下拉选项列表（存在搜索框时关闭自动/悬停聚焦，避免虚拟焦点反推聚焦搜索框）
    const actorListBox = (
      <ListBox
        aria-label={t('videos.filterByActor')}
        autoFocus={showSearch ? false : undefined}
        shouldFocusOnHover={showSearch ? false : undefined}
        className="max-h-72 gap-0.5 p-1.5 no-scrollbar"
        renderEmptyState={() => (
          <EmptyState className="py-6 text-xs text-foreground-muted">
            {t('coverflow.noMatchingActor')}
          </EmptyState>
        )}
      >
        <ListBox.Item
          id={ALL_ACTORS_KEY}
          textValue={t('videos.allActors')}
          className={cn(
            'min-h-8 justify-between gap-2 rounded-lg px-2.5 py-1.5 text-xs transition-colors cursor-pointer',
            !selectedActor
              ? 'bg-accent/15 text-accent font-medium hover:bg-accent/20'
              : 'text-foreground-muted hover:text-foreground'
          )}
        >
          <span className="flex min-w-0 items-center gap-1.5">
            <Icon icon="lucide:user" className="size-3.5 shrink-0" />
            <span className="truncate">{t('videos.allActors')}</span>
          </span>
          {typeof totalCount === 'number' && (
            <span
              className={cn(
                'shrink-0 text-[11px] tabular-nums',
                !selectedActor ? 'text-accent/80' : 'text-foreground-muted'
              )}
            >
              {totalCount}
            </span>
          )}
        </ListBox.Item>
        {actors.map((actor) => {
          const isSelected = selectedActor === actor.name;
          return (
            <ListBox.Item
              key={actor.name}
              id={actor.name}
              textValue={actor.name}
              className={cn(
                'min-h-8 justify-between gap-2 rounded-lg px-2.5 py-1.5 text-xs transition-colors cursor-pointer',
                isSelected
                  ? 'bg-accent/15 text-accent font-medium hover:bg-accent/20'
                  : 'text-foreground hover:text-foreground'
              )}
            >
              <span className="truncate">{actor.name}</span>
              <span
                className={cn(
                  'shrink-0 text-[11px] tabular-nums',
                  isSelected ? 'text-accent/80' : 'text-foreground-muted'
                )}
              >
                {actor.count}
              </span>
            </ListBox.Item>
          );
        })}
      </ListBox>
    );

    return (
      <nav
        className={cn(
          'absolute top-5 left-1/2 -translate-x-1/2 z-20 transition-[opacity,transform,translate,visibility] duration-300 ease-in-out',
          'flex items-center gap-2 @3xl:gap-2.5 max-w-[calc(100%-1.5rem)] @xl:max-w-[calc(100%-2.5rem)] p-1.5 @3xl:p-2 rounded-full',
          'bg-surface/80 backdrop-blur-md border border-border shadow-floating',
          isHidden ? 'opacity-0 -translate-y-4 pointer-events-none invisible' : 'visible'
        )}
      >
        {/* 演员筛选选择器（外层轨道 + 内层胶囊与右侧视图 Tabs 统一） */}
        {showActorFilter && (
          <>
            <div className="flex h-9 @3xl:h-10 min-w-0 shrink items-center rounded-full bg-default p-1">
              <Autocomplete
                value={selectedActor}
                onChange={handleActorSelectionChange}
                placeholder={t('videos.allActors')}
                aria-label={t('videos.filterByActor')}
                className="min-w-0 shrink"
              >
                <Autocomplete.Trigger
                  className={cn(
                    'h-7 min-h-7 @3xl:h-8 @3xl:min-h-8 items-center gap-0 rounded-full border-0 bg-segment py-0 ps-2.5 pe-7 @3xl:ps-3.5 @3xl:pe-8 text-xs @3xl:text-[13px] shadow-surface transition-opacity',
                    'hover:bg-segment hover:opacity-85 data-[hovered=true]:bg-segment data-[hovered=true]:opacity-85',
                    'focus-visible:bg-segment data-[focus-visible=true]:bg-segment'
                  )}
                >
                  <span className="flex min-w-0 items-center gap-1.5 @3xl:gap-2">
                    <Icon
                      icon="lucide:user"
                      className={cn(
                        'size-4 shrink-0 transition-colors',
                        selectedActor ? 'text-segment-foreground' : 'text-foreground-muted'
                      )}
                    />
                    <Autocomplete.Value
                      className={cn(
                        'min-w-0 max-w-28 @xl:max-w-36 @3xl:max-w-48 @5xl:max-w-56 truncate text-xs @3xl:text-[13px] font-medium leading-none transition-colors',
                        selectedActor ? 'text-segment-foreground' : 'text-foreground-muted'
                      )}
                    >
                      {() => selectedActor || t('videos.allActors')}
                    </Autocomplete.Value>
                  </span>
                  <Autocomplete.Indicator className="inset-e-2 @3xl:inset-e-2.5 size-3.5 @3xl:size-4 text-foreground-muted" />
                </Autocomplete.Trigger>

                <Autocomplete.Popover
                  placement="bottom start"
                  offset={12}
                  className={cn(
                    'w-60 sm:w-64 max-w-[calc(100vw-2rem)] rounded-2xl border border-border bg-overlay/95 backdrop-blur-md shadow-floating',
                    showSearch ? 'pt-2' : 'pt-0'
                  )}
                >
                  {showSearch ? (
                    <Autocomplete.Filter filter={contains}>
                      <SearchField
                        aria-label={t('coverflow.searchActor')}
                        className="px-2 pb-1.5 pt-0"
                      >
                        <SearchField.Group className="h-8 rounded-xl border border-border/70 bg-field/80 shadow-none">
                          <SearchField.SearchIcon className="ms-2.5 size-3.5 text-foreground-muted" />
                          <SearchField.Input
                            placeholder={t('coverflow.searchActor')}
                            className="px-2 py-0 text-xs placeholder:text-foreground-muted"
                          />
                          <SearchField.ClearButton className="me-1.5 size-5" />
                        </SearchField.Group>
                      </SearchField>
                      {actorListBox}
                    </Autocomplete.Filter>
                  ) : (
                    actorListBox
                  )}
                </Autocomplete.Popover>
              </Autocomplete>
            </div>

            <Separator orientation="vertical" className="h-4 @3xl:h-5 self-center bg-border/80" />
          </>
        )}

        {/* 视图模式切换 */}
        <Tabs
          selectedKey={viewMode}
          onSelectionChange={handleViewModeSelectionChange}
          aria-label={t('coverflow.viewMode', '视图模式')}
          className="shrink-0"
        >
          <Tabs.ListContainer className="h-9 @3xl:h-10 min-w-0 rounded-full">
            <Tabs.List className="flex h-full items-center p-1">
              {VIEW_MODES.map((item) => (
                <Tabs.Tab
                  key={item.key}
                  id={item.key}
                  className="flex h-7 @3xl:h-8 items-center gap-1.5 @3xl:gap-2 rounded-full px-2.5 @3xl:px-3.5 py-0 cursor-pointer"
                >
                  <Icon
                    icon={item.icon}
                    className={cn('size-4 shrink-0', item.customClass ? item.customClass : '')}
                  />
                  <span className="text-xs @3xl:text-[13px] font-medium whitespace-nowrap @max-3xl:hidden">
                    {t(item.labelKey, item.defaultLabel)}
                  </span>
                  <Tabs.Indicator className="rounded-full" />
                </Tabs.Tab>
              ))}
            </Tabs.List>
          </Tabs.ListContainer>
        </Tabs>
      </nav>
    );
  }
);
