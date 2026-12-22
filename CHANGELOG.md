# Changelog

## 2.7.3 (2026-12-22)

This release corrects several wrong results, most of them in how periodic cells are handled. Repeat the analyses done with earlier versions if they used:

- the minimum image or *Fluctuations* in a skewed cell (hexagonal, triclinic, dodecahedral);
- MDAnalysis periodic distances in a cell not in the standard orientation, or periodic only in some directions (slabs, wires);
- *InterRDF* between groups that share atoms, or with *Exclude pairs within the same: residue* or *atom*;
- the radius of gyration of molecules split by the periodic boundary;
- the autocorrelation or the equilibration of the RMSD when atoms cross the boundary (turn on *Unwrap PBC (RMSD)*);
- *Wrap* on a partly periodic cell, or selections by residue or atom name on a file written by *Wrap* or *Unwrap*.

Corrections that change numerical results:

- Fixed: the minimum image was wrong in skewed cells (hexagonal, triclinic, dodecahedral) for distances beyond half the smallest cell width: fractional rounding does not always give the nearest image there. It affected *Fluctuations*, unwrapping and the distances measured in the viewer; bond lengths and orthorhombic cells were right. `monet_analysis.py` and `pbc.js` now give the exact image for any cell.
- Fixed: MDAnalysis *InterRDF* counted every atom as its own neighbour when the two groups share atoms (a false peak at r = 0 with the default options). *Exclude pairs within the same: residue* now leaves out the pairs of the same residue and nothing else (it removed other pairs, or did nothing, depending on the selection), and *atom* no longer removes pairs of different atoms when the groups differ. g(r) is normalised by the pairs actually counted.
- Fixed: the MDAnalysis radius of gyration was wrong for molecules split by the periodic boundary; they are now made whole first, also when only part of a molecule is selected. The *Radius of gyration* plugin had the same problem when a molecule was split in the first frame.
- New: *Unwrap PBC (RMSD)* in the Autocorrelation tab, for the autocorrelation and the equilibration of the RMSD (`unwrap=True` in the console and the MCP server). When it is off and atoms cross the boundary, a warning says that the RMSD contains jumps of a cell length.
- Fixed: *Wrap* and *Unwrap* dropped the residue, atom name, charge and other columns of the source, so selections such as `resname SOL` matched nothing in the new file. The columns are copied frame by frame, with the `source_frame`, `source_step` and `time_ps` tags.
- Fixed: *Wrap*, and the wrapped display of the viewer, moved atoms along non-periodic directions (a slab with `pbc="T T F"`).
- Fixed: periodic distances computed by MDAnalysis (RDF, contacts, hydrogen bonds, distances, torsions, dielectric constant …) were wrong when the cell was not in the standard orientation (a along x, b in the xy plane, right-handed), because MDAnalysis keeps only the cell lengths and angles. The positions are now rotated into its box for these analyses. Aligned trajectories, density grids, MSD components, the leaflet heights and the helix tilt stay in the axes of the file. The *Linear density* and the components of the dielectric constant follow the box axes, and a note says so. In such cells, selections that depend on the other set of axes (for example `prop z > 10` in an RDF, or `around` in an RMSD) stop with a message instead of picking the wrong atoms.
- Fixed: MDAnalysis treated partly periodic cells (a slab with `pbc="T T F"`) as periodic in every direction, so atoms on the two sides of a slab could appear close to each other through the vacuum. No image is added along a non-periodic direction any more. g(r), linear density and the dielectric constant are still normalised by the volume of the whole cell, vacuum included, and a note says so for g(r) and the dielectric constant.

Other changes:

- Fixed: a GROMACS GRO + XTC pair loaded the other way round (GRO as the file to import, XTC as the reference or in the cell-file field) imported only the single GRO frame and silently dropped the XTC. The pair is now swapped, so every XTC frame is imported with the GRO as its topology. This also works for TRR, DCD and NetCDF with a GRO or PDB.
- With *Input format: auto*, selecting an XTC, TRR, DCD or NetCDF file now shows the topology field (and hides the cell-file field, since these files carry their own box). The hint names the detected format.
- A cell file given with a GROMACS/MDAnalysis trajectory is reported as an error instead of being ignored. A GRO imported alone warns that it holds one structure and says how to load the trajectory.
- Fixed: *Atom-by-atom distances* returned no data with MDAnalysis 2.11, which moved the `AtomicDistances` array to `results.distances`. Both layouts are read.
- Fixed: an imported trajectory was labelled CPMD in the file information, because its `source_step=` tag matched the CPMD `STEP=` test (`xyz.js`, `monet_io.py`).

## 2.7.2 (2026-10-20)

A built-in user manual, in English and Italian, with pictures taken from the program.

- New: **Manual** button in the title bar. The launcher serves the manual at `/manual` (`?lang=en` or `?lang=it`; without it the page follows the language you used last, else the browser's) and its pictures at `/manual/img/`. It covers starting MONET, the formats, the viewer, cell and time axis, every ASE, MDAnalysis and MONET Custom analysis, the extraction and the QM inputs, the history and replay, plugins, the MCP server, troubleshooting and citing. The button is hidden when `index.html` is opened directly and in the Electron window, which have no launcher.
- New: `monet_manual.py` (a small Markdown reader, standard library only, that escapes everything it does not know), `manual/MANUAL.md`, `manual/MANUAL.it.md`, `manual/manual.css`, `manual/manual.js` and 41 pictures in `manual/img/`.
- New: `tools/make_manual_images.py` redraws the pictures from the running launcher with Playwright (day theme, 2x), from two synthetic trajectories written by `tools/manual_data.py` (an ethanol molecule with a start-up transient and a slowly rotating hydroxyl; 64 waters in a periodic box). `python tools/manual_data.py DIRECTORY` writes them for anyone who wants to repeat the steps.
- The manual explains every concept it uses and gives every analysis the same four parts: what it tells you, numbered steps, how to read the result and what to watch out for. A new *Key concepts* section covers the MONET ID, frames and the time axis, the cell and the minimum image, the active trajectory and the difference between the spread (SD) and the error of the mean (SEM); a workflow diagram links the sections in the order of a study, and equilibration now comes before the autocorrelation. New pictures: picking atoms with *Use selection*, the active trajectory after *Accept t\**, the plateau validation box, and the Sampling step after it.
- The manual's Markdown reader understands backslash escapes (`t\*` shows an asterisk).
- Tests: `tests/manual.cjs` checks the Markdown reader (nothing from the text becomes markup), that every picture exists and is used, that the English and Italian manuals have the same sections, tables, boxes and pictures, and the pages served by the launcher (language choice, picture names, 404 for anything outside `manual/img/`, no session token in the page).

## 2.7.1 (2026-10-03)

The 3D viewers gain tools to orient the structure and to pick molecules (orientation axes, views down x, y, z or a, b, c, cell on and off, full-window view), and a cell imported with the trajectory is kept in the ASE module and after the extraction.

- New viewer tools in the top-right corner of both 3D viewers (3D View and ASE): **x y z** (and **a b c** with a cell) look down that axis in the orthographic view, a second click looks from the other side; **⊹ axes** shows orientation axes (x, y, z and the cell vectors a, b, c) in the bottom-right corner that turn with the structure; **▣ cell** switches the cell box on and off (display only); **⛶** expands the viewer to the whole window (Esc restores it), the ASE viewer together with its trajectory player. The choices are remembered per viewer.
- Fixed: a cell imported with the trajectory (XYZ + CIF, POSCAR, PDB or CP2K `.cell`) no longer has to be loaded again in the ASE module. The extracted trajectory (`FULL_TRAJECTORY_EXTRACTED.xyz`, `SAMPLED_CONFIGURATIONS.xyz`) keeps each frame's extended XYZ `Lattice="…"` and `pbc="…"`, so the analyses that run on it after the extraction still have the cell. Both engines (`monet_io.py` and `xyz.js`) do this.
- *Crystal cell and periodic boundaries* now shows the source cell of the loaded trajectory: its parameters, periodic directions and the file it came from. It used to say "No manual cell" with the default 10 Å values. The cell is shown, not applied, so its vectors keep their original orientation. *Use source cell* shows it again.
- The viewer frame (`readFrame`, `frame` action) now reports the periodic flags `pbc` next to `lattice`.

## 2.7.0 (2026-09-28)

The remaining MDAnalysis analysis modules join the *MDAnalysis › Analyses* menu, and MONET now tells you what to cite: a References dialog (Chicago or BibTeX) for MONET, ASE, MDAnalysis and each analysis.

- New MDAnalysis analyses (`monet_analyses/mdanalysis.py`):
  - Structure: average structure and RMSD from it (`align.AverageStructure`, written as extended XYZ); bond–angle–torsion internal coordinates of one molecule (`bat.BAT`).
  - Interactions: site-specific RDF with the coordination number of each site (`rdf.InterRDF_s`); hydrogen-bond lifetime (`HydrogenBondAnalysis.lifetime`, continuous or intermittent) and autocorrelation with a multi-exponential fit (`HydrogenBondAutoCorrel`); water bridges between two selections (`WaterBridgeAnalysis`); contact maps (`distances.contact_matrix`).
  - Membranes, polymers and dielectrics (new category): leaflets and bilayer thickness (`leaflet.LeafletFinder`), persistence length (`polymer.PersistenceLength`), static dielectric constant (`dielectric.DielectricConstant`).
  - Proteins: Janin χ1/χ2 (`dihedrals.Janin`), helix geometry (`helix_analysis.HELANAL`).
  - Nucleic acids (new category): base-pair distances (`nucleicacids`: Watson–Crick, minor and major groove) and backbone torsions with the sugar pucker (`nuclinfo`). PDB and AMBER names such as `DA` or `RG3` are accepted.
  - PCA reports the cosine content of each component (`pca.cosine_content`); GNM offers `closeContactGNMAnalysis`.
- New: **ⓘ References** in the title bar and **ⓘ Cite** next to each analysis menu. They list the references to cite, separated into MONET, ASE and MDAnalysis, with the method references of each analysis as the libraries declare them. They are shown in Chicago (author-date) or BibTeX with `\cite{…}` keys, and can be copied or downloaded as `.bib`. The methods report lists the references of the steps it contains. The references live in `references.js`; the ASE analyses no longer repeat them as text.
- Partial charges: an extended XYZ `charge`, `charges` or `initial_charges` column, or the charges of an imported topology, reach MDAnalysis (they were zero before). The dielectric constant also accepts charges typed by element.
- `networkx` is now in `requirements.txt` (needed by `LeafletFinder`); the launchers install it at the next start.
- Not included: `encore`, `psa` and `waterdynamics` (deprecated since MDAnalysis 2.8 and removed in 3.0 in favour of MDAKits), `hole2` and `legacy.x3dna` (need the external HOLE and X3DNA programs).
- Tests: `tests/mda-analyses.cjs` compares every new analysis with MDAnalysis called directly or with a known answer (ideal helix, planar bilayer, rigid torsion, paired bases); `tests/references.cjs` checks that every built-in analysis has references and that the Chicago and BibTeX forms are well formed.

## 2.6.0 (2026-09-28)

The ASE analysis modules join MONET: *ASE › More analyses* now holds thirteen built-in analyses from ASE, chosen for molecular-dynamics trajectories.

- New (*ASE › More analyses*, `monet_analyses/ase.py`):
  - Self-diffusion coefficient per element or for the centre of mass of chosen atoms (`ase.md.analysis.DiffusionCoefficient`), with the spread between segments and the MSD curves. Periodic runs are unwrapped first. For a subset of atoms, MONET divides by the chosen atoms only; ASE divides by every atom of the element.
  - Energy, forces, kinetic temperature and pressure written in the file (extended XYZ calculator results, momenta and stress; CP2K `E =` in hartree), read with `ase.io`. Nothing is recomputed.
  - Every bond, angle or dihedral by element type (`ase.geometry.analysis.Analysis` on the first frame, values in every frame): distribution or mean per frame.
  - Molecules and species per frame, and bonds formed and broken between frames with a minimum lifetime, so that bonds flickering at the cutoff are not counted (`ase.neighborlist`, MONET bond cutoff).
  - Total or partial RDF (`ase.geometry.rdf.get_rdf`), space group along the trajectory (`ase.spacegroup.symmetrize`, spglib), dimensionality of the bonded network (`ase.geometry.dimensionality`), atomic layers (`ase.geometry.get_layers`).
  - Powder XRD and SAXS averaged over the frames with the Debye formula of `ase.utils.xrdebye`, computed from a distance histogram (it matches `XrDebye` to 0.1 %, and runs fast for thousands of atoms).
  - Bravais lattice and Niggli-reduced cell per frame (`ase.cell`), supercell trajectory (`ase.build.make_supercell`).
- `spglib` is now in `requirements.txt`, so the space group (structure summary and *Space group along the trajectory*) works without a separate install. The launchers install it at the next start.
- Plugin API: `ctx.images()` returns every analysed frame as `ase.Atoms` with the values stored in the file (energy, forces, stress, momenta, comment values).
- Changed: the *More analyses* tabs count built-in and plugin analyses separately.
- Not included, with the reason in README.md: ASE calculators, optimisers, MD engines, NEB, vibrations, phonons, thermochemistry, EOS, GA, the database and `utils.structure_comparator`. The structure comparator finds thermally displaced MD frames all different, so it cannot group them.
- Tests: `tests/ase-analyses.cjs` compares every analysis with ASE called directly or with a known answer.

## 2.5.0 (2026-09-28)

Motion on the structure: vibration arrows and thermal ellipsoids are drawn on the molecule in the ASE viewer, and atom groups picked in the viewer follow the bonds.

- New:
  - Vibration arrows (*Fluctuations & trends*): double-headed arrows on the structure show how the analysed items move, coloured like the map. Atoms: ± RMSF along the main displacement axis. Bonds: along the bond at both atoms, the SD shared in inverse proportion to the masses (for C–H mostly on the H). Angles: at the end atoms, in the angle plane (bending). Dihedrals: at the outer atoms, across the torsion plane. Arrow length is automatic (largest 1 Å) or a fixed magnification, and the arrows follow the atoms during playback.
  - Thermal ellipsoids on the structure (*More analyses › Thermal ellipsoids (ADP) → PDB* and *… in crystal axes → CIF*): the ellipsoids are drawn in the ASE viewer, not only written to the file, coloured by U<sub>eq</sub> or in element colours, with 50, 90 or 99 % probability and a magnification. They come back when you return to the tab.
  - Plugin API: a result can carry `ellipsoids` (atom index and Cartesian U in Å²), which MONET draws on the structure; the registry checks their shape. See `docs/plugins.md`. The thermal ellipsoids plugin still runs on older MONET releases.
- Changed:
  - Atom groups from the selection follow the bonds. When the picked atoms are not already bonded groups, **Use selection** writes every bond, angle or dihedral among them (first-frame connectivity, molecule bond cutoff, minimum image), so a carbon and its three hydrogens give the three C–H bonds instead of C–H plus H–H. Picks with no bond between them (an O···H contact) still form groups in pick order. Applies to *Fluctuations & trends*, the ASE bond, angle and dihedral panels and the autocorrelation groups.
- Fixes:
  - The crystal cell (CIF or other cell file, manual cell, or extended XYZ lattice) is drawn in the 3D view of *MONET Custom Functionalities* too; before, only the ASE viewer showed it.
  - *Fluctuations & trends* with *only the groups entered below*: a selection whose size was not a multiple of the group size (a carbon and two hydrogens for bonds) was rejected and nothing was computed. An empty groups field now takes the selected atoms, grouped by their bonds, and errors in the groups are shown next to the plot as well as in the status bar.
- Removed:
  - Polar plot (angles and dihedrals): the *custom values…* radius, with its text box and *Radial label* (default ΔEST (eV)). ΔE<sub>ST</sub> is a quantum-chemical result that MONET does not compute or use; the radius is the count per bin (stacked dots) or the frame index.

## 2.4.0 (2026-09-25)

- MCP server `monet_mcp.py` for AI assistants (Claude Desktop, Claude Code, Gemini CLI): open trajectories (with import of other formats), list and run every MONET, MDAnalysis and plugin analysis, select atoms, find bonded groups and derive trajectories, with atoms as MONET IDs, compact results (full data on request) and progress. It runs headless on files; reads only below `--data` folders and writes only into `--output`. Needs the optional `mcp` Python SDK (1.x or 2.x). Guide: `docs/mcp.md`.
- Fluctuations & trends:
  - Fix: the statistics table collapsed to zero height, so no row could be clicked and the time-series panel below (*Click a row of the table …*) stayed empty. The table is now shown (up to 320 px, scrollable) and clicking a row plots the time series with mean, ±SD and trend line.
  - Atoms: anisotropic displacement ellipsoids on the structure. The mean-square displacement tensor of each atom, in the axes of the first frame, is drawn as a translucent ellipsoid (50, 90 or 99 % probability, optional magnification), coloured like the map, with or without the atom colour map. U11 … U23 are added to the statistics CSV.
  - A failed calculation is reported next to the plot as well as in the status bar.
- New plugin `plugins/displacement_ellipsoids.py` (*MONET Custom Functionalities › More analyses*): thermal ellipsoids (anisotropic displacement parameters) from the trajectory, written as a PDB with `ANISOU` records (Cartesian axes of the first frame) or as a CIF with U^ij in the crystal axes (IUCr convention, P1) for Mercury, VESTA, Olex2, PyMOL or ORTEP. Table of U_eq, U_ij, principal RMS amplitudes and anisotropy.
- Plugin API: `ctx.atom_ids` gives the MONET ID of every atom, for labels in written files.
- The thermal ellipsoids plugin is self-contained: it also runs when copied into MONET 2.3.1 (it failed there with `AttributeError: module 'monet_analysis' has no attribute 'displacement_tensors'`). Long trajectories are aligned in blocks of 2000 frames.
- Failed analyses (MDAnalysis and *More analyses*) are shown in their panel: the reason in one line, the plugin file when a plugin failed, and the Python traceback folded below. The status bar gets only the one-line reason instead of the whole traceback.

## 2.3.1 (2026-09-24)

- 3D view without a trajectory: only the *Load a trajectory file to begin* message is shown. The viewer title, style menu and hints appear with the first frame, and the message no longer covers the header half-transparently.
- Fix: after switching from an analysis module back to the 3D view, the viewer could keep the resolution of the narrower layout and draw stretched atoms. Canvases and plots are now redrawn whenever the viewer area changes size.

## 2.3.0 (2026-09-24)

- Interface:
  - *MONET processing* is renamed *MONET Custom Functionalities* and holds the former *Custom analyses* tab. Its first sub-tab, *3D viewer & extraction*, is the 3D view; the other sub-tabs are the custom analyses.
  - The interface uses the system sans-serif font. Code, logs, consoles and QM input files use a monospace font, and numbers keep aligned digits.
  - The selected module tab and sub-tab are filled, bold and underlined, so the active one is clear.
- Large solvated systems (GROMACS/AMBER/CHARMM with 10⁴–10⁵ atoms), tested on an 87,403-atom protein–ligand–water system (XTC + GRO):
  - Fix: loading froze the page for minutes and used gigabytes. The atom-identity check looked every row of the atom table up with `find()` (quadratic) and drew a topology table row per atom. Atom tables now list the first 3,000 atoms (the viewer, the ID list and the selection tools reach the others); the topology table lists the first 3,000 atoms plus every mismatch.
  - Fix: *Analyse structure* built an n × n distance matrix (57 GiB at 87,000 atoms). The closest pair and the overlap count now use neighbour lists above 3,000 atoms, with the same results as before for smaller systems; the space group is skipped above 20,000 atoms.
  - New *Solvent* menu in both viewers: water and ions are found from the bonds (O with two H; monatomic ions bonded only to water; names are not needed) and can be hidden. A system of at least 3,000 atoms that is at least half solvent opens with water and ions hidden; the choice is display only, analyses and extraction keep every atom.
  - New *Keep only these atoms* field at import (MDAnalysis selection, e.g. `not resname SOL NA CL`): the protein and ligand of the 87,403-atom system make a 3,227-atom extended XYZ instead of 4.2 GB. Kept atoms keep their file order, the selection is written in the first frame and recorded in the analysis history and replay.
  - XTC/TRR import keeps the time of every frame (`time_ps=` in the comment line) and fills the time axis (MD time step in ps, 1 step per saved frame) when it is still empty.
- MDAnalysis PCA:
  - up to 10 principal components come back from one calculation, and the component list (variance, explained and cumulated %, mean ± std) chooses which projections are plotted; *Components plotted at first* sets how many are ticked;
  - a distribution chart shows the plotted projections on common bins;
  - configurations can be picked in three ways:
    - a projection window on one component, optionally combined with a second window on another component. Click a bar of the distribution to set it, or Shift-click to widen it;
    - the N lowest and highest projections of a component;
    - a frame list, typed or built by Shift-clicking the projection plot or with *+ shown frame*.

    A minimum spacing in frames (e.g. the ACF stride) keeps them independent. Picked frames are marked on the plot and listed; clicking a row shows that frame in the viewer.
  - *Write the selected configurations* saves them as extended XYZ, each comment line keeping `source_frame=`. *Use them for the extraction* makes them the active trajectory, and ↩ Full trajectory goes back.
- `subsample` also accepts an explicit `frames` list. It is recorded in the analysis history, in replay and in the methods report.
- A trajectory of picked, unevenly spaced frames has no time axis: MSD, VDOS and the autocorrelation ask for the full trajectory.
- Extraction from a derived trajectory (uncorrelated, cropped, PCA selection) writes `frame N source_frame=M` in FULL_TRAJECTORY_EXTRACTED.xyz and SAMPLED_CONFIGURATIONS.xyz, so every configuration can be traced to its frame in the original run. The Python, desktop and browser engines all do this; files without `source_frame=` are unchanged.
- Fix: a cell applied by hand or read from a cell file (e.g. a CIF) was dropped when a derived trajectory (uncorrelated, cropped, aligned, PCA selection) became active. It now follows the derived trajectory and comes back with ↩ Full trajectory, so plane-wave inputs (QE, VASP, CP2K, Qbox) keep it.

- Analysis registry and plugins (`monet_registry.py`, guide in `docs/plugins.md`):
  - an analysis is a Python function decorated with `@analysis`; MONET builds its form from the declared parameters, checks the values (ranges, choices, atoms inside the trajectory, unknown names), runs it on the active trajectory, plots the result (series, profile, matrix or table, with PNG/CSV export), logs it in the history and replays it with `replay.py`. No JavaScript or launcher change is needed.
  - plugins are loaded from `plugins/`, `~/.monet/plugins/`, the folders in `MONET_PLUGINS` and installed packages with the `monet.analyses` entry point; a plugin that fails to load is reported in the interface without stopping MONET.
  - ASE and MONET Custom Functionalities get a *More analyses* sub-tab when plugins are installed; two examples ship in `plugins/`: cell volume, mass density and lattice lengths per frame (ASE), and radius of gyration (Custom).
  - the MDAnalysis analyses moved into the registry (`monet_analyses/mdanalysis.py`); their form, menu and checks now come from Python, and MDAnalysis plugins join the same menu. Saved sessions and replay scripts using `mda_run` keep working.
  - new bridge actions `list_analyses` and `run_analysis`; the console accepts `run_analysis(analysis="custom.radius_of_gyration", params={...})` with MONET IDs.
  - analyses may write a file (e.g. the density grid) or a trajectory; the launcher offers it for download and, for trajectories, as the next active trajectory.
- Launcher:
  - calculations run on persistent Python workers (`ase_bridge.py --serve`): libraries and trajectory indexes stay loaded, so after the first request a frame read takes about 1 ms instead of about 0.5 s. A worker starts in the background when the launcher starts; a cancelled calculation stops its worker.
  - session files are deleted as soon as nothing uses them: released trajectories, derived copies (unwrapped, aligned, uncorrelated) once their download is gone, and job folders that produced nothing. Only the 40 newest downloads are kept.
  - the job limit is checked before a calculation starts, so a refused request no longer starts Python.
  - download links no longer contain the session token; the random download ID is the permission for that file.
- Desktop app (Electron): extraction now runs on the Python engine of the launcher (`monet_io.extract`) instead of a separate JavaScript copy, and ASE/MDAnalysis calls use the same persistent workers (`bridge-worker.js`). Gaussian inputs written by the desktop app use `%chk=s0.chk` like the other engines (they had an absolute local path). Electron is updated from 28 to 44. The desktop app needs Python 3 with numpy on PATH for extraction.
- Fixes and hardening:
  - the trajectory index cache moved from the shared temp folder to a per-user folder (`~/.cache/monet/index`, or `$MONET_CACHE_DIR`); cache files with unexpected content are ignored, and index files unused for 30 days are deleted.
  - element guessing for topologies without elements: atom names of standard residues (amino acids, nucleotides, water) use their first letter, so `CA` is a carbon, not calcium (`HG`, `NE`, `CD` likewise).
  - the aligned trajectory (MDAnalysis › Align) no longer breaks its extended-XYZ comment line when the selection contains double quotes.
  - *RMSD Matrix* no longer reports "truncated" when the trajectory has exactly the maximum number of frames.
  - module tabs and sub-tabs are announced as tabs to screen readers, with the selected one marked (`aria-selected`).
  - `renderer.js` (4,500 lines) is split into eight page scripts loaded in order (`app-core.js`, `app-workflow.js`, `app-analysis.js`, `app-geometry.js`, `app-mdanalysis.js`, `app-structure.js`, `app-history.js`, `app-start.js`); the code is moved unchanged. `tests/app-load.cjs` loads them as separate scripts, as a browser does, in browser and desktop modes. The README lists the source layout.
  - CI runs ruff (`ruff.toml`) and ESLint (`eslint.config.js`) with correctness rules only; the unused variables and imports they found are removed.
  - a test checks that the version is the same in `CITATION.cff`, `package.json`, the title bar and the changelog.
- Fix: *Remove drift* in MSD / Diffusion subtracted the centre of the selected atoms, so a single atom, ion or molecule lost the diffusion the MSD measures (MSD and D close to zero). It now subtracts the centre-of-mass motion of the whole system, with minimum-image steps across periodic boundaries. MSD and D computed earlier for small selections with this option on should be recomputed.

## 2.2.0 (2026-09-23)

- Plane-wave cards: a Cell section shows the structure cell (applied cell, cell file, trajectory lattice) and accepts a custom cell per code; the cell and positions are written in each code's native units (Qbox bohr; QE angstrom, bohr or alat, crystal positions; CP2K ABC/ALPHA_BETA_GAMMA or vectors, SCALED; VASP Direct or Cartesian).
- Fixed: a lattice from the loaded file (extended XYZ, or a CIF/cell file given at import) is now recognised on the Processing Options page without waiting for the launcher.
- Changed: CP2K writes ABC and ALPHA_BETA_GAMMA by default (vectors when the cell is not in the standard orientation).
- New units module (units.js, monet_units.py): CODATA 2018 bohr, atomic time and cell conversions shared by all QM inputs.
- QE frequencies: ph.x runs need a k-point mesh, so Γ-only becomes a 1×1×1 automatic mesh when ph.x is ticked.
- Processing Options: one settings card per quantum-chemistry code (Gaussian, ORCA, QE, VASP, CP2K, Qbox) with calculation type (SP, Opt, Opt+Freq, Freq, TD-DFT, MD, variable-cell relaxation), functional/method, basis or cutoff, dispersion, solvent, k-points and extra keywords; charge and multiplicities shared with a per-code override.
- Plane-wave codes need a cell: the applied crystal cell or the trajectory lattice, or the new "Isolated system: vacuum box" flag (configuration centred; QE assume_isolated='mt', CP2K Poisson MT, VASP dipole correction). Run is disabled otherwise.
- VASP: KPOINTS and POTCAR.spec written; POTCAR and exact NELECT assembled from a local POTCAR library (launcher, desktop app). QE: optional ph.x input for Γ phonons; input files end in .inp. CP2K: PBE0/B3LYP/HSE06 through ADMM.
- Changed: ORCA %maxcore defaults to 75 % of memory per core (was 100 %); the vacuum box is now centred on the configuration.
- Methods report: one line per quantum-chemistry code.
- Edited templates follow their file name, so changing the calculation type never moves an edit to another file.
- Equilibration: with several groups the text names the group that sets t₀ (the one that equilibrates last) and lists t₀ per group; the chart legend names it too.
- Equilibration on a derived trajectory: the text and the cropped trajectory's label give the frame number of the full trajectory, not only the frame of the active file.
- The ✂ production-window button is disabled while a calculation runs.
- Going back to step 1 and re-analysing the original file drops a derived (uncorrelated, cropped, aligned) trajectory: its time stride, sampling frequency and full-trajectory frame numbering no longer carry over.
- README: *Max lag (fs)* limits the ACF calculation and the τ fit and τ_int windows, not only the view.
- Autocorrelation: Sokal (default) and Geyer estimators of τ_int with its error; run length in units of τ with warnings; residual correlation g and N_eff of the sampled configurations.
- Changed: the default τ_int estimator is now Sokal's window (previously the first zero crossing), so τ_int, N_eff and the standard errors differ from 2.1; choose *first zero crossing* in the Autocorrelation tab to reproduce earlier results.
- Block averaging (Flyvbjerg–Petersen) chart under the ACF, with plateau detection.
- Detect equilibration (maximum N_eff, Chodera 2016) and crop to the production window.
- Plot-note SEMs use the same Sokal window as the ACF panel.
- Fix: markers, lag zoom and the player cursor now work on axes with values of 1,000 and above.
- Fix: activating the MDAnalysis aligned trajectory multiplies the MD steps per saved frame by the frame step it was written with, so later times (ACF, τ, MSD, VDOS, t₀) are no longer too small.
- Analysis history:
  - MONET keeps a text log of every step that changes a result: input files with SHA-256, cell, time axis, analyses with their parameters and key numbers, derived trajectories, extraction and exports;
  - it is autosaved in `~/.monet/sessions/` (launcher option `--sessions-dir`) and can be paused and resumed;
  - cleared analyses stay in the log, marked *cleared*.
- History drawer (History button or Ctrl+`):
  - a console shows every analysis as a readable call such as `acf(quantity="dihedral", groups=[[1, 2, 3, 4]], …)`;
  - click a line, edit it and press Enter to re-run it through its panel; the new step is linked to the original;
  - the History tab has filters, notes and a *final* mark.
- Sessions:
  - *Save session* downloads a ZIP with `session.json`, a methods report (Markdown, and Word when pandoc is installed) and `replay.py`;
  - *Open session* restores the log read-only until the trajectory with the same SHA-256 is loaded; while it stays read-only, no analysis runs;
  - opening a session starts a fork (a new creation time, `forked_from` the original), so it never overwrites the history it came from;
  - loading a trajectory offers its previous history.
- Methods report: software versions with citations, input checksums, the steps with their key numbers, and the reporting checklist of the workflow document pre-filled.
- `replay.py`: re-runs the logged analyses without the browser (`python replay.py --monet /path/to/MONET`), checks the input checksums and compares the logged raw numbers (τ, τ_int, t₀, D, frame counts, …), reporting every one that differs (`--rtol`, default 1e-6); steps without such numbers (e.g. bond lengths, whose report values are statistics) print `RAN` rather than a false `OK`. Session files are shareable and untrusted, so `replay.py` embeds their values only as safe literals or single-line comments, never as executable code.
- Fix: opening a saved session no longer overwrites the (possibly newer) autosave it was opened from once its trajectory is attached and autosave resumes — opening now forks the session first.
- Fix: an ASE step that is still running when *Open session*, a resume or a new trajectory load swaps the current session can no longer finish or fail onto an unrelated step of the newly current session; *Open session* is also disabled while an analysis is running.
- Fix: `replay.py` generation no longer splices in a source id that was never assigned in the script (e.g. a trajectory derived while the history was paused, or not logged) — the step is skipped with an explanatory comment instead of raising `NameError` when the script runs.
- Fix: bond/angle/dihedral series keys in the log and methods report are relabelled from file indices to MONET atom IDs (coordination labels keep the per-atom names from ASE).
- Fix: continuing a session (resume, or reattaching an opened session's trajectory) refreshes the logged software versions so the report reflects the current environment.

## 2.1.0

- Right-drag (or Shift-drag) moves the structure in both 3D viewers; right-click opens a selection menu instead of the browser menu.
- Selection tools in both viewers, on ASE neighbour lists when available: element, bonded neighbours, whole molecules, atoms within R Å, all, invert, centre view.
- Find bonds, angles and dihedrals by element pattern (`O H`, `H O H`, `C C O H`, `*` wildcard) and fill the geometry, autocorrelation or fluctuation inputs.
- Autocorrelation plateau: a τ typed by hand is drawn on the plot, the stride text gives t* and the effective spacing after rounding up to whole frames, and a warning appears when τ is below ~5 saved frames.
- Fix: with **centre selection** on, picking atoms no longer moves the structure; the atoms selected when the option is ticked stay centred (untick and tick again to re-centre).

## 2.0.0

First release of MONET 2 (browser app with a local Python launcher; the Electron window remains available for development).

- Day/night theme; plots and exports follow it.
- Fast trajectory engine (frame index, selective parsing), launcher uploads/jobs with progress and cancel, single-pass desktop extraction.
- Import of VASP, Quantum ESPRESSO (pw.x, cp.x), Qbox, ORCA, CP2K (DCD, `.cell`), CPMD `TRAJECTORY`, LAMMPS and more.
- Per-configuration inputs for Gaussian, ORCA, Qbox, QE, VASP and CP2K from editable templates.
- Kabsch RMSD, RMSD matrix, RDF, MSD/diffusion, VDOS, unwrapping, autocorrelation with τ and sampling stride; CSV export.
- Desktop Gaussian inputs now use a relative `%chk` file name, as the browser version always did.
- Folded 0–180° angle range; mean ± std (circular for angles) in plot legends and a distribution view.
- CIF/POSCAR/PDB files as a fixed cell for XYZ trajectories, and **Load cell from file** in the Crystal cell panel.
- Topology-free import of XTC/TRR/DCD/NetCDF (atoms as X); remove buttons for every selected file.
- Autocorrelation first; fitted plateau (optional offset c), validated decorrelation time t* and one-click uncorrelated trajectory that becomes the active one.
- Distribution plots with fits below the RMSD/bond/angle/dihedral time series.
- Trajectory player with live geometry and plot cursors; display and export wrapping of atoms or whole molecules into the cell.
- Normalised circular ACF, folded (period 180°) dihedral ACF, half-run default lag range.
- Gaussian, von Mises and two-Gaussian fits of distributions; correlation-corrected standard error of the mean and R in plot notes.
- Dot-histogram and polar (half/full circle) distribution plots with custom radial values and reference angles.
- Structure analysis step before extraction, collapsible workflow panel, larger ASE viewer; faster 3D viewers with five representation styles.
- XTC/TRR/DCD/NetCDF/GRO/PDB via MDAnalysis, every ASE-readable format, MDAnalysis selections.
- Separate ASE, MDAnalysis and custom-analysis tabs before MONET processing; ASE structure summary and coordination numbers; 20 MDAnalysis analyses including the pairwise RMSD matrix; atom-identity check across MONET, ASE and MDAnalysis.
- Fluctuations and trends of atoms, bonds, angles and dihedrals, mapped as colours on the molecule; colour maps, orientation and titles for RMSD matrices.
- Double-click launchers (`start_monet.command`, `start_monet.bat`), conda `environment.yml`, `CITATION.cff` and MIT `LICENSE`.

## 1.0.5 (2019)

Original MONET: extraction of selected atoms every N frames from CPMD/CP2K XYZ trajectories, average structure and Gaussian inputs.
