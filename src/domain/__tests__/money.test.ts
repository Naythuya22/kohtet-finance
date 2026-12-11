import { parseAmount, lakhLabel } from '../money';
describe('parseAmount', () => {
  it('plain and Burmese digits', () => {
    expect(parseAmount('150000')).toBe(150000);
    expect(parseAmount('၁၅၀၀၀၀')).toBe(150000);
    expect(parseAmount('1,500,000')).toBe(1500000);
  });
  it('units', () => {
    expect(parseAmount('၃ သောင်း')).toBe(30000);
    expect(parseAmount('၅ သိန်း')).toBe(500000);
    expect(parseAmount('၃သောင်း')).toBe(30000);
    expect(parseAmount('၂ ထောင်')).toBe(2000);
    expect(parseAmount('၅ ရာ')).toBe(500);
  });
  it('half', () => {
    expect(parseAmount('၁ သိန်း ခွဲ')).toBe(150000);
    expect(parseAmount('၃သောင်းခွဲ')).toBe(35000);
    expect(parseAmount('၁.၅ သိန်း')).toBe(150000);
  });
  it('compound', () => {
    expect(parseAmount('၂ သိန်း ၅ သောင်း')).toBe(250000);
    expect(parseAmount('၁ သိန်း ၅၀၀')).toBe(100500);
  });
  it('rejects bad', () => {
    expect(parseAmount('')).toBeNull();
    expect(parseAmount('abc')).toBeNull();
    expect(parseAmount('0')).toBeNull();
    expect(parseAmount('၅ သောင်း ၂ သိန်း')).toBeNull();
    expect(parseAmount('-500')).toBeNull();
  });
  it('lakhLabel', () => { expect(lakhLabel(1500000)).toBe('15 သိန်း'); });
});
