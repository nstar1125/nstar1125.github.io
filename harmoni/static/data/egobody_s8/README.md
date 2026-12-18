# egobody_s8 — packed scene for the interactive viewer

Each file holds the whole sequence: the ball-passing clip shown as `egobody_s8` on the page
(EgoBody `recording_20220215_S21_S22_01`, 3 Kinect views, source frames 4151–4396; HARMONI demo folder
`demo_egobody/egobody_scene9`).

| File | Frames | Size |
| --- | --- | --- |
| `scene_30fps.bin` | 246 at 30 fps (every source frame) | 6.1 MB |
| `scene_15fps.bin` | 123 at 15 fps (every 2nd source frame) — the one the page loads | 4.2 MB |
| `scene.bin` | 50 at 6 fps (every 5th source frame) | 2.9 MB |

All cover the same 8.2 s, in the same world frame, in the same format. The 15 fps file is the 30 fps reconstruction with every 2nd frame;
the 6 fps file is a separate reconstruction that agrees with it to about a centimetre.
Of the 6.1 MB, 1.5 MB is the point cloud and 4.6 MB the people.

| Part | Content |
| --- | --- |
| Point cloud | about 360,000 points, **static**: one cloud for all frames, people removed (per pixel, the median over time of the non-human samples), thinned to a 2 cm grid |
| People | 2 SMPL-X meshes per frame, 10,475 vertices, 20,908 faces (one index list for all) |
| Cameras | 3, static: intrinsics and pose |

World frame: metres, **y up**, floor at y = 0, origin on the floor between the two people, who stand along x;
the cameras are on the +z side. Camera poses are camera-to-world with the camera looking down its −z (three.js / OpenGL).
No rotation is needed in the viewer.

Read it with `static/js/scene_codec.js` (`loadScene(url, onProgress)`); the result is described at the top of that file.
Colours are 8-bit sRGB; three.js wants linear vertex colours (`srgbToLinear`). A point size of about 2.2 × `points.spacing`
closes the gaps in three.js' `PointsMaterial`.

## File layout

Little-endian.

| Bytes | Content |
| --- | --- |
| 0–3 | `HSC1` |
| 4–7 | uint32: length `J` of the header |
| 8 … 8+J | header, JSON (UTF-8) |
| rest | gzip stream; decompressed, it is the **body** |

Header fields: `fps`, `frames`, `points {count, spacing, origin, step, pos, col}`,
`humans {count, vertices, origin, step, pos, faces {count, data}, colors}`, `cameras {width, height, list[{name, color, K, c2w}]}`.
`pos`, `col` and `data` are `[offset, length]` into the body. `K` is `[fx, fy, cx, cy]` for a `width` × `height` image;
`c2w` is 16 numbers, row-major.

A **residual block** of `n` values is `n` low bytes followed by `n` high bytes; each 16-bit value is zigzag-coded
(`value = (z >>> 1) ^ -(z & 1)`).

| Section | Encoding |
| --- | --- |
| `points.pos` | residual block of 3·N values, ordered `[axis][point]`. Per axis, the running sum gives the integer `q`; coordinate = `origin + step · q` (step 2 mm). Points are in Morton order. |
| `points.col` | 3·N bytes, `[channel][point]`; per channel, the running sum modulo 256 |
| `humans.faces.data` | residual block of 3·F values; the running sum gives the vertex indices |
| `humans.pos` | residual block of 3·T·P·V values, ordered `[axis][frame][person][vertex]`. The running sum along the vertices gives the change since the previous frame; adding it to the previous frame's `q` (zero before the first frame) gives this frame's `q`; coordinate = `origin + step · q` (step 0.25 mm) |

Vertices are renumbered (a walk over the mesh, so neighbours in the list are neighbours on the body); the faces use the
new numbers. They are not in SMPL-X order.

Error against the unpacked reconstruction: at most 0.125 mm for the people, 1 mm for the points.

## Rebuilding

Scripts are in `/workspace/data1/harmoni_video/viewer/`. `build_scene.py` (6 fps, two inference chunks) and
`build_scene30.py` (30 fps, twelve chunks) align the chunks and build the static cloud, the people and the cameras;
`pack.py OUT_DIR [--scene NPZ] [--fps 30] [--stride 2] [--voxel 0.02] [--hstep 0.00025]` writes the file.
From the 30 fps scene, `--stride 2` gives 15 fps in 4.2 MB, `--stride 3` 10 fps in 3.5 MB, and `--hstep 0.0005`
(0.25 mm error) 30 fps in 5.3 MB.
