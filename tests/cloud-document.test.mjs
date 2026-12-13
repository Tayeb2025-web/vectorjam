import assert from 'node:assert/strict'
import test, { after } from 'node:test'
import { createServer } from 'vite'
import * as Y from 'yjs'

const server = await createServer({
  server: { middlewareMode: true, hmr: false, ws: false, watch: null },
  optimizeDeps: { noDiscovery: true, include: [] },
  appType: 'custom',
})
after(() => server.close())
const { applyDocument, encodeDocument, fromBase64, readDocument } =
  await server.ssrLoadModule('/src/cloud/document.ts')
const { makeFile, makeNode } = await server.ssrLoadModule('/src/model.ts')

test('concurrent board edits merge by layer and property and preserve document IDs', () => {
  const source = makeFile('یادداشت‌ها')
  const first = makeNode('sticky', { x: 20, y: 80, w: 160, h: 160 }, { text: 'Before' })
  const added = makeNode('sticky', { x: 220, y: 80, w: 160, h: 160 }, { text: 'جدید' })
  source.pages[0].nodes = [first]
  const initial = fromBase64(encodeDocument(source))
  const alice = new Y.Doc()
  const bob = new Y.Doc()
  Y.applyUpdate(alice, initial)
  Y.applyUpdate(bob, initial)
  const moved = structuredClone(source)
  moved.pages[0].nodes[0].x = 42
  applyDocument(alice, source, moved)
  const edited = structuredClone(source)
  edited.pages[0].nodes[0].text = 'ویرایش'
  edited.pages[0].nodes.push(added)
  applyDocument(bob, source, edited)
  Y.applyUpdate(alice, Y.encodeStateAsUpdate(bob))
  Y.applyUpdate(bob, Y.encodeStateAsUpdate(alice))
  const synced = readDocument(alice, source.id, 0)
  assert.deepEqual(synced, readDocument(bob, source.id, 0))
  assert.equal(synced.pages[0].id, source.pages[0].id)
  assert.equal(synced.pages[0].nodes[0].id, first.id)
  assert.equal(synced.pages[0].nodes[0].x, 42)
  assert.equal(synced.pages[0].nodes[0].text, 'ویرایش')
  assert.equal(synced.pages[0].nodes[1].id, added.id)
  alice.destroy()
  bob.destroy()
})
