"""codanim: Call of Duty 4 death animations (cod4-better-anims) on the Point Blank SWAT skeletons.

  python make_codanim.py <xanim folder> <base_character.XMODEL_EXPORT>

Reads the mod's compiled xanims (xanim.py), poses the CoD body by forward kinematics, carries each bone's world turn onto
the matching Point Blank bone and writes ../assets/chars/<skeleton>/model.patch.glb: the clips only, named
"codanim:death:<name>" so the theater's death menu lists them under "codanim" and a hit never picks them.

[RECRIADO] the retarget: a bone's turn away from the CoD bind pose (base_character, the stock CoD4 rig) is applied to the
Point Blank bone's bind pose, with the two binds' limb directions lined up first (CoD binds the arms lower than PB). The
pelvis path is CoD's (tag_origin delta plus j_mainroot), scaled by the two pelvis heights and lifted once to stand on the floor. Each clip is turned about up so it starts facing forward.
"""
import json, math, os, re, struct, sys
import xanim

HERE = os.path.dirname(os.path.abspath(__file__))
WEB = os.path.normpath(os.path.join(HERE, '..', '..', '..', '..'))
OUT = os.path.join(HERE, '..', 'assets', 'chars')
SKELETONS = ('swat_male', 'swat_female')

# the mod's 21 files hold 13 body motions: the others are copies under a second name (frontspin moves the body as run_stumble)
CLIPS = {
    'pb_stand_death_legs': 'Legs', 'pb_stand_death_neckdeath': 'Neck', 'pb_stand_death_neckdeath_thrash': 'Neck, thrashing',
    'pb_stand_death_headchest_topple': 'Topple', 'pb_death_run_stumble': 'Run, stumble',
    'pb_death_run_back': 'Run, back', 'pb_death_run_left': 'Run, left', 'pb_death_run_right': 'Run, right',
    'pb_death_run_forward_crumple': 'Run, crumple', 'pb_crouchrun_death_drop': 'Crouch run, drop', 'pb_crouch_death_flip': 'Crouch, flip',
    'pb_crouch_death_clutchchest': 'Crouch, clutch chest', 'pb_crouch_death_fetal': 'Crouch, fetal',
}

# ---- CoD rig: body bones and parents (j_spine4 hangs on j_spineupper, j_head on j_neck: their helpers back_mid / neck sit on them) ----
COD_PARENT = {'j_mainroot': None, 'torso_stabilizer': 'j_mainroot', 'j_spinelower': 'torso_stabilizer', 'j_spineupper': 'j_spinelower',
              'j_spine4': 'j_spineupper', 'j_neck': 'j_spine4', 'j_head': 'j_neck'}
for s in ('le', 'ri'):
    COD_PARENT.update({f'j_clavicle_{s}': 'j_spine4', f'j_shoulder_{s}': f'j_clavicle_{s}', f'j_elbow_{s}': f'j_shoulder_{s}', f'j_wrist_{s}': f'j_elbow_{s}',
                       f'j_hip_{s}': 'j_mainroot', f'j_knee_{s}': f'j_hip_{s}', f'j_ankle_{s}': f'j_knee_{s}', f'j_ball_{s}': f'j_ankle_{s}'})
    for f in ('index', 'mid', 'ring', 'pinky', 'thumb'):
        COD_PARENT.update({f'j_{f}_{s}_1': f'j_wrist_{s}', f'j_{f}_{s}_2': f'j_{f}_{s}_1', f'j_{f}_{s}_3': f'j_{f}_{s}_2'})

# ---- Point Blank bone <- CoD bone, and the segment (PB from, to / CoD from, to) whose bind directions are lined up ----
MAP = {'Pelvis': ('j_mainroot', None), 'Spine1': ('j_spinelower', ('Spine1', 'Spine2', 'j_spinelower', 'j_spineupper')),
       'Spine2': ('j_spineupper', ('Spine2', 'Spine3', 'j_spineupper', 'j_spine4')), 'Spine3': ('j_spine4', ('Spine3', 'Neck', 'j_spine4', 'j_neck')),
       'Neck': ('j_neck', ('Neck', 'Head', 'j_neck', 'j_head')), 'Head': ('j_head', ('Neck', 'Head', 'j_neck', 'j_head'))}
for S, s in (('L', 'le'), ('R', 'ri')):
    MAP.update({f'{S} Clavicle': (f'j_clavicle_{s}', (f'{S} Clavicle', f'{S} UpperArm', f'j_clavicle_{s}', f'j_shoulder_{s}')),
                f'{S} UpperArm': (f'j_shoulder_{s}', (f'{S} UpperArm', f'{S} Forearm', f'j_shoulder_{s}', f'j_elbow_{s}')),
                f'{S} Forearm': (f'j_elbow_{s}', (f'{S} Forearm', f'{S} Hand', f'j_elbow_{s}', f'j_wrist_{s}')),
                f'{S} Hand': (f'j_wrist_{s}', (f'{S} Hand', f'{S} Middle1', f'j_wrist_{s}', f'j_mid_{s}_1')),
                f'{S} Thigh': (f'j_hip_{s}', (f'{S} Thigh', f'{S} Calf', f'j_hip_{s}', f'j_knee_{s}')),
                f'{S} Calf': (f'j_knee_{s}', (f'{S} Calf', f'{S} Foot', f'j_knee_{s}', f'j_ankle_{s}')),
                f'{S} Foot': (f'j_ankle_{s}', (f'{S} Foot', f'{S} Toe', f'j_ankle_{s}', f'j_ball_{s}')),
                f'{S} Toe': (f'j_ball_{s}', (f'{S} Foot', f'{S} Toe', f'j_ankle_{s}', f'j_ball_{s}'))})
    for P, c in (('Thumb', 'thumb'), ('Index', 'index'), ('Middle', 'mid'), ('Ring', 'ring'), ('Little', 'pinky')):
        for k in (1, 2, 3):
            a, b = (k, k + 1) if k < 3 else (2, 3)
            MAP[f'{S} {P}{k}'] = (f'j_{c}_{s}_{k}', (f'{S} {P}{a}', f'{S} {P}{b}', f'j_{c}_{s}_{a}', f'j_{c}_{s}_{b}'))

# flesh around each PB joint (m): a clip's first frame rests on the lowest padded joint; the rest follows the clip
PAD = {'Pelvis': .12, 'Spine1': .13, 'Spine2': .13, 'Spine3': .13, 'Neck': .08, 'Head': .1, 'Clavicle': .07, 'UpperArm': .06,
       'Forearm': .05, 'Hand': .04, 'Thigh': .09, 'Calf': .06, 'Foot': .05, 'Toe': .02}

# CoD game frame (forward +X, left +Y, up +Z) -> PB node space (forward +Y, left -X, up +Z)
C = ((0, -1, 0), (1, 0, 0), (0, 0, 1))
# base_character.XMODEL_EXPORT is exported turned: its left is +X; the game's is +Y
BIND_TURN = ((0, -1, 0), (1, 0, 0), (0, 0, 1))


# ---- math: quaternions (x, y, z, w), 3x3 matrices as row tuples ----
def qmul(a, b):
    ax, ay, az, aw = a; bx, by, bz, bw = b
    return (aw * bx + ax * bw + ay * bz - az * by, aw * by - ax * bz + ay * bw + az * bx, aw * bz + ax * by - ay * bx + az * bw, aw * bw - ax * bx - ay * by - az * bz)
def qconj(q): return (-q[0], -q[1], -q[2], q[3])
def qrot(q, v): return qmul(qmul(q, (v[0], v[1], v[2], 0.0)), qconj(q))[:3]
def qaxis(axis, rad): s = math.sin(rad / 2); return (axis[0] * s, axis[1] * s, axis[2] * s, math.cos(rad / 2))
def qnorm(q): l = math.sqrt(sum(v * v for v in q)); return tuple(v / l for v in q)
def slerp(a, b, t):
    d = sum(x * y for x, y in zip(a, b))
    if d < 0: b = tuple(-v for v in b); d = -d
    if d > .9995: return qnorm(tuple(x + (y - x) * t for x, y in zip(a, b)))
    th = math.acos(d); s = math.sin(th)
    return tuple((math.sin((1 - t) * th) * x + math.sin(t * th) * y) / s for x, y in zip(a, b))
def sub(a, b): return tuple(x - y for x, y in zip(a, b))
def dot(a, b): return sum(x * y for x, y in zip(a, b))
def cross(a, b): return (a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0])
def unit(a): l = math.sqrt(dot(a, a)); return tuple(x / l for x in a)
def qbetween(a, b):
    a, b = unit(a), unit(b); c = max(-1.0, min(1.0, dot(a, b))); ax = cross(a, b)
    if dot(ax, ax) < 1e-12: return (0.0, 0.0, 0.0, 1.0)
    return qaxis(unit(ax), math.acos(c))
def mv(m, v): return tuple(dot(r, v) for r in m)
def mq(m):
    """rotation matrix (rows) -> quaternion"""
    (a, b, c), (d, e, f), (g, h, i) = m; t = a + e + i
    if t > 0: s = math.sqrt(t + 1) * 2; q = ((h - f) / s, (c - g) / s, (d - b) / s, s / 4)
    elif a > e and a > i: s = math.sqrt(1 + a - e - i) * 2; q = (s / 4, (b + d) / s, (c + g) / s, (h - f) / s)
    elif e > i: s = math.sqrt(1 + e - a - i) * 2; q = ((b + d) / s, s / 4, (f + h) / s, (c - g) / s)
    else: s = math.sqrt(1 + i - a - e) * 2; q = ((c + g) / s, (f + h) / s, s / 4, (d - b) / s)
    return qnorm(q)
QC = mq(C)


def at(keys, f, lerp):
    ix, vals = keys
    if f <= ix[0]: return vals[0]
    if f >= ix[-1]: return vals[-1]
    j = max(k for k in range(len(ix)) if ix[k] <= f); t = (f - ix[j]) / (ix[j + 1] - ix[j])
    return lerp(vals[j], vals[j + 1], t)
vlerp = lambda a, b, t: tuple(x + (y - x) * t for x, y in zip(a, b))


# ---- CoD side ----
def cod_bind(path):
    """base_character bind, in the game frame: {bone: (world quat, position)}"""
    L = open(path, encoding='latin-1').read().splitlines()
    names = {int(m[1]): m[2].lower() for m in (re.match(r'BONE (\d+) -?\d+ "(.*)"', l) for l in L) if m}
    out = {}
    for i, l in enumerate(L):
        m = re.match(r'BONE (\d+)$', l)
        if not m or names.get(int(m[1])) not in COD_PARENT: continue
        v = {}
        for r in L[i + 1:i + 7]:
            k, _, rest = r.partition(' ')
            if k in ('OFFSET', 'X', 'Y', 'Z'): v[k] = tuple(float(x) for x in rest.replace(',', ' ').split())
        cols = [mv(BIND_TURN, v[k]) for k in 'XYZ']
        out.setdefault(names[int(m[1])], (mq(tuple(tuple(cols[c][r] for c in range(3)) for r in range(3))), mv(BIND_TURN, v['OFFSET'])))
    missing = [b for b in COD_PARENT if b != 'torso_stabilizer' and b not in out]
    if missing: raise SystemExit(f'{path}: no bind for {missing}')
    return out


def cod_pose(a, f, yaw, bind):
    """world quats of the CoD body bones and j_mainroot's position (game frame turned by yaw, inches) at frame f"""
    turn = qaxis((0, 0, 1), yaw); tag = turn; base = (0.0, 0.0, 0.0)
    d = a['delta']
    if d.get('rot'): tag = qmul(turn, at(d['rot'], f, slerp))
    if d.get('trans'): base = qrot(turn, at(d['trans'], f, vlerp))
    W = {}
    for b, p in COD_PARENT.items():
        W[b] = qmul(W[p] if p else tag, at(a['bones'][b]['rot'], f, slerp))
    tr = a['bones']['j_mainroot']['trans']
    s = at(tr, f, vlerp) if tr else (0.0, 0.0, 0.0)
    local = tuple(bind['j_mainroot'][1][i] + s[i] for i in range(3))  # the keys offset the bind place, in tag_origin's frame
    return W, tuple(base[i] + qrot(tag, local)[i] for i in range(3))


# ---- Point Blank side ----
class Glb:
    def __init__(self, path):
        b = open(path, 'rb').read(); n = struct.unpack('<I', b[12:16])[0]
        self.j = json.loads(b[20:20 + n]); bl = struct.unpack('<I', b[20 + n:24 + n])[0]; self.bin = b[28 + n:28 + n + bl]
    def first(self, ai):
        a = self.j['accessors'][ai]; bv = self.j['bufferViews'][a['bufferView']]
        k = {'VEC3': 3, 'VEC4': 4}[a['type']]
        return struct.unpack_from(f'<{k}f', self.bin, bv.get('byteOffset', 0) + a.get('byteOffset', 0))


class PbRig:
    def __init__(self, path, start_clip='Stand_DeathFrontA1'):
        g = Glb(path); j = g.j; self.nodes = j['nodes']
        self.parent = {c: i for i, nd in enumerate(self.nodes) for c in nd.get('children', [])}
        self.bindR = [tuple(nd.get('rotation', (0, 0, 0, 1))) for nd in self.nodes]
        self.T = [tuple(nd.get('translation', (0, 0, 0))) for nd in self.nodes]
        self.R = list(self.bindR)
        anim = next(a for a in j['animations'] if a['name'] == start_clip)
        for ch in anim['channels']:
            v = g.first(anim['samplers'][ch['sampler']]['output']); i = ch['target']['node']
            if ch['target']['path'] == 'rotation': self.R[i] = v
            elif ch['target']['path'] == 'translation': self.T[i] = v
        self.idx = {nd.get('name'): i for i, nd in enumerate(self.nodes)}
        self.order = []
        def walk(i):
            self.order.append(i)
            for c in self.nodes[i].get('children', []): walk(c)
        for r in j['scenes'][0]['nodes']: walk(r)
        self.root = self.idx['Root']
        under = set()
        def mark(i):
            under.add(i)
            for c in self.nodes[i].get('children', []): mark(c)
        mark(self.root)
        self.bones = [i for i in self.order if i in under and 'mesh' not in self.nodes[i] and 'Dummy' not in self.nodes[i].get('name', '') and self.nodes[i].get('name') != 'Pivot']
        self.bindW, self.bindP = self.fk(self.bindR, [tuple(nd.get('translation', (0, 0, 0))) for nd in self.nodes])
        # the floor: where the start pose's lowest padded joint rests
        _, P = self.fk(self.R, self.T)
        self.ground = min(P[i][2] - PAD[self.nodes[i]['name'].split(' ')[-1]] for i in self.bones if self.nodes[i]['name'].split(' ')[-1] in PAD)

    def fk(self, R, T):
        W = [None] * len(self.nodes); P = [None] * len(self.nodes)
        for i in self.order:
            p = self.parent.get(i)
            if p is None: W[i], P[i] = R[i], T[i]
            else: W[i] = qmul(W[p], R[i]); P[i] = tuple(x + y for x, y in zip(P[p], qrot(W[p], T[i])))
        return W, P


def retarget(pb, bind, offsets, a, f, yaw, scale):
    """local rotations of every PB bone, the Root translation as the clip has it, and the height of the lowest padded joint
    over the floor with that Root, at CoD frame f"""
    Wc, pos = cod_pose(a, f, yaw, bind)
    W = [None] * len(pb.nodes); R = list(pb.R)
    for i in pb.order:
        p = pb.parent.get(i); name = pb.nodes[i].get('name')
        if name in MAP:
            W[i] = qmul(qmul(QC, Wc[MAP[name][0]]), offsets[name])
            R[i] = qmul(qconj(W[p]), W[i]) if p is not None else W[i]
        else: W[i] = qmul(W[p], R[i]) if p is not None else R[i]
    root = tuple(v * scale for v in mv(C, pos))
    T = list(pb.T); T[pb.root] = root
    _, P = pb.fk(R, T)
    low = min(P[i][2] - PAD[pb.nodes[i]['name'].split(' ')[-1]] for i in pb.bones if pb.nodes[i]['name'].split(' ')[-1] in PAD)
    return R, root, low - pb.ground


def offsets_of(pb, bind):
    """per PB bone: the turn taking the CoD bone's bind frame (in PB space) to the PB bone's bind, limb directions lined up"""
    out = {}
    for name, (cb, aim) in MAP.items():
        i = pb.idx[name]; Wp = pb.bindW[i]
        if aim:
            pa, pz, ca, cz = aim
            d_pb = sub(pb.bindP[pb.idx[pz]], pb.bindP[pb.idx[pa]]); d_cod = mv(C, sub(bind[cz][1], bind[ca][1]))
            Wp = qmul(qbetween(d_pb, d_cod), Wp)
        out[name] = qmul(qconj(qmul(QC, bind[cb][0])), Wp)
    return out


def write(pb, clips, path):
    targets = sorted(set(pb.bones) | {pb.root}); node = {n: k for k, n in enumerate(targets)}
    data = bytearray(); views = []; accs = []
    def acc(vals, typ, minmax=False):
        flat = [x for v in vals for x in (v if isinstance(v, tuple) else (v,))]
        views.append({'buffer': 0, 'byteOffset': len(data), 'byteLength': len(flat) * 4}); data.extend(struct.pack(f'<{len(flat)}f', *flat))
        a = {'bufferView': len(views) - 1, 'componentType': 5126, 'count': len(vals), 'type': typ}
        if minmax: a['min'] = [min(vals)]; a['max'] = [max(vals)]
        accs.append(a); return len(accs) - 1
    anims = []
    for name, (times, rots, roots) in clips.items():
        ti = acc(times, 'SCALAR', True); samplers = []; chans = []
        for i in pb.bones:
            # one hemisphere per track, so the linear blend between keys never turns the long way
            track = [rots[0][i]]
            for fr in rots[1:]:
                q = fr[i]; track.append(q if dot(q, track[-1]) >= 0 else tuple(-v for v in q))
            samplers.append({'input': ti, 'output': acc(track, 'VEC4'), 'interpolation': 'LINEAR'})
            chans.append({'sampler': len(samplers) - 1, 'target': {'node': node[i], 'path': 'rotation'}})
        samplers.append({'input': ti, 'output': acc(roots, 'VEC3'), 'interpolation': 'LINEAR'})
        chans.append({'sampler': len(samplers) - 1, 'target': {'node': node[pb.root], 'path': 'translation'}})
        anims.append({'name': name, 'samplers': samplers, 'channels': chans})
    out = {'asset': {'version': '2.0', 'generator': 'codanim'}, 'nodes': [{'name': pb.nodes[n]['name']} for n in targets],
           'animations': anims, 'accessors': accs, 'bufferViews': views, 'buffers': [{'byteLength': len(data)}]}
    js = json.dumps(out, separators=(',', ':')).encode(); js += b' ' * (-len(js) % 4); data += b'\0' * (-len(data) % 4)
    with open(path, 'wb') as fh:
        fh.write(struct.pack('<4sII', b'glTF', 2, 28 + len(js) + len(data)))
        fh.write(struct.pack('<I4s', len(js), b'JSON')); fh.write(js); fh.write(struct.pack('<I4s', len(data), b'BIN\0')); fh.write(data)


if __name__ == '__main__':
    if len(sys.argv) != 3: raise SystemExit(__doc__.split('\n\n')[1])
    src, xmodel = sys.argv[1:]
    bind = cod_bind(xmodel)
    for skel in SKELETONS:
        pb = PbRig(os.path.join(WEB, 'public', 'assets', 'chars', skel, 'model.glb'))
        offsets = offsets_of(pb, bind)
        scale = pb.bindP[pb.idx['Pelvis']][2] / bind['j_mainroot'][1][2]
        clips = {}
        for file, label in CLIPS.items():
            a = xanim.load(os.path.join(src, file))
            W0, _ = cod_pose(a, 0, 0.0, bind)
            left = qrot(W0['j_mainroot'], (0, 0, 1))  # the root's Z axis is the body's left
            yaw = math.pi / 2 - math.atan2(left[1], left[0])
            frames = [retarget(pb, bind, offsets, a, f, yaw, scale) for f in range(a['frames'])]
            (x0, y0, _), lift = frames[0][1], -frames[0][2]  # starts where the actor stands, on the floor
            clips[f'codanim:death:{label}'] = ([f / a['fps'] for f in range(a['frames'])], [r for r, _, _ in frames], [(x - x0, y - y0, z + lift) for _, (x, y, z), _ in frames])
        os.makedirs(os.path.join(OUT, skel), exist_ok=True)
        path = os.path.join(OUT, skel, 'model.patch.glb')
        write(pb, clips, path)
        print(path, os.path.getsize(path), len(clips), 'clips')
