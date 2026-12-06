# Third-party components

## HLS.js 1.7.4

- Project: https://github.com/video-dev/hls.js
- Vendored bundle: `vendor/hls.min.js`
- License: Apache License 2.0
- Upstream notice: [vendor/hls-LICENSE.txt](vendor/hls-LICENSE.txt)
- Full license: [vendor/Apache-2.0.txt](vendor/Apache-2.0.txt)

The npm release package integrity was checked when the bundle was obtained. HLS.js runs in the browser and does not grant cloud-drive account access.

## FFmpeg / ffprobe (optional external tools)

Not distributed in this source repository. Obtain binaries from a distribution linked by https://ffmpeg.org/download.html and review its license and source availability. FFmpeg's applicable license depends on build configuration; see https://ffmpeg.org/legal.html. The Windows build used during development was Gyan essentials 9.1 and its published SHA-256 was checked. No FFmpeg binary or user media is included here.

## cloudflared (optional external tool)

Not distributed in this source repository. Official project and license: https://github.com/cloudflare/cloudflared. Install from Cloudflare's documented distribution and follow its terms when using tunnel services.

## Interface references

Quark endpoint fields were checked against https://github.com/OpenListTeam/OpenList/tree/main/drivers/quark_uc. No OpenList implementation files or account data are bundled. Access remains subject to provider permissions and service behavior.
