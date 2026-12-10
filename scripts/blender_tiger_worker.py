"""
Headless Blender 4.2 LTS worker executed remotely on Modal (NVIDIA L4 GPU + 8 vCPU + 16 GB RAM).
Builds an anatomically sculpted 250 kg Bengal tiger (Panthera tigris tigris):
  1. High-resolution lofted & sculpted feline musculature welded via 0.008 m OpenVDB voxel remesh
     + corrective smooth + decimation (~32k watertight triangles)
  2. Clean Smart UV layout + Cycles L4 GPU raytraced Ambient Occlusion & 3D Object-Space bake
     composited into an art-directed 2048x2048 Bengal pelage, tapered fur-serrated vertical stripes,
     ivory countershading, facial markings, and white back-ear ocelli texture
  3. 33-bone symmetric quadruped armature with rolling Scapula bones and smooth 4-bone skinning
  4. 48-keyframe (1.60s @ 30fps) 4-beat lateral-sequence "ProwlWalk" cycle solved via exact
     2-bone analytical limb IK for zero-bob flat ground stance and digitigrade wrist flexion
  5. Cycles L4 GPU 4-angle + stride-pose QA contact sheet (1920x1440) + binary GLB export
"""

import math
import os
import sys
import bpy
import bmesh
import numpy as np
from mathutils import Euler, Matrix, Quaternion, Vector


def parse_cli_args():
    argv = sys.argv
    if "--" in argv:
        argv = argv[argv.index("--") + 1 :]
    else:
        argv = []
    out_glb = "/tmp/bengal_tiger.glb"
    out_sheet = "/tmp/tiger_contact_sheet.png"
    for i, arg in enumerate(argv):
        if arg == "--out-glb" and i + 1 < len(argv):
            out_glb = argv[i + 1]
        elif arg == "--out-sheet" and i + 1 < len(argv):
            out_sheet = argv[i + 1]
    return out_glb, out_sheet


def enable_cycles_gpu():
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    prefs = bpy.context.preferences
    cprefs = prefs.addons["cycles"].preferences
    gpu_enabled = False
    for backend in ("OPTIX", "CUDA"):
        try:
            cprefs.compute_device_type = backend
            cprefs.get_devices()
            devices = [d for d in cprefs.devices if d.type in (backend, "CUDA", "OPTIX")]
            if devices:
                for d in cprefs.devices:
                    d.use = True
                scene.cycles.device = "GPU"
                gpu_enabled = True
                print(f"[Cycles] Enabled {backend} GPU devices: {[d.name for d in devices]}")
                break
        except Exception as exc:
            print(f"[Cycles] Backend {backend} probe skipped: {exc}")
    if not gpu_enabled:
        scene.cycles.device = "CPU"
        print("[Cycles] Falling back to CPU device")


def clear_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def smoothstep(e0, e1, x):
    t = np.clip((x - e0) / (e1 - e0 + 1e-12), 0.0, 1.0)
    return t * t * (3.0 - 2.0 * t)


def add_lofted_tube(name, stations, ring_segments=36):
    """
    Create a closed lofted anatomical BMesh from stations:
      (center_vec, rx, rz_top, rz_bot, slab_factor, cheek_flare)
    """
    bm = bmesh.new()
    rings = []
    n = len(stations)
    centers = [Vector(s[0]) for s in stations]

    tangents = []
    for i in range(n):
        if i == 0:
            t = centers[1] - centers[0]
        elif i == n - 1:
            t = centers[-1] - centers[-2]
        else:
            t = centers[i + 1] - centers[i - 1]
        if t.length < 1e-6:
            t = Vector((0.0, 1.0, 0.0))
        tangents.append(t.normalized())

    prev_up = Vector((0.0, 0.0, 1.0))
    for i, st in enumerate(stations):
        c = centers[i]
        rx, rz_top, rz_bot = st[1], st[2], st[3]
        slab = st[4] if len(st) > 4 else 0.0
        ruff = st[5] if len(st) > 5 else 0.0
        t = tangents[i]

        if abs(c.x) < 1e-4 and abs(t.x) < 1e-4:
            side = Vector((1.0, 0.0, 0.0))
            up = t.cross(side).normalized()
            if up.z < 0.0:
                up = -up
        else:
            up = prev_up - t * prev_up.dot(t)
            if up.length < 1e-4:
                up = Vector((1.0, 0.0, 0.0)) - t * t.x
            up.normalize()
            side = up.cross(t).normalized()
            prev_up = up

        ring = []
        for k in range(ring_segments):
            ang = 2.0 * math.pi * k / ring_segments
            ca = math.cos(ang)
            sa = math.sin(ang)
            if slab != 0.0:
                ca_s = math.copysign(abs(ca) ** (1.0 - 0.24 * slab), ca)
                sa_s = math.copysign(abs(sa) ** (1.0 - 0.14 * slab), sa)
            else:
                ca_s, sa_s = ca, sa
            rz = rz_top if sa_s >= 0.0 else rz_bot
            width_mod = 1.0 - 0.11 * slab * (sa_s * sa_s) * (1.0 if sa_s > 0 else 1.35)
            # Integrated triangular feline cheek-ruff flare in lower-lateral quadrant (sa in [-0.7, 0.1])
            if ruff > 0.0:
                ruff_profile = math.exp(-(((sa + 0.28) / 0.36) ** 2)) * (abs(ca) ** 1.4)
                width_mod += ruff * ruff_profile
            pt = c + side * (ca_s * rx * width_mod) + up * (sa_s * rz)
            ring.append(bm.verts.new(pt))
        rings.append(ring)

    for i in range(n - 1):
        r0 = rings[i]
        r1 = rings[i + 1]
        for k in range(ring_segments):
            k1 = (k + 1) % ring_segments
            bm.faces.new((r0[k], r0[k1], r1[k1], r1[k]))

    c_start = bm.verts.new(centers[0] - tangents[0] * 0.008)
    for k in range(ring_segments):
        k1 = (k + 1) % ring_segments
        bm.faces.new((c_start, rings[0][k1], rings[0][k]))

    c_end = bm.verts.new(centers[-1] + tangents[-1] * 0.008)
    for k in range(ring_segments):
        k1 = (k + 1) % ring_segments
        bm.faces.new((c_end, rings[-1][k], rings[-1][k1]))

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    return obj


def add_ellipsoid(name, center, radii, rot_euler=(0.0, 0.0, 0.0), subdiv=3):
    bm = bmesh.new()
    bmesh.ops.create_icosphere(bm, subdivisions=subdiv, radius=1.0)
    rot_mat = (
        Matrix.Rotation(rot_euler[2], 4, "Z")
        @ Matrix.Rotation(rot_euler[1], 4, "Y")
        @ Matrix.Rotation(rot_euler[0], 4, "X")
    )
    rx, ry, rz = radii
    cx, cy, cz = center
    for v in bm.verts:
        p = Vector((v.co.x * rx, v.co.y * ry, v.co.z * rz))
        p = rot_mat @ p
        v.co = Vector((p.x + cx, p.y + cy, p.z + cz))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    return obj


def add_welded_tiger_ear(name, side_sign):
    """
    Compact, wide-set, rounded cup-shaped Panthera tigris ear rooted deep inside the temporal cranium.
    """
    stations = [
        ((side_sign * 0.095, -0.855, 0.975), 0.050, 0.026, 0.026, 0.0),
        ((side_sign * 0.124, -0.850, 1.014), 0.050, 0.023, 0.021, 0.0),
        ((side_sign * 0.148, -0.846, 1.050), 0.047, 0.019, 0.017, 0.0),
        ((side_sign * 0.163, -0.844, 1.078), 0.037, 0.015, 0.014, 0.0),
        ((side_sign * 0.170, -0.843, 1.096), 0.021, 0.010, 0.010, 0.0),
    ]
    ear = add_lofted_tube(name, stations, ring_segments=26)
    for v in ear.data.vertices:
        if v.co.z > 1.02 and v.co.y < -0.848:
            h = min(1.0, (v.co.z - 1.02) / 0.068)
            lat = max(0.0, 1.0 - abs(abs(v.co.x) - 0.148) / 0.042)
            v.co.y += 0.013 * math.sin(math.pi * h) * lat
    ear.data.update()
    return ear


def add_sculpted_paw(name, center_x, center_y, is_forepaw=True):
    """
    Massive 250 kg Bengal tiger paw resting flat on Z = 0.0 with broad metacarpal cushion + 4 articulated toes.
    """
    parts = []
    scale_w = 1.08 if is_forepaw else 0.94
    scale_l = 1.05 if is_forepaw else 0.96

    pad = add_ellipsoid(
        f"{name}_pad",
        (center_x, center_y + 0.010 * scale_l, 0.040),
        (0.062 * scale_w, 0.064 * scale_l, 0.040),
        subdiv=3,
    )
    for v in pad.data.vertices:
        if v.co.z < 0.008:
            v.co.z = 0.002 + 0.25 * max(0.0, v.co.z)
    parts.append(pad)

    toe_specs = [
        (-0.048 * scale_w, -0.048 * scale_l, 0.023 * scale_w, 0.038 * scale_l, 0.028, 0.16),
        (-0.017 * scale_w, -0.066 * scale_l, 0.024 * scale_w, 0.042 * scale_l, 0.030, 0.04),
        (0.017 * scale_w, -0.066 * scale_l, 0.024 * scale_w, 0.042 * scale_l, 0.030, -0.04),
        (0.048 * scale_w, -0.046 * scale_l, 0.023 * scale_w, 0.038 * scale_l, 0.028, -0.16),
    ]
    for idx, (dx, dy, rx, ry, rz, yaw) in enumerate(toe_specs):
        toe = add_ellipsoid(
            f"{name}_toe{idx}",
            (center_x + dx, center_y + dy, rz * 0.94),
            (rx, ry, rz),
            rot_euler=(math.radians(-6.0), 0.0, yaw),
            subdiv=3,
        )
        for v in toe.data.vertices:
            if v.co.z < 0.006:
                v.co.z = 0.0015 + 0.2 * max(0.0, v.co.z)
        parts.append(toe)
    return parts


def build_tiger_sculpture():
    """
    Constructs all anatomical muscle & skeletal volumes of a 250 kg Bengal tiger
    facing -Y in Blender (+Z up, paws on Z = 0), then welds via 0.008 m OpenVDB
    voxel remesh + gentle polish + decimation into a clean ~33k-tri mesh.
    """
    parts = []

    # 1. Axial Spine + Skull + Integrated Cheek Ruff + Deep Chest Keel (tucked between shoulders!)
    # Notice strictly DOWNWARD-sloping feline Roman nasal profile from cranium (Z=1.045) -> forehead (1.028)
    # -> brow stop (0.985) -> nasal bridge (0.940) -> nose tip (0.892)! Zero upturn!
    # Stations: (center, rx, rz_top, rz_bot, slab_factor, cheek_ruff_flare)
    axial_stations = [
        ((0.0, -1.132, 0.865), 0.054, 0.044, 0.046, 0.40, 0.00),  # Short, wide boxy feline muzzle tip (Z_top=0.909)
        ((0.0, -1.092, 0.880), 0.078, 0.054, 0.058, 0.35, 0.00),  # Broad snout / whisker pad core (Z_top=0.934)
        ((0.0, -1.045, 0.902), 0.094, 0.062, 0.068, 0.25, 0.05),  # Nasal bridge (Z_top=0.964)
        ((0.0, -1.005, 0.922), 0.122, 0.074, 0.086, 0.20, 0.14),  # Orbital plane / frontal stop (Z_top=0.996)
        ((0.0, -0.938, 0.936), 0.158, 0.096, 0.116, 0.15, 0.34),  # Wide feline zygomatic skull + cheek ruff!
        ((0.0, -0.870, 0.938), 0.160, 0.104, 0.128, 0.18, 0.38),  # Posterior cranium + flared Bengal cheek ruff!
        ((0.0, -0.800, 0.925), 0.154, 0.108, 0.138, 0.25, 0.14),  # Occiput / nuchal crest
        ((0.0, -0.700, 0.885), 0.168, 0.130, 0.176, 0.35, 0.00),  # Thick muscular neck
        ((0.0, -0.585, 0.815), 0.198, 0.170, 0.245, 0.48, 0.00),  # Cervico-thoracic junction
        ((0.0, -0.465, 0.722), 0.234, 0.262, 0.295, 0.62, 0.00),  # Withers & chest between shoulders
        ((0.0, -0.300, 0.692), 0.242, 0.258, 0.288, 0.64, 0.00),  # Deep anterior thorax
        ((0.0, -0.120, 0.684), 0.246, 0.260, 0.276, 0.60, 0.00),  # Mid ribcage
        ((0.0, 0.070, 0.696), 0.228, 0.254, 0.260, 0.55, 0.00),   # Posterior ribcage
        ((0.0, 0.240, 0.716), 0.204, 0.242, 0.244, 0.50, 0.00),   # Muscular lumbar loin & taut flank
        ((0.0, 0.410, 0.734), 0.214, 0.228, 0.224, 0.55, 0.00),   # Croup / ilium
        ((0.0, 0.555, 0.742), 0.216, 0.214, 0.212, 0.55, 0.00),   # Pelvis / sacrum (Z_top=0.956)
        ((0.0, 0.675, 0.758), 0.152, 0.142, 0.168, 0.35, 0.00),   # Smooth sacrum-to-tail transition (Z_top=0.900)
        ((0.0, 0.760, 0.768), 0.086, 0.080, 0.086, 0.18, 0.00),   # Tail root (Z_top=0.848)
    ]
    parts.append(add_lofted_tube("tiger_axial", axial_stations, ring_segments=44))

    # 2. Broad Boxy Feline Nasal Bridge, Nose Leather & Heavy Square Mandible
    parts.append(
        add_ellipsoid(
            "tiger_nasal_bridge",
            (0.0, -1.066, 0.942),
            (0.048, 0.082, 0.030),
            rot_euler=(math.radians(21.0), 0.0, 0.0),
        )
    )
    parts.append(
        add_ellipsoid(
            "tiger_nose_leather",
            (0.0, -1.138, 0.892),
            (0.034, 0.020, 0.022),
            rot_euler=(math.radians(14.0), 0.0, 0.0),
        )
    )
    jaw_stations = [
        ((0.0, -0.895, 0.832), 0.108, 0.046, 0.056, 0.30),
        ((0.0, -0.995, 0.816), 0.084, 0.040, 0.048, 0.35),
        ((0.0, -1.075, 0.808), 0.066, 0.034, 0.042, 0.38),
        ((0.0, -1.116, 0.810), 0.052, 0.026, 0.032, 0.35),
    ]
    parts.append(add_lofted_tube("tiger_mandible", jaw_stations, ring_segments=26))
    parts.append(
        add_ellipsoid(
            "tiger_chin_tuft",
            (0.0, -1.092, 0.786),
            (0.048, 0.042, 0.026),
            rot_euler=(math.radians(-6.0), 0.0, 0.0),
        )
    )

    for side_tag, sx in (("L", 1.0), ("R", -1.0)):
        # Broad boxy feline mystacial whisker pads
        parts.append(
            add_ellipsoid(
                f"tiger_whisker_{side_tag}",
                (sx * 0.054, -1.095, 0.852),
                (0.048, 0.054, 0.040),
                rot_euler=(math.radians(10.0), sx * math.radians(6.0), sx * math.radians(-10.0)),
            )
        )
        # Overhanging hooded predator supraorbital brow ridge (sits DIRECTLY over & slightly ahead of eye!)
        parts.append(
            add_ellipsoid(
                f"tiger_brow_{side_tag}",
                (sx * 0.072, -1.035, 0.976),
                (0.035, 0.036, 0.016),
                rot_euler=(math.radians(16.0), sx * math.radians(14.0), sx * math.radians(12.0)),
            )
        )
        # Forward-set fierce feline eyes protruding cleanly on the orbital plane beneath the brow hood
        parts.append(
            add_ellipsoid(
                f"tiger_eye_{side_tag}",
                (sx * 0.072, -1.038, 0.954),
                (0.021, 0.025, 0.020),
            )
        )
        # Deeply rooted rounded tiger ear (zero floating gap!)
        parts.append(add_welded_tiger_ear(f"tiger_ear_{side_tag}", sx))

        # 3. Heavy Muscular Forelimb (blended cleanly into shoulder wall without protruding spine lumps)
        forelimb_stations = [
            ((sx * 0.145, -0.455, 0.885), 0.088, 0.115, 0.115, 0.45),  # Scapula muscle blend inside withers
            ((sx * 0.186, -0.495, 0.755), 0.096, 0.126, 0.122, 0.45),  # Massive deltoid / shoulder head
            ((sx * 0.184, -0.448, 0.625), 0.088, 0.118, 0.112, 0.40),  # Heavy humerus & triceps brachii
            ((sx * 0.178, -0.408, 0.505), 0.076, 0.098, 0.092, 0.35),  # Elbow / olecranon
            ((sx * 0.174, -0.445, 0.365), 0.070, 0.084, 0.082, 0.25),  # Thick muscular tiger forearm
            ((sx * 0.168, -0.478, 0.215), 0.058, 0.064, 0.064, 0.15),  # Strong carpus / wrist
            ((sx * 0.165, -0.514, 0.112), 0.054, 0.055, 0.055, 0.10),  # Heavy metacarpus
            ((sx * 0.165, -0.545, 0.048), 0.058, 0.046, 0.042, 0.10),  # Forepaw ankle flare
        ]
        parts.append(add_lofted_tube(f"tiger_forelimb_{side_tag}", forelimb_stations, ring_segments=30))
        parts.extend(add_sculpted_paw(f"tiger_forepaw_{side_tag}", sx * 0.165, -0.568, is_forepaw=True))

        # 4. Massive Hindquarter with Anterior Flank-to-Stifle Webbing Fold & Prominent Hock
        # Real big cats have a broad triangular thigh + flank skin fold bridging lower abdomen to knee!
        parts.append(
            add_ellipsoid(
                f"tiger_flank_fold_{side_tag}",
                (sx * 0.168, 0.365, 0.615),
                (0.062, 0.145, 0.135),
                rot_euler=(math.radians(28.0), sx * math.radians(8.0), sx * math.radians(-6.0)),
            )
        )
        hindlimb_stations = [
            ((sx * 0.150, 0.525, 0.840), 0.094, 0.125, 0.125, 0.45),  # Hip / gluteal blend below croup crest
            ((sx * 0.188, 0.485, 0.685), 0.102, 0.154, 0.145, 0.50),  # Broad biceps femoris / hamstring fan
            ((sx * 0.184, 0.422, 0.530), 0.082, 0.108, 0.102, 0.35),  # Stifle (knee)
            ((sx * 0.178, 0.510, 0.410), 0.070, 0.096, 0.088, 0.30),  # Muscular gastrocnemius calf
            ((sx * 0.174, 0.620, 0.272), 0.052, 0.068, 0.058, 0.20),  # Calcaneus hock heel
            ((sx * 0.170, 0.585, 0.152), 0.048, 0.052, 0.052, 0.10),  # Metatarsus
            ((sx * 0.168, 0.548, 0.050), 0.052, 0.045, 0.040, 0.10),  # Hind fetlock flare
        ]
        parts.append(add_lofted_tube(f"tiger_hindlimb_{side_tag}", hindlimb_stations, ring_segments=30))
        parts.append(
            add_ellipsoid(
                f"tiger_hock_heel_{side_tag}",
                (sx * 0.174, 0.638, 0.280),
                (0.035, 0.040, 0.036),
            )
        )
        parts.extend(add_sculpted_paw(f"tiger_hindpaw_{side_tag}", sx * 0.168, 0.520, is_forepaw=False))

    # 5. Low-Slung Muscular Feline Tail (seamless transition from sacrum)
    tail_pts = [
        ((0.0, 0.715, 0.778), 0.074),
        ((0.0, 0.835, 0.708), 0.058),
        ((0.0, 0.960, 0.592), 0.050),
        ((0.0, 1.095, 0.472), 0.046),
        ((0.0, 1.225, 0.382), 0.044),
        ((0.0, 1.355, 0.336), 0.042),
        ((0.0, 1.475, 0.340), 0.040),
        ((0.0, 1.575, 0.380), 0.036),
    ]
    parts.append(add_lofted_tube("tiger_tail", [(pt, r, r, r, 0.0) for pt, r in tail_pts], ring_segments=24))

    bpy.ops.object.select_all(action="DESELECT")
    for obj in parts:
        obj.select_set(True)
    bpy.context.view_layer.objects.active = parts[0]
    bpy.ops.object.join()
    tiger = bpy.context.active_object
    tiger.name = "BengalTiger"

    print("[Sculpt] Running 0.008 m OpenVDB Voxel Remesh...")
    remesh = tiger.modifiers.new(name="VoxelWeld", type="REMESH")
    remesh.mode = "VOXEL"
    remesh.voxel_size = 0.008
    remesh.adaptivity = 0.0
    remesh.use_smooth_shade = True
    bpy.ops.object.modifier_apply(modifier=remesh.name)
    print(f"[Sculpt] Post-voxel remesh vertices: {len(tiger.data.vertices)}, polygons: {len(tiger.data.polygons)}")

    # Moderate corrective smooth (8 iterations) so muscle transitions are taut while eyes, ears & toes stay crisp!
    csmooth = tiger.modifiers.new(name="MusclePolish", type="CORRECTIVE_SMOOTH")
    csmooth.iterations = 8
    csmooth.factor = 0.48
    csmooth.smooth_type = "LENGTH_WEIGHTED"
    csmooth.use_only_smooth = True
    bpy.ops.object.modifier_apply(modifier=csmooth.name)

    # Subtle post-polish facial & orbital definition (eyelid socket crease, philtrum, mouth line)
    verts = tiger.data.vertices
    n_v = len(verts)
    coords = np.empty(n_v * 3, dtype=np.float32)
    verts.foreach_get("co", coords)
    coords = coords.reshape((-1, 3))

    x = coords[:, 0]
    y = coords[:, 1]
    z = coords[:, 2]
    ax = np.abs(x)

    # Subtle orbital socket ring around each eyeball ((±0.072, -1.038, 0.954), r=0.021)
    eye_r = np.sqrt(((ax - 0.072) / 0.024) ** 2 + ((y + 1.038) / 0.027) ** 2 + ((z - 0.954) / 0.022) ** 2)
    socket_ring = np.exp(-(((eye_r - 1.08) / 0.22) ** 2)) * (y < -1.020)
    coords[:, 1] += 0.0045 * socket_ring

    # Vertical philtrum groove under nose leather
    philtrum = np.exp(-((x / 0.007) ** 2)) * np.exp(-(((y + 1.135) / 0.024) ** 2)) * np.exp(-(((z - 0.852) / 0.032) ** 2))
    coords[:, 1] += 0.006 * philtrum

    coords[:, 2] = np.maximum(coords[:, 2], 0.0)
    verts.foreach_set("co", coords.ravel())
    tiger.data.update()

    # Decimate cleanly to ~33,000 watertight triangles
    bm = bmesh.new()
    bm.from_mesh(tiger.data)
    bmesh.ops.triangulate(bm, faces=bm.faces)
    bm.to_mesh(tiger.data)
    bm.free()
    cur_tris = len(tiger.data.polygons)
    target_tris = 33000
    if cur_tris > target_tris:
        dec = tiger.modifiers.new(name="TargetTopo", type="DECIMATE")
        dec.decimate_type = "COLLAPSE"
        dec.ratio = target_tris / float(cur_tris)
        dec.use_symmetry = True
        dec.symmetry_axis = "X"
        bpy.ops.object.modifier_apply(modifier=dec.name)

    bm = bmesh.new()
    bm.from_mesh(tiger.data)
    bmesh.ops.triangulate(bm, faces=bm.faces)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(tiger.data)
    bm.free()

    n_v = len(tiger.data.vertices)
    coords = np.empty(n_v * 3, dtype=np.float32)
    tiger.data.vertices.foreach_get("co", coords)
    coords = coords.reshape((-1, 3))
    coords[:, 2] -= float(coords[:, 2].min())
    tiger.data.vertices.foreach_set("co", coords.ravel())
    tiger.data.update()

    bpy.ops.object.shade_smooth()
    print(f"[Sculpt] Final watertight BengalTiger topology: {len(tiger.data.vertices)} verts, {len(tiger.data.polygons)} tris")
    return tiger


def unwrap_and_bake_pelage_texture(tiger, tex_size=2048):
    bpy.context.view_layer.objects.active = tiger
    tiger.select_set(True)
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.uv.smart_project(angle_limit=math.radians(62.0), island_margin=0.008, correct_aspect=True)
    bpy.ops.object.mode_set(mode="OBJECT")

    scene = bpy.context.scene
    scene.cycles.samples = 48
    scene.cycles.use_denoising = False
    scene.render.bake.margin = 16
    scene.render.bake.margin_type = "EXTEND"

    bpy.ops.mesh.primitive_plane_add(size=6.0, location=(0.0, 0.0, -0.002))
    ground_proxy = bpy.context.active_object
    ground_proxy.name = "AO_GroundProxy"

    def bake_pass(img_name, bake_type, setup_nodes_fn, samples=1):
        img = bpy.data.images.new(img_name, width=tex_size, height=tex_size, alpha=False, float_buffer=True)
        img.colorspace_settings.name = "Non-Color"
        mat = bpy.data.materials.new(name=f"BakeMat_{img_name}")
        mat.use_nodes = True
        nodes = mat.node_tree.nodes
        links = mat.node_tree.links
        nodes.clear()

        out_node = nodes.new("ShaderNodeOutputMaterial")
        tex_node = nodes.new("ShaderNodeTexImage")
        tex_node.image = img
        setup_nodes_fn(nodes, links, out_node)

        for n in nodes:
            n.select = False
        tex_node.select = True
        nodes.active = tex_node

        tiger.data.materials.clear()
        tiger.data.materials.append(mat)

        bpy.ops.object.select_all(action="DESELECT")
        tiger.select_set(True)
        bpy.context.view_layer.objects.active = tiger

        prev_samples = scene.cycles.samples
        scene.cycles.samples = samples
        bpy.ops.object.bake(type=bake_type)
        scene.cycles.samples = prev_samples

        buf = np.empty(tex_size * tex_size * 4, dtype=np.float32)
        img.pixels.foreach_get(buf)
        arr = buf.reshape((tex_size, tex_size, 4))[:, :, :3].copy()
        bpy.data.images.remove(img)
        bpy.data.materials.remove(mat)
        return arr

    print("[Bake] Baking Cycles L4 GPU Ambient Occlusion + 3D Object Coordinates & Normals...")

    def setup_ao(nodes, links, out_node):
        bsdf = nodes.new("ShaderNodeBsdfDiffuse")
        links.new(bsdf.outputs["BSDF"], out_node.inputs["Surface"])

    ao_map = bake_pass("TigerAO", "AO", setup_ao, samples=48)[:, :, 0]
    bpy.data.objects.remove(ground_proxy, do_unlink=True)

    def setup_pos(nodes, links, out_node):
        tc = nodes.new("ShaderNodeTexCoord")
        vec_add = nodes.new("ShaderNodeVectorMath")
        vec_add.operation = "ADD"
        vec_add.inputs[1].default_value = (2.0, 2.0, 2.0)
        emit = nodes.new("ShaderNodeEmission")
        links.new(tc.outputs["Object"], vec_add.inputs[0])
        links.new(vec_add.outputs["Vector"], emit.inputs["Color"])
        links.new(emit.outputs["Emission"], out_node.inputs["Surface"])

    pos_map = bake_pass("TigerPos", "EMIT", setup_pos, samples=1) - 2.0

    def setup_nrm(nodes, links, out_node):
        geom = nodes.new("ShaderNodeNewGeometry")
        vec_mul = nodes.new("ShaderNodeVectorMath")
        vec_mul.operation = "MULTIPLY_ADD"
        vec_mul.inputs[1].default_value = (0.5, 0.5, 0.5)
        vec_mul.inputs[2].default_value = (0.5, 0.5, 0.5)
        emit = nodes.new("ShaderNodeEmission")
        links.new(geom.outputs["Normal"], vec_mul.inputs[0])
        links.new(vec_mul.outputs["Vector"], emit.inputs["Color"])
        links.new(emit.outputs["Emission"], out_node.inputs["Surface"])

    nrm_map = bake_pass("TigerNrm", "EMIT", setup_nrm, samples=1) * 2.0 - 1.0
    nrm_map /= np.maximum(np.linalg.norm(nrm_map, axis=-1, keepdims=True), 1e-6)

    print("[Bake] Synthesizing 2048x2048 Bengal pelage, tapered fur-serrated stripes, eyes, and ocelli...")
    px = pos_map[:, :, 0]
    py = pos_map[:, :, 1]
    pz = pos_map[:, :, 2]
    ny = nrm_map[:, :, 1]
    nz = nrm_map[:, :, 2]
    ax = np.abs(px)

    # Organic domain warp + fine high-frequency hair-stroke serration along fur growth direction
    warp1 = (
        0.024 * np.sin(8.5 * pz + 3.8 * py)
        + 0.014 * np.cos(16.0 * pz - 6.8 * py + 2.0 * ax)
        + 0.007 * np.sin(29.0 * pz + 11.0 * py + 0.8 * px)
    )
    warp2 = 0.018 * np.cos(12.5 * py + 7.5 * pz) + 0.009 * np.sin(25.0 * py - 14.0 * pz + 1.2 * px)
    fur_jag = 0.045 * np.sin(155.0 * py + 42.0 * pz + 90.0 * ax) + 0.025 * np.cos(240.0 * py - 65.0 * pz)

    # 1. Rich Molten Saffron-Orange Coat + Burnt-Ochre Dorsal Ridge + Ivory Countershading
    dorsal = smoothstep(0.62, 0.96, pz) * smoothstep(-0.15, 0.60, nz)
    saffron_flank = np.array([0.89, 0.41, 0.09], dtype=np.float32)
    burnt_dorsal = np.array([0.66, 0.23, 0.04], dtype=np.float32)
    warm_gold = np.array([0.96, 0.58, 0.18], dtype=np.float32)
    ivory_white = np.array([0.96, 0.92, 0.86], dtype=np.float32)
    velvet_black = np.array([0.022, 0.020, 0.026], dtype=np.float32)

    fur_micro = 0.5 + 0.5 * np.sin(95.0 * py + 32.0 * pz + 75.0 * ax)
    coat = saffron_flank[None, None, :] * (1.0 - 0.38 * dorsal[:, :, None]) + burnt_dorsal[None, None, :] * (0.38 * dorsal[:, :, None])
    coat = coat * (0.91 + 0.16 * fur_micro[:, :, None]) + warm_gold[None, None, :] * (0.11 * (1.0 - dorsal[:, :, None]))

    # Ivory countershading: underbelly, chest bib, inner legs, lower cheek ruff, chin, whisker pads, supraorbital brow spots
    belly_h = 0.47 + 0.08 * smoothstep(-0.72, -0.50, py) + 0.07 * smoothstep(0.25, 0.58, py)
    underbelly = (1.0 - smoothstep(belly_h - 0.06, belly_h + 0.06, pz)) * smoothstep(0.18, -0.38, nz)
    throat_bib = (
        (1.0 - smoothstep(0.66, 0.79, pz))
        * smoothstep(-0.44, -0.68, py)
        * (1.0 - smoothstep(-0.90, -1.02, py))
        * (1.0 - smoothstep(0.085, 0.145, ax))
    )
    inner_limbs = (1.0 - smoothstep(0.055, 0.128, ax)) * (1.0 - smoothstep(0.42, 0.56, pz)) * smoothstep(0.07, 0.22, pz)
    chin_white = (1.0 - smoothstep(-0.95, -0.87, py)) * (1.0 - smoothstep(0.822, 0.858, pz))
    whisker_white = (
        np.exp(-(((pz - 0.852) / 0.034) ** 2))
        * np.exp(-(((py + 1.095) / 0.050) ** 2))
        * smoothstep(0.010, 0.034, ax)
    )
    ruff_white = (
        smoothstep(0.145, 0.195, ax)
        * np.exp(-(((py + 0.895) / 0.070) ** 2))
        * np.exp(-(((pz - 0.875) / 0.068) ** 2))
    )
    brow_spot_white = (
        np.exp(-(((ax - 0.070) / 0.022) ** 2))
        * np.exp(-(((py + 1.030) / 0.025) ** 2))
        * np.exp(-(((pz - 0.980) / 0.015) ** 2))
    )
    paws_white = (1.0 - smoothstep(0.038, 0.078, pz)) * smoothstep(0.02, 0.14, ax) * 0.55

    white_mask = np.clip(
        np.maximum.reduce([underbelly, throat_bib, 0.78 * inner_limbs, chin_white, 0.92 * whisker_white, 0.88 * ruff_white, 0.90 * brow_spot_white, paws_white]),
        0.0,
        1.0,
    )
    coat = coat * (1.0 - white_mask[:, :, None]) + ivory_white[None, None, :] * white_mask[:, :, None]

    # 2. Tapered Calligraphic Bengal Vertical Stripes (narrowing to sharp points on lower belly & spine, zero messy X-crossings!)
    body_region = smoothstep(-0.82, -0.72, py) * (1.0 - smoothstep(0.67, 0.75, py)) * smoothstep(0.41, 0.49, pz)
    # Gentle natural vertical curve (minimal diagonal X-crossing)
    slant_y = py + 0.06 * (pz - 0.72) + warp1
    phase_body = 37.0 * slant_y
    # Threshold rises near ventral belly & dorsal spine so every stripe tapers into a sharp calligraphy tip!
    ventral_taper = 0.24 * (1.0 - smoothstep(0.44, 0.62, pz)) + 0.08 * smoothstep(0.90, 0.98, pz)
    thresh_main = 0.71 + ventral_taper
    primary_stripe = smoothstep(thresh_main, np.minimum(0.985, thresh_main + 0.13), np.cos(phase_body) + fur_jag)
    # Authentic split/forked secondary doublet stripe on mid-upper flank only
    fork_offset = 0.85 + 0.35 * np.sin(7.0 * py)
    branch_val = np.cos(phase_body + fork_offset * smoothstep(0.56, 0.82, pz)) + fur_jag
    branch_stripe = (
        smoothstep(0.80 + 0.5 * ventral_taper, 0.94, branch_val)
        * smoothstep(0.56, 0.70, pz)
        * (1.0 - smoothstep(0.88, 0.95, pz))
        * smoothstep(0.1, 0.6, np.sin(5.3 * py + 1.2))
    )
    flank_stripes = np.maximum(primary_stripe, 0.88 * branch_stripe) * body_region
    flank_stripes *= 1.0 - 0.92 * smoothstep(-0.20, -0.65, nz) * (1.0 - smoothstep(0.43, 0.50, pz))

    # 3. Horizontal / Chevron Limb Bars (strictly localized to foreleg & hindleg columns, zero belly band!)
    leg_column_y = np.clip(
        np.exp(-(((py + 0.465) / 0.145) ** 2)) + np.exp(-(((py - 0.515) / 0.165) ** 2)),
        0.0,
        1.0,
    )
    limb_region = (1.0 - smoothstep(0.44, 0.54, pz)) * smoothstep(0.085, 0.155, pz) * smoothstep(0.09, 0.135, ax) * leg_column_y
    limb_coord = pz + 0.10 * py * np.sign(py + 0.05) + 0.6 * warp2
    limb_stripes = smoothstep(0.73, 0.89, np.cos(62.0 * limb_coord) + fur_jag) * limb_region

    # 4. Bold Black Tail Rings + Black Tail Tip
    tail_region = smoothstep(0.72, 0.79, py)
    tail_arc = np.hypot(py - 0.73, pz - 0.79)
    tail_rings = smoothstep(0.56, 0.80, np.cos(56.0 * tail_arc + 10.0 * warp2) + 0.6 * fur_jag) * tail_region
    tail_tip_black = smoothstep(1.47, 1.53, py) * tail_region

    # 5. Art-Directed Feline Facial Markings: Forehead "Wang" Bars, Cheek Ruff Arcs, Lacrimal Tear Lines & Whisker Dots
    head_region = (1.0 - smoothstep(-0.79, -0.72, py)) * (1.0 - smoothstep(1.010, 1.032, pz))
    nasal_clean = np.exp(-((ax / 0.048) ** 2)) * smoothstep(-1.15, -1.12, py) * (1.0 - smoothstep(-0.98, -0.94, py))
    eye_keepout = np.exp(-(((ax - 0.072) / 0.035) ** 2)) * np.exp(-(((py + 1.042) / 0.038) ** 2)) * np.exp(-(((pz - 0.954) / 0.030) ** 2))

    forehead_bars = (
        smoothstep(0.72, 0.89, np.cos(96.0 * (py + 0.24 * ax + 0.35 * warp2)) + 0.5 * fur_jag)
        * smoothstep(0.935, 0.968, pz)
        * smoothstep(0.016, 0.038, ax)
        * (1.0 - smoothstep(-1.01, -1.05, py))
    )
    cheek_arcs = (
        smoothstep(0.72, 0.89, np.cos(86.0 * (pz - 0.42 * py + 0.35 * warp1)) + 0.5 * fur_jag)
        * smoothstep(0.112, 0.145, ax)
        * smoothstep(0.82, 0.855, pz)
        * (1.0 - smoothstep(0.955, 0.985, pz))
    )
    tear_line = (
        np.exp(-(((ax - (0.044 - 0.14 * (-1.02 - py))) / 0.0065) ** 2))
        * smoothstep(-1.08, -1.055, py)
        * (1.0 - smoothstep(-1.02, -1.00, py))
        * smoothstep(0.875, 0.898, pz)
        * (1.0 - smoothstep(0.938, 0.952, pz))
    )
    whisker_dots = (
        smoothstep(0.78, 0.94, np.cos(240.0 * pz) * np.cos(190.0 * py))
        * whisker_white
        * smoothstep(0.835, 0.848, pz)
        * (1.0 - smoothstep(0.868, 0.880, pz))
    )
    head_stripes = np.clip(
        np.maximum.reduce([forehead_bars, cheek_arcs, 0.90 * tear_line, 0.85 * whisker_dots])
        * head_region
        * (1.0 - nasal_clean)
        * (1.0 - eye_keepout),
        0.0,
        1.0,
    )

    stripe_mask = np.clip(
        np.maximum.reduce([flank_stripes, limb_stripes, tail_rings, tail_tip_black, head_stripes]),
        0.0,
        1.0,
    )
    coat = coat * (1.0 - stripe_mask[:, :, None]) + velvet_black[None, None, :] * stripe_mask[:, :, None]

    # 6. Iconic Ear Backs: Jet-Black Posterior Pinna with Bright White Ocelli Eye-Spots!
    ear_region = smoothstep(1.012, 1.032, pz) * smoothstep(0.095, 0.118, ax) * (1.0 - smoothstep(-0.79, -0.75, py))
    ear_back = ear_region * smoothstep(-0.05, 0.25, ny)
    ocelli_spot = (
        ear_back
        * np.exp(-(((ax - 0.148) / 0.022) ** 2))
        * np.exp(-(((pz - 1.058) / 0.020) ** 2))
    )
    ocelli_mask = smoothstep(0.26, 0.52, ocelli_spot)
    coat = coat * (1.0 - ear_back[:, :, None]) + velvet_black[None, None, :] * ear_back[:, :, None]
    coat = coat * (1.0 - ocelli_mask[:, :, None]) + np.array([0.99, 0.98, 0.95], dtype=np.float32)[None, None, :] * ocelli_mask[:, :, None]

    ear_front = ear_region * smoothstep(0.05, -0.25, ny)
    coat = coat * (1.0 - 0.72 * ear_front[:, :, None]) + ivory_white[None, None, :] * (0.72 * ear_front[:, :, None])

    # 7. Feline Nose Leather (terracotta center + charcoal nostril rim) & Fierce Hooded Amber Eyes!
    nose_dist = np.sqrt((ax / 0.032) ** 2 + ((py + 1.138) / 0.022) ** 2 + ((pz - 0.892) / 0.021) ** 2)
    nose_mask = 1.0 - smoothstep(0.75, 1.0, nose_dist)
    nose_rim = (1.0 - smoothstep(0.92, 1.15, nose_dist)) * (1.0 - nose_mask)
    coat = coat * (1.0 - nose_rim[:, :, None]) + velvet_black[None, None, :] * nose_rim[:, :, None]
    coat = coat * (1.0 - nose_mask[:, :, None]) + np.array([0.55, 0.24, 0.22], dtype=np.float32)[None, None, :] * nose_mask[:, :, None]

    # Almond-slanted fierce feline eyes at (±0.072, -1.038, 0.954) with upper-eyelid shadow hood
    eye_z_slanted = (pz - 0.953) - 0.18 * (ax - 0.072)
    eye_dist = np.sqrt(((ax - 0.076) / 0.022) ** 2 + ((py + 1.046) / 0.030) ** 2 + (eye_z_slanted / 0.015) ** 2)
    eye_iris = (1.0 - smoothstep(0.70, 0.94, eye_dist)) * (1.0 - smoothstep(0.009, 0.015, eye_z_slanted))
    eye_liner = (1.0 - smoothstep(0.84, 1.25, eye_dist)) * (1.0 - eye_iris)
    pupil_slit = eye_iris * np.exp(-(((ax - 0.076) / 0.0046) ** 2)) * np.exp(-((eye_z_slanted / 0.012) ** 2))
    amber_col = np.array([1.0, 0.74, 0.14], dtype=np.float32)
    coat = coat * (1.0 - eye_liner[:, :, None]) + velvet_black[None, None, :] * eye_liner[:, :, None]
    coat = coat * (1.0 - eye_iris[:, :, None]) + amber_col[None, None, :] * eye_iris[:, :, None]
    coat = coat * (1.0 - pupil_slit[:, :, None]) + velvet_black[None, None, :] * pupil_slit[:, :, None]

    # 8. Enrich with Cycles Raytraced Muscular Cavity / Ambient Occlusion
    ao_clamped = np.clip(ao_map, 0.24, 1.0)
    ao_shade = 0.54 + 0.46 * (ao_clamped ** 0.72)
    ao_shade = np.maximum(ao_shade, 0.95 * np.maximum(ocelli_mask, eye_iris))
    coat = np.clip(coat * ao_shade[:, :, None], 0.0, 1.0)

    pelage_img = bpy.data.images.new("BengalTigerPelage", width=tex_size, height=tex_size, alpha=True, float_buffer=False)
    pelage_img.colorspace_settings.name = "sRGB"
    rgba = np.ones((tex_size, tex_size, 4), dtype=np.float32)
    rgba[:, :, :3] = np.power(np.clip(coat, 0.0, 1.0), 1.0 / 1.32)
    pelage_img.pixels.foreach_set(rgba.ravel())
    pelage_img.pack()

    mat = bpy.data.materials.new(name="BengalTigerMaterial")
    mat.use_nodes = True
    nodes = mat.node_tree.nodes
    links = mat.node_tree.links
    nodes.clear()

    out_node = nodes.new("ShaderNodeOutputMaterial")
    bsdf = nodes.new("ShaderNodeBsdfPrincipled")
    bsdf.inputs["Roughness"].default_value = 0.74
    if "IOR" in bsdf.inputs:
        bsdf.inputs["IOR"].default_value = 1.45

    tex_node = nodes.new("ShaderNodeTexImage")
    tex_node.image = pelage_img
    links.new(tex_node.outputs["Color"], bsdf.inputs["Base Color"])
    links.new(bsdf.outputs["BSDF"], out_node.inputs["Surface"])

    tiger.data.materials.clear()
    tiger.data.materials.append(mat)
    print("[Bake] Packed refined 2048x2048 BengalTigerPelage PNG into Principled BSDF material")
    return pelage_img


def create_tiger_armature_and_skin(tiger):
    arm_data = bpy.data.armatures.new("TigerArmatureData")
    arm_obj = bpy.data.objects.new("TigerArmature", arm_data)
    bpy.context.collection.objects.link(arm_obj)
    bpy.context.view_layer.objects.active = arm_obj
    bpy.ops.object.mode_set(mode="EDIT")
    eb = arm_data.edit_bones

    def make_bone(name, head, tail, parent=None, connected=False):
        b = eb.new(name)
        b.head = Vector(head)
        b.tail = Vector(tail)
        b.roll = 0.0
        if parent is not None:
            b.parent = parent
            b.use_connect = connected
        return b

    pelvis = make_bone("tiger_Pelvis", (0.0, 0.535, 0.785), (0.0, 0.300, 0.790))
    spine1 = make_bone("tiger_Spine1", (0.0, 0.300, 0.790), (0.0, 0.040, 0.785), pelvis, True)
    spine2 = make_bone("tiger_Spine2", (0.0, 0.040, 0.785), (0.0, -0.220, 0.795), spine1, True)
    spine3 = make_bone("tiger_Spine3", (0.0, -0.220, 0.795), (0.0, -0.495, 0.825), spine2, True)

    neck1 = make_bone("tiger_Neck1", (0.0, -0.495, 0.825), (0.0, -0.665, 0.875), spine3, True)
    neck2 = make_bone("tiger_Neck2", (0.0, -0.665, 0.875), (0.0, -0.835, 0.925), neck1, True)
    head = make_bone("tiger_Head", (0.0, -0.835, 0.925), (0.0, -1.135, 0.888), neck2, True)
    make_bone("tiger_Jaw", (0.0, -0.905, 0.832), (0.0, -1.110, 0.806), head, False)
    make_bone("tiger_Ear_L", (0.124, -0.850, 1.014), (0.170, -0.843, 1.096), head, False)
    make_bone("tiger_Ear_R", (-0.124, -0.850, 1.014), (-0.170, -0.843, 1.096), head, False)

    t1 = make_bone("tiger_Tail1", (0.0, 0.695, 0.790), (0.0, 0.875, 0.688), pelvis, False)
    t2 = make_bone("tiger_Tail2", (0.0, 0.875, 0.688), (0.0, 1.060, 0.515), t1, True)
    t3 = make_bone("tiger_Tail3", (0.0, 1.060, 0.515), (0.0, 1.245, 0.376), t2, True)
    t4 = make_bone("tiger_Tail4", (0.0, 1.245, 0.376), (0.0, 1.425, 0.336), t3, True)
    make_bone("tiger_Tail5", (0.0, 1.425, 0.336), (0.0, 1.575, 0.380), t4, True)

    for tag, sx in (("L", 1.0), ("R", -1.0)):
        scap = make_bone(f"tiger_{tag}_Scapula", (sx * 0.140, -0.455, 0.895), (sx * 0.184, -0.495, 0.755), spine3, False)
        uarm = make_bone(f"tiger_{tag}_UpperArm", (sx * 0.184, -0.495, 0.755), (sx * 0.178, -0.408, 0.505), scap, True)
        farm = make_bone(f"tiger_{tag}_Forearm", (sx * 0.178, -0.408, 0.505), (sx * 0.168, -0.478, 0.215), uarm, True)
        hand = make_bone(f"tiger_{tag}_Hand", (sx * 0.168, -0.478, 0.215), (sx * 0.165, -0.538, 0.048), farm, True)
        make_bone(f"tiger_{tag}_PawF", (sx * 0.165, -0.538, 0.048), (sx * 0.165, -0.640, 0.024), hand, True)

        thigh = make_bone(f"tiger_{tag}_Thigh", (sx * 0.168, 0.525, 0.830), (sx * 0.184, 0.422, 0.530), pelvis, False)
        shin = make_bone(f"tiger_{tag}_Shin", (sx * 0.184, 0.422, 0.530), (sx * 0.174, 0.620, 0.272), thigh, True)
        hock = make_bone(f"tiger_{tag}_Hock", (sx * 0.174, 0.620, 0.272), (sx * 0.168, 0.542, 0.048), shin, True)
        make_bone(f"tiger_{tag}_PawH", (sx * 0.168, 0.542, 0.048), (sx * 0.168, 0.448, 0.024), hock, True)

    bone_segments = {b.name: (b.head.copy(), b.tail.copy()) for b in eb}
    bpy.ops.object.mode_set(mode="OBJECT")

    bpy.ops.object.select_all(action="DESELECT")
    tiger.select_set(True)
    arm_obj.select_set(True)
    bpy.context.view_layer.objects.active = arm_obj
    bpy.ops.object.parent_set(type="ARMATURE_AUTO")

    unweighted = [v.index for v in tiger.data.vertices if sum(g.weight for g in v.groups) < 1e-3]
    print(f"[Rig] Auto heat-weighting completed: {len(unweighted)} unweighted vertices out of {len(tiger.data.vertices)}")

    if len(unweighted) > 0:
        bnames = list(bone_segments.keys())
        heads = np.array([bone_segments[n][0] for n in bnames], dtype=np.float32)
        tails = np.array([bone_segments[n][1] for n in bnames], dtype=np.float32)
        ab = tails - heads
        ab_len2 = np.maximum(np.sum(ab * ab, axis=1), 1e-8)
        vgroups = {n: (tiger.vertex_groups.get(n) or tiger.vertex_groups.new(name=n)) for n in bnames}
        for vi in unweighted:
            p = np.array(tiger.data.vertices[vi].co, dtype=np.float32)
            ap = p[None, :] - heads
            t = np.clip(np.sum(ap * ab, axis=1) / ab_len2, 0.0, 1.0)
            closest = heads + ab * t[:, None]
            d2 = np.sum((p[None, :] - closest) ** 2, axis=1)
            top4 = np.argsort(d2)[:4]
            sigma2 = max(float(d2[top4[0]]) * 1.8, 0.0016)
            w = np.exp(-d2[top4] / sigma2)
            w /= np.sum(w)
            for idx_b, weight in zip(top4, w):
                if weight > 0.01:
                    vgroups[bnames[idx_b]].add([vi], float(weight), "REPLACE")

    bpy.ops.object.select_all(action="DESELECT")
    tiger.select_set(True)
    bpy.context.view_layer.objects.active = tiger
    bpy.ops.object.vertex_group_limit_total(group_select_mode="ALL", limit=4)
    bpy.ops.object.vertex_group_normalize_all(group_select_mode="ALL", lock_active=False)
    print(f"[Rig] Bound {len(arm_data.bones)} quadruped bones with normalized 4-joint glTF weights")
    return arm_obj


def solve_two_bone_ik(p_root, p_target, len1, len2, pole_dir):
    delta = p_target - p_root
    dist = max(1e-5, min(delta.length, (len1 + len2) * 0.996))
    fwd = delta.normalized()

    cos_a = max(-1.0, min(1.0, (len1 * len1 + dist * dist - len2 * len2) / (2.0 * len1 * dist)))
    sin_a = math.sqrt(max(0.0, 1.0 - cos_a * cos_a))

    perp = pole_dir - fwd * pole_dir.dot(fwd)
    if perp.length < 1e-5:
        perp = Vector((0.0, 1.0, 0.0)) - fwd * fwd.y
    perp.normalize()

    p_mid = p_root + fwd * (len1 * cos_a) + perp * (len1 * sin_a)
    return (p_mid - p_root).normalized(), (p_target - p_mid).normalized()


def aim_pose_bone(pbone, target_dir_arm, extra_local_euler=None):
    pbone.rotation_mode = "QUATERNION"
    pbone.rotation_quaternion = Quaternion((1.0, 0.0, 0.0, 0.0))
    bpy.context.view_layer.update()

    cur_dir = (pbone.tail - pbone.head).normalized()
    rot_arm = cur_dir.rotation_difference(target_dir_arm.normalized())
    r_basis = pbone.matrix.to_3x3().normalized()
    q_basis = r_basis.to_quaternion()
    q_local = q_basis.inverted() @ rot_arm @ q_basis

    if extra_local_euler is not None:
        q_local = q_local @ extra_local_euler.to_quaternion()

    pbone.rotation_quaternion = q_local
    bpy.context.view_layer.update()


def bake_prowl_walk_cycle(arm_obj):
    scene = bpy.context.scene
    scene.render.fps = 30
    total_frames = 48
    scene.frame_start = 0
    scene.frame_end = total_frames

    arm_obj.animation_data_create()
    action = bpy.data.actions.new(name="ProwlWalk")
    action.use_fake_user = True
    arm_obj.animation_data.action = action

    bpy.context.view_layer.objects.active = arm_obj
    bpy.ops.object.mode_set(mode="POSE")
    pb = arm_obj.pose.bones
    for b in pb:
        b.rotation_mode = "QUATERNION"
        b.location = Vector((0.0, 0.0, 0.0))
        b.rotation_quaternion = Quaternion((1.0, 0.0, 0.0, 0.0))
    bpy.context.view_layer.update()

    rest_len = {b.name: (b.bone.tail_local - b.bone.head_local).length for b in pb}
    rest_dirs = {b.name: (b.bone.tail_local - b.bone.head_local).normalized() for b in pb}

    duty = 0.62
    stride = 0.80  # Smooth powerful feline stalking stride (0.807 m/s ground speed)
    fore_center_y = -0.500
    hind_center_y = 0.555

    phases = {
        ("L", "H"): 0.00,
        ("L", "F"): 0.23,
        ("R", "H"): 0.50,
        ("R", "F"): 0.73,
    }

    def eval_paw_cycle(u):
        u = u % 1.0
        if u < duty:
            s = u / duty
            dy = -0.5 * stride + stride * s
            dz = 0.0
            swing_t = 0.0
            in_stance = True
        else:
            w = (u - duty) / (1.0 - duty)
            s_pos = w * w * (3.0 - 2.0 * w)
            dy = 0.5 * stride - stride * s_pos
            dz = 0.100 * (math.sin(math.pi * w) ** 1.35) * (1.0 - 0.18 * w)
            swing_t = w
            in_stance = False
        return dy, dz, swing_t, in_stance

    prev_quats = {}

    for frame in range(total_frames + 1):
        scene.frame_set(frame)
        t_norm = (frame % total_frames) / float(total_frames)
        ang = 2.0 * math.pi * t_norm

        for b in pb:
            b.location = Vector((0.0, 0.0, 0.0))
            b.rotation_quaternion = Quaternion((1.0, 0.0, 0.0, 0.0))
        bpy.context.view_layer.update()

        pelvis_sway_x = 0.015 * math.sin(ang + 0.35)
        pelvis_bob_z = 0.012 * math.cos(2.0 * ang - 0.4)
        pelvis_roll = 0.058 * math.sin(ang)
        pelvis_yaw = 0.038 * math.cos(ang)
        pelvis_pitch = 0.015 * math.sin(2.0 * ang)

        p_pelvis = pb["tiger_Pelvis"]
        r_pel = p_pelvis.bone.matrix_local.to_3x3()
        p_pelvis.location = r_pel.inverted() @ Vector((pelvis_sway_x, 0.0, pelvis_bob_z))

        target_pel_dir = Vector((
            -math.sin(pelvis_yaw) * 0.22,
            -1.0,
            0.02 + math.sin(pelvis_pitch) * 0.22,
        )).normalized()
        aim_pose_bone(p_pelvis, target_pel_dir, extra_local_euler=Euler((0.0, pelvis_roll, 0.0), "XYZ"))

        fore_roll = -0.048 * math.sin(ang - 0.23 * 2.0 * math.pi)
        spine_specs = [
            ("tiger_Spine1", 0.026 * math.sin(ang - 0.6), -0.010, 0.35 * (fore_roll - pelvis_roll)),
            ("tiger_Spine2", 0.028 * math.sin(ang - 1.3), 0.025, 0.35 * (fore_roll - pelvis_roll)),
            ("tiger_Spine3", -0.024 * math.sin(ang - 1.1), 0.095, 0.30 * (fore_roll - pelvis_roll)),
        ]
        for sname, lat_x, dz_slope, d_roll in spine_specs:
            aim_pose_bone(
                pb[sname],
                Vector((lat_x, -1.0, dz_slope)).normalized(),
                extra_local_euler=Euler((0.0, d_roll, 0.0), "XYZ"),
            )

        # Low-slung intent stalking neck & stabilized predator head
        aim_pose_bone(pb["tiger_Neck1"], Vector((-0.010 * math.sin(ang), -1.0, 0.24)).normalized())
        aim_pose_bone(pb["tiger_Neck2"], Vector((0.0, -1.0, 0.25)).normalized())
        head_nod = -0.010 * math.cos(2.0 * ang)
        aim_pose_bone(
            pb["tiger_Head"],
            Vector((0.007 * math.cos(ang), -1.0, -0.14 + head_nod)).normalized(),
            extra_local_euler=Euler((0.0, -0.35 * fore_roll, 0.0), "XYZ"),
        )
        aim_pose_bone(pb["tiger_Jaw"], (rest_dirs["tiger_Jaw"] + Vector((0.0, 0.0, -0.012 * (0.5 + 0.5 * math.sin(ang))))).normalized())
        for etag, esign in (("L", 1.0), ("R", -1.0)):
            ear_dir = rest_dirs[f"tiger_Ear_{etag}"] + Vector((0.0, 0.030 * math.sin(ang + esign * 0.9), 0.0))
            aim_pose_bone(pb[f"tiger_Ear_{etag}"], ear_dir.normalized())

        for ti in range(1, 6):
            tb = pb[f"tiger_Tail{ti}"]
            base_d = rest_dirs[f"tiger_Tail{ti}"]
            wave_x = (0.042 + 0.030 * ti) * math.sin(ang - 0.58 * ti)
            wave_z = 0.018 * ti * math.cos(2.0 * ang - 0.45 * ti)
            aim_pose_bone(tb, (base_d + Vector((wave_x, 0.0, wave_z))).normalized())

        # Rolling Scapula (subtle realistic +1.5 cm muscular glide so dorsal silhouette stays sleek!) & Forelimb IK
        for tag, sx in (("L", 1.0), ("R", -1.0)):
            u_f = (t_norm - phases[(tag, "F")]) % 1.0
            dy_f, dz_f, swing_f, stance_f = eval_paw_cycle(u_f)

            if stance_f:
                stance_bell = math.sin(math.pi * (u_f / duty))
                scap_lift = 0.015 * stance_bell
                scap_swing_y = 0.025 * ((u_f / duty) - 0.5)
            else:
                scap_lift = -0.006 * math.sin(math.pi * swing_f)
                scap_swing_y = -0.025 * math.cos(math.pi * swing_f)

            p_scap = pb[f"tiger_{tag}_Scapula"]
            r_scap = p_scap.matrix.to_3x3().normalized()
            p_scap.location = r_scap.inverted() @ Vector((0.0, 0.0, scap_lift))
            bpy.context.view_layer.update()

            scap_dir = (rest_dirs[f"tiger_{tag}_Scapula"] + Vector((0.0, scap_swing_y * 1.2, 0.08 * (scap_lift / 0.015)))).normalized()
            aim_pose_bone(p_scap, scap_dir)

            p_uarm = pb[f"tiger_{tag}_UpperArm"]
            p_farm = pb[f"tiger_{tag}_Forearm"]
            p_hand = pb[f"tiger_{tag}_Hand"]
            p_pawf = pb[f"tiger_{tag}_PawF"]

            paw_x = sx * (0.148 + 0.010 * math.sin(math.pi * swing_f))
            paw_y = fore_center_y + dy_f
            paw_z = 0.048 + dz_f
            target_paw_head = Vector((paw_x, paw_y, paw_z))

            l_hand = rest_len[f"tiger_{tag}_Hand"]
            if stance_f:
                s_st = u_f / duty
                hand_tilt_y = -0.32 + 0.24 * s_st
            else:
                curl = math.sin(math.pi * (swing_f ** 0.8))
                hand_tilt_y = -0.08 + 0.60 * curl - 0.24 * swing_f

            hand_dir = Vector((sx * 0.02, hand_tilt_y, -1.0)).normalized()
            target_wrist = target_paw_head - hand_dir * l_hand

            dir_uarm, dir_farm = solve_two_bone_ik(
                p_uarm.head.copy(),
                target_wrist,
                rest_len[f"tiger_{tag}_UpperArm"],
                rest_len[f"tiger_{tag}_Forearm"],
                pole_dir=Vector((sx * 0.04, 1.0, -0.10)).normalized(),
            )
            aim_pose_bone(p_uarm, dir_uarm)
            aim_pose_bone(p_farm, dir_farm)
            aim_pose_bone(p_hand, hand_dir)

            if stance_f:
                pawf_dir = Vector((0.0, -1.0, -0.22)).normalized()
            else:
                paw_curl = math.sin(math.pi * (swing_f ** 0.85))
                pawf_dir = Vector((0.0, -1.0 + 0.35 * paw_curl, -0.22 - 0.85 * paw_curl)).normalized()
            aim_pose_bone(p_pawf, pawf_dir)

        for tag, sx in (("L", 1.0), ("R", -1.0)):
            u_h = (t_norm - phases[(tag, "H")]) % 1.0
            dy_h, dz_h, swing_h, stance_h = eval_paw_cycle(u_h)

            p_thigh = pb[f"tiger_{tag}_Thigh"]
            p_shin = pb[f"tiger_{tag}_Shin"]
            p_hock = pb[f"tiger_{tag}_Hock"]
            p_pawh = pb[f"tiger_{tag}_PawH"]

            paw_x = sx * (0.150 + 0.010 * math.sin(math.pi * swing_h))
            paw_y = hind_center_y + dy_h
            paw_z = 0.048 + dz_h
            target_pawh_head = Vector((paw_x, paw_y, paw_z))

            l_hock = rest_len[f"tiger_{tag}_Hock"]
            if stance_h:
                s_st = u_h / duty
                hock_tilt_y = -0.42 + 0.34 * s_st
            else:
                curl = math.sin(math.pi * (swing_h ** 0.85))
                hock_tilt_y = -0.08 - 0.46 * curl - 0.12 * swing_h

            hock_dir = Vector((sx * 0.02, hock_tilt_y, -1.0)).normalized()
            target_calcaneus = target_pawh_head - hock_dir * l_hock

            dir_thigh, dir_shin = solve_two_bone_ik(
                p_thigh.head.copy(),
                target_calcaneus,
                rest_len[f"tiger_{tag}_Thigh"],
                rest_len[f"tiger_{tag}_Shin"],
                pole_dir=Vector((sx * 0.05, -1.0, 0.12)).normalized(),
            )
            aim_pose_bone(p_thigh, dir_thigh)
            aim_pose_bone(p_shin, dir_shin)
            aim_pose_bone(p_hock, hock_dir)

            if stance_h:
                pawh_dir = Vector((0.0, -1.0, -0.24)).normalized()
            else:
                paw_curl = math.sin(math.pi * (swing_h ** 0.85))
                pawh_dir = Vector((0.0, -1.0 + 0.30 * paw_curl, -0.24 - 0.78 * paw_curl)).normalized()
            aim_pose_bone(p_pawh, pawh_dir)

        for b in pb:
            q = b.rotation_quaternion.copy()
            if b.name in prev_quats and prev_quats[b.name].dot(q) < 0.0:
                q.negate()
                b.rotation_quaternion = q
            prev_quats[b.name] = q.copy()
            b.keyframe_insert(data_path="rotation_quaternion", frame=frame)
            if b.name in ("tiger_Pelvis", "tiger_L_Scapula", "tiger_R_Scapula"):
                b.keyframe_insert(data_path="location", frame=frame)

    for fc in action.fcurves:
        for kp in fc.keyframe_points:
            kp.interpolation = "LINEAR"

    bpy.ops.object.mode_set(mode="OBJECT")
    print(f"[Anim] Baked 48-frame (1.60s) cyclic 'ProwlWalk' action across {len(action.fcurves)} F-curves")
    return action


def export_tiger_glb(out_glb_path):
    os.makedirs(os.path.dirname(os.path.abspath(out_glb_path)), exist_ok=True)
    rna_props = set(bpy.ops.export_scene.gltf.get_rna_type().properties.keys())
    desired_kwargs = {
        "filepath": out_glb_path,
        "export_format": "GLB",
        "export_yup": True,
        "export_apply": False,
        "export_skins": True,
        "export_all_influences": False,
        "export_animations": True,
        "export_animation_mode": "ACTIONS",
        "export_frame_range": True,
        "export_frame_step": 1,
        "export_force_sampling": True,
        "export_materials": "EXPORT",
        "export_image_format": "AUTO",
    }
    valid_kwargs = {k: v for k, v in desired_kwargs.items() if k in rna_props}
    print(f"[Export] Exporting binary GLB with options: {list(valid_kwargs.keys())}")
    bpy.ops.export_scene.gltf(**valid_kwargs)
    print(f"[Export] Wrote {out_glb_path} ({os.path.getsize(out_glb_path) / 1024.0:.1f} KB)")


def render_cycles_qa_contact_sheet(tiger, arm_obj, out_sheet_path):
    scene = bpy.context.scene
    scene.cycles.samples = 48
    if hasattr(scene.cycles, "use_denoising"):
        scene.cycles.use_denoising = False

    bpy.ops.mesh.primitive_plane_add(size=14.0, location=(0.0, 0.0, 0.0))
    floor = bpy.context.active_object
    fmat = bpy.data.materials.new("QAFloorMat")
    fmat.use_nodes = True
    fbsdf = fmat.node_tree.nodes.get("Principled BSDF")
    if fbsdf:
        fbsdf.inputs["Base Color"].default_value = (0.025, 0.032, 0.042, 1.0)
        fbsdf.inputs["Roughness"].default_value = 0.25
    floor.data.materials.append(fmat)

    world = bpy.data.worlds.new("QAWorld")
    world.use_nodes = True
    bg = world.node_tree.nodes.get("Background")
    if bg:
        bg.inputs["Color"].default_value = (0.045, 0.055, 0.075, 1.0)
        bg.inputs["Strength"].default_value = 0.9
    scene.world = world

    def add_area_light(name, loc, target, energy, color, size=2.4):
        ldata = bpy.data.lights.new(name=name, type="AREA")
        ldata.energy = energy
        ldata.color = color
        ldata.size = size
        lobj = bpy.data.objects.new(name, ldata)
        bpy.context.collection.objects.link(lobj)
        lobj.location = Vector(loc)
        direction = (Vector(target) - Vector(loc)).normalized()
        lobj.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()
        return lobj

    lights = [
        add_area_light("KeyLight", (2.6, -2.6, 2.4), (0.0, -0.1, 0.65), 420.0, (1.0, 0.95, 0.88), 2.5),
        add_area_light("FillLight", (-2.8, -1.9, 1.6), (0.0, -0.1, 0.60), 220.0, (0.78, 0.88, 1.0), 2.8),
        add_area_light("RimLight", (-1.5, 3.0, 2.2), (0.0, 0.1, 0.75), 360.0, (0.85, 0.96, 1.0), 2.2),
    ]

    cam_data = bpy.data.cameras.new("QACam")
    cam_obj = bpy.data.objects.new("QACam", cam_data)
    bpy.context.collection.objects.link(cam_obj)
    scene.camera = cam_obj

    pw, ph = 960, 720
    scene.render.resolution_x = pw
    scene.render.resolution_y = ph
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = "PNG"
    scene.render.image_settings.color_mode = "RGBA"

    views = [
        # Panel 0 (Top-Left): Full Lateral Profile (wider camera so snout-to-tail tip fits cleanly)
        (0, (3.65, 0.18, 0.62), (0.0, 0.14, 0.52), 50.0),
        # Panel 1 (Top-Right): 3/4 Front Hero Prowl (Frame 12 - LF touchdown)
        (12, (2.20, -2.35, 0.90), (0.0, -0.14, 0.56), 50.0),
        # Panel 2 (Bottom-Left): Close Front-3/4 Portrait (Frame 24 - Head, eyes, ears, cheek ruff, muzzle)
        (24, (-1.12, -2.10, 0.95), (0.0, -0.78, 0.80), 62.0),
        # Panel 3 (Bottom-Right): Rear-3/4 Dorsal & Back-Ear White Ocelli + Ringed Tail (Frame 36)
        (36, (-2.15, 2.45, 1.24), (0.0, 0.08, 0.60), 50.0),
    ]

    panels = []
    for idx, (frame_no, cam_pos, look_at, lens_mm) in enumerate(views):
        scene.frame_set(frame_no)
        bpy.context.view_layer.update()
        cam_data.lens = lens_mm
        cam_obj.location = Vector(cam_pos)
        d = (Vector(look_at) - Vector(cam_pos)).normalized()
        cam_obj.rotation_euler = d.to_track_quat("-Z", "Y").to_euler()

        tmp_panel = f"/tmp/qa_panel_{idx}.png"
        scene.render.filepath = tmp_panel
        print(f"[QA] Rendering Cycles panel {idx + 1}/4 at frame {frame_no}...")
        bpy.ops.render.render(write_still=True)

        p_img = bpy.data.images.load(tmp_panel)
        buf = np.empty(pw * ph * 4, dtype=np.float32)
        p_img.pixels.foreach_get(buf)
        panels.append(buf.reshape((ph, pw, 4)).copy())
        bpy.data.images.remove(p_img)

    top_row = np.concatenate([panels[0], panels[1]], axis=1)
    bot_row = np.concatenate([panels[2], panels[3]], axis=1)
    grid = np.concatenate([bot_row, top_row], axis=0)
    grid[ph - 2 : ph + 2, :, :3] = 0.18
    grid[:, pw - 2 : pw + 2, :3] = 0.18

    os.makedirs(os.path.dirname(os.path.abspath(out_sheet_path)), exist_ok=True)
    sheet_img = bpy.data.images.new("TigerContactSheet", width=pw * 2, height=ph * 2, alpha=True)
    sheet_img.colorspace_settings.name = "sRGB"
    sheet_img.pixels.foreach_set(grid.ravel())
    sheet_img.filepath_raw = out_sheet_path
    sheet_img.file_format = "PNG"
    sheet_img.save()
    print(f"[QA] Saved 2x2 Cycles contact sheet to {out_sheet_path} ({pw * 2}x{ph * 2})")

    for obj in [floor, cam_obj, *lights]:
        bpy.data.objects.remove(obj, do_unlink=True)


def main():
    out_glb, out_sheet = parse_cli_args()
    clear_scene()
    enable_cycles_gpu()

    tiger = build_tiger_sculpture()
    unwrap_and_bake_pelage_texture(tiger, tex_size=2048)
    arm_obj = create_tiger_armature_and_skin(tiger)
    bake_prowl_walk_cycle(arm_obj)

    bpy.context.scene.frame_set(0)
    bpy.context.view_layer.update()
    export_tiger_glb(out_glb)

    render_cycles_qa_contact_sheet(tiger, arm_obj, out_sheet)
    print("[Done] Modal Blender 4.2 Bengal Tiger pipeline succeeded.")


if __name__ == "__main__":
    main()
