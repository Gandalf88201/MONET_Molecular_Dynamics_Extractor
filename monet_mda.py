"""
MDAnalysis integration (optional dependency).

MDAnalysis is used only where it adds something ASE does not provide:
- reading GROMACS XTC/TRR, CHARMM/NAMD DCD, AMBER NetCDF, GRO, PDB, PSF/TPR
  topologies and other MDAnalysis formats;
- the atom selection language, RMSF, radius of gyration and hydrogen bonds.

Geometry analyses that already exist in MONET (bonds, angles, dihedrals, RDF,
MSD ...) keep using ASE/numpy, so the two libraries never compute the same
quantity. MDAnalysis positions and cell lengths are in Å, like ASE.
"""
import math
import re
import warnings

import numpy as np

# Deprecation/guessing notices go to stderr and are not actionable for MONET users.
warnings.filterwarnings('ignore', module=r'MDAnalysis(\..*)?$')
warnings.filterwarnings('ignore', message=r'DCDReader currently makes independent timesteps')

# format key -> (label, MDAnalysis format name or None to infer, needs a topology)
FORMATS = {
    'mda-xtc': ('GROMACS XTC (MDAnalysis)', 'XTC', True),
    'mda-trr': ('GROMACS TRR (MDAnalysis)', 'TRR', True),
    'mda-dcd': ('CHARMM/NAMD DCD (MDAnalysis)', 'DCD', True),
    'mda-netcdf': ('AMBER NetCDF (MDAnalysis)', 'NCDF', True),
    'mda-gro': ('GROMACS GRO (MDAnalysis)', 'GRO', False),
    'mda-pdb': ('PDB, multi-model (MDAnalysis)', 'PDB', False),
    'mda-lammpsdump': ('LAMMPS dump (MDAnalysis)', 'LAMMPSDUMP', False),
    'mda-auto': ('Other MDAnalysis format (by extension)', None, False),
}
EXTENSIONS = {'.xtc': 'mda-xtc', '.trr': 'mda-trr', '.nc': 'mda-netcdf', '.ncdf': 'mda-netcdf',
              '.gro': 'mda-gro', '.pdb': 'mda-pdb', '.ent': 'mda-pdb', '.lammpstrj': 'mda-lammpsdump'}


def available():
    try:
        import MDAnalysis  # noqa: F401
        return True
    except ImportError:
        return False


def version():
    try:
        import MDAnalysis
        return MDAnalysis.__version__
    except ImportError:
        return None


def _require():
    if not available():
        raise ValueError('MDAnalysis is not installed in the Python used by MONET. Run: python -m pip install MDAnalysis')
    import MDAnalysis
    return MDAnalysis


def _clean(value, fallback):
    text = str(value).strip().replace(' ', '_') if value is not None else ''
    return text or fallback


# Residues whose atom names follow the PDB convention: the element is the first letter of the name
# (CA is the alpha carbon, HG a hydrogen, NE a nitrogen), never a two-letter element.
_STANDARD_RESIDUES = {
    'ALA', 'ARG', 'ASN', 'ASP', 'CYS', 'GLN', 'GLU', 'GLY', 'HIS', 'ILE', 'LEU', 'LYS', 'MET', 'PHE', 'PRO', 'SER', 'THR',
    'TRP', 'TYR', 'VAL', 'HID', 'HIE', 'HIP', 'HSD', 'HSE', 'HSP', 'CYX', 'ASH', 'GLH', 'LYN', 'ACE', 'NME', 'NMA',
    'A', 'C', 'G', 'T', 'U', 'DA', 'DC', 'DG', 'DT', 'RA', 'RC', 'RG', 'RU', 'HOH', 'WAT', 'SOL', 'TIP3', 'TIP4', 'SPC',
}


def element_from_name(name, resname, valid):
    """Element guessed from an atom name when the topology has none."""
    letters = ''.join(ch for ch in str(name) if ch.isalpha())
    if not letters:
        return ''
    if str(resname).strip().upper() in _STANDARD_RESIDUES and letters[0].upper() in 'CHNOSP':
        return letters[0].upper()
    two = letters[:2].capitalize()
    return two if two in valid else letters[:1].upper()


def _elements(universe):
    """Element symbols from the topology, guessing them from names/types when absent."""
    from ase.data import chemical_symbols
    atoms = universe.atoms
    try:
        elements = [str(e) for e in atoms.elements]
    except (AttributeError, Exception):
        elements = []
    if not elements or any(not e.strip() for e in elements):
        try:
            universe.guess_TopologyAttrs(to_guess=['elements'], force_guess=['elements'])
            elements = [str(e) for e in universe.atoms.elements]
        except Exception:
            elements = []
    valid = set(chemical_symbols[1:])
    out = []
    for i, element in enumerate(elements or [''] * len(atoms)):
        symbol = element.strip().capitalize()
        if symbol not in valid:
            symbol = element_from_name(atoms[i].name, getattr(atoms[i], 'resname', ''), valid)
        if symbol not in valid:
            raise ValueError(f'Cannot determine the element of atom {i + 1} ({atoms[i].name}); use a topology with element information.')
        out.append(symbol)
    return out


def _coordinate_summary(path, mda_format):
    """' (N atoms, M frames, with a periodic cell)' read from the file header, when possible."""
    try:
        from MDAnalysis.lib.formats import libdcd, libmdaxdr
        if mda_format == 'DCD':
            with libdcd.DCDFile(path) as fh:
                natoms, frames, periodic = fh.header['natoms'], fh.n_frames, bool(fh.header['is_periodic'])
        elif mda_format in ('XTC', 'TRR'):
            with (libmdaxdr.XTCFile if mda_format == 'XTC' else libmdaxdr.TRRFile)(path) as fh:
                frames = len(fh)
                first = fh.read()
                natoms, periodic = len(first.x), bool(abs(first.box).sum() > 0)
        else:
            return ''
        return f' ({natoms:,} atoms, {frames:,} frames{", with a periodic cell" if periodic else ""})'
    except Exception:
        return ''


def open_universe(path, fmt, topology=None):
    """MDAnalysis Universe, or None for a coordinate-only file given without a topology."""
    mda = _require()
    label, mda_format, needs_topology = FORMATS[fmt]
    if needs_topology and not topology:
        return None
    kwargs = {'format': mda_format} if mda_format else {}
    try:
        return mda.Universe(topology, path, **kwargs) if topology else mda.Universe(path, **kwargs)
    except Exception as error:
        raise ValueError(f'MDAnalysis could not read this file: {error}') from None


def _coordinate_reader(path, fmt):
    """Bare MDAnalysis coordinate reader: positions and box without any topology."""
    _require()
    from MDAnalysis.coordinates.core import get_reader_for
    mda_format = FORMATS[fmt][1]
    try:
        return get_reader_for(path, format=mda_format)(path)
    except Exception as error:
        raise ValueError(f'MDAnalysis could not read this file{_coordinate_summary(path, mda_format)}: {error}') from None


def _lattice(dims):
    from ase.geometry import cellpar_to_cell
    if dims is None or not np.all(np.asarray(dims[:3]) > 0):
        return None
    return cellpar_to_cell(dims)


# Formats that store the time of every frame; for the others MDAnalysis invents dt = 1 ps.
TIMED_FORMATS = {'mda-xtc', 'mda-trr'}


def _time_ps(ts, fmt):
    """Simulation time of a frame in ps (None when the format does not store it)."""
    if fmt not in TIMED_FORMATS:
        return None
    try:
        value = float(ts.time)
    except (AttributeError, TypeError, ValueError):
        return None
    return value if math.isfinite(value) else None


def frames(path, fmt, topology=None, selection=None):
    """Yield (symbols, positions Å, lattice or None, pbc, step, extra) for import_to_extxyz.

    Without a topology, coordinate-only formats (XTC, TRR, DCD, NetCDF) are read atom by
    atom with element X: geometry is kept, element-dependent properties are not.
    `extra` carries the topology labels (resname, resid, atomname) and the frame time in ps.
    `selection` (MDAnalysis syntax) keeps only the matching atoms, in their file order, so that
    a solvated system can be imported without its water and ions.
    """
    universe = open_universe(path, fmt, topology)
    if universe is None:
        if selection:
            raise ValueError('An atom selection needs a topology (GRO, PDB, TPR, PSF …): add it as the reference structure.')
        reader = _coordinate_reader(path, fmt)
        try:
            symbols = ['X'] * reader.n_atoms
            for ts in reader:
                yield symbols, ts.positions.astype(float), _lattice(ts.dimensions), None, int(ts.frame), {'time_ps': _time_ps(ts, fmt)}
        finally:
            reader.close()
        return
    symbols = _elements(universe)
    atoms = universe.atoms
    if selection:
        try:
            atoms = universe.select_atoms(selection)
        except Exception as error:
            raise ValueError(f'Invalid atom selection "{selection}": {error}') from None
        if not len(atoms):
            raise ValueError(f'The selection "{selection}" matches no atoms.')
        symbols = [symbols[i] for i in atoms.indices]
    extra = {
        'resname': [_clean(r, 'RES') for r in getattr(atoms, 'resnames', ['RES'] * len(atoms))],
        'resid': [int(r) for r in getattr(atoms, 'resids', [1] * len(atoms))],
        'atomname': [_clean(n, symbols[i]) for i, n in enumerate(getattr(atoms, 'names', symbols))],
    }
    charges = getattr(atoms, 'charges', None)
    if charges is not None and np.any(np.asarray(charges, dtype=float) != 0):
        extra['charge'] = [f'{float(q):.6f}' for q in charges]
    for ts in universe.trajectory:
        yield (symbols, atoms.positions.astype(float), _lattice(ts.dimensions), None, int(ts.frame),
               {**extra, 'time_ps': _time_ps(ts, fmt)})


# ── analyses on the active MONET trajectory ─────────────────────────────────

def bonded_pairs(symbols, positions, cell, pbc, mult=1.2):
    """Covalent bonds (i < j) and molecule labels with ASE natural cutoffs, as in the ASE molecule picker."""
    from ase import Atoms
    from ase.neighborlist import natural_cutoffs, neighbor_list
    from scipy.sparse import coo_matrix
    from scipy.sparse.csgraph import connected_components
    atoms = Atoms(symbols, positions=positions)
    if cell is not None and pbc is not None and np.any(pbc):
        atoms.set_cell(cell)
        atoms.set_pbc(pbc)
    cutoffs = [0.0 if s == 'X' else c for s, c in zip(symbols, natural_cutoffs(atoms, mult=mult))]
    i, j = neighbor_list('ij', atoms, cutoffs)
    keep = i < j
    pairs = np.unique(np.stack([i[keep], j[keep]], axis=1), axis=0) if keep.any() else np.empty((0, 2), dtype=int)
    graph = coo_matrix((np.ones(len(i)), (i, j)), shape=(len(atoms), len(atoms)))
    return pairs, connected_components(graph, directed=False)[1]


def build_universe(symbols, positions, cells=None, pbc=None, properties=None, bond_scale=1.2, ids=None):
    """MDAnalysis Universe (in memory) from MONET arrays.

    Atom i of the Universe is atom i of the MONET/ASE trajectory (index = MONET ID − 1). Residues come
    from the topology columns when present, otherwise from bonded molecules named by their formula.
    Bonds use the same covalent cutoffs as the ASE molecule selection, so fragments are identical.
    """
    mda = _require()
    from ase.data import atomic_masses, atomic_numbers
    from ase.geometry import cell_to_cellpar
    from MDAnalysis.coordinates.memory import MemoryReader
    n = len(symbols)
    properties = properties or {}
    periodic = cells is not None and pbc is not None and np.any(pbc)
    pairs, labels = bonded_pairs(symbols, positions[0], cells[0] if periodic else None, pbc if periodic else None, bond_scale)
    if 'resid' in properties:
        keys = list(zip(properties['resid'], properties.get('resname', ['RES'] * n)))
    else:
        order = {label: k for k, label in enumerate(dict.fromkeys(labels))}
        formulas = {}
        for atom, label in enumerate(labels):
            formulas.setdefault(label, []).append(symbols[atom])
        names = {}
        for label, members in formulas.items():
            counts = {sym: members.count(sym) for sym in dict.fromkeys(sorted(members, key=lambda sym: (sym != 'C', sym)))}
            names[label] = ''.join(f'{sym}{c if c > 1 else ""}' for sym, c in counts.items())[:8]
        keys = [(order[label] + 1, names[label]) for label in labels]
    residues = list(dict.fromkeys(keys))
    index = {key: k for k, key in enumerate(residues)}
    universe = mda.Universe.empty(n, n_residues=len(residues), atom_resindex=[index[key] for key in keys], trajectory=False)
    # ids are the MONET atom IDs (1-based in the original file), so `id 5` selects the same atom everywhere.
    universe.add_TopologyAttr('ids', np.arange(1, n + 1) if ids is None else np.asarray(ids, dtype=int))
    universe.add_TopologyAttr('names', properties.get('atomname', [f'{sym}{i + 1}' for i, sym in enumerate(symbols)]))
    universe.add_TopologyAttr('elements', symbols)
    universe.add_TopologyAttr('types', symbols)
    universe.add_TopologyAttr('masses', [atomic_masses[atomic_numbers[sym]] for sym in symbols])
    # Partial charges come from a charge column of the file; otherwise zeros keep charge-aware
    # analyses (e.g. LinearDensity) usable.
    universe.add_TopologyAttr('charges', np.asarray(properties['charge'], dtype=float) if 'charge' in properties else np.zeros(n))
    universe.add_TopologyAttr('resids', [key[0] for key in residues])
    universe.add_TopologyAttr('resnames', [key[1] for key in residues])
    universe.add_TopologyAttr('segids', ['SYSTEM'])
    universe.add_TopologyAttr('bonds', [tuple(map(int, pair)) for pair in pairs])
    boxes = None
    if periodic:
        opened = open_cells(cells, pbc, positions)
        boxes = {name: (np.array([cell_to_cellpar(cell) for cell in used], dtype=np.float32), box_axes(used))
                 for name, used in (('box', opened), ('cell', cells))}
        boxes['file'] = (boxes['box'][0], None)
    universe.load_new(np.array(positions, dtype=np.float32), format=MemoryReader,
                      dimensions=boxes['file'][0].copy() if periodic else None)
    universe.monet_molecules = labels
    # The cells as MONET read them (vectors and periodic axes), which `dimensions` cannot hold.
    universe.monet_cells = np.asarray(cells, dtype=float) if periodic else None
    universe.monet_pbc = np.asarray(pbc, dtype=bool) if periodic else None
    universe.monet_boxes = boxes
    universe.monet_axes = 'file'
    return universe


def box_axes(cells):
    """(rotations, shifts) that take the positions of every frame into the axes of its MDAnalysis box, or None.

    MDAnalysis stores the lengths and angles of a cell only and puts a along x and b in the xy plane. None means
    that this box has the lattice of the file as it is, so no rotation is needed.
    """
    from ase.geometry import cell_to_cellpar, cellpar_to_cell
    cells = np.asarray(cells, dtype=float)
    boxes = np.array([cellpar_to_cell(cell_to_cellpar(cell)) for cell in cells])
    steps = np.rint(boxes @ np.linalg.inv(cells))
    if np.abs(steps @ cells - boxes).max() < 1e-3:
        return None
    # A left-handed cell is replaced by −a, −b, −c (same lattice): a proper rotation keeps chirality and torsion signs.
    # Its atoms then have fractional coordinates in −1…0, hence the shift by one box.
    left = np.linalg.det(cells) < 0
    rotations = np.linalg.inv(np.where(left[:, None, None], -cells, cells)) @ boxes
    return rotations, np.where(left[:, None], boxes.sum(axis=1), 0.0)


def open_cells(cells, pbc, positions):
    """Cells for periodic distances: along the non-periodic directions, too long for any image to be the nearest.

    MDAnalysis treats every cell as periodic in all directions. A non-periodic vector is replaced by one perpendicular
    to the others and more than twice as long as the system. Fully periodic cells are returned as they are.
    """
    cells = np.asarray(cells, dtype=float)
    periodic = np.asarray(pbc, dtype=bool)
    if periodic.all():
        return cells
    low, high = np.min(positions, axis=(0, 1)), np.max(positions, axis=(0, 1))
    length = 2 * float(np.linalg.norm(high - low)) + 20
    out = cells.copy()
    for cell in out:
        basis = []
        for i in [*np.flatnonzero(periodic), *np.flatnonzero(~periodic)]:
            vector = cell[i].copy()
            for unit in basis:
                vector -= (vector @ unit) * unit
            vector /= np.linalg.norm(vector)
            basis.append(vector)
            if not periodic[i]:
                cell[i] = vector * length
    return out


def set_axes(universe, axes):
    """Choose the axes of the positions of all frames, and the MDAnalysis box that goes with them.

    'box'   axes of the MDAnalysis box, for periodic distances. Along non-periodic directions the box is longer than the
            cell of the file, so that it adds no images: do not use its volume (see volume_ratio).
    'cell'  as 'box', but with the lengths and the volume of the cell of the file.
    'file'  positions as in the file, for whatever is written to a file, compared between frames without superposition
            or measured along x, y, z.
    The positions differ only for cells that are not in the standard orientation.
    """
    if axes not in ('box', 'cell', 'file'):
        raise ValueError("axes must be 'box', 'cell' or 'file'")
    boxes = getattr(universe, 'monet_boxes', None)
    if boxes is not None and axes != universe.monet_axes:
        reader = universe.trajectory
        _turn(reader.coordinate_array, boxes[universe.monet_axes][1], back=True)
        dimensions, turn = boxes[axes]
        _turn(reader.coordinate_array, turn)
        reader.dimensions_array[:] = dimensions
        reader[0]
    universe.monet_axes = axes
    return universe


def _turn(positions, turn, back=False):
    """Apply (or undo) the rotations and shifts of box_axes to the positions of every frame, in place."""
    if turn is None:
        return
    for x, rotation, shift in zip(positions, *turn):
        x[:] = (x.astype(float) - shift) @ rotation.T if back else x.astype(float) @ rotation + shift


def volume_ratio(universe):
    """Mean volume of the cells of the file over that of the boxes used for periodic distances (1 for a fully periodic cell)."""
    dimensions = universe.monet_boxes['box'][0]
    return float(np.abs(np.linalg.det(universe.monet_cells)).mean()
                 / np.mean([abs(np.linalg.det(_lattice(d))) for d in dimensions]))


def topology_table(universe):
    """Per-atom identity as MDAnalysis sees it (index, name, element, resname, resid, fragment, mass)."""
    atoms = universe.atoms
    fragment = np.empty(len(atoms), dtype=int)
    for k, frag in enumerate(universe.atoms.fragments):
        fragment[frag.indices] = k
    return {
        'index': atoms.indices.tolist(), 'id': [int(v) for v in atoms.ids], 'name': [str(v) for v in atoms.names],
        'element': [str(v) for v in atoms.elements], 'resname': [str(v) for v in atoms.resnames],
        'resid': [int(v) for v in atoms.resids], 'fragment': fragment.tolist(),
        'mass': [round(float(v), 4) for v in atoms.masses],
        'n_bonds': len(universe.bonds), 'n_residues': len(universe.residues), 'n_fragments': len(universe.atoms.fragments),
    }


# Selection keywords that use periodic distances, and those that use the x, y, z of the file.
_NEAR = re.compile(r'\b(around|sphzone|sphlayer|isolayer)\b')
_ALONG = re.compile(r'\b(point|cyzone|cylayer|prop\s+(abs\s+)?[xyz])\b')


def selection_axes(selection):
    """Axes ('box' or 'file') in which a selection must be evaluated."""
    return 'box' if _NEAR.search(selection) else 'file'


def select(universe, selection):
    boxes = getattr(universe, 'monet_boxes', None)
    if boxes is not None and boxes['box'][1] is not None:
        wrong = (_NEAR if universe.monet_axes == 'file' else _ALONG).search(selection)
        if wrong:
            raise ValueError(f'"{wrong.group(0)}" cannot be used here: the cell of this trajectory is not in the standard orientation '
                             '(a along x, b in the xy plane), so MDAnalysis would select the wrong atoms. Select them by ID, name or residue.')
    try:
        group = universe.select_atoms(selection)
    except Exception as error:
        raise ValueError(f'Invalid MDAnalysis selection: {error}') from None
    return group


def rmsf(universe, selection, align=True):
    from MDAnalysis.analysis import align as mda_align, rms
    group = select(universe, selection)
    if not len(group):
        raise ValueError('The selection is empty.')
    if align:
        if len(group) < 3:
            raise ValueError('Alignment needs at least three atoms; disable alignment.')
        mda_align.AlignTraj(universe, universe, select=selection, in_memory=True).run()
        group = select(universe, selection)
    result = rms.RMSF(group).run()
    return group.indices.tolist(), result.results.rmsf.tolist()


def radius_of_gyration(universe, selection):
    """Mass-weighted radius of gyration of the selection per frame, with whole molecules when a cell is known.

    The complete molecules are rebuilt, not the selection alone: selected atoms need not be bonded to each
    other. MDAnalysis accepts radius_of_gyration(unwrap=True) but ignores it. The universe is not modified.
    """
    import monet_analysis
    group = select(universe, selection)
    if not len(group):
        raise ValueError('The selection is empty.')
    cells = getattr(universe, 'monet_cells', None)
    tree = None
    if cells is not None and len(universe.bonds):
        i, j = universe.bonds.indices.T
        tree = monet_analysis.bond_tree(len(universe.atoms), i, j)
    weights = group.masses / group.masses.sum()
    values = []
    for k, _ in enumerate(universe.trajectory):
        positions = universe.atoms.positions.astype(float)
        if tree is not None:
            monet_analysis.make_whole(positions, cells[k], tree, universe.monet_pbc)
        chosen = positions[group.indices]
        values.append(float(np.sqrt(weights @ ((chosen - weights @ chosen) ** 2).sum(axis=1))))
    return values


def hydrogen_bonds(universe, donors, hydrogens, acceptors, d_a_cutoff=3.0, angle=150.0, d_h_cutoff=1.2):
    from MDAnalysis.analysis.hydrogenbonds import HydrogenBondAnalysis
    set_axes(universe, 'box')
    for label, text in (('donor', donors), ('hydrogen', hydrogens), ('acceptor', acceptors)):
        if not len(select(universe, text)):
            raise ValueError(f'The {label} selection is empty.')
    analysis = HydrogenBondAnalysis(universe, donors_sel=donors, hydrogens_sel=hydrogens, acceptors_sel=acceptors,
                                    d_a_cutoff=d_a_cutoff, d_h_a_angle_cutoff=angle, d_h_cutoff=d_h_cutoff)
    analysis.run()
    counts = analysis.count_by_time().tolist()
    pairs = []
    index_of = {int(i): k for k, i in enumerate(universe.atoms.ids)}
    for donor, hydrogen, acceptor, count in analysis.count_by_ids()[:10].tolist():
        # count_by_ids reports atom ids (MONET IDs); results use 0-based trajectory indices.
        pairs.append({'donor': index_of[int(donor)], 'hydrogen': index_of[int(hydrogen)], 'acceptor': index_of[int(acceptor)],
                      'fraction': count / max(len(counts), 1)})
    return counts, pairs


# ── helpers of the MDAnalysis analyses (monet_analyses/mdanalysis.py) ─────────

def _group(universe, text, label, minimum=1):
    group = select(universe, text or 'all')
    if len(group) < minimum:
        raise ValueError(f'The {label} selection "{text}" contains {len(group)} atoms; at least {minimum} are needed.')
    return group


def _need_cell(universe, what):
    dims = universe.trajectory.ts.dimensions
    if dims is None or not np.all(np.asarray(dims[:3]) > 0):
        raise ValueError(f'{what} needs a periodic cell: apply or load one in "Crystal cell".')


def aligned_positions(universe, selection):
    """All positions after optimal superposition of `selection` on the first frame."""
    from MDAnalysis.analysis import align
    _group(universe, selection, 'alignment', 3)
    align.AlignTraj(universe, universe, select=selection, in_memory=True).run()
    return np.array([universe.atoms.positions.copy() for _ in universe.trajectory])
