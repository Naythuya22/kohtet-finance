/** P0 fix (v0.5.0): listTransactions used to stop at 1000 rows, silently
 *  truncating balances/summaries. Collect every page until a short page. */
export async function collectPages<T>(
  fetchPage: (limit: number, offset: number) => Promise<T[]>,
  pageSize = 1000,
): Promise<T[]> {
  const out: T[] = [];
  for (let offset = 0; ; offset += pageSize) {
    const page = await fetchPage(pageSize, offset);
    out.push(...page);
    if (page.length < pageSize) return out;
  }
}
