import { describe, expect, it } from 'vitest';
import { errorText, stripErrorPrefixes } from './errorText';

describe('errorText', () => {
  it('strips one or several repeated Error: prefixes', () => {
    expect(stripErrorPrefixes('Error: 连接超时')).toBe('连接超时');
    expect(stripErrorPrefixes('Error: Error: 连接超时')).toBe('连接超时');
    expect(stripErrorPrefixes('error(foo):  Error: 被拒绝')).toBe('被拒绝');
  });

  it('keeps the message intact when the prefix appears mid-sentence', () => {
    expect(stripErrorPrefixes('同步失败：Error: 连接超时')).toBe('同步失败：Error: 连接超时');
  });

  it('reads Error instances and falls back when nothing is left', () => {
    expect(errorText(new Error('Error: Error: 网络不可用'))).toBe('网络不可用');
    expect(errorText('Error: 拒绝连接')).toBe('拒绝连接');
    expect(errorText(new Error('Error: '), '操作失败，请重试。')).toBe('操作失败，请重试。');
  });

  it('never leaks a bare Error: prefix for plain messages, wrapped values or whitespace', () => {
    expect(errorText(new Error('连接超时'))).toBe('连接超时');
    expect(errorText(new Error('Error:   Error:  Error: 连不上服务器'))).toBe('连不上服务器');
    expect(errorText('error: 被拒绝')).toBe('被拒绝');
    expect(errorText('  Error(custom):  Error: 被拒绝  ')).toBe('被拒绝');
    expect(errorText(new Error('  网络不可用  '))).toBe('网络不可用');
    expect(errorText('')).toBe('');
    expect(errorText(undefined, '操作失败，请重试。')).toBe('操作失败，请重试。');
    expect(errorText(null, '操作失败，请重试。')).toBe('操作失败，请重试。');
    expect(errorText('网络中断')).toBe('网络中断');
    expect(errorText(42)).toBe('42');
  });
});
