import { afterEach, describe, it, expect, vi } from 'vitest'
import { clock, frameSummary, sampleTimes, videoFormat, readVideo, type Frame } from './video'
import { matchLibrary, rightsLines, type Asset } from './audit'
import { fromGrid } from './similarity'

const fp = fromGrid(
  'original',
  new Uint8ClampedArray(9 * 9 * 4).map((_, i) => i % 255),
)
const frame: Frame = { time: 1, pic: 'thumb', fp, wm: { method: 'ocr', found: false } }
const asset: Asset = { name: 'asset', time: 0, pic: '', fp, id: fp.sha256 }

describe('深度视频抽帧', () => {
  it('保留标准抽帧并覆盖短暂出现的声明', () => {
    expect(sampleTimes(6)).toEqual(sampleTimes(6, 'standard'))
    const deep = sampleTimes(6, 'deep')
    expect(deep).toHaveLength(21)
    expect(deep).toEqual(expect.arrayContaining([...sampleTimes(6), 1.2, 1.5]))
    expect(deep.filter((t) => t >= 1.05 && t < 1.8)).toEqual([1.2, 1.5])
    expect(sampleTimes(6).some((t) => t >= 1.05 && t < 1.8)).toBe(false)
  })

  it('短片避免重复，长片首尾加密，总帧数有界', () => {
    expect(sampleTimes(0.02, 'deep')).toEqual([0])
    for (const duration of [0.02, 0.05, 0.1, 0.16, 0.2, 0.6, 1, 2, 3, 6, 12, 300, 7200]) {
      const points = sampleTimes(duration, 'deep')
      expect(points).toEqual(expect.arrayContaining(sampleTimes(duration)))
      expect(points.every((v, i) => v < duration && (!i || v - points[i - 1] >= 0.05))).toBe(true)
      expect(points.length).toBeLessThanOrEqual(21)
      if (duration >= 6) {
        expect(points[1]).toBeLessThanOrEqual(0.5)
        expect(points[points.length - 2]).toBeGreaterThanOrEqual(duration - 0.5)
      }
    }
    for (const d of [0, -1, NaN, Infinity]) expect(() => sampleTimes(d, 'deep')).toThrow()
  })
})

describe('抽帧终止与资源回收', () => {
  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it('已取消的任务不打开视频，不发起文件读取', async () => {
    const ctl = new AbortController()
    ctl.abort()
    const slice = vi.fn()
    await expect(readVideo({ slice } as unknown as File, ctl.signal, vi.fn(), 'deep')).rejects.toMatchObject({
      name: 'AbortError',
    })
    expect(slice).not.toHaveBeenCalled()
  })

  it('整个任务使用一个截止时间，文件读取异常挂起时也可退出', async () => {
    vi.useFakeTimers()
    const file = { size: 12, slice: () => ({ arrayBuffer: () => new Promise(() => {}) }) }
    const work = readVideo(file as unknown as File, new AbortController().signal, vi.fn(), 'deep')
    const result = expect(work).rejects.toThrow(/3 分钟/)
    await vi.advanceTimersByTimeAsync(180000)
    await result
    expect(vi.getTimerCount()).toBe(0)
  })

  it.each(['abort', 'error', 'timeout'])('视频加载时遇到 %s 会释放解码器和对象 URL', async (reason) => {
    vi.useFakeTimers()
    const ctl = new AbortController()
    const file = new File(['1234ftypisom'], 'demo.mp4')
    const video = Object.assign(new EventTarget(), { src: '', removeAttribute: vi.fn(), load: vi.fn() })
    vi.stubGlobal('window', globalThis)
    vi.stubGlobal('document', { createElement: () => video })
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:video')
    const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
    const task = readVideo(file, ctl.signal, vi.fn(), 'deep')
    const result =
      reason === 'abort'
        ? expect(task).rejects.toMatchObject({ name: 'AbortError' })
        : expect(task).rejects.toThrow(/解码失败/)
    await vi.advanceTimersByTimeAsync(1)
    expect(video.src).toBe('blob:video')
    if (reason === 'abort') ctl.abort()
    else if (reason === 'error') video.dispatchEvent(new Event('error'))
    else await vi.advanceTimersByTimeAsync(18000)
    await result
    expect(video.removeAttribute).toHaveBeenCalledWith('src')
    expect(video.load).toHaveBeenCalledOnce()
    expect(revoke).toHaveBeenCalledWith('blob:video')
    expect(vi.getTimerCount()).toBe(0)
  })
})

describe('视频容器与画面证据', () => {
  it('识别常用 ftyp 及 EBML，拒绝音频和静态图片', () => {
    const bytes = (s: string) => Uint8Array.from(s, (c) => c.charCodeAt(0))
    expect(videoFormat(bytes('1234ftypisom'))).toBe('MP4')
    expect(videoFormat(bytes('1234ftypqt  '))).toBe('MOV')
    expect(videoFormat(bytes('\x1a\x45\xdf\xa3abcdwebm'))).toBe('WebM')
    expect(videoFormat(bytes('1234ftypM4A '))).toBeNull()
    expect(videoFormat(bytes('1234ftypheic'))).toBeNull()
    expect(videoFormat(bytes('1234ftyp'))).toBeNull()
  })
  it('读取大文件前拒绝超过 200 MB 的视频', async () => {
    const big = { size: 200 * 1024 * 1024 + 1 } as File
    await expect(readVideo(big, new AbortController().signal)).rejects.toThrow(/200 MB/)
  })
  it('短片不会越界、重复抽帧或卡在片尾', () => {
    expect(sampleTimes(0.02)).toEqual([0])
    for (const duration of [0.05, 0.2, 0.6, 3, 6, 300]) {
      const points = sampleTimes(duration)
      expect(points.every((v, i) => v < duration && (!i || v > points[i - 1]))).toBe(true)
      expect(points.length).toBeLessThanOrEqual(5)
    }
    expect(sampleTimes(6).map((t) => clock(t, true))).toEqual([
      '00:00.00',
      '00:00.60',
      '00:03.00',
      '00:05.40',
      '00:05.94',
    ])
    expect(() => sampleTimes(Infinity)).toThrow()
  })
  it('OCR 失败与未检出分开处理', () => {
    const error = { ...frame, wm: { ...frame.wm!, error: true } }
    expect(frameSummary([frame, error]).wm.error).toBe(true)
    expect(frameSummary([frame]).wm.error).toBe(false)
  })
  it('首帧无字时仍记录后续明确声明', () => {
    const found = {
      ...frame,
      time: 3,
      wm: { ...frame.wm!, found: true, text: 'AI 生成', confidence: 90, frameTime: 3 },
    }
    const summary = frameSummary([frame, found, found])
    expect(summary.wm.frameTime).toBe(3)
    expect(summary.hits).toHaveLength(2)
  })
  it('逐帧比对只保留每份素材的最高分及时间点', () => {
    const other = { ...fp, sha256: 'test', variance: 0 }
    const query = {
      fp: other,
      video: {
        duration: 5,
        frames: [
          { ...frame, fp: other, time: 0 },
          { ...frame, time: 2, fp: { ...fp, sha256: 'test' } },
        ],
      },
    }
    const result = matchLibrary(query, [asset])
    expect(result.matches).toHaveLength(1)
    expect(result.matches[0]).toMatchObject({ score: 99, time: 2 })
    expect(matchLibrary(query, [{ ...asset, ...query }]).matches[0].score).toBe(100)
  })
  it('视频授权记录覆盖音频，不误用图片的字体字段', () => {
    expect(rightsLines({ answers: [1, 3, 2, 0], note: '' }, true)[1]).toContain('配乐、音效与人声：授权存疑')
  })
})
