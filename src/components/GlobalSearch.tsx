import { Input } from './ui/input';
import { Button } from './ui/button';
import React from 'react';
import {
  ChevronDown,
  Search,
  X,
} from './icons';
import { describeSearchScope } from '../app/searchScopePresentation';
import type { MessageSummary, SearchScope } from '../app/types';
import {
  buildMessageSearchEntries,
  buildMessageSearchSuggestions,
} from './messageListSearchSuggestions';
import { useDetailsMenu } from '../hooks/useDetailsMenu';
import { useWheelContainment } from '../hooks/useWheelContainment';
import useCompositionGuard from '../hooks/useCompositionGuard';

export type GlobalSearchProps = {
  searchInputRef: React.Ref<HTMLInputElement>;
  query: string;
  appliedQuery: string;
  searchScope: SearchScope;
  searchAccountEmail?: string | null;
  messages: MessageSummary[];
  shortcutLabel: string;
  onSearchSubmit: (event: React.FormEvent<HTMLFormElement>) => void;
  onQueryChange: (value: string) => void;
  onSearchScopeChange: (scope: SearchScope) => void;
  onClearSearch: () => void;
  onApplySearchShortcut: (query: string) => void;
};

const QUICK_FILTER_CHIPS = [
  { id: 'has-attachment', label: '含附件', syntax: 'has:attachment' },
  { id: 'is-unread', label: '未读邮件', syntax: 'is:unread' },
  { id: 'is-starred', label: '星标邮件', syntax: 'is:starred' },
  { id: 'from', label: '发件人', syntax: 'from:' },
];

export default function GlobalSearch({
  searchInputRef,
  query,
  appliedQuery,
  searchScope,
  searchAccountEmail,
  messages,
  shortcutLabel,
  onSearchSubmit,
  onQueryChange,
  onSearchScopeChange,
  onClearSearch,
  onApplySearchShortcut,
}: GlobalSearchProps) {
  const ime = useCompositionGuard();
  const inputRef = React.useRef<HTMLInputElement | null>(null);
  const setInputRef = React.useCallback((input: HTMLInputElement | null) => {
    inputRef.current = input;
    if (typeof searchInputRef === 'function') searchInputRef(input);
    else if (searchInputRef) (searchInputRef as React.MutableRefObject<HTMLInputElement | null>).current = input;
  }, [searchInputRef]);
  const scopeHintId = React.useId();
  const [searchFocused, setSearchFocused] = React.useState(false);
  const [activeSearchSuggestionIndex, setActiveSearchSuggestionIndex] = React.useState(-1);
  const searchBlurTimerRef = React.useRef<number | null>(null);
  const searchSuggestionListId = React.useId();
  const searchQuickChipsId = React.useId();
  const formRef = React.useRef<HTMLFormElement>(null);
  const quickChipRefs = React.useRef<Array<HTMLButtonElement | null>>([]);
  const searchScopeMenuRef = React.useRef<HTMLDetailsElement>(null);
  const searchSuggestionPanelRef = React.useRef<HTMLDivElement>(null);
  const searchScopeMenu = useDetailsMenu(searchScopeMenuRef, { floating: true });
  const deferredQuery = React.useDeferredValue(query);
  const activeSearchScope = describeSearchScope(searchScope, searchAccountEmail);
  const trimmedQuery = deferredQuery.trim();
  const searchEntries = React.useMemo(
    () => buildMessageSearchEntries(messages),
    [messages],
  );
  const searchSuggestions = React.useMemo(
    () => buildMessageSearchSuggestions(searchEntries, trimmedQuery),
    [searchEntries, trimmedQuery],
  );
  const showQuickChips = searchFocused && trimmedQuery.length === 0;
  const showSearchSuggestions = searchFocused && trimmedQuery.length >= 1 && searchSuggestions.length > 0;
  const showSearchPanel = showSearchSuggestions || showQuickChips;
  useWheelContainment(searchSuggestionPanelRef, showSearchPanel);
  const activeSearchSuggestion = showSearchSuggestions && activeSearchSuggestionIndex >= 0
    ? searchSuggestions[activeSearchSuggestionIndex]
    : null;

  React.useLayoutEffect(() => {
    if (!activeSearchSuggestion) return;
    const panel = searchSuggestionPanelRef.current;
    const option = panel?.querySelector<HTMLElement>('[aria-selected="true"]');
    if (!panel || !option) return;
    const bounds = panel.getBoundingClientRect();
    const item = option.getBoundingClientRect();
    if (item.bottom > bounds.bottom) panel.scrollTop += item.bottom - bounds.bottom + 4;
    else if (item.top < bounds.top) panel.scrollTop -= bounds.top - item.top + 4;
  }, [activeSearchSuggestion]);

  const clearSearchBlurTimer = React.useCallback(() => {
    if (searchBlurTimerRef.current === null) return;
    window.clearTimeout(searchBlurTimerRef.current);
    searchBlurTimerRef.current = null;
  }, []);

  React.useEffect(() => () => {
    clearSearchBlurTimer();
  }, [clearSearchBlurTimer]);

  function applySuggestedSearch(nextQuery: string) {
    clearSearchBlurTimer();
    onApplySearchShortcut(nextQuery);
    setSearchFocused(false);
    setActiveSearchSuggestionIndex(-1);
  }

  function closeSearchPanel() {
    clearSearchBlurTimer();
    setSearchFocused(false);
    setActiveSearchSuggestionIndex(-1);
  }

  // The input, the scope control and the suggestion/chip panel are one
  // focus area: moving focus between them keeps the panel open, leaving the
  // form closes it after the short blur grace period.
  function handleSearchBlur(event: React.FocusEvent<HTMLElement>) {
    const next = event.relatedTarget as Node | null;
    if (next && formRef.current?.contains(next)) return;
    clearSearchBlurTimer();
    searchBlurTimerRef.current = window.setTimeout(() => {
      searchBlurTimerRef.current = null;
      setSearchFocused(false);
      setActiveSearchSuggestionIndex(-1);
    }, 120);
  }

  function focusQuickChip(index: number) {
    const chips = quickChipRefs.current.filter((chip): chip is HTMLButtonElement => chip !== null);
    if (chips.length === 0) return;
    const target = ((index % chips.length) + chips.length) % chips.length;
    chips[target]?.focus();
  }

  function handleQuickChipKeyDown(event: React.KeyboardEvent<HTMLButtonElement>) {
    const chips = quickChipRefs.current.filter((chip): chip is HTMLButtonElement => chip !== null);
    const index = chips.indexOf(event.currentTarget);
    if (index < 0) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowRight') {
      event.preventDefault();
      focusQuickChip(index + 1);
      return;
    }
    if (event.key === 'ArrowUp' || event.key === 'ArrowLeft') {
      event.preventDefault();
      focusQuickChip(index - 1);
      return;
    }
    if (event.key === 'Home') {
      event.preventDefault();
      focusQuickChip(0);
      return;
    }
    if (event.key === 'End') {
      event.preventDefault();
      focusQuickChip(chips.length - 1);
      return;
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      // Focus first so the input's onFocus cannot re-open the panel after close.
      inputRef.current?.focus({ preventScroll: true });
      closeSearchPanel();
    }
  }

  return (
    <form
      ref={formRef}
      className="global-search-box search-box"
      onSubmit={(event) => {
        if (ime.isComposing()) { event.preventDefault(); return; }
        setSearchFocused(false);
        setActiveSearchSuggestionIndex(-1);
        onSearchSubmit(event);
      }}
      onBlur={handleSearchBlur}
      role="search"
 >
      <Search size={18} aria-hidden="true" />
      <Input
        ref={setInputRef}
        value={query}
        onChange={(event) => {
          setSearchFocused(true);
          setActiveSearchSuggestionIndex(-1);
          onQueryChange(event.target.value);
        }}
        onFocus={() => {
          clearSearchBlurTimer();
          setSearchFocused(true);
          setActiveSearchSuggestionIndex(-1);
        }}
        onBlur={handleSearchBlur}
        onCompositionStart={ime.onCompositionStart}
        onCompositionEnd={ime.onCompositionEnd}
        aria-describedby={scopeHintId}
        onKeyDown={(event) => {
          if (ime.isComposing(event)) return;
          if (showSearchSuggestions) {
            if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
              event.preventDefault();
              const direction = event.key === 'ArrowDown' ? 1 : -1;
              setActiveSearchSuggestionIndex((current) => {
                if (current < 0) return direction > 0 ? 0 : searchSuggestions.length - 1;
                return (current + direction + searchSuggestions.length) % searchSuggestions.length;
              });
              return;
            }
            if ((event.key === 'Home' || event.key === 'End') && activeSearchSuggestion) {
              event.preventDefault();
              setActiveSearchSuggestionIndex(event.key === 'Home' ? 0 : searchSuggestions.length - 1);
              return;
            }
            if (event.key === 'Enter' && activeSearchSuggestion) {
              event.preventDefault();
              applySuggestedSearch(activeSearchSuggestion.query);
              return;
            }
            if (event.key === 'Escape') {
              event.preventDefault();
              closeSearchPanel();
            }
            return;
          }
          if (!showQuickChips) return;
          if (event.key === 'Escape') {
            event.preventDefault();
            closeSearchPanel();
            return;
          }
          if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault();
            focusQuickChip(event.key === 'ArrowDown' ? 0 : -1);
          }
        }}
        role="combobox"
        aria-label="搜索主题、发件人、正文"
        aria-haspopup="listbox"
        aria-autocomplete="list"
        aria-expanded={showSearchPanel}
        aria-controls={showSearchSuggestions
          ? searchSuggestionListId
          : showQuickChips ? searchQuickChipsId : undefined}
        aria-activedescendant={activeSearchSuggestion
          ? `${searchSuggestionListId}-${activeSearchSuggestion.id}`
          : undefined}
        placeholder="搜索邮件"
 />
      {(query.trim() || appliedQuery.trim()) && (
        <Button variant="inherit" size="auto"
          type="button"
          className="search-clear-button"
          title="清空搜索"
          aria-label="清空搜索"
          onClick={() => {
            onClearSearch();
            inputRef.current?.focus({ preventScroll: true });
          }}
 >
          <X size={16} aria-hidden="true" />
        </Button>
      )}
      <details
        className="compact-menu search-scope-menu"
        ref={searchScopeMenuRef}
        data-floating-menu="true"
 >
        <summary
          title={`搜索范围：${activeSearchScope.label}`}
          aria-label={`搜索范围：${activeSearchScope.label}`}
 >
          <span className="search-scope-value">{activeSearchScope.label}</span>
          <ChevronDown size={16} aria-hidden="true" />
        </summary>
        <div data-floating-menu-panel="true">
          <span className="menu-section-title">搜索范围</span>
          <p className="search-local-scope-hint">仅搜索已同步到本机的邮件；缺少邮件时请先刷新。</p>
          {activeSearchScope.options.map((item) => (
            <Button variant="inherit" size="auto"
              type="button"
              role="menuitemradio"
              aria-checked={item.id === activeSearchScope.effectiveScope}
              className={item.id === activeSearchScope.effectiveScope ? 'active' : ''}
              key={item.id}
              onClick={(event) => {
                onSearchScopeChange(item.id);
                event.preventDefault();
                searchScopeMenu.closeMenu();
              }}
 >
              {item.label}
            </Button>
          ))}
        </div>
      </details>
      <span className="sr-only" id={scopeHintId}>{activeSearchScope.label}，仅搜索已同步到本机的邮件。</span>
      <span className="global-search-shortcut" aria-hidden="true">{shortcutLabel}</span>
      {showQuickChips && (
        <div
          ref={searchSuggestionPanelRef}
          id={searchQuickChipsId}
          className="search-suggestion-panel search-quick-chips-panel"
          role="region"
          aria-label="快速筛选"
 >
          <span className="search-suggestion-title" aria-hidden="true">快捷语法过滤</span>
          <div className="search-quick-chips" role="group" aria-label="快捷语法过滤">
            {QUICK_FILTER_CHIPS.map((chip, index) => (
              <Button variant="inherit" size="auto"
                ref={(node: HTMLButtonElement | null) => { quickChipRefs.current[index] = node; }}
                type="button"
                key={chip.id}
                className="search-quick-chip"
                onMouseDown={(event) => event.preventDefault()}
                onKeyDown={handleQuickChipKeyDown}
                onClick={() => applySuggestedSearch(chip.syntax.endsWith(':') ? chip.syntax : `${chip.syntax} `)}
 >
                <span className="search-chip-label">{chip.label}</span>
                <code className="search-chip-syntax">{chip.syntax}</code>
              </Button>
            ))}
          </div>
        </div>
      )}
      {showSearchSuggestions && (
        <div
          ref={searchSuggestionPanelRef}
          className="search-suggestion-panel"
          id={searchSuggestionListId}
          role="listbox"
          aria-label="搜索建议"
 >
          <span className="search-suggestion-title" aria-hidden="true">搜索方式</span>
          {searchSuggestions.map((item, index) => (
            <Button variant="inherit" size="auto"
              type="button"
              role="option"
              id={`${searchSuggestionListId}-${item.id}`}
              key={item.id}
              className={index === activeSearchSuggestionIndex ? 'active' : ''}
              aria-selected={index === activeSearchSuggestionIndex}
              tabIndex={-1}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => applySuggestedSearch(item.query)}
 >
              <span>
                <strong>{item.label}</strong>
              </span>
            </Button>
          ))}
        </div>
      )}
    </form>
  );
}
