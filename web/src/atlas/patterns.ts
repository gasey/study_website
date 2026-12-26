export const PATTERN_IDS = {
  dots: 'atlas-pattern-dots',
  hatch: 'atlas-pattern-hatch',
  wave: 'atlas-pattern-wave',
  cross: 'atlas-pattern-cross',
} as const

export function injectPatterns(svgEl: SVGSVGElement, accentColor: string): void {
  const existing = svgEl.querySelector('#finna-atlas-patterns')
  if (existing) {
    if (existing.getAttribute('data-accent') === accentColor) return
    existing.remove()
  }

  const NS = 'http://www.w3.org/2000/svg'
  const defs = document.createElementNS(NS, 'defs')
  defs.id = 'finna-atlas-patterns'
  defs.setAttribute('data-accent', accentColor)

  const makePattern = (id: string, size: number) => {
    const p = document.createElementNS(NS, 'pattern')
    p.setAttribute('id', id)
    p.setAttribute('width', String(size))
    p.setAttribute('height', String(size))
    p.setAttribute('patternUnits', 'userSpaceOnUse')
    return p
  }

  const dots = makePattern(PATTERN_IDS.dots, 8)
  const dot = document.createElementNS(NS, 'circle')
  dot.setAttribute('cx', '4')
  dot.setAttribute('cy', '4')
  dot.setAttribute('r', '1.1')
  dot.setAttribute('fill', accentColor)
  dot.setAttribute('opacity', '0.45')
  dots.appendChild(dot)

  const hatch = makePattern(PATTERN_IDS.hatch, 8)
  const hatchLine = document.createElementNS(NS, 'path')
  hatchLine.setAttribute('d', 'M-2,2 l4,-4 M0,8 l8,-8 M6,10 l4,-4')
  hatchLine.setAttribute('stroke', accentColor)
  hatchLine.setAttribute('stroke-width', '1')
  hatchLine.setAttribute('opacity', '0.45')
  hatch.appendChild(hatchLine)

  const wave = makePattern(PATTERN_IDS.wave, 16)
  const wavePath = document.createElementNS(NS, 'path')
  wavePath.setAttribute('d', 'M0,8 Q4,4 8,8 T16,8')
  wavePath.setAttribute('fill', 'none')
  wavePath.setAttribute('stroke', accentColor)
  wavePath.setAttribute('stroke-width', '1.1')
  wavePath.setAttribute('opacity', '0.4')
  wave.appendChild(wavePath)

  const cross = makePattern(PATTERN_IDS.cross, 10)
  const crossLines = document.createElementNS(NS, 'path')
  crossLines.setAttribute('d', 'M0,5 L10,5 M5,0 L5,10')
  crossLines.setAttribute('stroke', accentColor)
  crossLines.setAttribute('stroke-width', '0.6')
  crossLines.setAttribute('opacity', '0.4')
  cross.appendChild(crossLines)

  defs.append(dots, hatch, wave, cross)

  const filter = document.createElementNS(NS, 'filter')
  filter.id = 'finna-atlas-shadow'
  filter.setAttribute('x', '-20%')
  filter.setAttribute('y', '-20%')
  filter.setAttribute('width', '140%')
  filter.setAttribute('height', '140%')
  filter.innerHTML =
    '<feGaussianBlur in="SourceAlpha" stdDeviation="2" />' +
    '<feOffset dx="0" dy="1" result="offsetblur" />' +
    '<feComponentTransfer><feFuncA type="linear" slope="0.38" /></feComponentTransfer>' +
    '<feMerge><feMergeNode /><feMergeNode in="SourceGraphic" /></feMerge>'
  defs.appendChild(filter)

  svgEl.insertBefore(defs, svgEl.firstChild)
}
