/**
 * Prisma 6+ — one way to put a layer on the server's Prisma client (request timing, the save retry layer).
 *
 * Prisma 5's middleware ($use) is gone from Prisma 6.14 on; its supported replacement is a client extension
 * ($extends). A layer is two extensions:
 * - a query extension that sees every call — model calls, raw SQL ($queryRaw / $executeRaw…), and the calls
 *   inside a transaction made with the layered client — and may run it again (`query(args)` as often as it likes);
 * - optionally, a client extension that wraps `$transaction` itself (its wait for a connection, BEGIN, COMMIT —
 *   no query extension sees those). The wrapped call is the one of the client BELOW the wrap, so an interactive
 *   transaction's `tx` still carries this layer's query extension and every layer added before it.
 *
 * Layers added first run outermost, as middlewares did. `$extends` returns a NEW client: use what this returns.
 * The client keeps its type (query extensions change no results).
 */
export interface OperationParams {
  model?: string;
  operation: string;
  args: unknown;
  query: (args: unknown) => Promise<unknown>;
  /** Prisma's own details of the call; `transaction` is set for a call inside a transaction. */
  __internalParams?: { transaction?: unknown };
}

/** A call Prisma runs inside a transaction (an interactive one's `tx`, or a batch's item). */
export const inTransaction = (params: OperationParams): boolean => !!params.__internalParams?.transaction;

interface Extendable {
  $extends?: (extension: {
    name?: string;
    query?: { $allOperations: (params: OperationParams) => Promise<unknown> };
    client?: Record<string, unknown>;
  }) => unknown;
  $transaction?: (...args: unknown[]) => unknown;
}

/** True when the client can take a layer (Prisma's own client, or a stand-in with `$extends`). */
export function canLayer(client: object): boolean {
  return typeof (client as Extendable).$extends === 'function';
}

export function addPrismaLayer<C extends object>(
  client: C,
  name: string,
  onQuery: (params: OperationParams) => Promise<unknown>,
  onTransaction?: (args: unknown[], run: () => unknown) => unknown,
): C {
  const withQuery = (client as unknown as Required<Extendable>).$extends({ name, query: { $allOperations: onQuery } }) as Extendable;
  const inner = withQuery.$transaction;
  if (!onTransaction || typeof inner !== 'function') return withQuery as unknown as C;
  return (withQuery as Required<Extendable>).$extends({
    name: `${name}Transactions`,
    client: {
      $transaction(...args: unknown[]) {
        return onTransaction(args, () => inner.apply(withQuery, args));
      },
    },
  }) as unknown as C;
}

/** Marks a layered client (so a layer is added once); a client that refuses the mark is simply not marked. */
export function markLayer(client: object, mark: symbol): void {
  try {
    (client as Record<symbol, unknown>)[mark] = true;
  } catch {
    // Prisma's extended clients accept it; a frozen stand-in would not.
  }
}
