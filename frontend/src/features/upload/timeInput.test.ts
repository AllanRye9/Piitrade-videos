import { describe, expect, it } from 'vitest';
import { parseTimeInput } from './timeInput';

describe('parseTimeInput', () => {
  it('reads plain seconds, with or without a fraction', () => {
    expect(parseTimeInput('90')).toBe(90);
    expect(parseTimeInput(' 12.5 ')).toBe(12.5);
  });
  it('reads minutes:seconds and hours:minutes:seconds', () => {
    expect(parseTimeInput('1:30')).toBe(90);
    expect(parseTimeInput('1:30.5')).toBe(90.5);
    expect(parseTimeInput('1:02:03')).toBe(3723);
    expect(parseTimeInput('90:00')).toBe(5400);
  });
  it('refuses anything else', () => {
    for (const bad of ['', 'abc', '1:75', '1:2:3:4', '-5', '1.5:30', '1:30:', ':30', '1e3']) expect(parseTimeInput(bad), bad).toBeNull();
  });
});
