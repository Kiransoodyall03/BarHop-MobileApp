#!/usr/bin/env python3
# recolor-logo.py — recolour the two in-app BarHop logos to the "Sodium Light"
# palette (src/theme/colors.ts).
#
# Regenerates assets/logo-on-light.png AND assets/logo-on-dark.png from the
# ORIGINAL light logo. (The shipped dark logo is the light one with its ink
# flat-filled near-white, which left a dark-teal fringe around every letter, so
# it is never used as a source.) Opaque pixels are classed by HSV:
#
#   spill   coral #E63A5B -> orange #F4720F ramp    -> flat amber #F2A93B
#   liquid  pink drink in the glass (#E3C5CD)       -> amber hue, same S and V (#E3D7C5)
#   ink     dark teal #033947 (wordmark + outline)  -> #1C1712 (light) / #F4EEE4 (dark)
#   glass   pale cyan glass body, near-white specks -> unchanged
#   fringe  anti-aliased edges between the above    -> un-mixed into the two neighbouring
#           colours it is a blend of, then re-mixed from their new colours
#
# Alpha never changes (it is strictly 0/255 in the source). The launcher/store
# icons (assets/icon.png, android-icon-*.png, splash-icon.png) are never read or
# written: only the two in-app logos were recoloured.
#
# ── How to run ──────────────────────────────────────────────────────────────
# From the repo root, with Pillow and numpy installed (pip install pillow numpy):
#
#    python scripts/recolor-logo.py                       # DRY RUN — classify, self-check, print stats
#    python scripts/recolor-logo.py --preview sheet.png   # + write an old-vs-new contact sheet
#    python scripts/recolor-logo.py --confirm             # back up the originals once, write both logos
#    python scripts/recolor-logo.py --restore             # DRY RUN of a restore
#    python scripts/recolor-logo.py --restore --confirm   # copy the backups back over both logos
#
# Colours (6-digit hex, '#' optional):
#    --spill F2A93B        spill on both logos (the dark theme's `primary`)
#    --light-spill <hex>   spill on the light logo only (defaults to --spill)
#    --light-ink 1C1712    ink on the light logo (the light theme's `text`)
#    --dark-ink F4EEE4     ink on the dark logo (the dark theme's `text`)
#
# Backups: the first --confirm copies each logo to assets/<name>.neon-sunset.png
# and no run ever overwrites a backup. Every run reads the original artwork from
# the backups when they exist, so re-running with other colours is safe. Nothing
# is written unless every self-check passes: the source is 1058x293 RGBA with
# binary alpha and the expected colour-class counts (within 1%), and each output
# keeps the source alpha exactly and has no coral or teal pixels left.

import argparse
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parent.parent
ASSETS = ROOT / 'assets'
LIGHT = ASSETS / 'logo-on-light.png'
DARK = ASSETS / 'logo-on-dark.png'
SIZE = (1058, 293)  # width, height; BarHopLogo.tsx's ASPECT_RATIO is 1058 / 293

TRANSPARENT = -1
SPILL, LIQUID, INK, GLASS, WHITE, FRINGE, MATTE = range(7)
CLASSES = (SPILL, LIQUID, INK, GLASS, WHITE)  # the solid colours a fringe pixel can be a blend of
NAMES = {SPILL: 'spill', LIQUID: 'liquid', INK: 'ink', GLASS: 'glass',
         WHITE: 'white', FRINGE: 'fringe', MATTE: 'matte'}
# Measured on the original light logo. A source more than 1% off is not the expected artwork.
EXPECTED = {SPILL: 46412, LIQUID: 9364, INK: 26967, GLASS: 26112, WHITE: 407, FRINGE: 8250}
# The artwork was cut out of a white background with binary alpha, so edge pixels
# next to transparency are blends with that white (the "matte").
MATTE_RGB = np.array([255.0, 255.0, 255.0])

# Contact sheet: each logo on the background and surface of its own theme.
PREVIEW_BGS = (('light', 'background', '#FAF6EF'), ('light', 'surface', '#FFFFFF'),
               ('dark', 'background', '#14110D'), ('dark', 'surface', '#1E1914'))
CROP = (600, 150, 760, 260)  # x0, y0, x1, y1: where the spill leaves the glass
HEADER_PX = 312              # SwipeScreen header logo: 104 dp at 3x


def hex_rgb(value):
    """'F2A93B' or '#F2A93B' -> (242, 169, 59)."""
    s = value.strip().lstrip('#')
    if len(s) != 6 or any(c not in '0123456789abcdefABCDEF' for c in s):
        raise argparse.ArgumentTypeError(f'expected a 6-digit hex colour, got {value!r}')
    return tuple(int(s[i:i + 2], 16) for i in (0, 2, 4))


def hex_str(rgb):
    return '#%02X%02X%02X' % tuple(int(round(c)) for c in rgb)


def rel(path):
    try:
        return path.resolve().relative_to(ROOT).as_posix()
    except ValueError:
        return str(path)


def backup_of(logo):
    return logo.with_name(logo.stem + '.neon-sunset.png')


def source_of(logo):
    """The original artwork: the backup once one exists, else the logo itself."""
    backup = backup_of(logo)
    return backup if backup.exists() else logo


def load(path):
    with Image.open(path) as im:
        mode = im.mode
        rgba = np.array(im.convert('RGBA'))
    return rgba, mode


# ── Colour maths ────────────────────────────────────────────────────────────

def to_hsv(rgb):
    """RGB floats 0..255, shape (..., 3) -> (hue in degrees [0, 360), saturation, value)."""
    c = np.asarray(rgb, dtype=np.float64) / 255.0
    r, g, b = c[..., 0], c[..., 1], c[..., 2]
    mx = c.max(axis=-1)
    d = mx - c.min(axis=-1)
    safe = np.where(d > 0, d, 1.0)
    h = np.where(mx == r, ((g - b) / safe) % 6.0,
                 np.where(mx == g, (b - r) / safe + 2.0, (r - g) / safe + 4.0))
    h = np.where(d > 0, h * 60.0, 0.0)
    s = np.where(mx > 0, d / np.where(mx > 0, mx, 1.0), 0.0)
    return h, s, mx


def from_hsv(h, s, v):
    """Inverse of to_hsv; returns RGB floats 0..255."""
    h6 = (np.asarray(h, dtype=np.float64) % 360.0) / 60.0
    i = np.floor(h6).astype(np.int64) % 6
    f = h6 - np.floor(h6)
    p, q, t = v * (1 - s), v * (1 - s * f), v * (1 - s * (1 - f))
    r = np.choose(i, [v, q, p, p, t, v])
    g = np.choose(i, [t, v, v, q, p, p])
    b = np.choose(i, [p, p, t, v, v, q])
    return np.stack([r, g, b], axis=-1) * 255.0


def with_hue(rgb, hue):
    """Same saturation and value, new hue."""
    _, s, v = to_hsv(rgb)
    return from_hsv(np.full_like(s, hue), s, v)


def coral_teal(rgba):
    """Opaque pixels that still look coral (H 320-15) or teal (H 170-215) with S > 0.3."""
    h, s, _ = to_hsv(rgba[..., :3][rgba[..., 3] == 255])
    coral = int(((s > 0.3) & ((h >= 320) | (h <= 15))).sum())
    teal = int(((s > 0.3) & (h >= 170) & (h <= 215)).sum())
    return coral, teal


# ── Classify, un-mix, recolour ──────────────────────────────────────────────

def classify(rgba):
    """Per pixel: TRANSPARENT, one of CLASSES, or FRINGE (every other opaque pixel)."""
    opaque = rgba[..., 3] == 255
    h, s, v = to_hsv(rgba[..., :3])
    spill = opaque & ((h >= 330) | (h < 40)) & (s >= 0.55) & (v >= 0.75)
    liquid = opaque & ((h >= 320) | (h < 40)) & (s >= 0.08) & (s < 0.30) & (v >= 0.75) & ~spill
    ink = opaque & (h >= 170) & (h <= 215) & (s >= 0.50) & (v <= 0.45)
    glass = opaque & (h >= 150) & (h <= 215) & (s < 0.12) & (v >= 0.85)
    white = opaque & (s < 0.06) & (v >= 0.93) & ~glass
    label = np.full(opaque.shape, TRANSPARENT, dtype=np.int8)
    label[opaque] = FRINGE
    for k, mask in ((SPILL, spill), (LIQUID, liquid), (INK, ink), (GLASS, glass), (WHITE, white)):
        label[mask] = k  # the five masks are disjoint by construction
    return label


def unmix(rgb, label):
    """Explain every FRINGE pixel as a blend of two neighbouring colours.

    Candidates are the mean original colour of each class present in the
    pixel's 5x5 neighbourhood (7x7 when that holds fewer than two), plus the
    white matte when the window touches transparency or as the partner of a
    lone class. For a pair (A, B) the weight is the projection of P onto the
    A-B line, w = clamp((P-B).(A-B) / |A-B|^2, 0, 1); the pair whose blend
    w*A + (1-w)*B lands closest to P wins.
    """
    ys, xs = np.nonzero(label == FRINGE)
    n = len(ys)
    kind = np.empty((n, 2), dtype=np.int64)
    base = np.empty((n, 2, 3))
    weight = np.empty(n)
    error = np.empty(n)
    for i, (y, x) in enumerate(zip(ys.tolist(), xs.tolist())):
        cands = []
        for r in (2, 3):
            win = (slice(max(0, y - r), y + r + 1), slice(max(0, x - r), x + r + 1))
            win_label, win_rgb = label[win], rgb[win]
            cands = [(k, win_rgb[win_label == k].mean(axis=0))
                     for k in CLASSES if (win_label == k).any()]
            if (win_label == TRANSPARENT).any():
                cands.append((MATTE, MATTE_RGB))
            if len(cands) >= 2:
                break
        if not cands:
            abort(f'fringe pixel at ({x}, {y}) has no classified neighbour within 3 px.')
        if len(cands) == 1:
            cands.append((MATTE, MATTE_RGB))
        p = rgb[y, x]
        best = None
        for j in range(len(cands)):
            for k in range(j + 1, len(cands)):
                (ka, a), (kb, b) = cands[j], cands[k]
                d = a - b
                dd = float(d @ d)
                w = 1.0 if dd == 0 else min(1.0, max(0.0, float((p - b) @ d) / dd))
                e = float(np.linalg.norm(p - (w * a + (1 - w) * b)))
                if best is None or e < best[0]:
                    best = (e, ka, a, kb, b, w)
        error[i], kind[i, 0], base[i, 0], kind[i, 1], base[i, 1], weight[i] = best
    return {'ys': ys, 'xs': xs, 'kind': kind, 'base': base, 'weight': weight, 'error': error}


def compose(src, label, mix, spill, ink):
    """One recoloured logo: class pixels mapped, fringe re-mixed, alpha copied."""
    rgb = src[..., :3].astype(np.float64)
    spill = np.asarray(spill, dtype=np.float64)
    ink = np.asarray(ink, dtype=np.float64)
    hue = float(to_hsv(spill)[0])

    def recolour(kinds, colours):
        out = colours.copy()
        out[kinds == SPILL] = spill
        out[kinds == INK] = ink
        liquid = kinds == LIQUID
        out[liquid] = with_hue(colours[liquid], hue)
        return out  # GLASS, WHITE, MATTE (and transparent pixels) keep their colour

    out = recolour(label, rgb)
    w = mix['weight'][:, None]
    a = recolour(mix['kind'][:, 0], mix['base'][:, 0])
    b = recolour(mix['kind'][:, 1], mix['base'][:, 1])
    out[mix['ys'], mix['xs']] = w * a + (1 - w) * b
    result = src.copy()
    result[..., :3] = np.clip(np.rint(out), 0, 255).astype(np.uint8)
    return result


# ── Self-checks ─────────────────────────────────────────────────────────────

def check_source(rgba, mode, label, name):
    problems = []
    height, width = rgba.shape[:2]
    if mode != 'RGBA':
        problems.append(f'{name} is {mode}, expected RGBA')
    if (width, height) != SIZE:
        problems.append(f'{name} is {width}x{height}, expected {SIZE[0]}x{SIZE[1]}')
        return problems
    levels = np.unique(rgba[..., 3]).tolist()
    if not set(levels) <= {0, 255}:
        problems.append(f'{name} alpha is not binary ({len(levels)} levels)')
    for k, expected in EXPECTED.items():
        got = int((label == k).sum())
        if abs(got - expected) > 0.01 * expected:
            problems.append(f'{name}: {got} {NAMES[k]} pixels, expected {expected} +/- 1% '
                            '(not the original Neon Sunset artwork?)')
    return problems


def check_output(rgba, src, name):
    problems = []
    if not np.array_equal(rgba[..., 3], src[..., 3]):
        problems.append(f'{name}: alpha differs from the source')
    coral, teal = coral_teal(rgba)
    if coral or teal:
        problems.append(f'{name}: {coral} coral and {teal} teal pixels left')
    return problems


def check_backup_candidate(rgba, mode, src, name):
    """A logo about to be backed up must still be an original (coral spill, same mask)."""
    problems = []
    if mode != 'RGBA' or rgba.shape != src.shape:
        return [f'{name} is not a {SIZE[0]}x{SIZE[1]} RGBA image']
    if not np.array_equal(rgba[..., 3], src[..., 3]):
        problems.append(f'{name}: alpha mask differs from the original light logo')
    coral, _ = coral_teal(rgba)
    if coral < 10000:
        problems.append(f'{name}: only {coral} coral pixels; it looks already recoloured, '
                        'so it is not backed up (restore the original first)')
    return problems


def abort(message):
    print(f'\nABORTED: {message}\nNothing was written.', file=sys.stderr)
    sys.exit(1)


# ── Preview ─────────────────────────────────────────────────────────────────

def load_font(size):
    try:
        return ImageFont.load_default(size=size)
    except (TypeError, OSError, ImportError):
        return ImageFont.load_default()


def on_bg(rgba, bg):
    image = Image.fromarray(rgba)
    return Image.alpha_composite(Image.new('RGBA', image.size, bg), image).convert('RGB')


def hstack(images, gap, fill):
    out = Image.new('RGB', (sum(im.width for im in images) + gap * (len(images) - 1),
                            max(im.height for im in images)), fill)
    x = 0
    for im in images:
        out.paste(im, (x, 0))
        x += im.width + gap
    return out


def write_preview(path, old_light, old_dark, new_light, new_dark, colours):
    canvas, ink = '#6E6E6E', '#FFFFFF'
    margin, gap, caption_h, header_h = 24, 18, 34, 64
    title, caption = load_font(22), load_font(17)
    pairs = {'light': (old_light, new_light), 'dark': (old_dark, new_dark)}
    rows = []  # (caption, original, new)

    for theme, role, bg in PREVIEW_BGS:
        old, new = pairs[theme]
        rows.append((f'{theme} logo on {role} {bg}', on_bg(old, bg), on_bg(new, bg)))

    x0, y0, x1, y1 = CROP
    for theme, bg in (('light', '#FAF6EF'), ('dark', '#14110D')):
        old, new = pairs[theme]
        zoom = [on_bg(im, bg).crop(CROP).resize(((x1 - x0) * 4, (y1 - y0) * 4),
                                                Image.Resampling.NEAREST) for im in (old, new)]
        rows.append((f'{theme} logo, 4x nearest-neighbour crop x {x0}-{x1}, y {y0}-{y1}, on {bg}',
                     *zoom))

    small = (HEADER_PX, round(HEADER_PX * SIZE[1] / SIZE[0]))
    for theme in ('light', 'dark'):
        bgs = [bg for t, _, bg in PREVIEW_BGS if t == theme]
        strips = [hstack([on_bg(im, bg).resize(small, Image.Resampling.LANCZOS) for bg in bgs],
                         gap, canvas) for im in pairs[theme]]
        rows.append((f'{theme} logo at swipe-header size ({HEADER_PX} px = 104 dp at 3x), '
                     f'on {" | ".join(bgs)}', *strips))

    col_w = max(max(left.width, right.width) for _, left, right in rows)
    height = header_h + sum(caption_h + max(l.height, r.height) + gap for _, l, r in rows) + margin
    sheet = Image.new('RGB', (margin * 3 + col_w * 2, height), canvas)
    draw = ImageDraw.Draw(sheet)
    draw.text((margin, 14), 'ORIGINAL (Neon Sunset)', fill=ink, font=title)
    draw.text((margin * 2 + col_w, 14), 'NEW (Sodium Light): ' + colours, fill=ink, font=title)
    y = header_h
    for text, left, right in rows:
        draw.text((margin, y + 8), text, fill=ink, font=caption)
        y += caption_h
        sheet.paste(left, (margin, y))
        sheet.paste(right, (margin * 2 + col_w, y))
        y += max(left.height, right.height) + gap
    sheet.save(path)


# ── Main ────────────────────────────────────────────────────────────────────

def restore(confirm):
    print('Restore the Neon Sunset originals from their backups:')
    for logo in (LIGHT, DARK):
        backup = backup_of(logo)
        if not backup.exists():
            print(f'  {rel(logo)}: no backup at {rel(backup)}; left as is')
        elif confirm:
            logo.write_bytes(backup.read_bytes())
            print(f'  restored {rel(logo)} from {rel(backup)} (backup kept)')
        else:
            print(f'  would restore {rel(logo)} from {rel(backup)}')
    if not confirm:
        print('\nDRY RUN - nothing restored. Re-run with --restore --confirm to restore.')


def parse_args():
    parser = argparse.ArgumentParser(
        description='Recolour assets/logo-on-light.png and assets/logo-on-dark.png to the '
                    'Sodium Light palette. Dry run unless --confirm is given.')
    parser.add_argument('--confirm', action='store_true',
                        help='back up the originals once, then write both logos')
    parser.add_argument('--preview', metavar='PNG', type=Path,
                        help='write an original-vs-new contact sheet to this path')
    parser.add_argument('--restore', action='store_true',
                        help='copy the *.neon-sunset.png backups back (needs --confirm)')
    parser.add_argument('--spill', type=hex_rgb, default=hex_rgb('F2A93B'),
                        help='spill colour on both logos (default F2A93B)')
    parser.add_argument('--light-spill', type=hex_rgb, default=None,
                        help='spill colour on the light logo only (default: --spill)')
    parser.add_argument('--light-ink', type=hex_rgb, default=hex_rgb('1C1712'),
                        help='ink on the light logo (default 1C1712)')
    parser.add_argument('--dark-ink', type=hex_rgb, default=hex_rgb('F4EEE4'),
                        help='ink on the dark logo (default F4EEE4)')
    return parser.parse_args()


def main():
    args = parse_args()
    if args.restore:
        restore(args.confirm)
        return
    if args.preview is not None:
        preview = args.preview.resolve()
        if preview == ASSETS.resolve() or ASSETS.resolve() in preview.parents:
            abort('--preview must point outside assets/.')

    light_spill = args.light_spill or args.spill
    light_src_path, dark_src_path = source_of(LIGHT), source_of(DARK)
    print(f'Source artwork: {rel(light_src_path)}')

    src, mode = load(light_src_path)
    label = classify(src)
    print('\n  class     pixels  expected')
    for k, expected in EXPECTED.items():
        got = int((label == k).sum())
        print(f'  {NAMES[k]:<8} {got:>7}  {expected:>8}  ({(got - expected) / expected:+.2%})')
    problems = check_source(src, mode, label, rel(light_src_path))
    if problems:
        abort('\n  '.join(['source check failed:'] + problems))

    rgb = src[..., :3].astype(np.float64)
    mix = unmix(rgb, label)
    pairs = {}
    for ka, kb in mix['kind'].tolist():
        key = '+'.join(sorted((NAMES[ka], NAMES[kb])))
        pairs[key] = pairs.get(key, 0) + 1
    err = mix['error']
    print(f'\nFringe: {len(err)} pixels un-mixed. Pairs: '
          + ', '.join(f'{k} {v}' for k, v in sorted(pairs.items(), key=lambda kv: -kv[1])))
    print('  blend error (RGB distance): median %.1f  p90 %.1f  p99 %.1f  max %.1f'
          % (np.median(err), np.percentile(err, 90), np.percentile(err, 99), err.max()))

    outputs = {
        LIGHT: compose(src, label, mix, light_spill, args.light_ink),
        DARK: compose(src, label, mix, args.spill, args.dark_ink),
    }
    colours = (f'spill {hex_str(light_spill)} / {hex_str(args.spill)}, '
               f'ink {hex_str(args.light_ink)} / {hex_str(args.dark_ink)}')
    print(f'\nNew colours (light / dark): {colours}')
    problems = []
    for logo, out in outputs.items():
        problems += check_output(out, src, rel(logo))
        coral, teal = coral_teal(out)
        print(f'  {rel(logo)}: alpha {"identical" if np.array_equal(out[..., 3], src[..., 3]) else "CHANGED"}, '
              f'{coral} coral, {teal} teal pixels')
    if problems:
        abort('\n  '.join(['output check failed:'] + problems))

    if args.preview is not None:
        old_dark, _ = load(dark_src_path)
        write_preview(args.preview, src, old_dark, outputs[LIGHT], outputs[DARK], colours)
        print(f'\nPreview written to {args.preview}')

    if not args.confirm:
        print('\nDRY RUN - no logo written. Re-run with --confirm to back up the originals '
              'and write both logos.')
        return

    # Back up first (all checks before any copy), then write.
    to_back_up = [logo for logo in (LIGHT, DARK) if not backup_of(logo).exists()]
    problems = []
    for logo in to_back_up:
        rgba, logo_mode = load(logo)
        problems += check_backup_candidate(rgba, logo_mode, src, rel(logo))
    if problems:
        abort('\n  '.join(['backup check failed:'] + problems))
    for logo in to_back_up:
        with open(backup_of(logo), 'xb') as f:  # 'x': never overwrite a backup
            f.write(logo.read_bytes())
        print(f'Backed up {rel(logo)} -> {rel(backup_of(logo))}')
    for logo in (LIGHT, DARK):
        if logo not in to_back_up:
            print(f'Backup already present: {rel(backup_of(logo))} (kept)')
    for logo, out in outputs.items():
        Image.fromarray(out).save(logo, format='PNG', optimize=True)
        print(f'Wrote {rel(logo)}')


if __name__ == '__main__':
    main()
