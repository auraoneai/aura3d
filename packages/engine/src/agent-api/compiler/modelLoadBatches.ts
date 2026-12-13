/** @internal Settle each started batch before allowing its caller to retire acquired actors. */
export async function settleModelLoadBatches<T, R>(
  nodes: readonly T[],
  load: (node: T, index: number) => Promise<R>,
  limit: number | undefined,
  signal?: AbortSignal
): Promise<PromiseSettledResult<R>[]> {
  if (limit === undefined) return Promise.allSettled(nodes.map((node, index) => load(node, index)));
  const results: PromiseSettledResult<R>[] = [];
  for (let offset = 0; offset < nodes.length && !signal?.aborted; offset += limit) {
    const batch = await Promise.allSettled(nodes.slice(offset, offset + limit).map((node, index) => load(node, offset + index)));
    for (const result of batch) results.push(result);
    if (batch.some((result) => result.status === "rejected")) break;
  }
  return results;
}
