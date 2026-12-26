import type { Contact } from '../../app/types';

export type ContactSearchEntry = {
  contact: Contact;
  searchText: string;
  pinyinText?: string;
  pinyinInitials?: string;
};

type PinyinFn = (typeof import('./pinyinEngine'))['pinyin'];

// pinyin-pro is ~320 KB and only useful for CJK matching, so it is loaded on
// demand (first recipient-field focus) instead of riding in the composer chunk.
let pinyinFn: PinyinFn | null = null;
let pinyinLoadPromise: Promise<boolean> | null = null;

const NO_PINYIN = { text: '', initials: '' };

export function isPinyinLoaded() {
  return pinyinFn !== null;
}

/**
 * Starts loading pinyin-pro once and resolves with whether it is usable.
 * A failed load is swallowed so recipient matching keeps working with plain
 * name/email text, and the next call retries the import.
 */
export function loadPinyin(): Promise<boolean> {
  if (pinyinFn) return Promise.resolve(true);
  if (!pinyinLoadPromise) {
    pinyinLoadPromise = import('./pinyinEngine')
      .then((module) => {
        pinyinFn = module.pinyin;
        return true;
      })
      .catch(() => {
        pinyinLoadPromise = null;
        return false;
      });
  }
  return pinyinLoadPromise;
}

function isSuggestedRecipient(contact: Contact) {
  const email = contact.email.trim();
  return email.includes('@') && !/[;,]/.test(email);
}

function contactRecency(contact: Contact) {
  const timestamp = Date.parse(contact.last_seen_at);
  return Number.isFinite(timestamp) ? timestamp : 0;
}

function compareSuggestedContacts(left: Contact, right: Contact) {
  if (left.vip !== right.vip) return left.vip ? -1 : 1;
  if (left.message_count !== right.message_count) return right.message_count - left.message_count;
  const recencyDelta = contactRecency(right) - contactRecency(left);
  if (recencyDelta !== 0) return recencyDelta;
  return 0;
}

function compact(value: string) {
  return value
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\s'’`·._-]+/g, '');
}

function hasHan(value: string) {
  return /[\u3400-\u9fff\uf900-\ufaff]/u.test(value);
}

function pinyinFull(value: string) {
  if (!value.trim() || !pinyinFn) return '';
  return compact(String(pinyinFn(value, {
    toneType: 'none',
    type: 'string',
    surname: 'head',
  })));
}

function pinyinInitials(value: string) {
  if (!value.trim() || !pinyinFn) return '';
  return compact(String(pinyinFn(value, {
    toneType: 'none',
    pattern: 'first',
    type: 'string',
    surname: 'head',
  })));
}

function contactNameText(contact: Contact) {
  return [contact.name, ...contact.aliases].filter(Boolean).join('\n');
}

const contactPinyinCache = new WeakMap<Contact, { text: string; initials: string }>();

/** Romanized name + initials for a contact; empty until pinyin-pro is loaded. */
function contactPinyin(contact: Contact) {
  if (!pinyinFn) return NO_PINYIN;
  const cached = contactPinyinCache.get(contact);
  if (cached) return cached;
  const names = contactNameText(contact);
  const value = {
    text: names ? pinyinFull(names) : '',
    initials: names ? pinyinInitials(names) : '',
  };
  contactPinyinCache.set(contact, value);
  return value;
}

export function buildContactSearchEntries(contacts: Contact[]): ContactSearchEntry[] {
  return contacts
    .filter(isSuggestedRecipient)
    .map((contact, index) => ({ contact, index }))
    .sort((left, right) => compareSuggestedContacts(left.contact, right.contact) || left.index - right.index)
    .map(({ contact }) => {
      const pinyin = pinyinFn ? contactPinyin(contact) : null;
      return {
        contact,
        searchText: [
          contact.name,
          contact.email,
          ...contact.aliases,
        ].join('\n').toLowerCase(),
        ...(pinyin ? { pinyinText: pinyin.text, pinyinInitials: pinyin.initials } : {}),
      };
    });
}

/**
 * Fills pinyin fields on entries built before pinyin-pro finished loading.
 * Returns the same array when there is nothing to add.
 */
export function withContactPinyin(entries: ContactSearchEntry[]): ContactSearchEntry[] {
  if (!pinyinFn) return entries;
  let changed = false;
  const next = entries.map((entry) => {
    if (entry.pinyinText !== undefined && entry.pinyinInitials !== undefined) return entry;
    const { text, initials } = contactPinyin(entry.contact);
    changed = true;
    return { ...entry, pinyinText: text, pinyinInitials: initials };
  });
  return changed ? next : entries;
}

export function matchingContacts(
  entries: ContactSearchEntry[],
  query: string,
  limit: number,
): Contact[] {
  if (limit <= 0) return [];
  const normalizedQuery = query.trim().toLowerCase();
  if (!normalizedQuery) return [];

  const compactQuery = compact(normalizedQuery);
  const chineseQueryPinyin = hasHan(normalizedQuery) ? pinyinFull(normalizedQuery) : '';
  const matches: Contact[] = [];

  for (const entry of entries) {
    const directMatch = entry.searchText.includes(normalizedQuery);
    const pinyin = entry.pinyinText !== undefined && entry.pinyinInitials !== undefined
      ? { text: entry.pinyinText, initials: entry.pinyinInitials }
      : contactPinyin(entry.contact);
    const fullPinyin = pinyin.text;
    const initials = pinyin.initials;
    const pinyinMatch = chineseQueryPinyin
      ? Boolean(chineseQueryPinyin && fullPinyin.includes(chineseQueryPinyin))
      : Boolean(compactQuery && (fullPinyin.includes(compactQuery) || initials.includes(compactQuery)));

    if (directMatch || pinyinMatch) {
      matches.push(entry.contact);
      if (matches.length >= limit) break;
    }
  }
  return matches;
}

export function recommendedContacts(entries: ContactSearchEntry[], limit: number): Contact[] {
  if (limit <= 0) return [];
  return entries.slice(0, limit).map((entry) => entry.contact);
}
