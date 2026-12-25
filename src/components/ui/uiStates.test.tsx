import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Badge } from './badge';
import { Button } from './button';
import { Input } from './input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './select';
import { Switch } from './switch';
import { Textarea } from './textarea';

afterEach(cleanup);

const classOf = (el: Element | null) => el?.getAttribute('class') ?? '';

describe('shared control size contract', () => {
  it('Button maps sm/md/lg to the 32/36/40 token heights and 8px control radius', () => {
    const { rerender } = render(<Button>发送</Button>);
    const button = () => screen.getByRole('button', { name: '发送' });
    expect(button().getAttribute('data-size')).toBe('default');
    expect(classOf(button())).toContain('h-[var(--ui-control-height)]');
    expect(classOf(button())).toContain('rounded-[var(--ui-radius-control)]');

    rerender(<Button size="md">发送</Button>);
    expect(button().getAttribute('data-size')).toBe('default');
    expect(classOf(button())).toContain('h-[var(--ui-control-height)]');

    rerender(<Button size="sm">发送</Button>);
    expect(button().getAttribute('data-size')).toBe('sm');
    expect(classOf(button())).toContain('h-[var(--ui-control-height-dense)]');

    rerender(<Button size="lg">发送</Button>);
    expect(button().getAttribute('data-size')).toBe('lg');
    expect(classOf(button())).toContain('h-[var(--ui-control-height-comfortable)]');

    rerender(<Button size="icon">发送</Button>);
    expect(classOf(button())).toContain('size-[var(--ui-control-height)]');
    expect(classOf(button())).toContain('size-[18px]');
  });

  it('Button keeps the legacy inherit + auto bridge free of geometry, colour and press transforms', () => {
    const { container } = render(
      <Button variant="inherit" size="auto" className="composer-send" aria-label="旧按钮">发送</Button>,
    );
    const legacy = container.querySelector('[data-slot="button"]');
    const classes = classOf(legacy);
    expect(legacy?.getAttribute('data-variant')).toBe('inherit');
    expect(legacy?.getAttribute('data-size')).toBe('auto');
    expect(classes).toContain('composer-send');
    expect(classes).not.toContain('bg-primary');
    expect(classes).not.toContain('h-[var(--ui-control-height)');
    expect(classes).not.toContain('px-[var(--ui-control-padding-inline)]');
    expect(classes).not.toContain('translate-y-px');
    // Shared state feedback still reaches legacy buttons.
    expect(classes).toContain('focus-visible:ring-[3px]');
    expect(classes).toContain('disabled:opacity-50');
  });

  it('Button loading announces busy, blocks activation and renders a 16px spinner', () => {
    const onClick = vi.fn();
    render(<Button loading onClick={onClick}>保存</Button>);
    const button = screen.getByRole('button', { name: /保存/ });
    expect(button.getAttribute('aria-busy')).toBe('true');
    expect(button.getAttribute('data-loading')).toBe('true');
    expect(button.hasAttribute('disabled')).toBe(true);
    const spinner = button.querySelector('[data-slot="button-spinner"]');
    expect(spinner).not.toBeNull();
    expect(classOf(spinner)).toContain('size-[16px]');
    expect(spinner?.getAttribute('aria-hidden')).toBe('true');
    fireEvent.click(button);
    expect(onClick).not.toHaveBeenCalled();
  });

  it('Button reflects selected and expanded state through aria attributes', () => {
    render(
      <>
        <Button variant="ghost" aria-pressed="true">加粗</Button>
        <Button variant="outline" aria-expanded="true">更多</Button>
      </>,
    );
    expect(classOf(screen.getByRole('button', { name: '加粗' }))).toContain('aria-pressed:bg-[var(--ui-accent-soft)]');
    expect(classOf(screen.getByRole('button', { name: '更多' }))).toContain('aria-expanded:bg-[var(--ui-control-hover)]');
  });

  it('Input and Textarea share size tiers, invalid and disabled feedback', () => {
    render(
      <>
        <Input aria-label="搜索" placeholder="搜索" />
        <Input aria-label="主机" size="sm" aria-invalid="true" disabled />
        <Textarea aria-label="正文" size="lg" />
      </>,
    );
    const search = screen.getByRole('textbox', { name: '搜索' });
    expect(search.getAttribute('data-slot')).toBe('input');
    expect(search.getAttribute('data-size')).toBe('md');
    expect(classOf(search)).toContain('h-[var(--ui-control-height)]');
    expect(classOf(search)).toContain('focus-visible:ring-[3px]');

    const host = screen.getByRole('textbox', { name: '主机' });
    expect(classOf(host)).toContain('h-[var(--ui-control-height-dense)]');
    expect(host.getAttribute('aria-invalid')).toBe('true');
    expect(classOf(host)).toContain('aria-invalid:border-destructive');
    expect(host.hasAttribute('disabled')).toBe(true);
    expect(classOf(host)).toContain('disabled:opacity-50');

    const body = screen.getByRole('textbox', { name: '正文' });
    expect(body.getAttribute('data-slot')).toBe('textarea');
    expect(body.getAttribute('data-size')).toBe('lg');
    expect(classOf(body)).toContain('min-h-20');
  });

  it('call-site className still wins over contract defaults (twMerge bridge)', () => {
    render(<Input aria-label="搜索" className="st-field-input h-10" />);
    const search = screen.getByRole('textbox', { name: '搜索' });
    expect(classOf(search)).toContain('h-10');
    expect(classOf(search)).not.toContain('h-[var(--ui-control-height)]');
    expect(classOf(search)).toContain('st-field-input');
  });

  it('Badge exposes size tiers and keeps semantic variants', () => {
    render(
      <>
        <Badge>未读</Badge>
        <Badge variant="outline" size="lg">标签</Badge>
        <Badge render={<a href="#settings" />} variant="destructive">危险</Badge>
      </>,
    );
    const base = screen.getByText('未读');
    expect(base.getAttribute('data-slot')).toBe('badge');
    expect(base.getAttribute('data-size')).toBe('md');
    const large = screen.getByText('标签');
    expect(classOf(large)).toContain('h-6');
    const link = screen.getByRole('link', { name: '危险' });
    expect(classOf(link)).toContain('text-destructive');
    expect(classOf(link)).toContain('focus-visible:ring-[3px]');
  });
});

describe('Switch states and keyboard activation', () => {
  it('renders switch semantics, maps md to the default tier and toggles via activation', () => {
    const onCheckedChange = vi.fn();
    render(<Switch aria-label="通知" size="md" onCheckedChange={onCheckedChange} />);
    const toggle = screen.getByRole('switch', { name: '通知' });
    expect(toggle.getAttribute('data-slot')).toBe('switch');
    expect(toggle.getAttribute('data-size')).toBe('default');
    expect(toggle.getAttribute('aria-checked')).toBe('false');
    expect(classOf(toggle)).toContain('data-checked:bg-primary');
    expect(classOf(toggle)).toContain('focus-visible:ring-[3px]');
    fireEvent.click(toggle);
    expect(onCheckedChange).toHaveBeenCalledTimes(1);
    expect(onCheckedChange.mock.calls[0][0]).toBe(true);
  });

  it('supports sm/lg tiers and stays inert when disabled', () => {
    const onCheckedChange = vi.fn();
    render(<Switch aria-label="大开关" size="lg" disabled onCheckedChange={onCheckedChange} />);
    const toggle = screen.getByRole('switch', { name: '大开关' });
    expect(toggle.getAttribute('data-size')).toBe('lg');
    expect(classOf(toggle)).toContain('w-11');
    // Base UI marks disabled switches with data-disabled + aria-disabled.
    expect(toggle.getAttribute('data-disabled')).not.toBeNull();
    expect(toggle.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(toggle);
    expect(onCheckedChange).not.toHaveBeenCalled();
  });

  it('keeps the indeterminate visual contract', () => {
    render(<Switch aria-label="混合" data-indeterminate="true" aria-checked="mixed" />);
    const toggle = screen.getByRole('switch', { name: '混合' });
    expect(toggle.getAttribute('aria-checked')).toBe('mixed');
    expect(classOf(toggle)).toContain('data-[indeterminate=true]:bg-[var(--ui-accent-soft)]');
  });
});

describe('Select states, labels and keyboard dismissal', () => {
  const items = [
    { value: 'imap', label: 'IMAP' },
    { value: 'pop3', label: 'POP3' },
  ];

  it('keeps readable labels, exposes combobox aria and selects an option', async () => {
    const onValueChange = vi.fn();
    render(
      <Select items={items} defaultValue="imap" onValueChange={onValueChange}>
        <SelectTrigger aria-label="收信协议" size="md">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="imap">IMAP</SelectItem>
          <SelectItem value="pop3">POP3</SelectItem>
        </SelectContent>
      </Select>,
    );
    const trigger = screen.getByRole('combobox', { name: '收信协议' });
    expect(trigger.getAttribute('data-slot')).toBe('select-trigger');
    expect(trigger.getAttribute('data-size')).toBe('default');
    expect(classOf(trigger)).toContain('h-[var(--ui-control-height)]');
    expect(classOf(trigger)).toContain('focus-visible:ring-[3px]');
    expect(trigger.textContent).toContain('IMAP');
    expect(trigger.getAttribute('aria-expanded')).toBe('false');

    fireEvent.click(trigger);
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    const pop3 = await screen.findByRole('option', { name: 'POP3' });
    fireEvent.pointerEnter(pop3, { pointerType: 'mouse' });
    fireEvent.pointerDown(pop3, { pointerType: 'mouse' });
    fireEvent.mouseUp(pop3);
    fireEvent.click(pop3);
    await waitFor(() => expect(onValueChange).toHaveBeenCalled());
    expect(onValueChange.mock.calls[0][0]).toBe('pop3');
  });

  it('closes the popup on Escape and returns aria-expanded to false', async () => {
    render(
      <Select items={items} defaultValue="imap">
        <SelectTrigger aria-label="服务商">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="imap">IMAP</SelectItem>
          <SelectItem value="pop3">POP3</SelectItem>
        </SelectContent>
      </Select>,
    );
    const trigger = screen.getByRole('combobox', { name: '服务商' });
    fireEvent.click(trigger);
    await screen.findByRole('option', { name: 'POP3' });
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
    await waitFor(() => expect(trigger.getAttribute('aria-expanded')).toBe('false'));
    await waitFor(() => expect(screen.queryByRole('option', { name: 'POP3' })).toBeNull());
  });

  it('trigger size tiers follow the same height contract', () => {
    const { rerender } = render(
      <Select items={items} defaultValue="imap">
        <SelectTrigger aria-label="小">
          <SelectValue />
        </SelectTrigger>
      </Select>,
    );
    expect(classOf(screen.getByRole('combobox', { name: '小' }))).toContain('h-[var(--ui-control-height)]');
    rerender(
      <Select items={items} defaultValue="imap">
        <SelectTrigger aria-label="小" size="sm">
          <SelectValue />
        </SelectTrigger>
      </Select>,
    );
    expect(classOf(screen.getByRole('combobox', { name: '小' }))).toContain('h-[var(--ui-control-height-dense)]');
  });
});
