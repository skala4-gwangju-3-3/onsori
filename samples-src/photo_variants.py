"""Make "phone photo" versions of synthetic documents (가상 견본): desk background, perspective + rotation,
uneven light, optional glare, mild blur, warm cast, JPEG q70.
Usage: python3 photo_variants.py <kpi_images_dir> <samples_dir> <out_dir>   -> pNN.jpg + truth.json"""
import json, math, random, sys
from pathlib import Path
import numpy as np
from PIL import Image, ImageFilter

kpi_dir, samples_dir, out = Path(sys.argv[1]), Path(sys.argv[2]), Path(sys.argv[3])
out.mkdir(parents=True, exist_ok=True)
rng = random.Random(23)
truth_in = json.loads((kpi_dir / "truth.json").read_text())

SOURCES = [(kpi_dir / f"c0{i}.png", truth_in[f"c0{i}"]) for i in range(1, 10)] + [
    (samples_dir / "2-health.png", {"kind": "clear", "amount": 126540, "due": "2026-12-05"}),
    (samples_dir / "3-delivery.png", {"kind": "scam"}),
    (samples_dir / "4-job.png", {"kind": "clear", "amount": None, "due": "2026-12-03"}),
]
GLARE = {2, 7}  # indexes that get a glare spot


def perspective_coeffs(dst, src):
    """PIL PERSPECTIVE coefficients mapping output (dst) points to input (src) points."""
    a, b = [], []
    for (x, y), (u, v) in zip(dst, src):
        a += [[x, y, 1, 0, 0, 0, -u * x, -u * y], [0, 0, 0, x, y, 1, -v * x, -v * y]]
        b += [u, v]
    return np.linalg.solve(np.array(a, float), np.array(b, float)).tolist()


def desk(w, h):
    base = np.array([152, 112, 78], float)
    grain = np.sin(np.linspace(0, 40, h))[:, None] * 6 + np.random.default_rng(1).normal(0, 5, (h, w))
    img = base[None, None, :] + grain[:, :, None] * np.array([1.0, 0.8, 0.6])
    return np.clip(img, 0, 255)


truth = {}
for i, (src_path, t) in enumerate(SOURCES):
    doc = Image.open(src_path).convert("RGB")
    dw, dh = doc.size
    W, H = int(dw * 1.4), int(dh * 1.4)
    cx, cy = W / 2, H / 2
    ang = math.radians(rng.choice([-1, 1]) * rng.uniform(4, 8))
    corners = [(-dw / 2, -dh / 2), (dw / 2, -dh / 2), (dw / 2, dh / 2), (-dw / 2, dh / 2)]
    dst = []
    for k, (x, y) in enumerate(corners):
        # perspective: one edge slightly narrower (5-10%), plus small jitter
        squeeze = rng.uniform(0.05, 0.10) if k in (0, 1) else 0
        x = x * (1 - squeeze) + rng.uniform(-0.02, 0.02) * dw
        y = y + rng.uniform(-0.02, 0.02) * dh
        dst.append((cx + x * math.cos(ang) - y * math.sin(ang), cy + x * math.sin(ang) + y * math.cos(ang)))
    coeffs = perspective_coeffs(dst, [(0, 0), (dw, 0), (dw, dh), (0, dh)])
    warped = doc.transform((W, H), Image.PERSPECTIVE, coeffs, Image.BICUBIC)
    mask = Image.new("L", doc.size, 255).transform((W, H), Image.PERSPECTIVE, coeffs, Image.BICUBIC)
    canvas = Image.fromarray(desk(W, H).astype(np.uint8))
    canvas.paste(warped, (0, 0), mask)

    a = np.asarray(canvas, float)
    # uneven light: darker toward one side
    side = rng.choice(["left", "right", "top", "bottom"])
    ramp = np.linspace(1.0, rng.uniform(0.62, 0.75), W if side in ("left", "right") else H)
    if side in ("right", "bottom"): ramp = ramp[::-1]
    a *= ramp[None, :, None] if side in ("left", "right") else ramp[:, None, None]
    if i in GLARE:
        gx, gy, r = rng.uniform(0.3, 0.7) * W, rng.uniform(0.25, 0.6) * H, 0.12 * W
        yy, xx = np.mgrid[0:H, 0:W]
        g = np.exp(-(((xx - gx) ** 2 + (yy - gy) ** 2) / (2 * r * r)))
        a = a + g[:, :, None] * 70
    a *= np.array([1.05, 1.0, 0.9])  # warm cast
    img = Image.fromarray(np.clip(a, 0, 255).astype(np.uint8))
    img = img.filter(ImageFilter.GaussianBlur(rng.uniform(0.6, 1.0)))
    img.thumbnail((1600, 1600))
    name = f"p{i + 1:02d}"
    img.save(out / f"{name}.jpg", "JPEG", quality=70)
    truth[name] = {**t, "source": src_path.name, "glare": i in GLARE}

(out / "truth.json").write_text(json.dumps(truth, ensure_ascii=False, indent=2))
print(len(truth), "photos")
