"""Export a 4DAnyone reconstruction (native 4D Gaussians, checkpoints/latest.npz) to the binary read by vgiai/index.html.

usage (4DAnyone env): python export_4danyone.py <latest.npz> <out_stem> [--name Karina]
writes <out_stem>.bin (float16, N x 20) and <out_stem>.json (meta).

Same 5-texel layout as export_4dgs.py. A 4D Gaussian conditioned on time is a 3D Gaussian that moves linearly:
  mean(t) = xyz + velocity (t - t0), velocity = cov_xt / cov_tt, temporal std = sqrt(cov_tt), covariance = cov_xx - cov_xt cov_tx / cov_tt
so gate = 0 and the layout holds it exactly (colour: SH degree 0 only).

Two things differ from the FreeTimeGS++ export, both flagged in the meta:
  - most Gaussians live for less than one frame (median temporal std ~5 ms), so the viewer must step time on the frame
    grid ("snap_fps") and use the trained cut-off on the temporal weight ("marginal_threshold");
  - float16 cannot hold t0 to a fraction of a millisecond, so t0 = texel0.w (a float16 value) + texel4.w (the remainder).
"""
import argparse, json, sys
from fractions import Fraction
from pathlib import Path
import numpy as np, torch

ap = argparse.ArgumentParser()
ap.add_argument("model"); ap.add_argument("out")
ap.add_argument("--name", default="Karina")
ap.add_argument("--repo", default="/workspace/4DAnyone")
a = ap.parse_args()
sys.path.insert(0, a.repo)
from fdanyone.reconstruction.gaussian import C0, covariance4  # noqa: E402

d = np.load(a.model)
meta_in = json.loads(d["metadata"].tobytes().decode())
cfg, fps, times = meta_in["config"], float(Fraction(str(meta_in["fps"]))), np.asarray(meta_in["times"], np.float64)
s, cut = float(cfg["space_scale"]), float(cfg["marginal_threshold"])
g = {k: torch.from_numpy(d[k].astype(np.float32)) for k in d.files if k != "metadata"}
with torch.no_grad():
    cov, vel, var = covariance4(g["scale"], g["time_scale"], g["left"], g["right"])        # training units
    t0, ts = g["time"][:, 0].double(), var[:, 0].double().sqrt()
    op = g["opacity"][:, 0].sigmoid()
    # keep a Gaussian only if the renderer would draw it at some frame: temporal weight above the trained cut-off
    marg = torch.zeros(len(t0), dtype=torch.float64)
    for t in times:
        marg = torch.maximum(marg, torch.exp(-0.5 * ((t - t0) / ts) ** 2))
    keep = (marg > cut) & (op * marg.float() >= 0.004)
    mean, vel, C = g["xyz"] * s, vel * s, cov * (s * s * 1e4)                                # m, m/s, cm^2
    rgb = (0.5 + C0 * g["dc"][:, 0]).clamp(0, 1)
    t0c = t0.float().half().double()                                                         # float16 part of t0
    z = torch.zeros_like(op)
    rows = torch.stack([mean[:, 0], mean[:, 1], mean[:, 2], t0c.float(), vel[:, 0], vel[:, 1], vel[:, 2], ts.float(),
                        C[:, 0, 0], C[:, 0, 1], C[:, 0, 2], C[:, 1, 1], C[:, 1, 2], C[:, 2, 2], z, op,
                        rgb[:, 0], rgb[:, 1], rgb[:, 2], (t0 - t0c).float()], 1)[keep].numpy()
h = rows.astype(np.float16)
assert h.shape[1] == 20 and np.isfinite(h).all() and (h[:, 7] > 0).all(), "float16 overflow or zero temporal std"

cam = meta_in["cameras"][0]
c2w = np.linalg.inv(np.asarray(cam["w2c"], np.float64))
P = rows[:, :3]
center = np.median(P, 0)
fwd = c2w[:3, 3] - center; fwd[1] = 0; fwd /= np.linalg.norm(fwd)        # the source camera stands in front of the person
out = Path(a.out); out.parent.mkdir(parents=True, exist_ok=True)
h.tofile(out.with_suffix(".bin"))
meta = dict(scene=a.name, count=int(len(h)), floats_per_splat=20, dtype="float16", duration=float(times[-1]), fps=fps,
            snap_fps=fps, marginal_threshold=cut, center=[float(v) for v in center], facing=[float(fwd[0]), 0.0, float(fwd[2])],
            camera0_c2w=c2w.tolist(), camera0_K=cam["K"], size=[cam["width"], cam["height"]],
            source=f"4DAnyone step {meta_in['step']}")
out.with_suffix(".json").write_text(json.dumps(meta))
alive = [int(((np.exp(-0.5 * ((t - (rows[:, 3].astype(np.float64) + rows[:, 19])) / rows[:, 7]) ** 2)) > cut).sum()) for t in times]
print(f"{len(h)}/{len(keep)} Gaussians -> {out.with_suffix('.bin')} ({out.with_suffix('.bin').stat().st_size / 1e6:.1f} MB)")
print("alive per frame min/median/max", min(alive), int(np.median(alive)), max(alive), "| y range", P[:, 1].min(), P[:, 1].max(),
      "| |v| max", float(np.abs(rows[:, 4:7]).max()), "| ts min", float(rows[:, 7].min()), "| center", center, "facing", fwd)
