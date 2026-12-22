'use strict'

// Canvas 2D molecular viewer tuned for large systems:
// - bonds from a spatial grid (linear in the number of atoms),
// - atoms drawn from cached sphere sprites, bonds batched per colour,
// - coalesced redraws (requestAnimationFrame) and a light mode while rotating.
;(function (root) {
  const CPK = {
    H: '#e8e8e8', C: '#404040', N: '#3050f8', O: '#ff0d0d', S: '#ffff30', P: '#ff8000', F: '#90e050',
    Cl: '#1ff01f', Br: '#a62929', I: '#940094', Fe: '#e06633', Cu: '#c88033', Zn: '#7d80b0', Se: '#ffa100',
    Mg: '#228b22', Ca: '#3dff00', Na: '#ab5cf2', K: '#8f40d4', B: '#ffb5b5', Si: '#f0c8a0', Li: '#cc80ff',
    Al: '#bfa6a6', Ti: '#bfc2c7', Co: '#f090a0', Ni: '#50d050', Mn: '#9c7ac7', Cr: '#8a99c7', Ar: '#80d1e3',
    He: '#d9ffff', Ne: '#b3e3f5', Au: '#ffd123', Ag: '#c0c0c0', Pt: '#d0d0e0', Pd: '#006985', Ru: '#248f8f',
    Ir: '#175487', Cs: '#57178f', Rb: '#702eb0', Sr: '#00ff00', Ba: '#00c900', X: '#ff69b4'
  }
  const DEFAULT_COLOR = '#ff69b4'
  const COV = {
    H: 0.31, B: 0.84, C: 0.76, N: 0.71, O: 0.66, F: 0.57, Si: 1.11, P: 1.07, S: 1.05, Cl: 1.02, Br: 1.20,
    I: 1.39, Fe: 1.32, Cu: 1.32, Zn: 1.22, Na: 1.66, K: 2.03, Mg: 1.41, Ca: 1.76, Li: 1.28, Se: 1.20, Al: 1.21,
    Ti: 1.60, Co: 1.26, Ni: 1.24, Mn: 1.39, Au: 1.36, Ag: 1.45, Pt: 1.36
  }
  const VDW = { H: 1.2, C: 1.7, N: 1.55, O: 1.52, F: 1.47, P: 1.8, S: 1.8, Cl: 1.75, Br: 1.85, I: 1.98, Na: 2.27, K: 2.75, Mg: 1.73, Ca: 2.31, Si: 2.1, Se: 1.9, B: 1.92, Li: 1.82 }
  const atomColor = element => CPK[element] ?? DEFAULT_COLOR
  const covalentRadius = element => COV[element] ?? 1.0
  const vdwRadius = element => VDW[element] ?? 1.8

  // Radii in Å (scaled by zoom = pixels per Å); bond widths in Å (null = hairline).
  const STYLES = {
    'ball-stick': { label: 'Balls & sticks', atom: el => 0.28 * covalentRadius(el) + 0.12, minAtom: 2.5, bond: 0.09, bonds: true },
    sticks: { label: 'Sticks (licorice)', atom: () => 0.14, minAtom: 1.2, bond: 0.28, bonds: true },
    spacefill: { label: 'Space-filling (vdW)', atom: el => vdwRadius(el), minAtom: 2, bond: 0, bonds: false },
    lines: { label: 'Lines (wireframe)', atom: () => 0, minAtom: 0, bond: null, bonds: true },
    points: { label: 'Points', atom: () => 0, minAtom: 1.6, bond: 0, bonds: false, flat: true }
  }
  const LABEL_LIMIT = 300
  const FAST_LIMIT = 2500

  function themeColor (name, fallback) { return root.MonetTheme ? root.MonetTheme.color(name, fallback) : fallback }
  function rgb (hex) { const n = parseInt(hex.slice(1), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255] }
  function shade (hex, f) {
    const clamp = v => Math.max(0, Math.min(255, Math.round(v)))
    return `rgb(${rgb(hex).map(v => clamp(f >= 0 ? v + (255 - v) * f : v * (1 + f))).join(',')})`
  }

  // Bonds from a uniform grid: only neighbouring cells are compared.
  function findBonds (atoms, scale = 1.3) {
    const n = atoms.length
    if (n < 2) return new Uint32Array(0)
    let maxRadius = 0
    const radii = new Float32Array(n)
    // Unknown atoms (X, from coordinate-only files) get no bonds: their distances say nothing about chemistry.
    for (let i = 0; i < n; i++) { radii[i] = atoms[i].element === 'X' ? 0 : covalentRadius(atoms[i].element); maxRadius = Math.max(maxRadius, radii[i]) }
    if (maxRadius === 0) return new Uint32Array(0)
    const size = 2 * maxRadius * scale
    let minX = Infinity, minY = Infinity, minZ = Infinity
    for (const a of atoms) { minX = Math.min(minX, a.x); minY = Math.min(minY, a.y); minZ = Math.min(minZ, a.z) }
    const cells = new Map()
    const keyOf = (i, j, k) => (i * 73856093) ^ (j * 19349663) ^ (k * 83492791)
    const coords = new Int32Array(3 * n)
    for (let a = 0; a < n; a++) {
      const i = Math.floor((atoms[a].x - minX) / size), j = Math.floor((atoms[a].y - minY) / size), k = Math.floor((atoms[a].z - minZ) / size)
      coords[3 * a] = i; coords[3 * a + 1] = j; coords[3 * a + 2] = k
      const key = keyOf(i, j, k)
      const list = cells.get(key)
      if (list) list.push(a); else cells.set(key, [a])
    }
    const bonds = []
    for (let a = 0; a < n; a++) {
      const A = atoms[a]
      for (let di = -1; di <= 1; di++) for (let dj = -1; dj <= 1; dj++) for (let dk = -1; dk <= 1; dk++) {
        const list = cells.get(keyOf(coords[3 * a] + di, coords[3 * a + 1] + dj, coords[3 * a + 2] + dk))
        if (!list) continue
        for (const b of list) {
          if (b <= a || radii[a] === 0 || radii[b] === 0) continue
          const B = atoms[b]
          const limit = (radii[a] + radii[b]) * scale
          const dx = A.x - B.x, dy = A.y - B.y, dz = A.z - B.z
          const d2 = dx * dx + dy * dy + dz * dz
          if (d2 < limit * limit && d2 > 0.01) bonds.push(a, b)
        }
      }
    }
    return Uint32Array.from(bonds)
  }

  // Monatomic ions that sit in water; bonded to a solute atom they are part of the solute.
  const ION_ELEMENTS = new Set(['Li', 'Na', 'K', 'Rb', 'Cs', 'Mg', 'Ca', 'Cl', 'Br', 'I'])
  const KIND_SOLUTE = 0, KIND_WATER = 1, KIND_ION = 2

  // Solvent of a bonded structure, by topology rather than residue names (any code, any force field):
  // a water is an O with exactly two H, each H bonded to nothing else; ions are the monatomic ions
  // whose only neighbours are water or other ions. Ion-water contacts that the covalent cut-offs call
  // bonds (Na-O 2.4 Å) are ignored when deciding what a water is.
  function classifySolvent (atoms, bonds) {
    const n = atoms.length
    const kind = new Uint8Array(n)
    const ion = new Uint8Array(n)
    for (let i = 0; i < n; i++) ion[i] = ION_ELEMENTS.has(atoms[i].element) ? 1 : 0
    const adjacent = Array.from({ length: n }, () => [])
    for (let k = 0; k < bonds.length; k += 2) { adjacent[bonds[k]].push(bonds[k + 1]); adjacent[bonds[k + 1]].push(bonds[k]) }
    const covalent = i => adjacent[i].filter(j => !ion[j])
    for (let i = 0; i < n; i++) {
      if (atoms[i].element !== 'O' || ion[i] || kind[i]) continue
      const around = covalent(i)
      if (around.length !== 2 || around.some(h => atoms[h].element !== 'H' || kind[h])) continue
      if (around.some(h => { const other = covalent(h); return other.length !== 1 || other[0] !== i })) continue
      kind[i] = kind[around[0]] = kind[around[1]] = KIND_WATER
    }
    for (let i = 0; i < n; i++) {
      if (ion[i] && adjacent[i].every(j => kind[j] === KIND_WATER || ion[j])) kind[i] = KIND_ION
    }
    return kind
  }

  class MolecularViewer {
    constructor (canvas) {
      this.canvas = canvas
      this.ctx = canvas.getContext('2d')
      this.atoms = []
      this.bonds = new Uint32Array(0)
      this.solvent = null // per atom: 0 solute, 1 water, 2 ion (loadAtoms)
      this.solventMode = 'show' // 'show' | 'water' (hide water) | 'solvent' (hide water and ions)
      this.hidden = null // 1 = not drawn; null when everything is shown
      this.visibleCount = 0
      this.selected = new Set() // MONET atom IDs, in selection order
      this.rotX = 0.25
      this.rotY = -0.40
      this.zoom = 30
      this.center = [0, 0, 0]
      this.style = 'ball-stick'
      this.showAllLabels = false
      this.showSelectionOrder = false
      this.cell = null
      this.pbc = null            // periodic axes [a, b, c] of the cell; null = all
      this.showCell = true // draw the cell box when a cell is set
      this.showAxes = true // orientation axes in the bottom-right corner
      // Colour map of an analysis: { atomColors: Map(MONET ID → colour), segments: [{ ids, color }], legend }
      this.overlay = null
      this.onSelectionChange = null
      // Right click (or Ctrl-click) without dragging: onContextClick(event, MONET ID or null).
      this.onContextClick = null
      this.onLoad = null // called after loadAtoms()
      this.onClassified = null // called after loadAtoms() once water and ions are known (before onLoad)
      this.dragging = false
      this.panning = false
      this.moving = false
      this.lastMouse = null
      this._wasDrag = false
      this._frame = null
      this._sprites = new Map()
      this._spritesOK = true
      this.proj = { x: new Float32Array(0), y: new Float32Array(0), z: new Float32Array(0) }

      canvas.addEventListener('mousedown', e => this._onMouseDown(e))
      canvas.addEventListener('mousemove', e => this._onMouseMove(e))
      canvas.addEventListener('mouseup', e => this._onMouseUp(e))
      // The browser menu is replaced by onContextClick, sent on release so that a right-drag pans instead.
      canvas.addEventListener('contextmenu', e => e.preventDefault())
      canvas.addEventListener('mouseleave', () => this._endDrag())
      canvas.addEventListener('wheel', e => this._onWheel(e), { passive: false })
      canvas.addEventListener('click', e => this._onClick(e))
      root.addEventListener?.('mouseup', () => this._endDrag())
    }

    get atomCount () { return this.atoms.length }

    setStyle (style) {
      if (!STYLES[style]) return
      this.style = style
      this.render()
    }

    loadAtoms (atoms) {
      this.atoms = atoms
      this.bonds = new Uint32Array(0)
      this.solvent = null
      this.solventMode = 'show'
      this.hidden = null
      this.visibleCount = atoms.length
      this._index = new Map(atoms.map((atom, i) => [atom.index, i]))
      if (!atoms.length) { this.render(); this.onLoad?.(); return }
      let cx = 0, cy = 0, cz = 0
      for (const a of atoms) { cx += a.x; cy += a.y; cz += a.z }
      cx /= atoms.length; cy /= atoms.length; cz /= atoms.length
      this.center = [cx, cy, cz]
      let maxD = 0
      for (const a of atoms) maxD = Math.max(maxD, Math.hypot(a.x - cx, a.y - cy, a.z - cz))
      // A hidden canvas has no size yet; fitView() is called again once it is shown.
      this.zoom = (Math.min(this.canvas.width, this.canvas.height) || 600) * 0.38 / (maxD || 5)
      this.bonds = findBonds(atoms)
      this._topology = this.bonds
      this.solvent = classifySolvent(atoms, this.bonds)
      this.onClassified?.()
      this.render()
      this.onLoad?.()
    }

    // Number of water molecules, ions and solute atoms found by loadAtoms.
    solventCounts () {
      const counts = { water: 0, ions: 0, solute: 0, atoms: this.atoms.length }
      if (!this.solvent) { counts.solute = counts.atoms; return counts }
      for (const kind of this.solvent) { if (kind === KIND_WATER) counts.water++; else if (kind === KIND_ION) counts.ions++; else counts.solute++ }
      counts.water = Math.round(counts.water / 3)
      return counts
    }

    // Large solvated systems are an opaque block of water: hide the solvent unless the user chose otherwise.
    suggestSolventMode () {
      const { water, ions, solute, atoms } = this.solventCounts()
      return atoms >= 3000 && solute > 0 && 3 * water + ions >= atoms / 2 ? 'solvent' : 'show'
    }

    setSolventMode (mode, { fit = true } = {}) {
      this.solventMode = ['water', 'solvent'].includes(mode) && this.solvent ? mode : 'show'
      const hide = this.solventMode === 'water' ? kind => kind === KIND_WATER : kind => kind !== KIND_SOLUTE
      this.hidden = null
      this.visibleCount = this.atoms.length
      if (this.solventMode !== 'show') {
        this.hidden = new Uint8Array(this.atoms.length)
        let shown = 0
        for (let i = 0; i < this.atoms.length; i++) { if (hide(this.solvent[i])) this.hidden[i] = 1; else shown++ }
        this.visibleCount = shown
      }
      if (fit && this.canvas.width && this.canvas.height) this.fitView(); else this.requestRender()
    }

    // Move atoms to new coordinates (flat [x0, y0, z0, x1, …] in atom order) keeping the view.
    // rebond: search bonds again; otherwise keep the known bonds that are still short (fast for playback).
    updateCoordinates (coords, { rebond = true } = {}) {
      const n = this.atoms.length
      if (coords.length !== 3 * n) throw new Error('Coordinate count does not match the displayed atoms.')
      for (let i = 0; i < n; i++) {
        const atom = this.atoms[i]
        atom.x = coords[3 * i]; atom.y = coords[3 * i + 1]; atom.z = coords[3 * i + 2]
      }
      if (rebond || !this._topology) {
        this.bonds = findBonds(this.atoms)
        this._topology = this.bonds
      } else {
        const kept = []
        const t = this._topology
        for (let k = 0; k < t.length; k += 2) {
          const a = this.atoms[t[k]], b = this.atoms[t[k + 1]]
          const limit = (covalentRadius(a.element) + covalentRadius(b.element)) * 1.45
          const dx = a.x - b.x, dy = a.y - b.y, dz = a.z - b.z
          if (dx * dx + dy * dy + dz * dz < limit * limit) kept.push(t[k], t[k + 1])
        }
        this.bonds = Uint32Array.from(kept)
      }
      this.requestRender()
    }

    // Project a 3D point to 2D canvas coords + depth.
    _project (x, y, z) {
      const [cx, cy, cz] = this.center
      const px = x - cx, py = y - cy, pz = z - cz
      const cyR = Math.cos(this.rotY), syR = Math.sin(this.rotY), cxR = Math.cos(this.rotX), sxR = Math.sin(this.rotX)
      const x1 = px * cyR + pz * syR
      const z1 = -px * syR + pz * cyR
      const y2 = py * cxR - z1 * sxR
      const z2 = py * sxR + z1 * cxR
      return { sx: this.canvas.width / 2 + x1 * this.zoom, sy: this.canvas.height / 2 - y2 * this.zoom, sz: z2 }
    }

    _projectAll () {
      const n = this.atoms.length
      if (this.proj.x.length !== n) this.proj = { x: new Float32Array(n), y: new Float32Array(n), z: new Float32Array(n) }
      const { x, y, z } = this.proj
      const [cx, cy, cz] = this.center
      const cyR = Math.cos(this.rotY), syR = Math.sin(this.rotY), cxR = Math.cos(this.rotX), sxR = Math.sin(this.rotX)
      const w2 = this.canvas.width / 2, h2 = this.canvas.height / 2, zoom = this.zoom
      for (let i = 0; i < n; i++) {
        const a = this.atoms[i]
        const px = a.x - cx, py = a.y - cy, pz = a.z - cz
        const x1 = px * cyR + pz * syR
        const z1 = -px * syR + pz * cyR
        x[i] = w2 + x1 * zoom
        y[i] = h2 - (py * cxR - z1 * sxR) * zoom
        z[i] = py * sxR + z1 * cxR
      }
      return this.proj
    }

    _radius (i) {
      const style = STYLES[this.style]
      return Math.max(style.minAtom, style.atom(this.atoms[i].element) * this.zoom)
    }

    // Coalesce redraws triggered by mouse moves into one per animation frame.
    requestRender () {
      if (this._frame) return
      const schedule = root.requestAnimationFrame || (fn => setTimeout(fn, 16))
      this._frame = schedule(() => { this._frame = null; this.render() })
    }

    _sprite (color, radius, outline) {
      const size = Math.max(1, Math.round(radius * 2))
      const key = `${color}|${size}|${outline}`
      let sprite = this._sprites.get(key)
      if (sprite) return sprite
      if (this._sprites.size > 600) this._sprites.clear()
      const doc = this.canvas.ownerDocument || root.document
      sprite = doc.createElement('canvas')
      sprite.width = sprite.height = size + 2
      const c = sprite.getContext('2d')
      const r = size / 2, m = r + 1
      const grad = c.createRadialGradient(m - r * 0.35, m - r * 0.35, r * 0.08, m, m, r)
      grad.addColorStop(0, shade(color, 0.65))
      grad.addColorStop(0.55, color)
      grad.addColorStop(1, shade(color, -0.45))
      c.beginPath(); c.arc(m, m, r, 0, Math.PI * 2); c.fillStyle = grad; c.fill()
      if (outline) { c.lineWidth = 1; c.strokeStyle = outline; c.stroke() }
      this._sprites.set(key, sprite)
      return sprite
    }

    render () {
      const { canvas, ctx, atoms } = this
      const W = canvas.width, H = canvas.height
      const bg = ctx.createLinearGradient(0, 0, 0, H)
      bg.addColorStop(0, themeColor('--canvas-bg', '#0d0d1a'))
      bg.addColorStop(1, themeColor('--canvas-bg2', '#10101f'))
      ctx.fillStyle = bg
      ctx.fillRect(0, 0, W, H)
      if (!atoms.length) return
      const selectColor = themeColor('--select', '#ffd700')
      const selectRing = themeColor('--select-ring', '#fff')
      const outline = themeColor('--atom-outline', 'rgba(0,0,0,0)')
      const carbonBond = themeColor('--bond-carbon', '#666')
      const n = atoms.length
      // While rotating a large system, draw bonds as lines and skip sphere shading.
      const hidden = this.hidden
      const light = this.moving && this.visibleCount > FAST_LIMIT
      const styleName = light && this.style !== 'points' ? 'lines' : this.style
      const style = STYLES[styleName]
      const { x, y, z } = this._projectAll()
      const overlay = this.overlay
      const dimmed = themeColor('--atom-dimmed', '#5a5a6a')
      // Mapped atoms take the colour of their value; with a map of bonds/angles the other atoms are dimmed.
      const colorOf = i => overlay?.atomColors?.get(atoms[i].index) || (overlay?.dimAtoms ? dimmed : atomColor(atoms[i].element))

      if (this.cell && this.showCell) {
        const v = this.cellVertices().map(point => this._project(...point))
        ctx.save(); ctx.strokeStyle = themeColor('--cell-line', '#54cbd8'); ctx.globalAlpha = .65; ctx.lineWidth = 1
        ctx.beginPath()
        for (let i = 0; i < 8; i++) for (const bit of [1, 2, 4]) if (!(i & bit)) { ctx.moveTo(v[i].sx, v[i].sy); ctx.lineTo(v[i | bit].sx, v[i | bit].sy) }
        ctx.stroke()
        ctx.font = '12px monospace'; ctx.fillStyle = themeColor('--cell-label', '#8fe9f3')
        for (const [i, label] of [[1, 'a'], [2, 'b'], [4, 'c']]) ctx.fillText(label, v[i].sx, v[i].sy)
        ctx.restore()
      }

      // Bonds: two half-segments coloured by element, one path per colour.
      if (style.bonds && this.bonds.length) {
        const paths = new Map()
        const pathFor = color => { let p = paths.get(color); if (!p) { p = []; paths.set(color, p) } return p }
        for (let k = 0; k < this.bonds.length; k += 2) {
          const a = this.bonds[k], b = this.bonds[k + 1]
          if (hidden && (hidden[a] || hidden[b])) continue
          const mx = (x[a] + x[b]) / 2, my = (y[a] + y[b]) / 2
          const ca = atomColor(atoms[a].element), cb = atomColor(atoms[b].element)
          pathFor(ca === '#404040' ? carbonBond : ca).push(x[a], y[a], mx, my)
          pathFor(cb === '#404040' ? carbonBond : cb).push(mx, my, x[b], y[b])
        }
        ctx.save()
        ctx.lineCap = 'round'
        ctx.lineWidth = style.bond === null ? 1.2 : Math.max(1.2, style.bond * this.zoom)
        ctx.globalAlpha = (styleName === 'ball-stick' ? 0.75 : 1) * (overlay?.segments?.length ? 0.3 : 1)
        for (const [color, segments] of paths) {
          ctx.strokeStyle = color
          ctx.beginPath()
          for (let s = 0; s < segments.length; s += 4) { ctx.moveTo(segments[s], segments[s + 1]); ctx.lineTo(segments[s + 2], segments[s + 3]) }
          ctx.stroke()
        }
        ctx.restore()
      }

      // Mapped bonds, angles and dihedrals as thick coloured paths.
      if (overlay?.segments?.length) {
        ctx.save()
        ctx.lineCap = 'round'; ctx.lineJoin = 'round'
        ctx.lineWidth = Math.max(3, (style.bond ?? 0.08) * this.zoom * 1.6)
        for (const { ids, color } of overlay.segments) {
          const points = ids.map(id => this._index?.get(id)).filter(i => i !== undefined)
          if (points.length < 2) continue
          ctx.strokeStyle = color
          ctx.beginPath()
          ctx.moveTo(x[points[0]], y[points[0]])
          for (const i of points.slice(1)) ctx.lineTo(x[i], y[i])
          ctx.stroke()
        }
        ctx.restore()
      }

      // Atoms back to front (line mode draws only the selected atoms, below).
      if (styleName !== 'lines') {
        const order = []
        for (let i = 0; i < n; i++) if (!hidden || !hidden[i]) order.push(i)
        if (!style.flat) order.sort((a, b) => z[a] - z[b])
        if (style.flat) {
          const groups = new Map()
          for (const i of order) {
            const color = colorOf(i)
            let g = groups.get(color); if (!g) { g = []; groups.set(color, g) }
            g.push(i)
          }
          for (const [color, list] of groups) {
            ctx.fillStyle = color
            ctx.beginPath()
            const r = style.minAtom
            for (const i of list) { ctx.moveTo(x[i] + r, y[i]); ctx.arc(x[i], y[i], r, 0, Math.PI * 2) }
            ctx.fill()
          }
        } else {
          for (const i of order) {
            if (this.selected.has(atoms[i].index)) continue
            const r = this._radius(i)
            const color = colorOf(i)
            let drawn = false
            if (this._spritesOK) {
              try {
                const sprite = this._sprite(color, r, outline)
                ctx.drawImage(sprite, x[i] - sprite.width / 2, y[i] - sprite.height / 2)
                drawn = true
              } catch { this._spritesOK = false }
            }
            if (!drawn) {
              ctx.beginPath(); ctx.arc(x[i], y[i], r, 0, Math.PI * 2)
              ctx.fillStyle = color; ctx.fill()
              ctx.lineWidth = 1; ctx.strokeStyle = outline; ctx.stroke()
            }
          }
        }
      }

      if (overlay?.ellipsoids?.length) this._drawEllipsoids(overlay, x, y, z)

      // Selected atoms on top, highlighted in every style.
      const selectedOrder = [...this.selected]
      for (const [order, id] of selectedOrder.entries()) {
        const i = this._index?.get(id)
        if (i === undefined || hidden?.[i]) continue
        const r = Math.max(5, this._radius(i))
        ctx.save()
        ctx.shadowBlur = 18; ctx.shadowColor = selectColor
        ctx.beginPath(); ctx.arc(x[i], y[i], r, 0, Math.PI * 2)
        ctx.fillStyle = selectColor; ctx.fill()
        ctx.shadowBlur = 0
        ctx.lineWidth = 2.5; ctx.strokeStyle = selectRing; ctx.stroke()
        ctx.restore()
        if (this.showSelectionOrder) {
          ctx.font = 'bold 11px monospace'; ctx.fillStyle = themeColor('--gold', '#ffd700')
          ctx.textAlign = 'center'; ctx.textBaseline = 'middle'
          ctx.fillText(`#${order + 1}`, x[i] + r + 12, y[i] - r - 5)
        }
      }

      if (overlay?.arrows?.length && !light) this._drawArrows(overlay)

      if (overlay?.legend) this._drawLegend(overlay.legend)
      else if (overlay?.caption) {
        ctx.save(); ctx.fillStyle = themeColor('--plot-label', '#c0c0d8'); ctx.font = '11px sans-serif'
        ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic'
        ctx.fillText(overlay.caption, 12, canvas.height - 12, Math.max(40, canvas.width - 24 - this._axesWidth()))
        ctx.restore()
      }

      // Labels: atom IDs for small systems (or when requested) and always for selections.
      if (!light) {
        const labelAll = this.visibleCount <= LABEL_LIMIT && (this.showAllLabels || styleName === 'ball-stick' || styleName === 'spacefill')
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle'
        for (let i = 0; i < n; i++) {
          if (hidden?.[i]) continue
          const isSel = this.selected.has(atoms[i].index)
          if (!isSel && !labelAll) continue
          const r = this._radius(i)
          if (!isSel && !this.showAllLabels && r <= 8) continue
          const fontSize = Math.max(9, Math.min(Math.max(r, 6) * 0.72, 14))
          ctx.font = `bold ${fontSize}px monospace`
          ctx.fillStyle = isSel ? '#1a1a1a' : (r > 14 ? '#fff' : 'rgba(255,255,255,0.75)')
          if (styleName === 'lines' || styleName === 'points') ctx.fillStyle = isSel ? '#1a1a1a' : themeColor('--plot-label', '#c0c0d8')
          ctx.fillText(atoms[i].index, x[i], y[i])
        }
      }

      if (this.showAxes) this._drawAxes()
    }

    _axesLength () { return Math.max(18, Math.min(40, Math.min(this.canvas.width, this.canvas.height) * 0.07)) }

    // Width of the corner taken by the axes (0 when hidden), so that captions stop before it.
    // Each set of axes (x y z; a b c with a cell) fills a square of side 2 × length + room for the labels.
    _axesWidth () {
      if (!this.showAxes) return 0
      return (this.cell ? 2 : 1) * (2 * this._axesLength() + 30) + 4
    }

    // Orthographic orientation axes in the bottom-right corner, drawn with the rotation of the view:
    // x, y, z (red, green, blue) and, when a cell is set, a, b, c. Axes pointing away from the viewer are faded.
    _drawAxes () {
      const { ctx, canvas } = this
      const cyR = Math.cos(this.rotY), syR = Math.sin(this.rotY), cxR = Math.cos(this.rotX), sxR = Math.sin(this.rotX)
      const toScreen = ([dx, dy, dz]) => {
        const x1 = dx * cyR + dz * syR, z1 = -dx * syR + dz * cyR
        return [x1, -(dy * cxR - z1 * sxR), dy * sxR + z1 * cxR]
      }
      const length = this._axesLength()
      const halo = themeColor('--canvas-bg', '#0d0d1a')
      ctx.save()
      ctx.lineCap = 'round'; ctx.lineJoin = 'round'
      ctx.font = `bold ${Math.round(Math.max(10, length * 0.36))}px monospace`
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle'
      const sets = [[[1, 0, 0], 'x', themeColor('--axis-x', '#ef5350')], [[0, 1, 0], 'y', themeColor('--axis-y', '#43c463')],
        [[0, 0, 1], 'z', themeColor('--axis-z', '#4d8dff')]]
      const groups = [sets]
      if (this.cell) {
        const color = themeColor('--cell-label', '#8fe9f3')
        const abc = this.cell.map((vector, i) => {
          const norm = Math.hypot(...vector)
          return norm > 0 ? [vector.map(v => v / norm), 'abc'[i], color] : null
        }).filter(Boolean)
        if (abc.length) groups.push(abc)
      }
      groups.forEach((axes, g) => {
        const pitch = 2 * length + 30
        const ox = canvas.width - 4 - (g + 0.5) * pitch, oy = canvas.height - 4 - pitch / 2
        const drawn = axes.map(([vector, label, color]) => ({ s: toScreen(vector), label, color })).sort((p, q) => p.s[2] - q.s[2])
        for (const { s, label, color } of drawn) {
          const shown = Math.hypot(s[0], s[1])
          if (shown <= 0.25) {
            // Seen end-on: ⊙ when the axis points at the viewer, ⊗ when it points away; the label goes
            // on the side free of the other axes.
            const others = drawn.filter(other => other.s !== s).reduce((sum, other) => [sum[0] + other.s[0], sum[1] + other.s[1]], [0, 0])
            const norm = Math.hypot(others[0], others[1])
            const [dx, dy] = norm > 1e-3 ? [-others[0] / norm, -others[1] / norm] : [-Math.SQRT1_2, -Math.SQRT1_2]
            ctx.globalAlpha = 1
            ctx.beginPath(); ctx.arc(ox, oy, 5, 0, Math.PI * 2)
            ctx.lineWidth = 3.5; ctx.strokeStyle = halo; ctx.stroke()
            ctx.lineWidth = 1.6; ctx.strokeStyle = color; ctx.stroke()
            ctx.beginPath()
            if (s[2] > 0) ctx.arc(ox, oy, 1.6, 0, Math.PI * 2)
            else { ctx.moveTo(ox - 3, oy - 3); ctx.lineTo(ox + 3, oy + 3); ctx.moveTo(ox + 3, oy - 3); ctx.lineTo(ox - 3, oy + 3) }
            ctx.fillStyle = color; ctx.fill(); ctx.stroke()
            const lx = ox + dx * 14, ly = oy + dy * 14
            ctx.lineWidth = 3; ctx.strokeStyle = halo; ctx.strokeText(label, lx, ly)
            ctx.fillText(label, lx, ly)
            continue
          }
          const tx = ox + s[0] * length, ty = oy + s[1] * length
          ctx.globalAlpha = s[2] < -0.05 ? 0.5 : 1
          // Arrow: shaft and head, with a halo in the background colour for contrast over atoms.
          const head = Math.min(7, 0.3 * length * shown)
          const ux = s[0] / shown, uy = s[1] / shown
          const path = () => {
            ctx.beginPath(); ctx.moveTo(ox, oy); ctx.lineTo(tx, ty)
            if (head > 1.5) {
              ctx.moveTo(tx - ux * head - uy * head * 0.55, ty - uy * head + ux * head * 0.55); ctx.lineTo(tx, ty)
              ctx.lineTo(tx - ux * head + uy * head * 0.55, ty - uy * head - ux * head * 0.55)
            }
          }
          path(); ctx.lineWidth = 4.5; ctx.strokeStyle = halo; ctx.stroke()
          path(); ctx.lineWidth = 2.2; ctx.strokeStyle = color; ctx.stroke()
          const lx = tx + ux * 9, ly = ty + uy * 9
          ctx.lineWidth = 3; ctx.strokeStyle = halo; ctx.strokeText(label, lx, ly)
          ctx.fillStyle = color; ctx.fillText(label, lx, ly)
        }
        ctx.globalAlpha = 1
      })
      ctx.restore()
    }

    // Rotate the view so that `vector` points at the viewer (orthographic projection along it):
    // along z, x is to the right and y up. Asking again for the current direction looks from the other side.
    // Returns +1 or -1, the sign of the direction now facing the viewer (0 for a null vector).
    viewAlong (vector) {
      const norm = Math.hypot(vector[0], vector[1], vector[2])
      if (!(norm > 0)) return 0
      const angles = d => {
        const r = Math.hypot(d[0], d[2])
        return [Math.atan2(d[1], r), r > 1e-9 ? Math.atan2(-d[0], d[2]) : 0]
      }
      const same = ([rx, ry]) => Math.abs(Math.sin((rx - this.rotX) / 2)) < 1e-6 && Math.abs(Math.sin((ry - this.rotY) / 2)) < 1e-6
      let sign = 1
      let target = angles(vector.map(v => v / norm))
      if (same(target)) { sign = -1; target = angles(vector.map(v => -v / norm)) }
      ;[this.rotX, this.rotY] = target
      this.requestRender()
      return sign
    }

    // Displacement ellipsoids { id, u: [U11 U22 U33 U12 U13 U23] (Å²), color } scaled by overlay.ellipsoidScale.
    // In this orthographic view the outline of an ellipsoid is the ellipse of its screen-plane 2×2 block.
    _drawEllipsoids ({ ellipsoids, ellipsoidScale = 1 }, x, y, z) {
      const { ctx } = this
      const cyR = Math.cos(this.rotY), syR = Math.sin(this.rotY), cxR = Math.cos(this.rotX), sxR = Math.sin(this.rotX)
      // Screen axes in model coordinates (screen y points down).
      const ex = [cyR, 0, syR]
      const ey = [-syR * sxR, -cxR, cyR * sxR]
      const fallback = themeColor('--blue', '#4d9de0')
      const contrast = themeColor('--text', '#e0e0f0')
      const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
      const shown = ellipsoids.map(e => ({ ...e, i: this._index?.get(e.id) })).filter(e => e.i !== undefined)
      shown.sort((a, b) => z[a.i] - z[b.i])
      ctx.save()
      for (const { i, u, color } of shown) {
        const [u11, u22, u33, u12, u13, u23] = u
        const Ue = v => [u11 * v[0] + u12 * v[1] + u13 * v[2], u12 * v[0] + u22 * v[1] + u23 * v[2], u13 * v[0] + u23 * v[1] + u33 * v[2]]
        const ux = Ue(ex)
        const a = dot(ex, ux), b = dot(ey, ux), c = dot(ey, Ue(ey))
        // Eigenvalues of [[a, b], [b, c]].
        const mean = (a + c) / 2, root = Math.hypot((a - c) / 2, b)
        const major = Math.sqrt(Math.max(mean + root, 0)), minor = Math.sqrt(Math.max(mean - root, 0))
        const k = ellipsoidScale * this.zoom
        if (!(major * k > 0.5)) continue
        const angle = 0.5 * Math.atan2(2 * b, a - c)
        const stroke = color || fallback
        ctx.beginPath()
        ctx.ellipse(x[i], y[i], major * k, Math.max(minor * k, 0.5), angle, 0, Math.PI * 2)
        ctx.globalAlpha = 0.28; ctx.fillStyle = stroke; ctx.fill()
        ctx.globalAlpha = 0.95; ctx.lineWidth = 2.2; ctx.strokeStyle = stroke; ctx.stroke()
        // A thin contrasting line keeps the outline visible over an atom of the same colour.
        ctx.globalAlpha = 0.7; ctx.lineWidth = 0.9; ctx.strokeStyle = contrast; ctx.stroke()
        // Major axis of the outline, to read the direction of the largest motion.
        ctx.beginPath()
        ctx.moveTo(x[i] - Math.cos(angle) * major * k, y[i] - Math.sin(angle) * major * k)
        ctx.lineTo(x[i] + Math.cos(angle) * major * k, y[i] + Math.sin(angle) * major * k)
        ctx.stroke()
      }
      ctx.restore()
    }

    // Unit direction of a vibration arrow in the shown frame (null when an atom is missing):
    //   axis    { vector }       fixed direction (main axis of an atom's displacement tensor)
    //   bond    { other }        along the bond to `other` (stretching)
    //   bend    { vertex, other } in the angle plane, perpendicular to the bond to `vertex` (bending)
    //   torsion { a, b }         perpendicular to the plane of the atom and the axis a–b (torsion)
    // `periodic` is { cell, inv, pbc } for minimum-image vectors, or null.
    _arrowDirection (arrow, periodic) {
      const at = id => this.atoms[this._index?.get(id)]
      const vec = (p, q) => {
        const d = [q.x - p.x, q.y - p.y, q.z - p.z]
        return periodic ? root.MonetPBC.minimumImage(d[0], d[1], d[2], periodic.cell, periodic.inv, periodic.pbc) : d
      }
      const dot = (p, q) => p[0] * q[0] + p[1] * q[1] + p[2] * q[2]
      const cross = (p, q) => [p[1] * q[2] - p[2] * q[1], p[2] * q[0] - p[0] * q[2], p[0] * q[1] - p[1] * q[0]]
      const unit = p => { const n = Math.sqrt(dot(p, p)); return n > 1e-9 ? p.map(v => v / n) : null }
      const self = at(arrow.id)
      if (!self) return null
      if (arrow.kind === 'axis') return unit(arrow.vector)
      if (arrow.kind === 'bond') { const other = at(arrow.other); return other ? unit(vec(other, self)) : null }
      if (arrow.kind === 'bend') {
        const vertex = at(arrow.vertex), other = at(arrow.other)
        if (!vertex || !other) return null
        const bond = unit(vec(vertex, self)), toOther = vec(vertex, other)
        if (!bond) return null
        const along = dot(toOther, bond)
        return unit(toOther.map((v, k) => v - along * bond[k]))
      }
      if (arrow.kind === 'torsion') {
        const a = at(arrow.a), b = at(arrow.b)
        return a && b ? unit(cross(vec(a, self), vec(a, b))) : null
      }
      return null
    }

    // Double-headed arrows centred on atoms: ± amplitude (Å) × overlay.arrowScale along each direction.
    _drawArrows ({ arrows, arrowScale = 1 }) {
      const { ctx } = this
      const fallback = themeColor('--gold', '#ffd700')
      const contrast = themeColor('--canvas-bg', '#0d0d1a')
      const periodic = this.cell && root.MonetPBC ? { cell: this.cell, inv: root.MonetPBC.inverse(this.cell), pbc: this.pbc || undefined } : null
      ctx.save()
      ctx.lineCap = 'round'; ctx.lineJoin = 'round'
      for (const arrow of arrows) {
        const direction = this._arrowDirection(arrow, periodic)
        const atom = this.atoms[this._index?.get(arrow.id)]
        const half = arrow.amplitude * arrowScale
        if (!direction || !atom || !(half > 0)) continue
        const p = this._project(atom.x - direction[0] * half, atom.y - direction[1] * half, atom.z - direction[2] * half)
        const q = this._project(atom.x + direction[0] * half, atom.y + direction[1] * half, atom.z + direction[2] * half)
        const dx = q.sx - p.sx, dy = q.sy - p.sy
        const length = Math.hypot(dx, dy)
        if (length < 3) continue
        const ux = dx / length, uy = dy / length
        const head = Math.min(9, 0.35 * length)
        const path = () => {
          ctx.beginPath()
          ctx.moveTo(p.sx, p.sy); ctx.lineTo(q.sx, q.sy)
          for (const [tip, sign] of [[q, 1], [p, -1]]) {
            const bx = tip.sx - sign * ux * head, by = tip.sy - sign * uy * head
            ctx.moveTo(bx - uy * head * 0.55, by + ux * head * 0.55); ctx.lineTo(tip.sx, tip.sy); ctx.lineTo(bx + uy * head * 0.55, by - ux * head * 0.55)
          }
        }
        // A dark halo keeps the arrow visible over atoms of the same colour.
        path(); ctx.globalAlpha = 0.8; ctx.lineWidth = 4.5; ctx.strokeStyle = contrast; ctx.stroke()
        path(); ctx.globalAlpha = 1; ctx.lineWidth = 2.2; ctx.strokeStyle = arrow.color || fallback; ctx.stroke()
      }
      ctx.restore()
    }

    // Colour bar of the overlay (bottom-left corner).
    _drawLegend ({ title, min, max, colors, format = v => v.toPrecision(3) }) {
      const { ctx, canvas } = this
      const width = Math.min(180, canvas.width * 0.4), height = 10
      const left = 12, top = canvas.height - 34
      const gradient = ctx.createLinearGradient(left, 0, left + width, 0)
      colors.forEach((color, k) => gradient.addColorStop(k / (colors.length - 1), color))
      ctx.save()
      ctx.fillStyle = gradient
      ctx.fillRect(left, top, width, height)
      ctx.strokeStyle = themeColor('--plot-axis', '#7a7a9e'); ctx.strokeRect(left, top, width, height)
      ctx.fillStyle = themeColor('--plot-label', '#c0c0d8'); ctx.font = '11px sans-serif'; ctx.textBaseline = 'alphabetic'
      ctx.textAlign = 'left'; ctx.fillText(title, left, top - 5, canvas.width - 24)
      ctx.textBaseline = 'top'
      ctx.fillText(format(min), left, top + height + 3)
      ctx.textAlign = 'right'; ctx.fillText(format(max), left + width, top + height + 3)
      ctx.restore()
    }

    setOverlay (overlay) {
      this.overlay = overlay
      this.requestRender()
    }

    // Hit-test: the visible front-most atom within its drawn radius (min 5 px).
    _hitTest (mx, my) {
      const { x, y, z } = this._projectAll()
      let best = null, bestDepth = -Infinity
      for (let i = 0; i < this.atoms.length; i++) {
        if (this.hidden?.[i]) continue
        const radius = Math.max(5, this._radius(i))
        const dx = x[i] - mx, dy = y[i] - my
        if (dx * dx + dy * dy <= radius * radius && z[i] >= bestDepth) { best = this.atoms[i].index; bestDepth = z[i] }
      }
      return best
    }

    // Left drag rotates; right drag (also Shift/Ctrl + left drag, for trackpads) translates.
    _onMouseDown (e) {
      if (e.button !== 0 && e.button !== 2) return
      this._wasDrag = false
      this.dragStart = { x: e.clientX, y: e.clientY }
      this.dragging = true
      this.panning = e.button === 2 || e.shiftKey || e.ctrlKey
      this._contextPress = e.button === 2 || (e.button === 0 && e.ctrlKey)
      this.lastMouse = { x: e.clientX, y: e.clientY }
    }

    _onMouseMove (e) {
      if (!this.dragging || !this.lastMouse) return
      if (!this._wasDrag && Math.hypot(e.clientX - this.dragStart.x, e.clientY - this.dragStart.y) <= 4) return
      this._wasDrag = true
      this.moving = true
      const dx = e.clientX - this.lastMouse.x, dy = e.clientY - this.lastMouse.y
      if (this.panning) {
        const rect = this.canvas.getBoundingClientRect?.()
        const scale = rect?.width ? this.canvas.width / rect.width : 1
        this.pan(dx * scale, dy * scale)
      } else {
        this.rotY += dx * 0.008
        this.rotX += dy * 0.008
      }
      this.lastMouse = { x: e.clientX, y: e.clientY }
      this.requestRender()
    }

    // Shift the view by (dx, dy) canvas pixels: the centre moves in the screen plane, so rotation
    // and zoom then act around the new point in the middle of the canvas.
    pan (dx, dy) {
      const X = -dx / this.zoom, Y = dy / this.zoom
      const cyR = Math.cos(this.rotY), syR = Math.sin(this.rotY), cxR = Math.cos(this.rotX), sxR = Math.sin(this.rotX)
      // Inverse of the rotation in _project applied to the screen-plane vector (X, Y, 0).
      const py = Y * cxR, z1 = -Y * sxR
      const px = X * cyR - z1 * syR, pz = X * syR + z1 * cyR
      this.center = [this.center[0] + px, this.center[1] + py, this.center[2] + pz]
      this.requestRender()
    }

    _onMouseUp (e) {
      const context = this.dragging && this._contextPress && !this._wasDrag
      this._contextPress = false
      this._endDrag()
      if (!context) return
      const [mx, my] = this._canvasPoint(e)
      this.onContextClick?.(e, this._hitTest(mx, my))
    }

    _canvasPoint (e) {
      const rect = this.canvas.getBoundingClientRect()
      return [(e.clientX - rect.left) * this.canvas.width / (rect.width || this.canvas.clientWidth || 1),
        (e.clientY - rect.top) * this.canvas.height / (rect.height || this.canvas.clientHeight || 1)]
    }

    _endDrag () {
      this.dragging = false
      this.panning = false
      if (this.moving) { this.moving = false; this.requestRender() }
    }

    _onWheel (e) {
      e.preventDefault()
      this.zoom = Math.max(0.5, Math.min(600, this.zoom * (e.deltaY > 0 ? 0.9 : 1.1)))
      this.requestRender()
    }

    _onClick (e) {
      if (this._wasDrag) { this._wasDrag = false; return }
      if (e.ctrlKey) return // Ctrl-click is the macOS right click
      const [mx, my] = this._canvasPoint(e)
      const hit = this._hitTest(mx, my)
      if (hit !== null) {
        if (this.selected.has(hit)) this.selected.delete(hit)
        else this.selected.add(hit)
        this.render()
        this.onSelectionChange?.([...this.selected])
      }
    }

    // Selection helpers on the displayed geometry (used when ASE is not available).
    // IDs are MONET IDs; bonds are the displayed ones (no periodic images).
    elements () { return [...new Set(this.atoms.map(atom => atom.element))].sort() }

    idsOfElements (elements) {
      const wanted = new Set(elements)
      return this.atoms.filter(atom => wanted.has(atom.element)).map(atom => atom.index)
    }

    bondedIds (ids, { whole = false } = {}) {
      const adjacency = this.atoms.map(() => [])
      for (let k = 0; k < this.bonds.length; k += 2) {
        adjacency[this.bonds[k]].push(this.bonds[k + 1]); adjacency[this.bonds[k + 1]].push(this.bonds[k])
      }
      const start = ids.map(id => this._index?.get(id)).filter(i => i !== undefined)
      const found = new Set(start), order = [...start]
      let frontier = start
      while (frontier.length) {
        const next = []
        for (const i of frontier) for (const j of adjacency[i].sort((a, b) => a - b)) {
          if (!found.has(j)) { found.add(j); order.push(j); next.push(j) }
        }
        frontier = whole ? next : []
      }
      return order.map(i => this.atoms[i].index)
    }

    idsWithin (ids, radius) {
      const seeds = ids.map(id => this._index?.get(id)).filter(i => i !== undefined).map(i => this.atoms[i])
      const inside = this.atoms.filter(atom => !ids.includes(atom.index) &&
        seeds.some(s => (s.x - atom.x) ** 2 + (s.y - atom.y) ** 2 + (s.z - atom.z) ** 2 <= radius * radius))
      return [...ids, ...inside.map(atom => atom.index)]
    }

    // Centre the view on the given atoms (all atoms when empty) keeping the rotation and zoom.
    centerOn (ids) {
      const list = ids?.length ? ids.map(id => this.atoms[this._index?.get(id)]).filter(Boolean) : this._shown()
      if (!list.length) return
      this.center = ['x', 'y', 'z'].map(axis => list.reduce((sum, atom) => sum + atom[axis], 0) / list.length)
      this.requestRender()
    }

    setSelected (ids) {
      this.selected = new Set(ids.map(Number))
      this.render()
    }

    // Atoms that are drawn.
    _shown () { return this.hidden ? this.atoms.filter((_, i) => !this.hidden[i]) : this.atoms }

    cellVertices () {
      return Array.from({ length: 8 }, (_, mask) => [0, 1, 2].map(axis =>
        this.cell.reduce((sum, vector, i) => sum + (mask & (1 << i) ? vector[axis] : 0), 0)))
    }

    fitView () {
      if (!this.atoms.length) return
      const low = [Infinity, Infinity, Infinity], high = [-Infinity, -Infinity, -Infinity]
      const extend = (px, py, pz) => {
        low[0] = Math.min(low[0], px); low[1] = Math.min(low[1], py); low[2] = Math.min(low[2], pz)
        high[0] = Math.max(high[0], px); high[1] = Math.max(high[1], py); high[2] = Math.max(high[2], pz)
      }
      for (const a of this._shown()) extend(a.x, a.y, a.z)
      if (this.cell && this.showCell && !this.hidden) for (const p of this.cellVertices()) extend(...p)
      this.center = low.map((v, j) => (v + high[j]) / 2)
      const half = Math.hypot(high[0] - low[0], high[1] - low[1], high[2] - low[2]) / 2 || 1
      this.zoom = Math.min(this.canvas.width, this.canvas.height) * .45 / half
      this.render()
    }

    resize () {
      const { canvas } = this
      canvas.width = canvas.clientWidth
      canvas.height = canvas.clientHeight
      this.render()
    }
  }

  const api = { MolecularViewer, STYLES, findBonds, classifySolvent, atomColor, covalentRadius, CPK }
  if (typeof module === 'object' && module.exports) module.exports = api
  else root.MonetViewer = api
})(globalThis)
