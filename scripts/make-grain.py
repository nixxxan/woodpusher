# Generates public/grain.png: a seamless, subtle wood-grain alpha texture
# (procedural noise stretched along one axis). Run: python -I scripts/make-grain.py
import numpy as np
from PIL import Image
rng = np.random.default_rng(7)
W, H = 256, 256
def tile_noise(fx, fy):
    # sum of random-phase sinusoids that tile exactly in a WxH square
    out = np.zeros((H, W))
    y, x = np.mgrid[0:H, 0:W]
    for _ in range(40):
        kx = rng.integers(0, fx + 1); ky = rng.integers(1, fy + 1)
        ph = rng.uniform(0, 2 * np.pi); amp = 1.0 / (1 + ky * 0.15)
        out += amp * np.sin(2 * np.pi * (kx * x / W + ky * y / H) + ph)
    return out
n = tile_noise(2, 60) + 0.35 * tile_noise(6, 140)
n += 0.25 * rng.standard_normal((H, W))
n = (n - n.min()) / (n.max() - n.min())
alpha = (np.clip(n - 0.35, 0, 1) / 0.65 * 255).astype(np.uint8)
img = np.zeros((H, W, 4), np.uint8)
img[..., 0], img[..., 1], img[..., 2], img[..., 3] = 235, 200, 150, alpha
Image.fromarray(img, "RGBA").transpose(Image.Transpose.ROTATE_90).save("public/grain.png", optimize=True)
print("ok")
