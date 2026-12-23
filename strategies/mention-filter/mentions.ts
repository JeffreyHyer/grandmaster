/**
 * Daily mention counts from AssetFeed
 * (https://assetfeed.com/market-data/api?utm_source=github&utm_medium=pr&utm_campaign=integrations&utm_content=grandmaster)
 * and the rule that decides whether a symbol was busier than usual.
 */

export interface MentionDay {
  date: string
  value: number | null
}

export interface MentionHistory {
  series: MentionDay[]
  weekdaysOnly: boolean
}

export interface AssetRef {
  class?: string
  identifier?: string
}

export interface MentionOptions {
  /** A bar only sees days at least this many days older than itself. */
  lagDays: number
  /** Busy means at least this multiple of the usual day. */
  minRatio: number
  /** Earlier days needed before "usual" means anything. */
  minDays: number
}

const URL_BASE = 'https://api.assetfeed.com/api/v2/get_chart_data'
const CLASSES = ['crypto', 'stock', 'etf', 'forex', 'commodity']
const DAY = 86400000

async function fetchMentions (assetClass: string, identifier: string, days: number, apiKey: string, fetchFn: typeof fetch = fetch): Promise<MentionDay[]> {
  const query = new URLSearchParams({ class: assetClass, identifier, kind: 'mentions', days: String(days) })
  const response = await fetchFn(`${URL_BASE}?${query}`, {
    headers: { Authorization: `Bearer ${apiKey}` },
    signal: AbortSignal.timeout(15000)
  })
  const body = await response.json().catch(() => null) as { success?: boolean, message?: string, data?: { series?: MentionDay[] } } | null
  const series = body?.data?.series

  if (response.status === 401) {
    throw new Error(`AssetFeed ${identifier}: the key was rejected, check ASSETFEED_API_KEY`)
  }
  if (response.status === 403) {
    throw new Error(`AssetFeed ${identifier}: the key does not allow ${days} days of history, lower "days" in config.json`)
  }
  if (response.status === 402 || response.status === 429) {
    throw new Error(`AssetFeed ${identifier}: the request limit of the key is reached`)
  }
  if (!response.ok || body?.success !== true || !Array.isArray(series)) {
    throw new Error(`AssetFeed ${identifier}: HTTP ${response.status} ${body?.message ?? 'unexpected response'}`)
  }

  return series
}

/** Loads the mention series for every symbol in a strategy config. */
async function loadMentions (symbols: Record<string, AssetRef>, days: number, apiKey: string | undefined, fetchFn: typeof fetch = fetch) {
  if (!apiKey) {
    throw new Error('ASSETFEED_API_KEY is not set (add it to .env)')
  }

  const history: Record<string, MentionHistory> = {}

  for (const [symbol, asset] of Object.entries(symbols)) {
    const assetClass = asset.class ?? 'stock'

    if (!CLASSES.includes(assetClass)) {
      throw new Error(`${symbol}: class must be one of ${CLASSES.join(', ')}`)
    }

    history[symbol] = {
      series: await fetchMentions(assetClass, asset.identifier ?? symbol, days, apiKey, fetchFn),
      // Posts about stocks, funds, currencies and commodities thin out at the
      // weekend, so weekends are left out on both sides of the comparison.
      weekdaysOnly: assetClass !== 'crypto'
    }
  }

  return history
}

/**
 * Takes the latest day a bar could have known about and compares it with the
 * median of the days up to six days before it. Returns false whenever there is
 * not enough to compare.
 *
 * @param MentionDay[] series
 * @param barDate       date of the bar, 'YYYY-MM-DD' with or without a time
 */
function busierThanUsual (series: MentionDay[], barDate: string, weekdaysOnly: boolean, options: MentionOptions): boolean {
  const barDay = Date.parse(`${barDate.slice(0, 10)}T00:00:00Z`)

  const known = series
    .filter((point): point is { date: string, value: number } => typeof point.value === 'number')
    .map((point) => ({ day: Date.parse(`${point.date}T00:00:00Z`), value: point.value }))
    .filter(({ day }) => day <= barDay - options.lagDays * DAY)
    .filter(({ day }) => !weekdaysOnly || ![0, 6].includes(new Date(day).getUTCDay()))
    .sort((a, b) => a.day - b.day)

  const latest = known.pop()

  // Two extra days cover a Monday or Tuesday bar falling back to Friday.
  if (!latest || barDay - latest.day > (options.lagDays + 2) * DAY) {
    return false
  }

  const earlier = known
    .filter(({ day }) => day >= latest.day - 6 * DAY)
    .map(({ value }) => value)
    .sort((a, b) => a - b)

  if (earlier.length === 0 || earlier.length < options.minDays) {
    return false
  }

  const middle = Math.floor(earlier.length / 2)
  const usual = earlier.length % 2 ? earlier[middle] : (earlier[middle - 1] + earlier[middle]) / 2

  return usual > 0 && latest.value >= usual * options.minRatio
}

export { fetchMentions, loadMentions, busierThanUsual }
