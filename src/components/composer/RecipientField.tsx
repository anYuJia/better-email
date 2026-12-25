import { Input } from '../ui/input';
import { Button } from '../ui/button';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import type React from 'react';
import {
  X,
} from '../icons';
import { useWheelContainment } from '../../hooks/useWheelContainment';
import type { ContactSearchEntry } from './contactSuggestions';
import { matchingContacts } from './contactSuggestions';
import {
  parseRecipientToken,
  recipientErrorMessage,
  splitRecipientTokens,
  type ParsedRecipientToken,
} from './recipientAddresses';

type RecipientFieldProps = {
  label: string;
  placeholder: string;
  value: string;
  contactSearchEntries: ContactSearchEntry[];
  blockedEmails?: string[];
  onChange: (value: string) => void;
  onFocus?: () => void;
  actions?: React.ReactNode;
};

const suggestionLimit = 4;
const compositionEnterGuardMs = 80;
const separatorPattern = /[,，;；\n\t]/;

/**
 * Chips hold either a valid email or the trimmed raw text of an entry that is
 * still incomplete or malformed. Invalid entries stay in the field (and in the
 * draft) so the user can fix or remove them instead of losing them silently.
 */
function isChipValid(chip: string) {
  return parseRecipientToken(chip).valid;
}

function invalidChipCount(chips: string[]) {
  return chips.filter((chip) => !isChipValid(chip)).length;
}

function displayNameFromRaw(raw: string) {
  return raw.match(/^(.+?)\s*<[^<>]+>$/)?.[1]?.trim().replace(/^(["'])(.*)\1$/, '$2') ?? '';
}

function initialParse(value: string) {
  const chips: string[] = [];
  const chipLabels: Record<string, string> = {};
  const seenValid = new Set<string>();
  const seenInvalid = new Set<string>();
  let duplicateCount = 0;
  for (const token of splitRecipientTokens(value).map(parseRecipientToken)) {
    if (token.valid) {
      if (seenValid.has(token.normalized)) { duplicateCount += 1; continue; }
      seenValid.add(token.normalized);
      chips.push(token.email);
      const displayName = displayNameFromRaw(token.raw);
      if (displayName) chipLabels[token.normalized] = displayName;
      continue;
    }
    if (seenInvalid.has(token.raw)) { duplicateCount += 1; continue; }
    seenInvalid.add(token.raw);
    chips.push(token.raw);
  }
  return { chips, chipLabels, duplicateCount };
}

function deriveValue(chips: string[], chipLabels: Record<string, string>) {
  return chips
    .map((chip) => {
      if (!isChipValid(chip)) return chip;
      const label = chipLabels[chip.toLowerCase()];
      return label ? `${label} <${chip}>` : chip;
    })
    .join(', ');
}

function contactForEmail(entries: ContactSearchEntry[], email: string) {
  const normalizedEmail = email.toLowerCase();
  return entries.find((candidate) => (
    candidate.contact.email.toLowerCase() === normalizedEmail
    || candidate.contact.aliases.some((alias) => alias.toLowerCase() === normalizedEmail)
  ))?.contact;
}

export default function RecipientField({
  label,
  placeholder,
  value,
  contactSearchEntries,
  blockedEmails = [],
  onChange,
  onFocus,
  actions,
}: RecipientFieldProps) {
  const initial = useMemo(() => initialParse(value), [value]);
  const [chips, setChips] = useState<string[]>(initial.chips);
  const [chipLabels, setChipLabels] = useState<Record<string, string>>(initial.chipLabels);
  const [query, setQuery] = useState('');
  const [focused, setFocused] = useState(false);
  const [highlight, setHighlight] = useState(0);
  const [suggestionsDismissed, setSuggestionsDismissed] = useState(false);
  const [duplicateNotice, setDuplicateNotice] = useState(initial.duplicateCount);
  const [hint, setHint] = useState('');
  const inputId = useId();
  const suggestionListId = useId();
  const errorId = useId();
  const lastValueRef = useRef(value);
  const chipsRef = useRef(chips);
  const chipLabelsRef = useRef(chipLabels);
  const queryRef = useRef(query);
  const inputRef = useRef<HTMLInputElement>(null);
  const suggestionMenuRef = useRef<HTMLDivElement>(null);
  const composingRef = useRef(false);
  const compositionEndedAtRef = useRef(0);
  const suggestionChosenRef = useRef(false);
  const blockedEmailSet = useMemo(
    () => new Set(blockedEmails.map((email) => email.trim().toLowerCase()).filter(Boolean)),
    [blockedEmails],
  );

  chipsRef.current = chips;
  chipLabelsRef.current = chipLabels;
  queryRef.current = query;

  const invalidCount = invalidChipCount(chips);
  const validationMessage = hint || recipientErrorMessage(invalidCount, duplicateNotice);

  const matches = useMemo(() => {
    if (!query.trim()) return [];
    const selectedEmails = new Set(
      chips.filter(isChipValid).map((email) => email.toLowerCase()),
    );
    return matchingContacts(contactSearchEntries, query, suggestionLimit * 2)
      .filter((contact) => {
        const email = contact.email.trim().toLowerCase();
        return email && !selectedEmails.has(email) && !blockedEmailSet.has(email);
      })
      .slice(0, suggestionLimit);
  }, [blockedEmailSet, chips, contactSearchEntries, query]);
  const menuOpen = focused && Boolean(query.trim()) && matches.length > 0 && !suggestionsDismissed;
  useWheelContainment(suggestionMenuRef, menuOpen);
  const activeMatch = matches[highlight] ?? matches[0];
  const activeSuggestionId = menuOpen && activeMatch
    ? `${suggestionListId}-option-${activeMatch.id}`
    : undefined;

  useEffect(() => {
    if (value === lastValueRef.current) return;
    lastValueRef.current = value;
    const next = initialParse(value);
    chipsRef.current = next.chips;
    chipLabelsRef.current = next.chipLabels;
    queryRef.current = '';
    setChips(next.chips);
    setChipLabels(next.chipLabels);
    setQuery('');
    setDuplicateNotice(next.duplicateCount);
    setHint('');
    setHighlight(0);
    suggestionChosenRef.current = false;
  }, [value]);

  function emit(nextChips: string[], nextLabels = chipLabelsRef.current) {
    const next = deriveValue(nextChips, nextLabels);
    lastValueRef.current = next;
    onChange(next);
  }

  function commitTokens(tokens: ParsedRecipientToken[]) {
    const next = [...chipsRef.current];
    const nextLabels = { ...chipLabelsRef.current };
    const seenValid = new Set(next.filter(isChipValid).map((chip) => chip.toLowerCase()));
    const seenInvalid = new Set(next.filter((chip) => !isChipValid(chip)));
    let duplicates = 0;
    for (const token of tokens) {
      if (token.valid) {
        if (seenValid.has(token.normalized) || blockedEmailSet.has(token.normalized)) {
          duplicates += 1;
          continue;
        }
        seenValid.add(token.normalized);
        next.push(token.email);
        const displayName = displayNameFromRaw(token.raw);
        if (displayName) nextLabels[token.normalized] = displayName;
        continue;
      }
      // Keep malformed entries as visible chips so they can be fixed or removed.
      if (seenInvalid.has(token.raw)) {
        duplicates += 1;
        continue;
      }
      seenInvalid.add(token.raw);
      next.push(token.raw);
    }
    chipsRef.current = next;
    chipLabelsRef.current = nextLabels;
    queryRef.current = '';
    setChips(next);
    setChipLabels(nextLabels);
    setQuery('');
    setDuplicateNotice(duplicates);
    setHint('');
    emit(next, nextLabels);
    setHighlight(0);
    suggestionChosenRef.current = false;
  }

  function commitEmail(raw: string) {
    const normalizedRaw = raw.replace(/\t/g, '').trim();
    const token = parseRecipientToken(normalizedRaw);
    if (!token.valid) {
      setHint('请选择匹配联系人，或输入完整邮箱地址');
      return;
    }
    commitTokens([token]);
  }

  function removeChip(index: number) {
    const currentChips = chipsRef.current;
    if (index < 0 || index >= currentChips.length) return;
    const next = currentChips.filter((_, chipIndex) => chipIndex !== index);
    const nextLabels = { ...chipLabelsRef.current };
    delete nextLabels[currentChips[index].toLowerCase()];
    chipsRef.current = next;
    chipLabelsRef.current = nextLabels;
    setChips(next);
    setChipLabels(nextLabels);
    setDuplicateNotice(0);
    setHint('');
    emit(next, nextLabels);
  }

  /** Moves a malformed chip back into the input so it can be corrected in place. */
  function editChip(index: number) {
    const currentChips = chipsRef.current;
    const chip = currentChips[index];
    if (!chip || isChipValid(chip)) return;
    const next = currentChips.filter((_, chipIndex) => chipIndex !== index);
    chipsRef.current = next;
    setChips(next);
    setDuplicateNotice(0);
    setHint('');
    emit(next);
    queryRef.current = chip;
    setQuery(chip);
    setHighlight(0);
    suggestionChosenRef.current = false;
    setSuggestionsDismissed(false);
    queueMicrotask(() => {
      const input = inputRef.current;
      if (!input) return;
      input.focus();
      input.setSelectionRange(chip.length, chip.length);
    });
  }

  function setQueryValue(nextQuery: string) {
    queryRef.current = nextQuery;
    setQuery(nextQuery);
    setHighlight(0);
    suggestionChosenRef.current = false;
    setSuggestionsDismissed(false);
    if (hint) setHint('');
  }

  function commitCurrentRecipient() {
    const raw = queryRef.current.trim();
 // An explicitly typed complete address wins over a fuzzy default match.
 // Arrow/pointer selection is the user's explicit choice of a suggestion.
    if (menuOpen && activeMatch && (suggestionChosenRef.current || !parseRecipientToken(raw).valid)) {
      commitEmail(activeMatch.email);
    } else if (raw) {
      commitEmail(raw);
    }
  }

  function handleInputChange(event: React.ChangeEvent<HTMLInputElement>) {
    const raw = event.target.value;
    const nativeEvent = event.nativeEvent as InputEvent;
    if (composingRef.current || nativeEvent.isComposing) {
      setQueryValue(raw);
      return;
    }
    const parts = raw.split(separatorPattern);
    if (parts.length > 1) {
      const committed = parts.slice(0, -1).map((part) => part.trim()).filter(Boolean);
      commitTokens(committed.map(parseRecipientToken));
      setQueryValue(parts[parts.length - 1] ?? '');
    } else {
      setQueryValue(raw);
    }
  }

  function handlePaste(event: React.ClipboardEvent<HTMLInputElement>) {
    const text = event.clipboardData?.getData('text') ?? '';
    // Single addresses follow the native paste path (and stay editable as a
    // query). Batches are read from the clipboard directly because a one-line
    // input strips line breaks before the change event ever fires.
    if (!text || !separatorPattern.test(text)) return;
    event.preventDefault();
    const combined = `${queryRef.current}${text}`;
    commitTokens(splitRecipientTokens(combined).map(parseRecipientToken));
  }

  function handleKeyDown(event: React.KeyboardEvent<HTMLInputElement>) {
    const nativeEvent = event.nativeEvent;
    if (composingRef.current || nativeEvent.isComposing || nativeEvent.keyCode === 229) return;
    if (event.key === 'Enter' && performance.now() - compositionEndedAtRef.current < compositionEnterGuardMs) return;

    if (event.key === 'Tab') {
 // Commit only a visible forward suggestion; Shift+Tab goes back without
 // silently choosing a contact. Leave focus traversal to the browser.
      if (!event.shiftKey && !event.metaKey && !event.ctrlKey && !event.altKey) {
        const raw = queryRef.current.trim();
        if (menuOpen || (raw && parseRecipientToken(raw).valid)) commitCurrentRecipient();
      }
      setSuggestionsDismissed(true);
      return;
    }

    if ((event.metaKey || event.ctrlKey) && !event.altKey) {
      const key = event.key.toLowerCase();
      if (['a', 'c', 'x', 'v', 'z', 'y'].includes(key)) event.stopPropagation();
    }

    if (menuOpen) {
      if (event.key === 'ArrowDown') {
        event.preventDefault();
        suggestionChosenRef.current = true;
        setHighlight((current) => (current + 1) % matches.length);
        return;
      }
      if (event.key === 'ArrowUp') {
        event.preventDefault();
        suggestionChosenRef.current = true;
        setHighlight((current) => (current - 1 + matches.length) % matches.length);
        return;
      }
      if (event.key === 'Enter') {
        event.preventDefault();
        commitCurrentRecipient();
        return;
      }
      if (event.key === 'Escape') {
        event.preventDefault();
        setHighlight(0);
        setSuggestionsDismissed(true);
        return;
      }
    }
    if (event.key === 'Enter') {
      const trimmed = queryRef.current.trim();
      if (trimmed) {
        event.preventDefault();
        commitEmail(trimmed);
      }
      return;
    }
    if (event.key === 'Backspace' && queryRef.current === '' && chipsRef.current.length > 0) {
      event.preventDefault();
      removeChip(chipsRef.current.length - 1);
    }
  }

  function handleBlur() {
    if (!composingRef.current) {
      const trimmed = queryRef.current.trim();
      // Leaving the field keeps what was typed: a complete address becomes a
      // recipient, anything else stays as an editable invalid chip instead of
      // disappearing with the focus.
      if (trimmed) commitTokens([parseRecipientToken(trimmed.replace(/\t/g, ''))]);
    }
    setFocused(false);
  }

  function chipDisplayName(email: string) {
    return chipLabels[email.toLowerCase()] || contactForEmail(contactSearchEntries, email)?.name || email;
  }

  return (
    <div className={`composer-recipient-field${menuOpen ? ' has-suggestions' : ''}`}>
      <div className="composer-field-row">
        <span><label htmlFor={inputId}>{label}</label></span>
        <div className="composer-recipient-editor">
          {chips.map((chip, index) => {
            const valid = isChipValid(chip);
            return (
              <span
                className={`composer-recipient-chip${valid ? '' : ' is-invalid'}`}
                key={`${chip}-${index}`}
                data-recipient-state={valid ? 'valid' : 'invalid'}
              >
                {valid ? (
                  <span className="composer-recipient-chip-copy" title={chip}>{chipDisplayName(chip)}</span>
                ) : (
                  <Button variant="inherit" size="auto"
                    type="button"
                    className="composer-recipient-chip-copy composer-recipient-chip-edit"
                    aria-label={`修改 ${chip}`}
                    title={`${chip} · 格式不正确，点击修改`}
                    onMouseDown={(event) => {
                      event.preventDefault();
                      event.stopPropagation();
                    }}
                    onClick={(event) => {
                      event.preventDefault();
                      event.stopPropagation();
                      editChip(index);
                    }}
 >
                    <span className="composer-recipient-chip-copy" title={chip}>{chip}</span>
                  </Button>
                )}
                <Button variant="inherit" size="auto"
                  type="button"
                  aria-label={`移除 ${chip}`}
                  onMouseDown={(event) => {
                    event.preventDefault();
                    event.stopPropagation();
                  }}
                  onClick={(event) => {
                    event.preventDefault();
                    event.stopPropagation();
                    removeChip(index);
                  }}
 >
                  <X size={18} />
                </Button>
              </span>
            );
          })}
          <Input
            id={inputId}
            ref={inputRef}
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="off"
            spellCheck={false}
            data-gramm="false"
            role="combobox"
            aria-haspopup="listbox"
            aria-autocomplete="list"
            aria-controls={menuOpen ? suggestionListId : undefined}
            aria-expanded={menuOpen}
            aria-activedescendant={activeSuggestionId}
            aria-invalid={invalidCount > 0 ? true : undefined}
            aria-describedby={validationMessage ? errorId : undefined}
            value={query}
            placeholder={chips.length === 0 ? placeholder : ''}
            onChange={handleInputChange}
            onPaste={handlePaste}
            onKeyDown={handleKeyDown}
            onCompositionStart={() => {
              composingRef.current = true;
            }}
            onCompositionEnd={(event) => {
              composingRef.current = false;
              compositionEndedAtRef.current = performance.now();
              setQueryValue(event.currentTarget.value);
            }}
            onFocus={() => {
              onFocus?.();
              setFocused(true);
              setHighlight(0);
              suggestionChosenRef.current = false;
              setSuggestionsDismissed(false);
            }}
            onBlur={handleBlur}
 />
        </div>
      </div>

      {actions ? <div className="composer-recipient-actions">{actions}</div> : null}

      {menuOpen && (
        <div
          ref={suggestionMenuRef}
          className="recipient-suggestions"
          id={suggestionListId}
          role="listbox"
          aria-label={`${label}匹配联系人`}
 >
          <span aria-hidden="true">匹配联系人</span>
          {matches.map((contact, index) => (
            <Button variant="inherit" size="auto"
              type="button"
              role="option"
              tabIndex={-1}
              id={`${suggestionListId}-option-${contact.id}`}
              key={contact.id}
              className={index === highlight ? 'is-active' : ''}
              aria-selected={index === highlight}
              onMouseDown={(event) => event.preventDefault()}
              onMouseEnter={() => {
                suggestionChosenRef.current = true;
                setHighlight(index);
              }}
              onClick={() => commitEmail(contact.email)}
 >
              <strong>{contact.name || contact.email}</strong>
              {contact.name && <small>{contact.email}</small>}
            </Button>
          ))}
        </div>
      )}
      {validationMessage && (
        <p className="composer-recipient-error" id={errorId} role="status">
          {validationMessage}
        </p>
      )}
    </div>
  );
}
