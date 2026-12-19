import { parseDebtNoteHistory } from '../finance';

describe('parseDebtNoteHistory', () => {
  it('parses the screenshot note into one row per top-up', () => {
    const note = '2026-12-13 ထပ် +60,000 · 2026-12-13 ထပ် +60,000 · ' +
      '2026-12-14 ထပ် +200,000 · ကားဆီထည့်ရန် · 2026-12-18 ထပ် +105,000 · ' +
      'ကောင်မလေးပြန်လာစရိတ် · 2026-12-18 ထပ် +280,000 · 2026-12-19 ထပ် +600,000';
    expect(parseDebtNoteHistory(note)).toEqual([
      { date: '2026-12-13', label: 'ထပ်', amount: 60000,
        raw: '2026-12-13 ထပ် +60,000' },
      { date: '2026-12-13', label: 'ထပ်', amount: 60000,
        raw: '2026-12-13 ထပ် +60,000' },
      { date: '2026-12-14', label: 'ကားဆီထည့်ရန်', amount: 200000,
        raw: '2026-12-14 ထပ် +200,000 · ကားဆီထည့်ရန်' },
      { date: '2026-12-18', label: 'ကောင်မလေးပြန်လာစရိတ်', amount: 105000,
        raw: '2026-12-18 ထပ် +105,000 · ကောင်မလေးပြန်လာစရိတ်' },
      { date: '2026-12-18', label: 'ထပ်', amount: 280000,
        raw: '2026-12-18 ထပ် +280,000' },
      { date: '2026-12-19', label: 'ထပ်', amount: 600000,
        raw: '2026-12-19 ထပ် +600,000' },
    ]);
  });

  it('keeps a leading plain note as its own entry', () => {
    expect(parseDebtNoteHistory('ဆိုင်အတွက် · 2026-12-13 ထပ် +60,000')).toEqual([
      { date: null, label: 'ဆိုင်အတွက်', amount: null, raw: 'ဆိုင်အတွက်' },
      { date: '2026-12-13', label: 'ထပ်', amount: 60000,
        raw: '2026-12-13 ထပ် +60,000' },
    ]);
  });

  it('keeps plain notes and odd text verbatim', () => {
    expect(parseDebtNoteHistory('မှတ်ချက် သက်သက်')).toEqual([
      { date: null, label: 'မှတ်ချက် သက်သက်', amount: null,
        raw: 'မှတ်ချက် သက်သက်' }]);
    expect(parseDebtNoteHistory('2026-12-13 ထပ် +60,000 · အကြောင်း တစ်ခု · နောက်တစ်ခု'))
      .toEqual([
        { date: '2026-12-13', label: 'အကြောင်း တစ်ခု', amount: 60000,
          raw: '2026-12-13 ထပ် +60,000 · အကြောင်း တစ်ခု' },
        { date: null, label: 'နောက်တစ်ခု', amount: null, raw: 'နောက်တစ်ခု' },
      ]);
  });

  it('returns empty for empty notes', () => {
    expect(parseDebtNoteHistory(null)).toEqual([]);
    expect(parseDebtNoteHistory(undefined)).toEqual([]);
    expect(parseDebtNoteHistory('  ')).toEqual([]);
  });
});
