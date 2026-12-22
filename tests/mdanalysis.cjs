'use strict'
// MDAnalysis readers (XTC/TRR/DCD + topology), generic ASE formats and MDAnalysis analyses.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { execFileSync } = require('node:child_process')
const root = path.resolve(__dirname, '..')
const python = process.env.PYTHON || 'python3'
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'monet-mda-'))
let checks = 0
const bridge = command => {
  const out = execFileSync(python, [path.join(root, 'ase_bridge.py')], { input: JSON.stringify(command), env: { ...process.env, MONET_CACHE_DIR: path.join(temp, 'cache') }, maxBuffer: 1 << 28 }).toString()
  return JSON.parse(out.trim().split('\n').pop())
}
const near = (a, b, tol, label) => assert.ok(Math.abs(a - b) <= tol, `${label}: ${a} vs ${b}`)

const status = bridge({ action: 'check' })
if (!status.mdanalysis_version) {
  console.log('SKIP: MDAnalysis is not installed; MDAnalysis checks not run.')
  process.exit(0)
}

// Eight rigid waters (GROMACS naming) written as GRO + XTC/TRR/DCD, plus an ASE multi-model PDB.
execFileSync(python, ['-W', 'ignore', '-c', `
import sys, numpy as np
import MDAnalysis as mda
from ase import Atoms
from ase.io import write
out = sys.argv[1]
rng = np.random.default_rng(1)
n = 8
u = mda.Universe.empty(3 * n, n_residues=n, atom_resindex=np.repeat(np.arange(n), 3), trajectory=True)
u.add_TopologyAttr('names', ['OW', 'HW1', 'HW2'] * n)
u.add_TopologyAttr('resnames', ['SOL'] * n)
u.add_TopologyAttr('resids', list(range(1, n + 1)))
base = []
for i, j, k in np.ndindex(2, 2, 2):
    o = np.array([i, j, k]) * 2.9 + 2
    base += [o, o + [0.957, 0, 0], o + [-0.24, 0.927, 0]]
base = np.array(base)
u.dimensions = [12, 12, 12, 90, 90, 90]
u.atoms.positions = base
u.atoms.write(f'{out}/water.gro')
u.atoms.write(f'{out}/water.pdb')
frames = [base + [0.1 * f, 0, 0] for f in range(10)]
for ext in ('xtc', 'trr', 'dcd'):
    with mda.Writer(f'{out}/water.{ext}', n_atoms=len(u.atoms)) as w:
        for k, pos in enumerate(frames):
            u.atoms.positions = pos
            u.dimensions = [12, 12, 12, 90, 90, 90]
            u.trajectory.ts.time = 2.5 * k
            w.write(u.atoms)
write(f'{out}/models.pdb', [Atoms('OH2', positions=base[:3] + [0, 0, 0.1 * f], cell=[12, 12, 12], pbc=True) for f in range(3)], format='proteindatabank')
`, temp])

const importFile = (file, extra = {}) => {
  const output = path.join(temp, `${path.basename(file)}-${checks}.extxyz`)
  const result = bridge({ action: 'import', filename: file, output, source_name: path.basename(file), ...extra })
  result.output = output
  return result
}
const frame = (file, index) => bridge({ action: 'frame', filename: file, index }).atoms

// Without a topology, XTC/DCD are imported with element X (geometry and cell kept).
let r = importFile(path.join(temp, 'water.xtc'))
assert.equal(r.ok, true, JSON.stringify(r)); assert.equal(r.frames, 10); assert.equal(r.natoms, 24); assert.match(r.warning, /element X/); assert.match(r.source_label, /atoms shown as X/); checks++
assert.match(fs.readFileSync(r.output, 'utf8').split('\n')[1], /^Lattice="12\.0000000000 .*Properties=species:S:1:pos:R:3 /); checks++
assert.equal(frame(r.output, 9)[0].element, 'X'); near(frame(r.output, 9)[0].x, 2.9, 0.011, 'XTC without topology'); checks++
const bare = r.output
r = bridge({ action: 'bonds', filename: bare, pairs: [[0, 1]] })
assert.equal(r.ok, true, JSON.stringify(r)); near(Object.values(r.series)[0][0], 0.957, 0.011, 'X bond (XTC precision)'); checks++
r = importFile(path.join(temp, 'water.dcd'))
assert.equal(r.ok, true, JSON.stringify(r)); assert.equal(r.frames, 10); checks++
// With GRO the topology keeps names/residues and lattice.
r = importFile(path.join(temp, 'water.xtc'), { reference: path.join(temp, 'water.gro') })
assert.equal(r.ok, true, JSON.stringify(r)); assert.equal(r.source_format, 'mda-xtc'); assert.equal(r.frames, 10); assert.equal(r.natoms, 24); checks++
const xtc = r.output
const header = fs.readFileSync(xtc, 'utf8').split('\n')
assert.match(header[1], /^Lattice="12\.0000000000 .*Properties=species:S:1:pos:R:3:resname:S:1:resid:I:1:atomname:S:1/); checks++
assert.match(header[2], /^O \S+ \S+ \S+ SOL 1 OW$/); checks++
near(frame(xtc, 9)[0].x, 2.9, 0.011, 'XTC precision'); assert.equal(frame(xtc, 9)[1].element, 'H'); checks++
assert.equal(bridge({ action: 'scan', filename: xtc }).configCount, 10); checks++
assert.equal(bridge({ action: 'scan', filename: xtc }).format, 'XYZ', 'source_step= is not a CPMD STEP tag'); checks++
for (const [ext, format] of [['trr', 'mda-trr'], ['dcd', 'mda-dcd']]) {
  r = importFile(path.join(temp, `water.${ext}`), { reference: path.join(temp, 'water.gro') })
  assert.equal(r.ok, true, JSON.stringify(r)); assert.equal(r.source_format, format); near(frame(r.output, 9)[0].x, 2.9, 1e-4, ext); checks++
}
r = importFile(path.join(temp, 'water.gro'))
assert.equal(r.ok, true); assert.equal(r.source_format, 'mda-gro'); assert.equal(r.frames, 1); assert.match(r.warning, /select the XTC\/TRR file/); checks++
// GRO picked as the file to import with the XTC in the reference or cell-file slot: the pair is swapped,
// so the 10 XTC frames are imported with the GRO topology instead of the single GRO frame.
for (const slot of ['reference', 'cell_file']) {
  r = importFile(path.join(temp, 'water.gro'), { [slot]: path.join(temp, 'water.xtc') })
  assert.equal(r.ok, true, JSON.stringify(r)); assert.equal(r.source_format, 'mda-xtc', slot); assert.equal(r.frames, 10, slot)
  assert.equal(r.warning, undefined, slot); assert.match(r.source_label, /topology water\.gro/); checks++
  assert.match(fs.readFileSync(r.output, 'utf8').split('\n')[2], /^O \S+ \S+ \S+ SOL 1 OW$/); checks++
}
r = importFile(path.join(temp, 'water.xtc'), { reference: path.join(temp, 'water.gro'), cell_file: path.join(temp, 'water.pdb') })
assert.equal(r.ok, false); assert.match(r.message, /cell file is not used/); checks++
r = importFile(path.join(temp, 'water.xtc'), { reference: path.join(temp, 'water.pdb') })
assert.equal(r.ok, true, JSON.stringify(r)); checks++

// The time of the frames (XTC: ps) is kept and the regular spacing is reported for the time axis.
r = importFile(path.join(temp, 'water.xtc'), { reference: path.join(temp, 'water.gro') })
assert.equal(r.dt_ps, 2.5); assert.match(fs.readFileSync(r.output, 'utf8').split('\n')[1], / time_ps=0 /); checks++
assert.match(fs.readFileSync(r.output, 'utf8').split('\n')[(24 + 2) + 1], / time_ps=2\.5 /); checks++
assert.equal(importFile(path.join(temp, 'water.xtc')).dt_ps, 2.5); checks++
r = importFile(path.join(temp, 'water.dcd'), { reference: path.join(temp, 'water.gro') })
assert.equal(r.dt_ps, undefined); assert.doesNotMatch(fs.readFileSync(r.output, 'utf8').split('\n')[1], /time_ps/); checks++

// Import only some atoms (a solvated system without its water): file order, topology labels and coordinates are kept.
r = importFile(path.join(temp, 'water.xtc'), { reference: path.join(temp, 'water.gro'), selection: 'resid 2:3' })
assert.equal(r.ok, true, JSON.stringify(r)); assert.equal(r.natoms, 6); assert.equal(r.frames, 10); assert.equal(r.selection, 'resid 2:3'); assert.match(r.source_label, /6 selected atoms/); checks++
const picked = fs.readFileSync(r.output, 'utf8').split('\n')
assert.match(picked[1], /selection="resid 2:3"/); assert.match(picked[2], /^O \S+ \S+ \S+ SOL 2 OW$/); assert.match(picked[7], /^H \S+ \S+ \S+ SOL 3 HW2$/); checks++
near(frame(r.output, 9)[0].z, 4.9, 0.011, 'selected atom keeps its coordinates'); near(frame(r.output, 9)[0].x, 2.9, 0.011, 'selected atom follows the frames'); checks++
assert.equal(bridge({ action: 'scan', filename: r.output }).atomCount, 6); checks++
r = importFile(path.join(temp, 'water.xtc'), { reference: path.join(temp, 'water.gro'), selection: 'resname NOPE' })
assert.equal(r.ok, false); assert.match(r.message, /matches no atoms/); checks++
r = importFile(path.join(temp, 'water.xtc'), { reference: path.join(temp, 'water.gro'), selection: 'resname ((' })
assert.equal(r.ok, false); assert.match(r.message, /Invalid atom selection/); checks++
r = importFile(path.join(temp, 'water.xtc'), { selection: 'resid 1' })
assert.equal(r.ok, false); assert.match(r.message, /needs a topology/); checks++

// Any ASE-readable format through ase:<name>; unknown names are rejected.
r = importFile(path.join(temp, 'models.pdb'), { format: 'ase:proteindatabank' })
assert.equal(r.ok, true, JSON.stringify(r)); assert.equal(r.frames, 3); near(frame(r.output, 2)[0].z, 2.2, 1e-3, 'ase pdb'); checks++
r = importFile(path.join(temp, 'models.pdb'), { format: 'ase:not-a-format' })
assert.equal(r.ok, false); checks++
const formats = bridge({ action: 'formats' })
assert.ok(formats.ase.some(f => f.name === 'gromacs')); assert.ok(formats.mda_formats.some(f => f.key === 'mda-xtc' && f.topology)); checks++

// Selection language, RMSF, Rg and hydrogen bonds on the imported trajectory.
r = bridge({ action: 'mda_select', filename: xtc, selection: 'resname SOL and name OW' })
assert.deepEqual(r.indices, [0, 3, 6, 9, 12, 15, 18, 21]); assert.equal(r.n_residues, 8); checks++
r = bridge({ action: 'mda_select', filename: xtc, selection: 'resid 2:3' })
assert.deepEqual(r.indices, [3, 4, 5, 6, 7, 8]); checks++
r = bridge({ action: 'mda_select', filename: xtc, selection: 'resname ((' })
assert.equal(r.ok, false); assert.match(r.message, /Invalid MDAnalysis selection/); checks++
r = bridge({ action: 'mda_select', filename: path.join(root, 'examples/water.XYZ'), selection: 'resname H2O and element O' })
assert.deepEqual(r.indices, [0]); checks++
// Rigid translation: RMSF is zero after alignment, and equals the displacement spread without it.
r = bridge({ action: 'mda_rmsf', filename: xtc, selection: 'name OW', align: true })
assert.equal(r.ok, true, JSON.stringify(r)); assert.ok(Math.max(...r.rmsf) < 0.02); checks++
r = bridge({ action: 'mda_rmsf', filename: xtc, selection: 'name OW', align: false })
near(r.rmsf[0], Math.sqrt(8.25) * 0.1, 0.02, 'unaligned RMSF'); checks++
r = bridge({ action: 'mda_rgyr', filename: xtc, selection: 'resid 1', frame_step: 3 })
assert.equal(r.rgyr.length, 4); assert.ok(r.rgyr.every(v => Math.abs(v - r.rgyr[0]) < 0.01)); checks++
r = bridge({ action: 'mda_hbonds', filename: xtc, d_a_cutoff: 3.2, angle: 120 })
assert.equal(r.ok, true, JSON.stringify(r)); assert.equal(r.counts.length, 10); assert.ok(r.counts[0] > 0); assert.ok(r.pairs[0].donor >= 0); checks++
r = bridge({ action: 'mda_hbonds', filename: xtc, acceptors: 'element Xx' })
assert.equal(r.ok, false); assert.match(r.message, /acceptor selection is empty/); checks++
r = bridge({ action: 'mda_hbonds', filename: xtc, angle: 10 })
assert.equal(r.ok, false); checks++

// Generic MDAnalysis analyses (mda_run) with MONET IDs as MDAnalysis ids.
const ids = Array.from({ length: 24 }, (_, i) => i + 1)
const run = (analysis, params = {}, extra = {}) => bridge({ action: 'mda_run', filename: xtc, analysis, params, atom_ids: ids, ...extra })
r = run('rmsd', { selection: 'name OW', groups: ['resid 1'] })
assert.equal(r.ok, true, JSON.stringify(r)); assert.equal(r.kind, 'series'); assert.equal(r.series.length, 2); assert.ok(Math.max(...r.series[0].data) < 0.02); checks++
// Pairwise RMSD matrix (MDAnalysis DistanceMatrix) equals MONET's Kabsch matrix on the same frames.
r = run('rmsd_matrix', { selection: 'all', superposition: true, max_frames: 5 })
assert.equal(r.ok, true, JSON.stringify(r)); assert.equal(r.kind, 'matrix'); assert.equal(r.stride, 2); assert.deepEqual(r.labels, [0, 2, 4, 6, 8]); checks++
const kabsch = bridge({ action: 'rmsd_matrix', filename: xtc, frame_step: 2, align: true })
assert.ok(r.matrix.every((row, i) => row.every((v, j) => Math.abs(v - kabsch.matrix[i][j]) < 2e-3)), 'MDAnalysis vs Kabsch matrix'); checks++
r = run('rmsd_matrix', { selection: 'all', superposition: false })
assert.equal(r.matrix.length, 10); near(r.matrix[0][1], 0.1, 2e-3, 'rigid shift without superposition'); assert.match(r.notes.join(' '), /no superposition/); checks++
r = run('rmsd_matrix', { max_frames: 1 })
assert.equal(r.ok, false); checks++
r = run('rmsf', { selection: 'name OW', align: false })
assert.deepEqual(r.x, [1, 4, 7, 10, 13, 16, 19, 22]); assert.deepEqual(r.atoms, [0, 3, 6, 9, 12, 15, 18, 21]); near(r.series[0].data[0], Math.sqrt(8.25) * 0.1, 0.02, 'mda_run RMSF'); checks++
// Shifted MONET IDs (e.g. an extracted subset) are the MDAnalysis ids used by selections and labels.
r = bridge({ action: 'mda_run', filename: xtc, analysis: 'rmsf', params: { selection: 'id 101 104', align: false }, atom_ids: ids.map(i => i + 100) })
assert.deepEqual(r.x, [101, 104]); assert.deepEqual(r.atoms, [0, 3]); checks++
r = bridge({ action: 'mda_run', filename: xtc, analysis: 'rgyr', params: {}, atom_ids: ids.slice(1) })
assert.equal(r.ok, false); assert.match(r.message, /MONET atom IDs do not match/); checks++
r = bridge({ action: 'mda_run', filename: xtc, analysis: 'rgyr', params: {}, atom_ids: ids.map(() => 1) })
assert.equal(r.ok, false); checks++
r = run('interrdf', { group_a: 'name OW', group_b: 'name OW', rmax: 5, nbins: 50, exclude_same: 'atom' })
assert.equal(r.kind, 'profile'); assert.equal(r.x.length, 50); assert.ok(r.series[0].data.some(v => v > 0)); checks++
// InterRDF against a direct count: no atom is its own neighbour, and only the named pairs are left out.
const rdfCases = JSON.parse(execFileSync(python, ['-W', 'ignore', '-c', `
import json, sys, numpy as np
from ase.io import read
from ase.geometry import get_distances
frames = read(sys.argv[1], ':')
n = len(frames[0]); res = np.arange(n) // 3; name = np.arange(n) % 3
groups = {'name OW': name == 0, 'name HW1 HW2': name > 0, 'name OW HW1': name < 2}
out = []
for a, b in (('name OW', 'name OW'), ('name OW', 'name HW1 HW2'), ('name OW', 'name OW HW1')):
    for exclude in ('none', 'atom', 'residue'):
        i, j = np.flatnonzero(groups[a]), np.flatnonzero(groups[b])
        keep = (res[i][:, None] != res[j]) if exclude == 'residue' else (i[:, None] != j)
        counts = 0; volume = 0
        for f in frames:
            d = get_distances(f.positions[i], f.positions[j], cell=f.cell, pbc=True)[1]
            counts = counts + np.histogram(d[keep], bins=25, range=(0, 5))[0]; volume += f.get_volume()
        edges = np.linspace(0, 5, 26); shells = 4 / 3 * np.pi * np.diff(edges ** 3)
        out.append({'a': a, 'b': b, 'exclude': exclude, 'g': (counts / (shells * keep.sum() / (volume / len(frames)) * len(frames))).tolist()})
print(json.dumps(out))
`, xtc]).toString())
for (const { a, b, exclude, g } of rdfCases) {
  r = run('interrdf', { group_a: a, group_b: b, rmax: 5, nbins: 25, exclude_same: exclude })
  assert.equal(r.ok, true, JSON.stringify(r))
  // Running pair counts are compared: a pair on a bin edge may change bin (XTC coordinates are single precision).
  const running = values => { let sum = 0; return values.map((v, k) => (sum += v * ((k + 1) ** 3 - k ** 3))) }
  const expected = running(g), found = running(r.series[0].data)
  expected.forEach((v, k) => near(found[k], v, 1e-3 * expected.at(-1), `RDF pairs ${a} – ${b}, ${exclude}, bin ${k}`))
  near(r.series[0].data[0], 0, 1e-9, `no self pair, ${a} – ${b}, ${exclude}`)
  if (exclude === 'residue') assert.ok(r.series[0].data.slice(0, 9).every(v => v === 0), 'no pair inside the residue')
}
r = run('interrdf', { group_a: 'id 1', group_b: 'id 1', rmax: 5, nbins: 25, exclude_same: 'none' })
assert.equal(r.ok, false); assert.match(r.message, /No atom pairs are left/); checks++

// Radius of gyration of a chain split by the boundary: whole molecule, also for atoms that are not bonded to each other.
const chain = path.join(temp, 'chain.xyz')
fs.writeFileSync(chain, [17, 19, 15].map(x0 => '4\nLattice="20 0 0 0 20 0 0 0 20" Properties=species:S:1:pos:R:3 pbc="T T T"\n' +
  [0, 1, 2, 3].map(i => `C ${(x0 + 1.4 * i) % 20} 5 5\n`).join('')).join(''))
for (const [selection, expected] of [['all', 1.4 * Math.sqrt(1.25)], ['id 1 3', 1.4], ['id 1 4', 2.1]]) {
  r = bridge({ action: 'mda_run', filename: chain, analysis: 'rgyr', params: { selection } })
  assert.equal(r.ok, true, JSON.stringify(r)); r.series[0].data.forEach(v => near(v, expected, 1e-4, `Rg of ${selection}`))
}
r = bridge({ action: 'run_analysis', filename: chain, analysis: 'custom.radius_of_gyration', params: { indices: [0, 3] }, frame_step: 2 })
assert.equal(r.ok, true, JSON.stringify(r)); r.series[0].data.forEach(v => near(v, 2.1, 1e-4, 'plugin Rg')); checks++
// The same periodic waters in three descriptions: standard cell, everything rotated, and cell vectors swapped (left-handed,
// atoms unchanged). MDAnalysis keeps only lengths and angles of the cell, yet no result may change.
execFileSync(python, ['-W', 'ignore', '-c', `
import sys, numpy as np
from ase import Atoms
from ase.build import molecule
from ase.geometry import cellpar_to_cell
from ase.io import write
from scipy.spatial.transform import Rotation
rng = np.random.default_rng(3)
cell = cellpar_to_cell([10, 12, 14, 75, 100, 65])
water = molecule('H2O'); water.positions -= water.positions[0]
grid = (np.stack(np.meshgrid(*[np.arange(3)] * 3, indexing='ij'), -1).reshape(-1, 3) + .5) / 3
base = np.concatenate([g @ cell + water.positions @ Rotation.random(random_state=k).as_matrix() for k, g in enumerate(grid)])
turn = Rotation.random(random_state=99).as_matrix()
frames = {'standard': [], 'rotated': [], 'swapped': []}
for k in range(4):
    x = base + np.repeat(rng.normal(0, .3, (27, 3)), 3, axis=0) + rng.normal(0, .02, base.shape)
    x = ((x @ np.linalg.inv(cell)) % 1) @ cell
    q = np.tile([-.8, .4, .4], 27)
    for name, p, c in (('standard', x, cell), ('rotated', x @ turn, cell @ turn), ('swapped', x, cell[[1, 0, 2]])):
        a = Atoms('OH2' * 27, positions=p, cell=c, pbc=True); a.arrays['charge'] = q
        frames[name].append(a)
for name in frames: write(sys.argv[1] + '/' + name + '.xyz', frames[name], format='extxyz', columns=['symbols', 'positions', 'charge'])
`, temp])
{ const on = (name, analysis, params) => { const result = bridge({ action: 'mda_run', filename: path.join(temp, `${name}.xyz`), output: path.join(temp, `${name}.dx`), analysis, params })
    assert.equal(result.ok, true, `${name} ${analysis}: ${JSON.stringify(result)}`); return result }
  const same = (result, expected, label, tolerance = 2e-3) => result.forEach((line, k) => line.data.forEach((v, i) => {
    const d = Math.abs(v - expected[k].data[i])
    near(label.includes('dihedral') ? Math.min(d, 360 - d) : d, 0, tolerance, label) }))
  const O = 'element O', H = 'element H'
  for (const [analysis, params] of Object.entries({
    interrdf: { group_a: O, group_b: O, rmax: 6, nbins: 30, exclude_same: 'none' }, interrdf_s: { sites: 'id 1 4 7', group_b: H, rmax: 6, nbins: 30 },
    min_distance: { group_a: 'id 1', group_b: 'element O and not id 1' }, com_distance: { group_a: 'id 1', group_b: 'id 40' }, atomic_distances: { group_a: 'id 1 4 7', group_b: 'id 80 50 27' },
    dihedral_mda: { quads: [[0, 30, 45, 78], [3, 12, 60, 70]] }, hbonds: { d_a_cutoff: 6, angle: 100 }, contacts: { group_a: O, group_b: H, radius: 5, method: 'hard_cut' },
    rmsd: { selection: 'all' }, rgyr: { selection: 'all' } })) {
    const expected = on('standard', analysis, params).series
    assert.ok(expected.some(line => line.data.some(v => v !== 0)), `${analysis} has data`)
    for (const name of ['rotated', 'swapped']) same(on(name, analysis, params).series, expected, `${analysis}, ${name} cell`)
  }
  const map = on('standard', 'contact_map', { selection: O, cutoff: 6 }).matrix
  for (const name of ['rotated', 'swapped']) assert.deepEqual(on(name, 'contact_map', { selection: O, cutoff: 6 }).matrix, map, name)
  const epsilon = name => Number(on(name, 'dielectric', { selection: 'all', temperature: 300, charges: '', make_whole: true }).table.rows[0][1])
  for (const name of ['rotated', 'swapped']) near(epsilon(name), epsilon('standard'), 2e-3 * epsilon('standard'), `dielectric, ${name}`)
  checks++
  // Partly periodic cells: distances against ASE, which knows the periodic axes, for the cell as it is, rotated and swapped.
  const slabs = JSON.parse(execFileSync(python, ['-W', 'ignore', '-c', `
import json, sys, numpy as np
from ase.geometry import find_mic
from ase.io import read, write
flags = {'slab': (1, 1, 0), 'side': (0, 1, 1), 'wire': (0, 1, 0)}
out = {}
for kind, pbc in flags.items():
    for name in ('standard', 'rotated', 'swapped'):
        frames = read(sys.argv[1] + '/' + name + '.xyz', ':')
        axes = [pbc[1], pbc[0], pbc[2]] if name == 'swapped' else list(pbc)
        for a in frames: a.pbc = axes; a.calc = None; a.arrays['charge'] = np.tile([-.8, .4, .4], 27)
        write(f'{sys.argv[1]}/{kind}-{name}.xyz', frames, format='extxyz', columns=['symbols', 'positions', 'charge'])
        if name != 'standard': continue
        n = np.arange(0, 81, 3); counts = 0; pair = []; volume = np.mean([a.get_volume() for a in frames])
        for a in frames:
            x = a.positions[n]; d = (x[:, None] - x[None]).reshape(-1, 3)
            shifts = np.stack(np.meshgrid(*[np.arange(-3, 4) if p else [0] for p in axes], indexing='ij'), -1).reshape(-1, 3) @ a.cell.array
            r = np.min([np.linalg.norm(d - s, axis=1) for s in shifts], axis=0).reshape(27, 27)
            pair.append(r[0, [26, 17, 9]].tolist()); counts = counts + np.histogram(r[~np.eye(27, dtype=bool)], bins=16, range=(0, 8))[0]
        shells = 4 / 3 * np.pi * np.diff(np.linspace(0, 8, 17) ** 3)
        out[kind] = {'pair': pair, 'g': (counts / len(frames) / shells / (27 * 26) * volume).tolist()}
print(json.dumps(out))
`, temp]).toString())
  for (const [kind, { pair, g }] of Object.entries(slabs)) {
    for (const name of ['standard', 'rotated', 'swapped']) {
      const file = `${kind}-${name}`
      const distances = on(file, 'atomic_distances', { group_a: 'id 1', group_b: 'id 79' }).series[0].data
      distances.forEach((v, f) => near(v, pair[f][0], 2e-3, `${file} distance`))
      on(file, 'min_distance', { group_a: 'id 1', group_b: 'id 52' }).series[0].data.forEach((v, f) => near(v, pair[f][1], 2e-3, `${file} minimum distance`))
      const result = on(file, 'interrdf', { group_a: O, group_b: O, rmax: 8, nbins: 16, exclude_same: 'none' })
      result.series[0].data.forEach((v, k) => near(v, g[k], 1e-3 * Math.max(1, g[k]), `${file} g(r)`)); assert.match(result.notes.join(' '), /periodic only along/)
    }
  }
  // The volume is still that of the cell: the same profile and dielectric constant as with full periodicity.
  same(on('slab-standard', 'lineardensity', { selection: 'all', binsize: 1, axes: 'xyz' }).series, on('standard', 'lineardensity', { selection: 'all', binsize: 1, axes: 'xyz' }).series, 'slab density')
  near(epsilon('slab-swapped'), epsilon('standard'), 2e-3 * epsilon('standard'), 'slab dielectric'); checks++
  // Results tied to the axes of the file: unchanged when only the order of the cell vectors changes.
  same(on('swapped', 'msd', { selection: O, msd_type: 'x' }).series, on('standard', 'msd', { selection: O, msd_type: 'x' }).series, 'msd x')
  for (const [analysis, params] of [['align', { selection: 'id 1 4 7 10' }], ['density', { selection: O, delta: 2 }]]) {
    const [first, second] = ['standard', 'swapped'].map(name => { on(name, analysis, params); return fs.readFileSync(path.join(temp, `${name}.dx`), 'utf8') })
    assert.equal(first, second, analysis)
  }
  // Selections are evaluated in the axes they need, or refused.
  const pick = (name, selection) => bridge({ action: 'mda_select', filename: path.join(temp, `${name}.xyz`), selection })
  for (const name of ['rotated', 'swapped']) assert.deepEqual(pick(name, 'around 5 id 1').indices, pick('standard', 'around 5 id 1').indices)
  assert.ok(pick('standard', 'around 5 id 1').indices.length > 3); assert.deepEqual(pick('swapped', 'prop z > 5').indices, pick('standard', 'prop z > 5').indices)
  const refused = (analysis, params) => bridge({ action: 'mda_run', filename: path.join(temp, 'swapped.xyz'), analysis, params }).message
  assert.match(refused('interrdf', { group_a: 'prop z > 5', group_b: O }), /"prop z" cannot be used here.*standard orientation/)
  assert.match(refused('rmsd', { selection: 'around 5 id 1' }), /"around" cannot be used here/); checks++ }
r = run('hbonds', { d_a_cutoff: 3.2, angle: 120 })
assert.equal(r.series[0].data.length, 10); assert.deepEqual(r.table.atom_columns, [0, 1, 2]); checks++
r = run('com_distance', { group_a: 'resid 1', group_b: 'resid 2' })
near(r.series[0].data[0], 2.9, 0.05, 'COM distance'); checks++
r = run('min_distance', { group_a: 'resid 1', group_b: 'resid 2' })
near(r.series[0].data[0], 2.9, 0.01, "minimum distance"); checks++
r = run('atomic_distances', { group_a: 'id 1', group_b: 'id 2' })
near(r.series[0].data[0], 0.957, 0.01, 'O–H distance'); assert.equal(r.series[0].label, '1–2'); checks++
r = run('atomic_distances', { group_a: 'id 1 4', group_b: 'id 2' })
assert.equal(r.ok, false); assert.match(r.message, /same number of atoms/); checks++
r = run('dihedral_mda', { quads: [[1, 0, 3, 4]] })
assert.equal(r.series[0].label, '2-1-4-5'); assert.ok(r.series[0].data.every(v => v >= -180 && v <= 180)); checks++
r = run('dihedral_mda', { quads: [[0, 1, 2, 99]] })
assert.equal(r.ok, false); checks++
r = run('msd', { selection: 'name OW' }, { dt: 2, frame_step: 2 })
assert.equal(r.xLabel, 'Lag time (fs)'); assert.equal(r.x[1], 4); near(r.series[0].data[1], 0.04, 0.005, 'MSD lag 1'); checks++
r = run('lineardensity', { selection: 'all', binsize: 1, axes: 'x' })
assert.equal(r.series.length, 1); assert.ok(r.series[0].data.some(v => v > 0)); checks++
r = run('pca', { selection: 'name OW' })
assert.equal(r.ok, true, JSON.stringify(r)); assert.ok(r.series.length >= 1); assert.ok(r.table.rows.length >= 1); checks++
// Up to 10 projections come back (the list chooses which are plotted); 3 are plotted at first.
assert.equal(r.series.length, r.pca.components); assert.equal(r.table.rows.length, r.pca.components); assert.ok(r.pca.components <= 10); assert.equal(r.pca.shown, Math.min(3, r.pca.components)); checks++
assert.equal(r.series[0].data.length, 10); assert.ok(r.pca.variance_ratio.every((v, k) => k === 0 || v <= r.pca.variance_ratio[k - 1] + 1e-12)); checks++
// PCA.run(align=True) aligns the in-memory frames that transform() projects: every projection averages to zero.
for (const series of r.series) near(series.data.reduce((a, b) => a + b, 0) / series.data.length, 0, 1e-6, `${series.label} mean`)
checks++
r = run('pca', { selection: 'all', n_components: 10 })
assert.equal(r.pca.components, 10); assert.equal(r.series.length, 10); assert.equal(r.pca.shown, 10); assert.match(r.series[9].label, /^PC10 \(/); checks++
assert.equal(run('pca', { selection: 'all', n_components: 1 }).pca.shown, 1); checks++
r = run('contacts', { group_a: 'name OW', group_b: 'name OW', radius: 3.5 })
assert.ok(r.series[0].data.every(v => v >= 0 && v <= 1)); checks++
r = run('gnm', { selection: 'name OW', cutoff: 7 })
assert.equal(r.series[0].data.length, 10); checks++
r = run('diffusionmap', { selection: 'name OW' })
assert.equal(r.kind, 'profile'); assert.equal(r.bars, true); checks++
r = run('dssp')
assert.equal(r.ok, false); assert.match(r.message, /DSSP needs a protein/); checks++
const dx = path.join(temp, 'density.dx')
r = run('density', { selection: 'name OW', delta: 1 }, { output: dx })
assert.equal(r.kind, 'table'); assert.match(fs.readFileSync(dx, 'utf8'), /object 1 class gridpositions/); checks++
r = run('nonsense')
assert.equal(r.ok, false); checks++
const aligned = path.join(temp, 'aligned.extxyz')
r = bridge({ action: 'mda_align', filename: xtc, params: { selection: 'name OW' }, atom_ids: ids, output: aligned })
assert.equal(r.n_frames, 10); checks++
const alignedFrames = fs.readFileSync(aligned, 'utf8').split('\n')
assert.match(alignedFrames[1], /source_frame=0 aligned_on="name OW"/); assert.equal(alignedFrames[26].trim(), '24'); checks++
r = bridge({ action: 'mda_rmsf', filename: aligned, selection: 'name OW', align: false })
assert.equal(r.ok, true, JSON.stringify(r))
assert.ok(Math.max(...r.rmsf) < 0.02); checks++

// Atom identity and ASE structure modules.
r = bridge({ action: 'topology', filename: xtc, atom_ids: ids })
assert.equal(r.n_atoms, 24); assert.equal(r.n_frames, 10); assert.deepEqual(r.mdanalysis.id, ids); checks++
assert.deepEqual(r.mdanalysis.element.slice(0, 3), r.symbols.slice(0, 3)); assert.equal(r.mdanalysis.resname[0], 'SOL'); assert.equal(r.mdanalysis.n_fragments, 8); checks++
assert.ok(r.positions.every((p, i) => p.every((v, j) => Math.abs(v - r.mdanalysis.positions[i][j]) < 2e-3))); checks++
r = bridge({ action: 'ase_structure', filename: xtc, frame: 0, bond_scale: 1.2 })
assert.equal(r.ok, true, JSON.stringify(r)); assert.ok(r.summary.some(([k, v]) => k === 'Formula (Hill)' && v === 'H16O8')); checks++
assert.deepEqual(r.bonds.rows[0].slice(0, 2), ['H–O', 16]); assert.equal(new Set(r.molecules).size, 8); checks++
assert.ok(r.summary.some(([k]) => /Density/.test(k))); checks++
r = bridge({ action: 'ase_structure', filename: xtc, frame: 99 })
assert.equal(r.ok, false); checks++
r = bridge({ action: 'ase_structure', filename: xtc, bond_scale: 5 })
assert.equal(r.ok, false); checks++
r = bridge({ action: 'ase_coordination', filename: xtc, indices: [0, 1], frame_step: 5 })
assert.deepEqual(r.frame_indices, [0, 5]); assert.deepEqual(r.series['O (mean of 1)'], [2, 2]); assert.deepEqual(r.series.H2, [1, 1]); checks++

// ASE structure of a large system: neighbour lists instead of an n x n matrix (57 GiB for 87,000 atoms) give the same answer.
const dense = JSON.parse(execFileSync(python, ['-W', 'ignore', '-c', `
import sys, json
sys.path.insert(0, sys.argv[1])
import numpy as np
from ase import Atoms
import ase_bridge as b
rng = np.random.default_rng(3)
atoms = Atoms('H40', positions=rng.uniform(0, 10, (40, 3)), cell=[10, 10, 10], pbc=True)
atoms.positions[7] = atoms.positions[3] + [0.05, 0, 0]
atoms.positions[20] = [0.02, 5.0, 5.0]
atoms.positions[21] = [9.98, 5.0, 5.0]
out = {}
for mic in (False, True):
    first = [b._closest_pair(atoms, mic), b._overlap_count(atoms)]
    b.DENSE_LIMIT = 5
    second = [b._closest_pair(atoms, mic), b._overlap_count(atoms)]
    b.DENSE_LIMIT = 3000
    out[str(mic)] = [first, second]
print(json.dumps(out))
`, root], { env: process.env }).toString().trim().split('\n').pop())
for (const mic of ['False', 'True']) {
  const [[d1, o1], [d2, o2]] = dense[mic]
  near(d1[0], d2[0], 1e-9, `closest pair (mic ${mic})`); assert.deepEqual([d1[1], d1[2]].sort(), [d2[1], d2[2]].sort()); assert.equal(o1, o2); checks++
}
assert.equal(dense.True[0][1], 2); assert.equal(dense.True[0][0][0] < 0.05, true); checks++ // 3-7 and, through the boundary, 20-21

fs.rmSync(temp, { recursive: true, force: true })
// Element fallback: PDB atom names of standard residues use their first letter (CA = carbon), others two letters.
execFileSync(python, ['-c', `
import sys; sys.path.insert(0, sys.argv[1])
from ase.data import chemical_symbols
from monet_mda import element_from_name
valid = set(chemical_symbols[1:])
got = [element_from_name(n, r, valid) for n, r in [('CA', 'ALA'), ('HG1', 'SER'), ('NE2', 'HIS'), ('CD', 'PRO'), ('OW', 'SOL'), ('CA', 'CA'), ('CL', 'CL'), ('NA', 'NA'), ('1HB', 'LYS')]]
assert got == ['C', 'H', 'N', 'C', 'O', 'Ca', 'Cl', 'Na', 'H'], got
`, root]); checks++
console.log(`PASS: ${checks} MDAnalysis checks (XTC/TRR/DCD + topology, ASE formats, selections, generic analyses, atom identity, ASE structure).`)
