import { readFile } from 'node:fs/promises'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { hevcConfig } from './hevcNalu'
import { readVideo, VideoDecodeError } from './video'

function config(size = 4) {
  const bytes = new Uint8Array(23)
  bytes[0] = 1
  bytes[21] = size - 1
  bytes[22] = 2
  return new Uint8Array([...bytes, 32, 0, 1, 0, 2, 64, 1, 33, 0, 1, 0, 3, 66, 1, 4])
}

describe('HEVC 码流转换', () => {
  it.each([1, 2, 4])('读取 hvcC 和 %i 字节长度前缀，按原序保留多个 NAL', (size) => {
    const adapter = hevcConfig(config(size))
    expect([...adapter.headers]).toEqual([0,0,0,1,64,1,0,0,0,1,66,1,4])
    const zeros = new Array(size - 1).fill(0)
    const bytes = new Uint8Array([...zeros, 3, 10, 11, 12, ...zeros, 2, 13, 14])
    const original = bytes.slice()
    expect([...adapter.packet(bytes)]).toEqual([0,0,0,1,10,11,12,0,0,0,1,13,14])
    expect(bytes).toEqual(original)
  })

  it('拒绝损坏 hvcC、零长度、越界长度和异常数量', () => {
    expect(() => hevcConfig(new Uint8Array(22))).toThrow()
    expect(() => hevcConfig(config().slice(0,-1))).toThrow()
    const { packet } = hevcConfig(config(1))
    expect(() => packet(new Uint8Array())).toThrow()
    expect(() => packet(new Uint8Array([0]))).toThrow()
    expect(() => packet(new Uint8Array([3,1,2]))).toThrow()
    expect(() => packet(new Uint8Array(4097 * 3).fill(2))).toThrow()
    const big = hevcConfig(config(4))
    expect(() => big.packet(new Uint8Array([255,255,255,255]))).toThrow()
  })
})

describe('仅在原生失败且存在 HEVC 轨时启动软解', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it('原生报告 0×0，实际 H.264 轨：抛出专用错误，不加载解码 Worker', async () => {
    const file = new File([await readFile(new URL('../../public/samples/journey.mp4', import.meta.url))], 'example.mp4')
    const worker = vi.fn()
    const player = Object.assign(new EventTarget(), { videoWidth:0, videoHeight:0, removeAttribute:vi.fn(), load:vi.fn() })
    Object.defineProperty(player,'src',{set:()=>queueMicrotask(()=>player.dispatchEvent(new Event('loadeddata')))})
    vi.stubGlobal('Worker',worker)
    vi.stubGlobal('window',globalThis)
    vi.stubGlobal('document',{createElement:()=>player})
    await expect(readVideo(file,new AbortController().signal)).rejects.toBeInstanceOf(VideoDecodeError)
    expect(worker).not.toHaveBeenCalled()
    expect(player.load).toHaveBeenCalledOnce()
  })

  it('无容器签名不误报为解码失败', async () => {
    const file = new File(['not a video'], 'example.mp4')
    await expect(readVideo(file,new AbortController().signal)).rejects.not.toBeInstanceOf(VideoDecodeError)
  })
})

