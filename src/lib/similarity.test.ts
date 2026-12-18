import { afterEach, describe, expect, it, vi } from 'vitest'
import { compare, fingerprint, fromGrid, NEAR_THRESHOLD, thumb } from './similarity'

function pixels(sample: (x: number, y: number) => [number, number, number]) {
  const result = new Uint8ClampedArray(9 * 9 * 4)
  for (let i = 0; i < 81; i++) result.set([...sample(i % 9, Math.floor(i / 9)), 255], i * 4)
  return result
}

const scene = pixels((x, y) => [18 + 23 * x, 40 + 16 * y, 180 - 5 * x - 6 * y])
const first = fromGrid('a', scene)

describe('local image candidates', () => {
  it('reserves exact and score 100 for matching file hashes', () => {
    expect(compare(first, fromGrid('a', scene))).toEqual({ score: 100, kind: 'exact' })
    expect(compare(first, fromGrid('b', scene))).toEqual({ score: 99, kind: 'near' })
  })

  it('retains a near match after minor colour noise and a small overlay', () => {
    const edited = scene.map((value, i) => (i % 4 === 3 ? 255 : value + (i % 7) - 3))
    edited.set([240, 240, 240, 255], 0)
    const second = fromGrid('b', edited)
    const result = compare(first, second)
    expect(compare(second, first)).toEqual(result)
    expect(result.kind).toBe('near')
    expect(result.score).toBeGreaterThanOrEqual(NEAR_THRESHOLD)
    expect(result.score).toBeLessThan(100)
    expect(Number.isInteger(result.score)).toBe(true)
  })

  it('does not mistake plain colours or almost-blank images for duplicates', () => {
    const red = fromGrid(
      'r',
      pixels(() => [255, 0, 0]),
    )
    const blue = fromGrid(
      'b',
      pixels(() => [0, 0, 255]),
    )
    const white = fromGrid(
      'w',
      pixels((x) => [251 + (x % 3), 255, 255]),
    )
    expect(red.dHash).toBe(blue.dHash)
    expect(compare(red, blue).kind).toBe('other')
    expect(compare(white, { ...white, sha256: 'different' }).kind).toBe('other')
    expect(compare(red, red).kind).toBe('exact')
  })

  it('distinguishes different palettes with the same edge directions', () => {
    const red = fromGrid(
      'r',
      pixels((x) => [160, 20 + x * 20, 0]),
    )
    const blue = fromGrid(
      'b',
      pixels((x) => [0, 20 + x * 20, 160]),
    )
    expect(red.dHash).toBe(blue.dHash)
    expect(compare(red, blue).kind).toBe('other')
  })

  it('rejects an inverted layout', () => {
    const inverse = fromGrid(
      'c',
      scene.map((v, i) => (i % 4 === 3 ? 255 : 255 - v)),
    )
    expect(compare(first, inverse).kind).toBe('other')
  })
})

describe('browser integration', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('hashes file bytes and shares one bounded preview between both calls', async () => {
    const close = vi.fn()
    const decode = vi.fn(async () => ({ width: 800, height: 1600, close }))
    vi.stubGlobal('createImageBitmap', decode)
    vi.stubGlobal('document', {
      createElement: () => ({
        width: 0,
        height: 0,
        getContext() {
          return {
            canvas: this,
            drawImage: vi.fn(),
            fillRect: vi.fn(),
            getImageData: () => ({ data: scene }),
          }
        },
        toDataURL() {
          expect([this.width, this.height]).toEqual([160, 320])
          return 'data:image/webp;base64,AAAA'
        },
      }),
    })
    const file = new File(['abc'], 'input.png')
    const [fp, url] = await Promise.all([fingerprint(file), thumb(file)])
    expect(fp.sha256).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad')
    expect(url).toMatch(/^data:image\//)
    expect(decode).toHaveBeenCalledTimes(1)
    expect(close).toHaveBeenCalledTimes(1)
  })

  it('closes the decoded bitmap even when rendering fails', async () => {
    const close = vi.fn()
    vi.stubGlobal('createImageBitmap', async () => ({ width: 10, height: 10, close }))
    vi.stubGlobal('document', { createElement: () => ({ getContext: () => null }) })
    await expect(thumb(new File([], 'test.png'))).rejects.toThrow('图片处理')
    expect(close).toHaveBeenCalledTimes(1)
  })
})
