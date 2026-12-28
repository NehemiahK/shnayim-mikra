// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  deriveKeys,
  formatCode,
  generateCode,
  parseCode,
  recordName,
  seal,
  unseal,
} from './sync-crypto.js';

describe('sync codes', () => {
  it('survive being formatted, typed in lower case, and misread', () => {
    const code = generateCode();
    expect(parseCode(formatCode(code))).toBe(code);
    expect(parseCode(` ${formatCode(code).toLowerCase()} `)).toBe(code);
    expect(parseCode('OIL'.padEnd(26, '7'))).toBe('011'.padEnd(26, '7'));
  });

  it('are rejected when they cannot be right', () => {
    expect(parseCode('')).toBeUndefined();
    expect(parseCode('7'.repeat(25))).toBeUndefined();
    expect(parseCode('U'.repeat(26))).toBeUndefined();
  });
});

describe('encryption', () => {
  it('can be read by another device with the same code, and by no other', async () => {
    const code = generateCode();
    const phone = await deriveKeys(code);
    const laptop = await deriveKeys(code);
    const stranger = await deriveKeys(generateCode());

    const name = await recordName(phone, '5787:shemot');
    expect(await recordName(laptop, '5787:shemot')).toBe(name);
    expect(await recordName(stranger, '5787:shemot')).not.toBe(name);

    const sealed = await seal(phone, name, { key: '5787:shemot' });
    expect(await unseal(laptop, name, sealed)).toEqual({ key: '5787:shemot' });
    await expect(unseal(stranger, name, sealed)).rejects.toThrow();
    await expect(unseal(laptop, 'another name', sealed)).rejects.toThrow();
  });

  it('keeps the longest reading well under the server limit', async () => {
    const steps = Object.fromEntries(
      Array.from({ length: 1000 }, (_, i) => [
        `vayakhel:${String(i)}:1:mikra1`,
        1_798_366_743_928 + i * 7919 + ((i * 104_729) % 5000),
      ]),
    );
    const keys = await deriveKeys(generateCode());
    expect((await seal(keys, 'n', { steps })).length).toBeLessThan(20_000);
  });
});
