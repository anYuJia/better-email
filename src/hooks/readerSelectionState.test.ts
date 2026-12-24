import { describe, expect, it } from 'vitest';
import type { Message } from '../app/types';
import { MessageDetailLRU } from './readerSelectionState';

function message(id: number): Message {
  return { id, body: `body-${id}`, sanitized_html: `<p>${id}</p>` } as Message;
}

describe('MessageDetailLRU', () => {
  it('keeps only the active and previous full bodies in the JS heap', () => {
    const cache = new MessageDetailLRU();
    cache.set(1, message(1));
    cache.set(2, message(2));
    cache.set(3, message(3));

    expect(cache.peek(1)).toBeUndefined();
    expect(cache.get(2)?.body).toBe('body-2');
    expect(cache.get(3)?.body).toBe('body-3');
    expect(cache.peek(2)?.body).toBe('body-2');
  });
});
