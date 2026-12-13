import { makeFile, makeInstance, makeNode, makePage, sceneIndex, type SceneNode } from './model'
import { syncConnectors } from './connectors'
import { stamps, symbolNode } from './symbols'

const ink = '#20251E'
const paper = '#F0EEE4'
const lime = '#D9FA83'

export function createJam() {
  const file = makeFile('دفتر سفر')
  file.kind = 'jam'
  const board = file.pages[0]
  board.name = 'بامیان'
  const nodes = board.nodes
  const title = (text: string, x: number, y: number, w: number, size: number) =>
    label(text, text, x, y, w, size, { textAlign: 'center', fontWeight: 700, textDirection: 'rtl', fill: '#727E94', lineHeight: 1.35 })
  nodes.push(title('یک آخر هفته در بامیان', 236, 0, 476, 38))
  nodes.push(makeNode('vector', { x: 360, y: 60, w: 224, h: 10 }, {
    name: 'Underline', path: 'M1 8Q76 -2 219 3 Q164 3 86 9', pathSize: { w: 220, h: 10 },
    fill: 'none', stroke: '#FF986B', strokeWidth: 3,
  }))
  const stops = [
    { x: 680, y: 138, name: 'پیش از سفر', fill: '#FFE398', text: 'زمان حرکت را با همه هماهنگ کنیم و برای دو شب اتاق بگیریم.' },
    { x: 340, y: 192, name: 'روز اول', fill: '#C0E4FD', text: 'صبح تا شهر غلغله برویم. برای غروب کدام جای شهر دید بهتری دارد؟' },
    { x: 0, y: 138, name: 'روز دوم', fill: '#BDEBD0', text: 'کنار بند امیر صبحانه بخوریم و پیش از برگشت چند عکس گروهی بگیریم.' },
  ]
  const notes = stops.map(({ name, text, x, y, fill }) => {
    const note = makeNode('sticky', { x, y, w: 268, h: 176 }, { name, text, fill, fontSize: 19, lineHeight: 1.6, noteMinHeight: 176 })
    nodes.push(title(name, x, y - 41, 268, 20), note)
    return note
  })
  for (let i = 1; i < notes.length; i++) {
    const start = { target: notes[i - 1].id, x: 0, y: 0 }
    const end = { target: notes[i].id, x: 0, y: 0 }
    nodes.push(makeNode('connector', { x: 0, y: 0, w: 1, h: 1 }, {
      name: 'Route ' + i, fill: 'none', stroke: '#727C92', strokeWidth: 2, connector: { route: 'curve', start, end },
    }))
  }
  nodes.push(symbolNode(stamps[0], { x: 889, y: 285, w: 42, h: 42 }),
    symbolNode(stamps[5], { x: 365, y: 338, w: 42, h: 42 }),
    symbolNode(stamps[2], { x: 214, y: 285, w: 42, h: 42 }))
  syncConnectors(sceneIndex(nodes))
  return file
}

function rect(name: string, x: number, y: number, w: number, h: number, fill: string, radius = 0) {
  return makeNode('rect', { x, y, w, h }, { name, fill, radius })
}

function label(name: string, text: string, x: number, y: number, w: number, size: number, props: Partial<SceneNode> = {}) {
  return makeNode('text', { x, y, w, h: size * 1.3 }, {
    name, text, fill: ink, font: 'Inter', fontSize: size, fontWeight: 500, lineHeight: 1.2, ...props,
  })
}

function group(name: string, x: number, y: number, w: number, h: number, children: SceneNode[]) {
  return makeNode('group', { x, y, w, h }, { name, children, fill: 'none' })
}

function contours(w: number, h: number, color: string, offset = 0) {
  const paths: string[] = []
  for (let ring = 0; ring < 28; ring++) {
    const radius = 8 + ring * 6.2
    const points: string[] = []
    for (let step = 0; step < 145; step++) {
      const t = step * 2 * Math.PI / 144
      const wave = radius * (1 + .19 * Math.sin(3 * t + ring * .086) + .10 * Math.cos(5 * t + .7) + .10 * Math.sin(2 * t - .9))
      const x = (w * .59 + offset + Math.cos(t) * wave * 1.12 + Math.sin(t * 2) * ring * .65).toFixed(1)
      const y = (h * .48 + Math.sin(t) * wave * .86 + Math.cos(t) * ring * .46).toFixed(1)
      points.push(`${x} ${y}`)
    }
    paths.push(`M ${points.join(' L ')} Z`)
  }
  return makeNode('vector', { x: 0, y: 0, w, h }, {
    name: 'Elevation contours', path: paths.join(' '), pathSize: { w, h }, fill: 'none', stroke: color, strokeWidth: .85,
  })
}

export function createSample() {
  const file = makeFile('Fieldwork')
  file.kind = 'design'
  const design = file.pages[0]
  const assets = makePage('Components')
  const action = makeNode('component', { x: 0, y: 0, w: 155, h: 39 }, {
    name: 'Button / Primary', fill: lime, radius: 3, children: [
      label('Label', 'Open field log   ↗', 12, 11, 132, 12, { fontWeight: 700 }),
    ],
  })
  assets.nodes.push(action)
  const log = makeNode('frame', { x: 806, y: 0, w: 282, h: 510 }, {
    name: '02 · Field log', fill: ink, clip: true, children: [],
  })
  const overview = makeNode('frame', { x: 0, y: 0, w: 760, h: 510 }, {
    name: '01 · Overview', fill: paper, clip: true, children: [],
  })
  const map = makeNode('frame', { x: 376, y: 75, w: 354, h: 348 }, {
    name: 'Terrain plot', fill: '#292F26', clip: true, radius: 3, children: [
      contours(354, 348, '#A1BD67'),
      rect('Map header', 16, 16, 115, 22, '#292F26', 2),
      label('Map coordinates', '46° 51′ N / 9° 31′ E', 22, 21, 106, 8, { fill: '#D9E6CF', font: 'Monospace', tracking: .1 }),
      rect('Summit marker', 201, 155, 7, 7, lime, 4),
      rect('Map footer', 16, 307, 116, 25, '#292F26', 2),
      label('Scale label', 'CONTOUR / 02', 23, 314, 104, 9, { fill: '#D9E6CF', font: 'Monospace', tracking: 1.1 }),
    ],
  })
  overview.children = [
    group('Masthead', 29, 23, 702, 36, [
      rect('Brand dot', 0, 6, 9, 9, '#617044', 5),
      label('Wordmark', 'FIELDWORK', 16, 1, 160, 15, { font: 'Space Grotesk', fontWeight: 700, tracking: 1.7 }),
      label('Issue', 'A JOURNAL FOR THE OUTSIDE', 454, 5, 248, 10, { font: 'Monospace', tracking: .9, textAlign: 'end', fill: '#5C6252' }),
      rect('Rule', 0, 34, 702, 1, '#CBCEC0'),
    ]),
    group('Editorial', 29, 90, 335, 322, [
      label('Edition', 'VOL. 01   /   THE ALPINE EDITION', 0, 1, 326, 10, { font: 'Monospace', tracking: 1.1, fill: '#526047' }),
      label('Headline', 'The world\nis outside.', -3, 41, 347, 65, {
        h: 153, font: 'Space Grotesk', fontWeight: 700, lineHeight: .98, tracking: -4.5,
      }),
      label('Intro', 'Notes on moving slowly through wild places, with a map, a pencil, and an open afternoon.', 0, 200, 286, 15, {
        h: 70, lineHeight: 1.5, fill: '#4D5649',
      }),
      { ...makeInstance(action, { x: 0, y: 276 }), name: 'Open field log', link: log.id },
    ]),
    map,
    group('Colophon', 29, 452, 702, 36, [
      rect('Footer rule', 0, 0, 702, 1, '#CBCEC0'),
      label('Region', '46.85° N  /  EASTERN ALPS', 0, 14, 310, 9, { font: 'Monospace', tracking: 1, fill: '#526047' }),
      label('Archive number', 'FIELD INDEX    001 — 026', 422, 14, 280, 9, {
        font: 'Monospace', tracking: 1, textAlign: 'end', fill: '#526047',
      }),
    ]),
  ]
  log.children = [
    rect('Brand dot', 22, 25, 7, 7, lime, 4),
    label('Wordmark', 'FIELDWORK', 36, 21, 160, 12, { fill: paper, font: 'Space Grotesk', fontWeight: 700, tracking: 1.3 }),
    rect('Header rule', 22, 49, 238, 1, '#57614C'),
    label('Entry number', 'ENTRY NO.  01 / 26', 22, 66, 238, 9, { fill: lime, font: 'Monospace', tracking: 1.2 }),
    label('Headline', 'Field log.', 19, 90, 246, 48, { font: 'Space Grotesk', fill: paper, fontWeight: 700, tracking: -2.7 }),
    label('Description', 'Route 01 · The high trail', 22, 149, 238, 12, { fill: '#BCC6B4' }),
    makeNode('frame', { x: 22, y: 189, w: 238, h: 214 }, {
      name: 'Trail map', fill: '#D9FA83', clip: true, radius: 3, children: [contours(238, 214, '#5D7831', -18)],
    }),
    makeNode('rect', { x: 22, y: 426, w: 238, h: 39 }, {
      name: 'Back to overview', radius: 3, fill: '#333C2E', stroke: '#67775A', link: overview.id,
    }),
    label('Back label', '←  Back to overview', 33, 437, 215, 12, { fill: paper }),
    label('Archive mark', 'FIELD INDEX    /    001', 22, 482, 238, 8, { fill: '#ABBAA2', font: 'Monospace', tracking: 1.1 }),
  ]
  log.children[log.children.length - 2].link = overview.id
  design.nodes.push(overview, log)
  design.start = overview.id
  file.pages.push(assets)
  return { file, selectedId: map.id }
}
