/** The badge (D12, D-131): what it says, how it is drawn, and what it does with hostile text. */
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  BADGE_COLOURS,
  badgeSvg,
  badgeText,
  openBadge,
  sprintBadge,
  textWidth,
} from '../../../library/export/badge.js';

const sprint = { name: 'Sprint 3', status: 'active' };

function luminance(hex: string): number {
  const value = Number.parseInt(hex.slice(1), 16);
  const linear = (c: number) => {
    const s = c / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  const [r, g, b] = [(value >> 16) & 255, (value >> 8) & 255, value & 255] as const;
  return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
}

/** Everything between tags, with entities read back. */
function textsOf(svg: string): string[] {
  return [...svg.matchAll(/<(text|title)[^>]*>([^<]*)<\/\1>/g)].map((match) =>
    (match[2] ?? '')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&apos;/g, "'")
      .replace(/&amp;/g, '&'),
  );
}

describe('what a badge says', () => {
  it('counts points when the sprint has them, and tickets when it has none', () => {
    expect(sprintBadge(sprint, { tickets: 8, done: 3, points: 20, points_done: 12 })).toEqual({
      label: 'Sprint 3',
      value: '12 of 20 points',
      tone: 'running',
    });
    expect(sprintBadge(sprint, { tickets: 1, done: 0, points: 1, points_done: 0 }).value).toBe(
      '0 of 1 point',
    );
    expect(sprintBadge(sprint, { tickets: 5, done: 2, points: 0, points_done: 0 }).value).toBe(
      '2 of 5 tickets',
    );
    expect(sprintBadge(sprint, { tickets: 0, done: 0, points: 0, points_done: 0 }).value).toBe(
      'no tickets yet',
    );
  });

  it('turns green when all the work is done, and grey when the sprint is not running', () => {
    const all = { tickets: 4, done: 4, points: 9, points_done: 9 };
    expect(sprintBadge(sprint, all).tone).toBe('done');
    expect(sprintBadge({ ...sprint, status: 'closed' }, all).tone).toBe('done');
    const some = { tickets: 4, done: 1, points: 9, points_done: 2 };
    expect(sprintBadge({ ...sprint, status: 'planned' }, some).tone).toBe('idle');
    expect(
      sprintBadge({ ...sprint, status: 'planned' }, { ...some, tickets: 0, done: 0 }).tone,
    ).toBe('idle');
    expect(openBadge(14)).toEqual({ label: 'tickets', value: '14 open', tone: 'idle' });
  });

  it('keeps white text readable on every colour, at the AA ratio for small text', () => {
    for (const colour of Object.values(BADGE_COLOURS)) {
      expect((1 + 0.05) / (luminance(colour) + 0.05), colour).toBeGreaterThanOrEqual(4.5);
    }
  });
});

describe('what a badge does with the text it is given', () => {
  it('escapes markup, so a sprint name cannot add to the SVG', () => {
    const name = '<script>alert(1)</script> & "Q4" \'push\'';
    const svg = badgeSvg(
      sprintBadge({ ...sprint, name }, { tickets: 1, done: 0, points: 0, points_done: 0 }),
    );
    expect(svg).not.toContain('<script');
    expect(svg).not.toMatch(/="[^"]*"Q4/);
    expect(svg.match(/<text/g)).toHaveLength(2);
    expect(textsOf(svg)[1]).toBe(badgeText(name));
  });

  it('takes out control characters and the marks that reorder text', () => {
    // A right-to-left override would show "stnioP 02" as something else entirely.
    expect(badgeText('Sprint‮ 3\u0007\n\tnext​')).toBe('Sprint 3 next');
    expect(badgeText('  \u0000 ')).toBe('');
    expect(
      sprintBadge({ ...sprint, name: '‮' }, { tickets: 0, done: 0, points: 0, points_done: 0 })
        .label,
    ).toBe('sprint');
  });

  it('cuts a long name with an ellipsis, by characters, never inside one', () => {
    const long = `${'Sign-in '.repeat(10)}`;
    const cut = badgeText(long);
    // Forty characters at most, the ellipsis among them.
    expect([...cut]).toHaveLength(40);
    expect(cut.endsWith('…')).toBe(true);
    expect(cut).not.toContain(' …');
    const emoji = '🚀'.repeat(50);
    expect(badgeText(emoji)).toBe(`${'🚀'.repeat(39)}…`);
  });

  it('never leaves a stray character a viewer would show as a box, whatever the name', () => {
    fc.assert(
      fc.property(fc.string({ unit: 'binary', maxLength: 80 }), (name) => {
        const text = badgeText(name);
        // biome-ignore lint/suspicious/noControlCharactersInRegex: checking none is left.
        expect(text).not.toMatch(/[\u0000-\u001f\u007f-\u009f‪-‮⁦-⁩]/);
        expect([...text].length).toBeLessThanOrEqual(40);
        const svg = badgeSvg({ label: name, value: '1 open', tone: 'idle' });
        expect(svg.match(/</g)?.length).toBe(
          badgeSvg({ label: 'x', value: '1 open', tone: 'idle' }).match(/</g)?.length,
        );
      }),
      { seed: 1131, numRuns: 300 },
    );
  });
});

describe('how a badge is drawn', () => {
  it('is 20 pixels high, as wide as its two texts and their padding', () => {
    const svg = badgeSvg({ label: 'Sprint 3', value: '12 of 20 points', tone: 'running' });
    const width =
      Math.ceil(textWidth('Sprint 3') + 12) + Math.ceil(textWidth('12 of 20 points') + 12);
    expect(svg).toMatch(
      new RegExp(`^<svg [^>]*width="${width}" height="20" viewBox="0 0 ${width} 20"`),
    );
    expect(svg).toContain(`fill="${BADGE_COLOURS.label}"`);
    expect(svg).toContain(`fill="${BADGE_COLOURS.running}"`);
    expect(svg.endsWith('</svg>\n')).toBe(true);
  });

  it('names itself to a screen reader, and holds each text to the width it was measured at', () => {
    const svg = badgeSvg({ label: 'Sprint 3', value: '12 of 20 points', tone: 'done' });
    expect(svg).toContain('role="img" aria-label="Sprint 3: 12 of 20 points"');
    expect(textsOf(svg)).toEqual(['Sprint 3: 12 of 20 points', 'Sprint 3', '12 of 20 points']);
    expect(svg).toContain(`textLength="${textWidth('Sprint 3')}"`);
    expect(svg).toContain(`fill="${BADGE_COLOURS.done}"`);
  });

  it('measures wide text wider, and never shrinks as text grows', () => {
    expect(textWidth('mmmm')).toBeGreaterThan(textWidth('iiii'));
    expect(textWidth('スプリント')).toBeGreaterThan(textWidth('Sprint'));
    fc.assert(
      fc.property(
        fc.string({ maxLength: 30 }),
        fc.string({ minLength: 1, maxLength: 5 }),
        (a, b) => {
          expect(textWidth(a + b)).toBeGreaterThan(textWidth(a));
        },
      ),
      { seed: 1131, numRuns: 200 },
    );
  });
});
