import { makeNode, type Box } from './model'

export type Shape = { name: string; path: string; flow?: boolean; wide?: boolean }
export type Stamp = { name: string; path: string; color: string }

const star = 'M50 1L65 32 99 36 74 60 81 96 50 79 19 96 26 60 1 36 35 32Z'

export const shapes: Shape[] = [
  { name: 'Diamond', path: 'M50 0L100 50 50 100 0 50Z' },
  { name: 'Triangle', path: 'M50 0L100 100H0Z' },
  { name: 'Inverted triangle', path: 'M0 0H100L50 100Z' },
  { name: 'Pill', path: 'M32 0H68A32 50 0 0 1 68 100H32A32 50 0 0 1 32 0Z', wide: true },
  { name: 'Pentagon', path: 'M50 0L100 38 81 100H19L0 38Z' },
  { name: 'Octagon', path: 'M29 0H71L100 29V71L71 100H29L0 71V29Z' },
  { name: 'Plus', path: 'M34 0H66V34H100V66H66V100H34V66H0V34H34Z' },
  { name: 'Left arrow', path: 'M0 50L40 0V24H100V76H40V100Z', wide: true },
  { name: 'Right arrow', path: 'M100 50L60 0V24H0V76H60V100Z', wide: true },
  { name: 'Chevron', path: 'M0 0H70L100 50 70 100H0L30 50Z' },
  { name: 'Star', path: star },
  { name: 'Speech bubble', path: 'M6 0H94Q100 0 100 6V72Q100 78 94 78H42L19 100V78H6Q0 78 0 72V6Q0 0 6 0Z', wide: true },
  { name: 'Data', path: 'M21 0H100L79 100H0Z', flow: true, wide: true },
  { name: 'Database', path: 'M0 15C0 -5 100 -5 100 15V85C100 105 0 105 0 85ZM0 15C0 35 100 35 100 15', flow: true },
  { name: 'Document', path: 'M0 0H100V87C65 53 35 121 0 93Z', flow: true, wide: true },
  { name: 'Preparation', path: 'M25 0H75L100 50 75 100H25L0 50Z', flow: true, wide: true },
  { name: 'Predefined process', path: 'M0 0H100V100H0ZM12 0V100M88 0V100', flow: true, wide: true },
  { name: 'Manual input', path: 'M0 26L100 0V100H0Z', flow: true, wide: true },
  { name: 'Delay', path: 'M0 0H54A46 50 0 0 1 54 100H0Z', flow: true, wide: true },
  { name: 'Off-page reference', path: 'M0 0H100V72L50 100 0 72Z', flow: true },
]

export const stamps: Stamp[] = [
  { name: 'Heart', color: '#FF716D', path: 'M50 94L12 55C-16 24 23 -8 50 19C77 -8 116 24 88 55Z' },
  { name: 'Thumbs up', color: '#FFAD32', path: 'M4 44H22V93H4ZM28 43Q50 30 49 10C49 -5 72 1 68 23L65 39H88Q100 39 96 55L86 88Q84 95 76 95H28Z' },
  { name: 'Star', color: '#FFCD33', path: star },
  { name: 'Check', color: '#31BB83', path: 'M3 51L20 34 39 54 80 8 98 24 40 92Z' },
  { name: 'Plus one', color: '#638CEF', path: 'M0 42H15V27H31V42H46V58H31V73H15V58H0ZM52 23L76 8H94V92H74V32L58 40Z' },
  { name: 'Question', color: '#976AF4', path: 'M16 31C14 -9 86 -9 84 29C84 51 59 49 59 67H39C39 43 63 42 63 30C63 17 36 17 36 31ZM37 86a12 12 0 1 0 24 0a12 12 0 1 0 -24 0' },
  { name: 'Lightning', color: '#F98639', path: 'M48 2H87L59 39H91L22 99 39 57H10Z' },
  { name: 'Cross', color: '#E55276', path: 'M6 25L25 6 50 31 75 6 94 25 69 50 94 75 75 94 50 69 25 94 6 75 31 50Z' },
]

// Store native paths so drawings, copies and SVG exports need no icon font or symbol lookup.
export function symbolNode(symbol: Shape | Stamp, box: Box) {
  const stamp = 'color' in symbol
  return makeNode('vector', box, {
    name: symbol.name + (stamp ? ' stamp' : ''), path: symbol.path, pathSize: { w: 100, h: 100 },
    fill: stamp ? symbol.color : '#FFFFFF', stroke: stamp ? '#FFFFFF' : '#34363B',
    strokeWidth: stamp ? 7 : 1.5, closed: true,
  })
}
