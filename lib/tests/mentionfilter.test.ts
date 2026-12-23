import { busierThanUsual, fetchMentions, loadMentions, type MentionDay } from '../../strategies/mention-filter/mentions.ts'
import MentionFilter from '../../strategies/mention-filter/filter.ts'

const options = { lagDays: 2, minRatio: 1.2, minDays: 3 }

/** Builds consecutive days starting at `first`. */
function days (first: string, values: Array<number | null>): MentionDay[] {
  return values.map((value, i) => ({
    date: new Date(Date.parse(`${first}T00:00:00Z`) + i * 86400000).toISOString().slice(0, 10),
    value
  }))
}

function response (body: unknown, status = 200) {
  return Promise.resolve(new Response(JSON.stringify(body), { status }))
}

function apiReturning (series: MentionDay[]) {
  return jest.fn<ReturnType<typeof fetch>, Parameters<typeof fetch>>(() => response({ success: true, data: { kind: 'mentions', series } }))
}

// A free key's answer on Wednesday 2024-03-13: seven days ending on Monday the 11th.
const week = days('2024-03-05', [100, 110, 90, 100, 20, 25, 150])

describe('busierThanUsual', () => {
  test('passes when the day before yesterday is above the median of earlier days', () => {
    expect(busierThanUsual(week, '2024-03-13 10:00:00', true, options)).toBe(true)
  })

  test('stays shut on an ordinary day', () => {
    const quiet = days('2024-03-05', [100, 110, 90, 100, 20, 25, 105])

    expect(busierThanUsual(quiet, '2024-03-13 10:00:00', true, options)).toBe(false)
  })

  test('never reads a day that would not have arrived yet', () => {
    // On the 12th only days up to the 10th are used, so the busy 11th is unseen.
    expect(busierThanUsual(week, '2024-03-12 10:00:00', true, options)).toBe(false)
  })

  test('quiet weekends do not make an ordinary weekday look busy', () => {
    // Thu, Fri, Sat, Sun, Mon. With the weekend counted the median would be 62.5.
    const series = days('2024-03-07', [100, 100, 20, 25, 100])

    expect(busierThanUsual(series, '2024-03-13', true, { ...options, minDays: 2 })).toBe(false)
    expect(busierThanUsual(series, '2024-03-13', false, { ...options, minDays: 2 })).toBe(true)
  })

  test('a Monday or Tuesday bar is judged on Friday, not on the weekend', () => {
    // Mon..Sun with a busy Friday.
    const series = days('2024-03-04', [100, 100, 100, 100, 160, 20, 25])

    expect(busierThanUsual(series, '2024-03-11 10:00:00', true, options)).toBe(true)
    expect(busierThanUsual(series, '2024-03-12 10:00:00', true, options)).toBe(true)
  })

  test('crypto counts every day', () => {
    const series = days('2024-03-05', [100, 100, 100, 100, 100, 100, 130])

    expect(busierThanUsual(series, '2024-03-13 00:05:00', false, options)).toBe(true)
  })

  test('works for a bar on any weekday with seven days of data', () => {
    for (let day = 11; day <= 17; day++) {
      const bar = `2024-03-${day}`
      const first = new Date(Date.parse(`${bar}T00:00:00Z`) - 8 * 86400000).toISOString().slice(0, 10)
      const series = days(first, [100, 100, 100, 100, 100, 100, 100]).map((point) => {
        const weekend = [0, 6].includes(new Date(point.date).getUTCDay())
        return { date: point.date, value: weekend ? 20 : 100 }
      })

      // Flat weekdays: never busier than usual, whatever the weekday of the bar.
      expect(busierThanUsual(series, bar, true, options)).toBe(false)
      // Raising only the latest usable weekday opens the gate.
      const latest = series.filter(p => p.value === 100).pop()!
      latest.value = 200
      expect(busierThanUsual(series, bar, true, options)).toBe(true)
    }
  })

  test('skips null days instead of counting them as zero', () => {
    const series = days('2024-03-05', [100, null, 100, 100, 20, 25, 110])
    // As zeros, the nulls below would pull the median down and open the gate.
    const gappy = days('2024-03-05', [null, null, 100, 100, null, null, 110])

    expect(busierThanUsual(series, '2024-03-13', true, options)).toBe(false)
    expect(busierThanUsual(gappy, '2024-03-13', true, options)).toBe(false)
    expect(busierThanUsual(days('2024-03-05', [100, 100, 100, 100, 20, 25, null]), '2024-03-13', true, options)).toBe(false)
  })

  test('stays shut when there are too few days, old data, or no data', () => {
    expect(busierThanUsual(week.slice(-3), '2024-03-13', true, options)).toBe(false)
    expect(busierThanUsual(week, '2024-03-20', true, options)).toBe(false)
    expect(busierThanUsual(week, '2023-01-04', true, options)).toBe(false)
    expect(busierThanUsual([], '2024-03-13', true, options)).toBe(false)
  })
})

describe('AssetFeed requests', () => {
  test('asks for seven days of mentions with a bearer token', async () => {
    const api = apiReturning(week)

    await expect(fetchMentions('stock', 'BRK.B', 7, 'test-key', api)).resolves.toEqual(week)

    const [url, init] = api.mock.calls[0]
    expect(String(url)).toBe('https://api.assetfeed.com/api/v2/get_chart_data?class=stock&identifier=BRK.B&kind=mentions&days=7')
    expect(init?.headers).toEqual({ Authorization: 'Bearer test-key' })
  })

  test('reports a refused request and a missing key', async () => {
    const refused = jest.fn<ReturnType<typeof fetch>, Parameters<typeof fetch>>(() => response({ success: false, message: 'Invalid API key.' }, 401))

    await expect(fetchMentions('stock', 'AAPL', 7, 'bad', refused)).rejects.toThrow('AssetFeed AAPL: the key was rejected, check ASSETFEED_API_KEY')
    await expect(loadMentions({ AAPL: {} }, 7, undefined, refused)).rejects.toThrow('ASSETFEED_API_KEY')
  })

  test.each([
    [403, 'the key does not allow 7 days of history'],
    [402, 'the request limit of the key is reached'],
    [429, 'the request limit of the key is reached']
  ])('explains HTTP %i', async (status, message) => {
    const refused = jest.fn<ReturnType<typeof fetch>, Parameters<typeof fetch>>(() => response({ success: false }, status))

    await expect(fetchMentions('stock', 'AAPL', 7, 'test', refused)).rejects.toThrow(message)
  })

  test('maps each config symbol to a class and identifier', async () => {
    const api = apiReturning(week)
    const history = await loadMentions({ AAPL: {}, BTCUSD: { class: 'crypto', identifier: 'bitcoin' } }, 7, 'test-key', api)

    expect(history.AAPL.weekdaysOnly).toBe(true)
    expect(history.BTCUSD.weekdaysOnly).toBe(false)
    expect(String(api.mock.calls[1][0])).toContain('class=crypto&identifier=bitcoin')
  })

  test('rejects an unknown asset class', async () => {
    await expect(loadMentions({ X: { class: 'coin' } }, 7, 'test-key', apiReturning(week))).rejects.toThrow('class')
  })
})

describe('MentionFilter strategy', () => {
  /** A flat run of 1-minute bars, then one close far below the lower band. */
  function run (series: MentionDay[]) {
    const strategy = new MentionFilter(['AAPL'], { AAPL: { series, weekdaysOnly: true } }, options, 25)
    const signals: boolean[] = []

    for (let i = 0; i < 30; i++) {
      const close = i === 29 ? 90 : 100 + (i % 2)

      strategy.addBar('AAPL', {
        start: `2024-03-13 10:${String(i).padStart(2, '0')}:00`,
        open: close,
        high: close,
        low: close,
        close,
        volume: 1000
      }, (signal) => signals.push(signal.buy))
    }

    return { strategy, bought: signals.filter(Boolean).length }
  }

  test('lets the Bollinger buy through on a busy day', () => {
    const { strategy, bought } = run(week)

    expect(bought).toBe(1)
    expect(strategy.symbols.AAPL.bought).toBe(true)
  })

  test('blocks the same bars on an ordinary day', () => {
    const { strategy, bought } = run(days('2024-03-05', [100, 110, 90, 100, 20, 25, 100]))

    expect(bought).toBe(0)
    expect(strategy.symbols.AAPL.bought).toBe(false)
  })

  test('never buys a symbol it has no mentions for', () => {
    const strategy = new MentionFilter(['MSFT'], {}, options, 25)

    expect(strategy.busy('MSFT')).toBe(false)
  })
})
