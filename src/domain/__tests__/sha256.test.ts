import { sha256Hex } from '../sha256';
import {
  groupPairCode, isValidPairCode, maskPairCode, normalizePairCode, pairCodeHash,
} from '../pairCode';

describe('sha256Hex — known vectors', () => {
  it('empty string', () => {
    expect(sha256Hex('')).toBe(
      'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
  });
  it('"abc"', () => {
    expect(sha256Hex('abc')).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  });
  it('NIST 56-char vector (padding crosses into a second block)', () => {
    expect(sha256Hex('abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq'))
      .toBe('248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1');
  });
  it('long string: one million "a"', () => {
    expect(sha256Hex('a'.repeat(1_000_000))).toBe(
      'cdc76e5c9914fb9281a1c7e284d73e67f1809a48a497200e046d39ccc7112cd0');
  });
  it('UTF-8 multibyte input', () => {
    expect(sha256Hex('မြန်မာ')).toBe(
      'b26f4311289034496dc3dd381bb5cfbbbeea9576052f5356676705387387e3e2');
  });
});

describe('pair code helpers', () => {
  const code = 'ABCD2345EFGH6789JKLM';
  it('normalize strips separators/spaces and uppercases', () => {
    expect(normalizePairCode('abcd-2345 efgh.6789_jklm')).toBe(code);
    expect(normalizePairCode('')).toBe('');
  });
  it('validate: 20 chars from the alphabet only', () => {
    expect(isValidPairCode(code)).toBe(true);
    expect(isValidPairCode('ABCD-2345-EFGH-6789-JKLM')).toBe(true);
    expect(isValidPairCode(code.slice(0, 19))).toBe(false);
    expect(isValidPairCode(`${code}A`)).toBe(false);
    // Look-alikes are not in the alphabet: 0, 1, I, O.
    expect(isValidPairCode('ABCD2345EFGH6789JKL0')).toBe(false);
    expect(isValidPairCode('ABCD2345EFGH6789JKLI')).toBe(false);
    expect(isValidPairCode('')).toBe(false);
  });
  it('group for display, including partial input', () => {
    expect(groupPairCode(code)).toBe('ABCD-2345-EFGH-6789-JKLM');
    expect(groupPairCode('abcd234')).toBe('ABCD-234');
    expect(groupPairCode('')).toBe('');
  });
  it('mask keeps first/last group only', () => {
    expect(maskPairCode(code)).toBe('ABCD-••••-••••-••••-JKLM');
  });
  it('hash is sha256 of the normalized code (grouping/case irrelevant)', () => {
    expect(pairCodeHash(code)).toBe(
      'f911fea21563c4bb6629c69d56ab8504baaf3108ec2453b72e7fbfc8b5d87d00');
    expect(pairCodeHash('abcd-2345-efgh-6789-jklm')).toBe(pairCodeHash(code));
  });
});
