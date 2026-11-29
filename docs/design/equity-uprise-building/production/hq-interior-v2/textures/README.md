# Halo Globe Earth textures

Used only for the Floor 6 Halo Globe in `EU_HQ_Interiors_v2.blend` (packed into the file) and loaded by
`build_hq_interior_v2.py` → `halo_earth()`.

| File | Size | Use | Source |
| --- | --- | --- | --- |
| `earth-blue-marble.jpg` | 4096 × 2048 | surface colour (and its self-lit display glow) | NASA Blue Marble with shaded bathymetry, public domain (NASA Visible Earth) |
| `earth-water.png` | 1600 × 800 | ocean mask: glossier water, matte land (white = water) | derived from NASA data |
| `earth-topology.png` | 2048 × 1024 | relief for the surface bump (brighter = higher) | NASA/NOAA elevation, public domain |
| `earth-night.jpg` | 4096 × 2048 | kept for a future night-side mode; not wired | NASA Earth at Night / city lights, public domain |
| clouds | 2048 × 1024 | cloud shell | the repository's own `assets/img/globe/nasa-clouds-2048.webp` (NASA Visible Earth composite; the same still the World globe uses) |

The four files above were taken byte-for-byte from the `example/img/` folder of the npm package `three-globe@2.45.6`
(MIT-licensed code, by Vasco Asturiano). The package does not state where it got these images. They are identified here
as the widely redistributed NASA public-domain products listed above. Hashes are in `SHA256SUMS.txt`.

## Why not Cesium ion imagery

The owner asked for "the real Cesium ion globe". The live World and Halo globes do use Cesium ion, but its imagery
cannot be baked into this file:

- **Bing Maps aerial** (ion assets 2 and 3) and **Google Photorealistic 3D Tiles** (2275207) may not be cached, stored
  or copied. `workers/mccluster/src/world-ion.js` records those terms, and the Worker never keeps a tile.
- The ion account's **Community plan is for non-commercial use**.
- The ion token lives only in Worker `mccluster` and is issued per asset to signed-in members' browsers. This session
  has no token, and its network policy blocks `api.cesium.com`.

From orbital distance, which is what a globe this size shows, the World globe draws **NASA Blue Marble** (`js/action-globe.js`,
GIBS `BlueMarble_NextGeneration`). Ion terrain, aerial imagery and buildings only take over as the camera comes down to
street scale. This texture is therefore the same Earth the live globe shows at this scale. Live ion layers belong to the
runtime Halo console that `IA_F06_HALO_GLOBE` hands off to, never to a stored render.
