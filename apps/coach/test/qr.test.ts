import assert from 'node:assert/strict'
import test from 'node:test'
import { qrSvg } from '../src/client/qr.js'

test('qrSvg：输出白底深色 SVG（含 quiet zone），同输入确定性、不同 URL 输出不同', () => {
  const url = 'https://trend.example.com/activate?user_code=ABCD-EFGH'
  const svg = qrSvg(url)
  assert.match(svg, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="0 0 \d+ \d+">/)
  assert.match(svg, /<rect fill="#ffffff" width="\d+" height="\d+"\/>/)
  assert.match(svg, /<path fill="#111111" d="M/)
  assert.equal(qrSvg(url), svg)
  assert.notEqual(qrSvg('https://trend.example.com/activate?user_code=WXYZ-2345'), svg)
})
