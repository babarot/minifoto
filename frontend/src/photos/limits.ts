/** How much is asked for at once, and how long things take. The times are in milliseconds. */
export const limits = {
  /**
   * The requests at once for months in and beside the sight. A browser has
   * six connections to a server, and the pictures need them too. The other
   * months are read one at a time.
   */
  requests: 2,
  /** How often a moving sight changes what is read: a fling passes a month with every frame. */
  sight: 100,
  /** How long to wait before asking again for a list the server has not read. */
  poll: 3000,
  /** How long to wait for an answer. */
  patience: 20_000,
  /** The first wait after a failure. Each one after it is twice as long, up to the last. */
  firstWait: 1000,
  lastWait: 30_000,
  /**
   * How many failures in a row are trouble, which is after about three
   * seconds: of the first skeleton or of a month, and of any months.
   */
  failures: 3,
  failuresOfAny: 4,
  /** How often in a row a month may be refused for its version before it is read after all others. */
  refusals: 2,
  /** How many views besides the library stay in memory after they were closed. */
  closedViews: 3,
}

/** How long to wait after a number of failures in a row. */
export const backoff = (failures: number) =>
  failures < 1 ? 0 : Math.min(limits.firstWait * 2 ** (failures - 1), limits.lastWait)
