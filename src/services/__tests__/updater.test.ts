import { compareVersions, parseVersionJson, downloadPercent } from '../updater';
describe('updater pure logic', () => {
  it('compare', () => {
    expect(compareVersions('0.2.0', '0.1.0')).toBe(1);
    expect(compareVersions('0.1.0', '0.1.0')).toBe(0);
    expect(compareVersions('x', '0.1.0')).toBeNull();
  });
  it('parse rejects evil apkUrl', () => {
    const info = parseVersionJson({ version: '0.2.0', apkUrl: 'https://evil.example/x.apk', notes: 'n' });
    expect(info?.apkUrl).toContain('github.com');
    expect(parseVersionJson({ version: 'bad' })).toBeNull();
  });
  it('percent', () => {
    expect(downloadPercent(50, 200)).toBe(25);
    expect(downloadPercent(50, 0)).toBeNull();
  });
});
