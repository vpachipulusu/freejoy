// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReactElement } from 'react';

const loaderCalls: Array<{ name: string; options: Record<string, unknown> }> = [];

vi.mock('next/font/google', () => {
  const loader = (name: string) => (options: Record<string, unknown>) => {
    loaderCalls.push({ name, options });
    return {
      className: `cls-${name}`,
      variable: `var${String(options.variable)}`,
      style: { fontFamily: name },
    };
  };
  return {
    Inter: loader('Inter'),
    Open_Sans: loader('Open_Sans'),
    Roboto: loader('Roboto'),
    Lato: loader('Lato'),
    Poppins: loader('Poppins'),
    Nunito: loader('Nunito'),
    Work_Sans: loader('Work_Sans'),
    Source_Sans_3: loader('Source_Sans_3'),
    Montserrat: loader('Montserrat'),
    Raleway: loader('Raleway'),
    Fraunces: loader('Fraunces'),
  };
});

vi.mock('next/headers', () => ({
  headers: async () => new Headers({ 'x-nonce': 'test-nonce' }),
}));

const mockActiveFont = vi.fn();

vi.mock('@/app/actions/theme-actions', () => ({
  getActiveTheme: vi.fn().mockResolvedValue('luxury'),
}));
vi.mock('@/app/actions/font-actions', () => ({
  getActiveFont: () => mockActiveFont(),
}));
vi.mock('@/config/themes', () => ({ generateThemeCSS: () => ':root{}' }));
vi.mock('@/components/providers/theme-provider', () => ({ ThemeProvider: () => null }));
vi.mock('@/components/providers/query-provider', () => ({ QueryProvider: () => null }));
vi.mock('@/components/providers/toast-provider', () => ({ ToastProvider: () => null }));
vi.mock('@/app/globals.css', () => ({}));

function classOf(element: ReactElement): string {
  return (element.props as { className?: string }).className ?? '';
}

describe('display font', () => {
  beforeEach(() => {
    vi.resetModules();
    loaderCalls.length = 0;
    mockActiveFont.mockReset();
  });

  it('loads Inter 700/800 as --font-display with latin subset, swap and a sans fallback', async () => {
    await import('@/config/fonts');

    const display = loaderCalls.find(
      (call) => call.name === 'Inter' && call.options.variable === '--font-display'
    );
    expect(display).toBeDefined();
    expect(display?.options).toMatchObject({
      weight: ['700', '800'],
      subsets: ['latin'],
      display: 'swap',
      variable: '--font-display',
    });
    expect(display?.options).not.toHaveProperty('axes');
    expect(display?.options).not.toHaveProperty('style');
    expect(display?.options.fallback).toContain('system-ui');
    expect(loaderCalls.some((call) => call.name === 'Fraunces')).toBe(false);
  });

  it('never reuses the body font variable for the display font', async () => {
    const { AVAILABLE_FONTS, displayFont } = await import('@/config/fonts');

    for (const entry of Object.values(AVAILABLE_FONTS)) {
      expect(entry.font.variable).not.toBe(displayFont.variable);
    }
  });

  it.each(['inter', 'poppins', 'raleway'])(
    'puts the display variable on <html> and only the %s body variable on <body>',
    async (fontId) => {
      mockActiveFont.mockResolvedValue(fontId);
      const { default: RootLayout } = await import('@/app/layout');
      const { displayFont, getFontById } = await import('@/config/fonts');

      const html = (await RootLayout({ children: null })) as ReactElement;
      const [head, body] = (html.props as { children: ReactElement[] }).children;
      const bodyFont = getFontById(fontId).font;
      const style = (head.props as { children: ReactElement }).children;

      expect(classOf(html)).toContain(displayFont.variable);
      expect(classOf(html)).not.toContain(bodyFont.variable);
      expect((style.props as { nonce?: string }).nonce).toBe('test-nonce');
      expect(classOf(body)).toContain(bodyFont.variable);
      expect(classOf(body)).not.toContain(displayFont.variable);
    }
  );

  it('keeps the display class identical across different admin body fonts', async () => {
    mockActiveFont.mockResolvedValueOnce('inter').mockResolvedValueOnce('lato');
    const { default: RootLayout } = await import('@/app/layout');

    const first = (await RootLayout({ children: null })) as ReactElement;
    const second = (await RootLayout({ children: null })) as ReactElement;

    expect(classOf(first)).toBe(classOf(second));
  });
});
