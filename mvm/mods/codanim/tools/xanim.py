"""Call of Duty 4 compiled xanim (file version 17): per bone local rotation and translation keys.

Layout (worked out against Blender XANIM_EXPORTs of the same clips, which it reproduces to 1e-4):
  u16 version, u16 frames, u16 bones, u8 flags (1 looping: one frame more, 2 delta), u8 asset type, u16 fps
  delta (tag_origin): rotation [u16 n, frame indices, n x i16 z], translation (below)
  bit masks of ceil(bones / 8) bytes: flip, then simple (rotation about z only, one i16)
  bone names (zero-terminated)
  per bone: rotation [u16 n, frame indices, n x (3 x i16 x, y, z | 1 x i16 z)], w = +sqrt(1 - |xyz|^2)
            translation [u16 n; n = 1: 3 x f32; n > 1: frame indices, u8 small, f32 min[3], f32 size[3], n x 3 x (u8 | u16)]
  notetracks: u8 n, n x (name zero-terminated, u16 frame)
Frame indices are u8 (u16 past 255 frames), left out when n is 0, 1 or every frame. Values are /32767; a quantized
translation is min + size * q / (255 | 65535), an offset from the bone's bind place in its parent's frame.
"""
import math, struct


def load(path):
    b = open(path, 'rb').read(); o = 0
    def take(fmt):
        nonlocal o
        v = struct.unpack_from('<' + fmt, b, o); o += struct.calcsize('<' + fmt); return v
    ver, nf, nb, flags, _type, fps = take('HHHBBH')
    if ver != 17: raise ValueError(f'{path}: xanim version {ver}, not 17')
    if flags & 1: nf += 1
    def frames(n):
        if n <= 1: return [0][:n]
        if n == nf: return list(range(n))
        return list(take(f'{n}{"B" if nf <= 255 else "H"}'))
    def trans():
        n = take('H')[0]
        if n == 0: return None
        if n == 1: return [0], [take('3f')]
        ix = frames(n); small = take('B')[0]; mn = take('3f'); sz = take('3f'); d = 255 if small else 65535
        return ix, [tuple(mn[k] + sz[k] * q[k] / d for k in range(3)) for q in (take('3B' if small else '3H') for _ in range(n))]
    delta = {}
    if flags & 2:
        n = take('H')[0]
        if n: ix = frames(n); delta['rot'] = (ix, [quat(0, 0, take('h')[0] / 32767) for _ in range(n)])
        delta['trans'] = trans()
    mlen = (nb + 7) // 8
    _flip = b[o:o + mlen]; simple = b[o + mlen:o + 2 * mlen]; o += 2 * mlen
    names = []
    for _ in range(nb):
        e = b.index(b'\0', o); names.append(b[o:e].decode('latin-1')); o = e + 1
    bones = {}
    for i, name in enumerate(names):
        n = take('H')[0]; ix = frames(n); s = (simple[i >> 3] >> (i & 7)) & 1
        rot = [quat(0, 0, take('h')[0] / 32767) if s else quat(*(v / 32767 for v in take('3h'))) for _ in range(n)]
        bones[name] = {'rot': (ix, rot) if n else None, 'trans': trans()}
    notes = []
    for _ in range(take('B')[0]):
        e = b.index(b'\0', o); name = b[o:e].decode('latin-1'); o = e + 1; notes.append((name, take('H')[0]))
    return {'frames': nf, 'fps': fps, 'delta': delta, 'bones': bones, 'notes': notes}


def quat(x, y, z):
    return (x, y, z, math.sqrt(max(0.0, 1 - x * x - y * y - z * z)))
