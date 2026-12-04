import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { gunzipSync } from 'node:zlib'
import { forGood } from './exit-status.js'

const requireFromHere = createRequire(import.meta.url)

const ADDON = 'build/Release/node_datachannel.node'
const DOWNLOAD_TIMEOUT_MS = 180_000
const MAX_ARCHIVE_BYTES = 32 * 1024 * 1024
const MAX_UNPACKED_BYTES = 64 * 1024 * 1024

export const NODE_DATACHANNEL = {
  version: '0.32.3',
  releases: 'https://github.com/murat-dogan/node-datachannel/releases/download',
  platforms: {
    'darwin-arm64': {
      archive: '69fbffdacb9abda2a76809693443328b6aad71af25947e0733913340365f4da8',
      binary: '1d4f814bede82a5412b19e8973e44eb484d504acc52f17796e90add75dc9ac80'
    },
    'darwin-x64': {
      archive: '4f79b7ff0fe035db8d2006842537aca2a2def957569aae6ff578107b56adec38',
      binary: 'd38ddb63ab5ffa397be6830e050484ee9338055e732909db4c077ce08bb29495'
    },
    'linux-arm': {
      archive: '4212da9a978bf6fb37e6147230268cbdf4ac19297ffa9b93cc05acde129137fb',
      binary: '0f351d041ed18b9c67be82078878ac5d30e4a4858c798cf8f7eea429199fc91c'
    },
    'linux-arm64': {
      archive: '4bdbd80aeb11fb0a903318defe663a833a1f0af2615450fe10dab75c81723445',
      binary: '18ffa3e08a07578c9fea053cd32350a69506f2bfa615c077c6e5ad5843df27a3'
    },
    'linux-x64': {
      archive: '4092afc9cd594a3326eb1bd823da452b227b742ea8222689b2cea6f7344cf67a',
      binary: '1da298b65c65c2d47109708af662ee2a3b92cf1f34881da6455619e14729e7b4'
    },
    'linuxmusl-arm': {
      archive: 'c1d9eaf66a5c14c719947b755db91d7604ebaa6d09b8e75b7a177f239ea19950',
      binary: '9544f5219a3cefc845b7e36d18927b68d17910f4c0158bf764d57827cf166f2f'
    },
    'linuxmusl-arm64': {
      archive: '894f7ad9f7a78c2f8cf3ba8c1dc24774322cc3f1bad68891cadf5f1223dcfd63',
      binary: 'db2f11fd00bbdf9bc06b183bd97f3914b06b1163816afb2c73006d85878fbcb2'
    },
    'linuxmusl-x64': {
      archive: '543dbd84b2f15b531714b51f8ce29a4690a8d6af6ee69affd5cec5b85c54e871',
      binary: '2540f2bbd1602bc2505070b9e2764e3c8092d9c4969b4a42306badb90ade6eae'
    },
    'win32-arm64': {
      archive: '64fe160b953f6dfd44ae3e1f75da0d654e7d23c75c976a2e6a94102fbbc08bb0',
      binary: 'c8ce3ad67f7be2eb2a1a0c749b8bf26e39106f2f5062ecdcf628e1d1eb7ac39e'
    },
    'win32-x64': {
      archive: '3bfacc4125b296197fe9e22ebd9a52f05321c50aca9d80b92897507f898c12c3',
      binary: '9c994ed1262f12313694d34f18a4b8e291b21790360d603a78cd23a4f5539b25'
    },
    'win32-x86': {
      archive: 'cf97f107bc73864ec7907f25baf7a7691010ed3bdedde56d6720542deb806d27',
      binary: '01b1fe9ab0d6e313493edf17a390dd83d30b2fed166cdb4d9a528214d7df99ab'
    }
  }
}

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex')

function usesMusl() {
  return !process.report.getReport().header.glibcVersionRuntime
}

export function platformKey(platform = process.platform, arch = process.arch, musl = platform === 'linux' && usesMusl()) {
  const system = platform === 'linux' && musl ? 'linuxmusl' : platform
  return system + '-' + (arch === 'ia32' ? 'x86' : arch)
}

export function packageDirectory() {
  return path.resolve(path.dirname(requireFromHere.resolve('node-datachannel')), '../../..')
}

function tarEntry(tar, wanted) {
  const field = (header, from, to) => header.subarray(from, to).toString('utf8').split('\0')[0]
  for (let at = 0; at + 512 <= tar.length;) {
    const header = tar.subarray(at, at + 512)
    const size = parseInt(field(header, 124, 136).trim() || '0', 8)
    if (!Number.isSafeInteger(size) || size < 0) return null
    if (field(header, 0, 100) === wanted) return at + 512 + size <= tar.length ? tar.subarray(at + 512, at + 512 + size) : null
    at += 512 + Math.ceil(size / 512) * 512
  }
  return null
}

async function download(url, fetchImpl) {
  const response = await fetchImpl(url, { redirect: 'follow', signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS) })
  if (!response.ok) throw new Error('HTTP ' + response.status + ' from ' + url)
  const chunks = []
  let total = 0
  for await (const chunk of response.body) {
    total += chunk.length
    if (total > MAX_ARCHIVE_BYTES) throw new Error('the download is larger than ' + MAX_ARCHIVE_BYTES + ' bytes')
    chunks.push(chunk)
  }
  return Buffer.concat(chunks)
}

export async function ensureNodeDatachannelBinary({
  directory = packageDirectory(),
  platform = platformKey(),
  pins = NODE_DATACHANNEL,
  fetchImpl = fetch
} = {}) {
  const installed = JSON.parse(readFileSync(path.join(directory, 'package.json'), 'utf8')).version
  if (installed !== pins.version) throw new Error('node-datachannel ' + installed + ' is installed but only ' + pins.version + ' has pinned checksums')
  const pin = pins.platforms[platform]
  if (!pin) throw new Error('no pinned node-datachannel binary for ' + platform)
  const addon = path.join(directory, ADDON)
  if (existsSync(addon)) {
    if (sha256(readFileSync(addon)) !== pin.binary) throw new Error(addon + ' does not match the pinned checksum and was not loaded; delete it to fetch the pinned one')
    return
  }
  const url = pins.releases + '/v' + pins.version + '/node-datachannel-v' + pins.version + '-napi-v8-' + platform + '.tar.gz'
  const archive = await download(url, fetchImpl)
  if (sha256(archive) !== pin.archive) throw new Error('the archive from ' + url + ' does not match the pinned checksum')
  const binary = tarEntry(gunzipSync(archive, { maxOutputLength: MAX_UNPACKED_BYTES }), ADDON)
  if (!binary || sha256(binary) !== pin.binary) throw new Error('the binary in ' + url + ' does not match the pinned checksum')
  const partial = addon + '.part-' + process.pid
  mkdirSync(path.dirname(addon), { recursive: true })
  try {
    writeFileSync(partial, binary, { mode: 0o755 })
    renameSync(partial, addon)
  } finally {
    rmSync(partial, { force: true })
  }
}

export async function requireNodeDatachannelBinary(options = {}) {
  await ensureNodeDatachannelBinary({
    ...options,
    fetchImpl: () => {
      throw forGood('the WebRTC binary is not in the program folder, and the service cannot put it there; run as root: node <this sharesies.mjs> webrtc-binary')
    }
  })
}
