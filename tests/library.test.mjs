import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'vite'

const server = await createServer({
  server: { middlewareMode: true, hmr: false, ws: false, watch: null },
  optimizeDeps: { noDiscovery: true, include: [] },
  appType: 'custom',
})
after(() => server.close())
const { makeFile, makePage } = await server.ssrLoadModule('/src/model.ts')
const { fileEntry, newFolder, indexLibrary, metadata, mergeById, normalize, moveEntries } = await server.ssrLoadModule('/src/library.ts')
const { importProjects, sharedCopy } = await server.ssrLoadModule('/src/collections.ts')

function example() {
  const parent = newFolder('root')
  const child = newFolder('child', parent.id)
  const file = makeFile('file')
  const item = fileEntry(file, child.id)
  const entries = [parent, child, item]
  return { parent, child, file, item, entries, library: indexLibrary(entries, [file]) }
}

test('legacy documents are usable without metadata or page changes', () => {
  const file = makeFile('قدیمی')
  file.pages.push(makePage('یادداشت'))
  const [item] = indexLibrary([], [file]).live
  assert.equal(item.parent, undefined)
  assert.equal(item.file, file)
  assert.equal(item.file.pages.length, 2)
  assert.equal('file' in metadata(item), false)
  assert.equal(normalize('ياد داشت'), normalize('یادداشت'))
})

test('reparenting cannot create cycles or detach a selected descendant', () => {
  const { parent, child, file, item, entries, library } = example()
  assert.throws(() => moveEntries([parent], child, library))
  assert.throws(() => moveEntries([parent], parent, library))
  const changes = moveEntries([child, library.live.find(row => row.id === item.id)], undefined, library)
  const moved = indexLibrary(mergeById(entries, changes), [file])
  assert.equal(moved.byId.get(child.id).parent, undefined)
  assert.equal(moved.live.find(row => row.id === item.id).parent, child.id)
})

test('restoring a folder keeps earlier individual deletions in Trash', () => {
  const { parent, child, item, file } = example()
  const entries = [{ ...parent, trashed: 9 }, child, { ...item, trashed: 5 }]
  const hidden = indexLibrary(entries, [file])
  assert.equal(hidden.live.length, 0)
  assert.deepEqual(hidden.trash.map(row => row.id), [parent.id])
  assert.equal(hidden.subTree(parent, true).length, 3)
  const restored = indexLibrary(mergeById(entries, [parent]), [file])
  assert.deepEqual(restored.trash.map(row => row.id), [item.id])
  assert.equal(restored.locations.length, 2)
})

test('shared folder round trip preserves structure and assigns independent IDs', async () => {
  const { parent, file, library } = example()
  const bundle = await sharedCopy(library, parent).text()
  const { entries, documents } = importProjects(bundle)
  assert.equal(entries.length, 3)
  assert.equal(documents.length, 1)
  assert.notEqual(documents[0].id, file.id)
  const imported = indexLibrary(entries, documents)
  const root = imported.locations.find(row => row.received)
  assert.notEqual(root.id, parent.id)
  assert.deepEqual(imported.subTree(root).map(row => row.name), ['root', 'child', 'file'])
  const direct = importProjects(await sharedCopy(library, library.live.find(row => row.type === 'file')).text())
  assert.equal(direct.entries[0].received, true)
  assert.notEqual(direct.documents[0].id, file.id)
})

test('untrusted archives cannot reference an external folder or create a cycle', () => {
  const invalid = parent => JSON.stringify({ format: 'vectorjam-collection', version: 1,
    folders: [{ name: 'one', id: 'a', parent }, { name: 'two', id: 'b', parent: 'a' }], files: [] })
  assert.throws(() => importProjects(invalid('missing')))
  assert.throws(() => importProjects(invalid('b')))
})

test('a project with over 200 pages can be reimported intact', () => {
  const file = makeFile()
  file.pages = Array.from({ length: 201 }, (_, i) => makePage('Page ' + (i + 1)))
  const imported = importProjects(JSON.stringify(file))
  assert.equal(imported.documents[0].pages.at(-1).name, 'Page 201')
})
