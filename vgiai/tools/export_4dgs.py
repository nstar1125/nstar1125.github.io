"""Export a HARMONI2_recon stage-3 world orb (FreeTimeGS++ Gaussians) to the binary read by vgiai/index.html.

usage (HARMONI2_app env): python export_4dgs.py <scene> <out_stem> [--persons 2] [--min_opacity 0.02]
writes <out_stem>.bin (float16, N x 20) and <out_stem>.json (meta).

Per Gaussian, 5 RGBA16F texels:
  0: mean xyz (m, world: +Y up, floor y = 0), t0 (s)
  1: velocity xyz (m/s), temporal std (s)
  2: covariance c00 c01 c02 c11   (cm^2)
  3: covariance c12 c22 (cm^2), gate, opacity
  4: rgb (SH degree 0, 0..1), unused
x(t) = mean + velocity (t - t0);  alpha(t) = opacity (gate + (1 - gate) exp(-0.5 ((t - t0) / std)^2))
"""
import argparse, json, sys
from pathlib import Path
import numpy as np, torch

APP = Path("/workspace/HARMONI2_app")
sys.path.insert(0, str(APP / "HARMONI2_recon"))
ap = argparse.ArgumentParser()
ap.add_argument("scene"); ap.add_argument("out")
ap.add_argument("--persons", type=int, nargs="*", default=None)
ap.add_argument("--min_opacity", type=float, default=0.02)
a = ap.parse_args()
from utils.gaussians import load_world_scene  # noqa: E402
from utils.paths import scene_root, stage_dir  # noqa: E402
from utils.fileio import load_json  # noqa: E402

root = scene_root(a.scene); s1, s3 = stage_dir(root, 1), stage_dir(root, 3)
scene = load_world_scene(s3, "cpu", a.persons)
assert not scene.dynamic, "orbs with a world track are not supported yet"
gs = scene.gs
assert isinstance(gs.velocity_model, torch.nn.Parameter), type(gs.velocity_model)
with torch.no_grad():
    mean, vel, t0 = gs.means, gs.velocity_model, gs.times
    ts = torch.exp(gs.durations) if gs.max_duration == float("inf") else gs.max_duration / 6 * torch.sigmoid(gs.durations)
    gate = gs.gate()[:, :1]
    op = gs.opacities.sigmoid()
    q = torch.nn.functional.normalize(gs.quats, dim=-1); w, x, y, z = q.unbind(-1)      # gsplat: wxyz
    R = torch.stack([1 - 2 * (y * y + z * z), 2 * (x * y - w * z), 2 * (x * z + w * y),
                     2 * (x * y + w * z), 1 - 2 * (x * x + z * z), 2 * (y * z - w * x),
                     2 * (x * z - w * y), 2 * (y * z + w * x), 1 - 2 * (x * x + y * y)], -1).view(-1, 3, 3)
    S = gs.scales.exp()
    C = (R * (S * S)[:, None, :]) @ R.transpose(1, 2) * 1e4
    rgb = (0.5 + 0.28209479177387814 * gs.sh_0[:, 0]).clamp(0, 1)
    keep = op[:, 0] >= a.min_opacity
    rows = torch.cat([mean, t0, vel, ts, C[:, 0, 0:3], C[:, 1, 1:2], C[:, 1, 2:3], C[:, 2, 2:3], gate, op, rgb,
                      torch.zeros_like(op)], 1)[keep].numpy()
assert rows.shape[1] == 20 and np.isfinite(rows).all()
cams = load_json(s1 / "cameras.json")
T, fps = int(cams["num_frames"]), float(cams["fps"])
JJ = [np.load(s1 / "humans" / f"{p:02d}" / "smplx.npz")["joints"][:T] for p in scene.pids]
J = np.concatenate([j[:, 0] for j in JJ])
fwd = np.cross(JJ[0][:, 1] - JJ[0][:, 2], [0.0, 1.0, 0.0]).mean(0)      # (left hip - right hip) x up = facing direction
fwd = fwd / np.linalg.norm(fwd)
out = Path(a.out); out.parent.mkdir(parents=True, exist_ok=True)
rows.astype(np.float16).tofile(out.with_suffix(".bin"))
meta = dict(scene=root.name, count=int(len(rows)), floats_per_splat=20, dtype="float16", duration=(T - 1) / fps, fps=fps,
            center=[float(v) for v in J.mean(0)], facing=[float(fwd[0]), 0.0, float(fwd[2])], camera0_c2w=cams["cameras"][cams["views"][0]]["c2w"],
            camera0_K=cams["cameras"][cams["views"][0]]["K"],
            size=[cams["cameras"][cams["views"][0]]["width"], cams["cameras"][cams["views"][0]]["height"]])
out.with_suffix(".json").write_text(json.dumps(meta))
print(f"{len(rows)}/{len(keep)} Gaussians -> {out.with_suffix('.bin')} ({out.with_suffix('.bin').stat().st_size / 1e6:.1f} MB)",
      "tstd median", float(np.median(rows[:, 7])), "gate max", float(rows[:, 16].max()), "|v| p99", float(np.percentile(np.linalg.norm(rows[:, 4:7], axis=1), 99)))
