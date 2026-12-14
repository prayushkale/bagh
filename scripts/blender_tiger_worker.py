"""
Headless Blender 4.2 LTS Rigging, Texture-Enrichment & Animation Worker (Modal NVIDIA L4 GPU).
Transforms the reference-reconstructed high-detail 3D Bengal tiger mesh into our production
SkinnedMesh GLB:
  1. Imports raw 3D tiger GLB, scales to 1:1 adult Panthera tigris dimensions (1.92x -> ~1.02 m
     shoulder/nape height, ~2.20 m total length), smoothly straightens the slight studio neck turn
     and tail drift to exact X=0 sagittal symmetry, and grounds all 4 paws on Z=0.
  2. UV-preserving Decimate (~34k triangles) maintaining razor-sharp pelage UVs.
  3. Resizes & enriches the embedded 2048x2048 pelage texture via Cycles L4 GPU 3D position/normal
     lookup (golden-amber irises with vertical slit pupils, white back-ear ocelli spots, rich
     velvet-black stripe contrast).
  4. Data-driven landmark extraction from actual mesh cross-sections to place all 33 symmetric
     quadruped tiger_* bones dead-center inside the limbs, scapulae, spine, head, ears, jaw & tail,
     bound via welded geodesic bone-heat diffusion + DATA_TRANSFER + L/R limb isolation.
  5. Bakes a poised 48-frame (1.60s @ 30fps) 4-beat lateral-sequence "ProwlWalk" cycle via 2-bone
     analytical limb IK, exports public/bengal_tiger.glb, and renders a 2x2 Cycles L4 GPU QA sheet.
"""

import math
import os
import sys
import bpy
import bmesh
import numpy as np
from mathutils import Euler, Quaternion, Vector


def parse_cli_args():
    argv = sys.argv
    if "--" in argv:
        argv = argv[argv.index("--") + 1 :]
    else:
        argv = []
    in_glb = "/tmp/raw_tiger_input.glb"
    out_glb = "/tmp/bengal_tiger.glb"
    out_sheet = "/tmp/tiger_contact_sheet.png"
    for i, arg in enumerate(argv):
        if arg == "--in-glb" and i + 1 < len(argv):
            in_glb = argv[i + 1]
        elif arg == "--out-glb" and i + 1 < len(argv):
            out_glb = argv[i + 1]
        elif arg == "--out-sheet" and i + 1 < len(argv):
            out_sheet = argv[i + 1]
    return in_glb, out_glb, out_sheet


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


def smoothstep(e0, e1, x):
    t = np.clip((x - e0) / (e1 - e0 + 1e-12), 0.0, 1.0)
    return t * t * (3.0 - 2.0 * t)


def import_and_normalize_tiger_mesh(in_glb_path):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    enable_cycles_gpu()

    print(f"[Import] Loading raw 3D tiger mesh from {in_glb_path}...")
    bpy.ops.import_scene.gltf(filepath=in_glb_path)

    mesh_objs = [o for o in bpy.context.scene.objects if o.type == "MESH"]
    if not mesh_objs:
        raise RuntimeError("Imported GLB contains no MESH objects")

    bpy.ops.object.select_all(action="DESELECT")
    for o in mesh_objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = mesh_objs[0]
    if len(mesh_objs) > 1:
        bpy.ops.object.join()

    tiger = bpy.context.active_object
    # Clear any parent empties from glTF import while keeping world transform
    if tiger.parent is not None:
        mat_w = tiger.matrix_world.copy()
        old_parent = tiger.parent
        tiger.parent = None
        tiger.matrix_world = mat_w
        bpy.data.objects.remove(old_parent, do_unlink=True)

    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    tiger.name = "BengalTiger"

    # Scale uniformly by 1.92x to true adult 250 kg Panthera tigris meters
    # In Blender coords after glTF import: +X = Left, -Y = Forward (head), +Y = Rear (tail), +Z = Up
    n_v = len(tiger.data.vertices)
    coords = np.empty(n_v * 3, dtype=np.float32)
    tiger.data.vertices.foreach_get("co", coords)
    coords = coords.reshape((-1, 3)) * 1.92

    # 1. Center torso laterally
    coords[:, 0] += 0.016

    # 2. Smoothly unturn the ~22.6 deg studio head/neck yaw around cervical base (x=0, y=-0.48)
    #    and center eye/ear/nasal midline squarely on X = 0.000!
    x = coords[:, 0].copy()
    y = coords[:, 1].copy()
    z = coords[:, 2].copy()

    w_head = smoothstep(-0.34, -0.64, y) * smoothstep(0.42, 0.58, z)
    ang = -0.378 * w_head
    ca = np.cos(ang)
    sa = np.sin(ang)
    dy_piv = y - (-0.48)
    x_new = x * ca - dy_piv * sa
    y_new = -0.48 + x * sa + dy_piv * ca
    # Exact lateral centering so both eyes, nasal bridge, and ears straddle X = 0.000 symmetrically
    x_new += 0.0415 * w_head

    # 3. Gently center tail lateral drift (y_bl > 0.70)
    w_tail = smoothstep(0.70, 1.05, y_new)
    x_new -= 0.045 * w_tail

    # 4. Ground lowest paw sole vertices cleanly at Z = 0.000
    z_min = float(z.min())
    z_new = z - z_min

    # -------------------------------------------------------------------------
    # 5. ANATOMICALLY CRISP, DIGNIFIED ROYAL BENGAL MALE PROPORTIONS
    #    Preserves the natural crispness of the original Hunyuan tiger skull while
    #    refining proportions to match ref_bagh_nocturne_lookdev.jpg:
    #    - Sleek, swept-back cheek ruffs (tucking overly puffy round jowls inward)
    #    - Dignified +7-9% skull/muzzle presence + muscular scapular shoulder ridge
    #    - Subtle, crisp anatomical brow ridge (NO heavy lumpy Gaussian bumps!)
    # -------------------------------------------------------------------------
    # Gently streamline mid-flank barrel (-4.0% lateral) so shoulders and skull read athletic
    w_waist = (
        np.exp(-(((y_new - 0.14) / 0.28) ** 2))
        * smoothstep(0.32, 0.56, z_new)
        * (1.0 - smoothstep(-0.22, -0.45, y_new))
    )
    x_new *= 1.0 - 0.040 * w_waist

    # Build up the muscular scapular / trapezius shoulder ridge behind the neck
    w_shoulder = (
        np.exp(-(((y_new + 0.34) / 0.22) ** 2))
        * smoothstep(0.68, 0.94, z_new)
    )
    z_new += 0.036 * w_shoulder
    x_new += np.sign(x_new) * 0.012 * w_shoulder * smoothstep(0.05, 0.18, np.abs(x_new))

    # Restrained, dignified male skull proportions (broad & powerful without ballooning the cheeks!)
    w_skull = smoothstep(-0.42, -0.68, y_new) * smoothstep(0.46, 0.66, z_new)
    piv_y = -0.68
    piv_z = 0.880
    sx_head = 1.0 + 0.045 * w_skull
    sy_head = 1.0 + 0.095 * w_skull
    sz_head = 1.0 + 0.070 * w_skull

    x_new = x_new * sx_head
    y_new = piv_y + (y_new - piv_y) * sy_head - 0.016 * w_skull
    z_new = piv_z + (z_new - piv_z) * sz_head - 0.026 * w_skull

    # Measure anterior snout tip directly from normalized skull
    front_mask = (y_new < -0.84) & (z_new > 0.65)
    front_indices = np.flatnonzero(front_mask)
    ni = front_indices[int(np.argmin(y_new[front_mask]))]
    nose_x = float(x_new[ni])
    nose_y = float(y_new[ni])
    nose_z = float(z_new[ni])
    eye_z = nose_z + 0.098
    eye_y = nose_y + 0.096
    rx = x_new - nose_x * smoothstep(-0.72, -0.96, y_new)
    ax = np.abs(rx)
    sgn_x = np.where(rx >= 0.0, 1.0, -1.0)

    # 5a. Sleek, swept-back cheek ruffs: remove bulbous round lower-jowl puffiness so face reads lean & fierce
    ruff_tuck = (
        smoothstep(0.110, 0.190, ax)
        * np.exp(-(((y_new - (eye_y + 0.055)) / 0.110) ** 2))
        * np.exp(-(((z_new - (nose_z - 0.020)) / 0.105) ** 2))
    )
    x_new -= sgn_x * 0.040 * ruff_tuck
    y_new += 0.025 * ruff_tuck

    # Also gently symmetrize any residual left-vs-right cheek ruff fullness (> 15.5 cm from midline)
    excess_r = np.maximum(-x_new - 0.155, 0.0) * smoothstep(-0.62, -0.78, y_new) * smoothstep(0.68, 0.80, z_new)
    x_new += 0.36 * excess_r
    excess_l = np.maximum(x_new - 0.155, 0.0) * smoothstep(-0.62, -0.78, y_new) * smoothstep(0.68, 0.80, z_new)
    x_new -= 0.20 * excess_l

    # 5b. Subtle, crisp anatomical supraorbital brow frame (6-8 mm clean feline intensity, zero lumpy dents)
    brow_y_mask = smoothstep(eye_y + 0.055, eye_y - 0.008, y_new) * smoothstep(nose_y + 0.01, eye_y - 0.045, y_new)
    brow_z_mask = np.exp(-(((z_new - (eye_z + 0.028)) / 0.028) ** 2))
    brow_lat_mask = smoothstep(0.015, 0.042, ax) * (1.0 - smoothstep(0.095, 0.140, ax))
    inner_scowl = 1.0 - 0.55 * smoothstep(0.025, 0.105, ax)
    brow_w = brow_y_mask * brow_z_mask * brow_lat_mask
    z_new -= 0.008 * brow_w * (0.45 + 0.55 * inner_scowl)
    y_new -= 0.007 * brow_w * (0.50 + 0.50 * inner_scowl)

    # 5c. Crisp, broad squared snout & firm lower jaw (subtle 5 mm refinement, no puffy bumps)
    muzzle_w = (
        smoothstep(eye_y + 0.01, nose_y + 0.025, y_new)
        * np.exp(-(((z_new - (nose_z - 0.004)) / 0.045) ** 2))
        * smoothstep(0.020, 0.055, ax)
        * (1.0 - smoothstep(0.085, 0.120, ax))
    )
    x_new += sgn_x * 0.005 * muzzle_w
    y_new -= 0.004 * muzzle_w

    chin_w = (
        smoothstep(eye_y + 0.05, nose_y + 0.03, y_new)
        * np.exp(-(((z_new - (nose_z - 0.082)) / 0.032) ** 2))
        * (1.0 - smoothstep(0.058, 0.095, ax))
    )
    z_new -= 0.005 * chin_w
    y_new -= 0.004 * chin_w

    # 5d. Alert, slightly canted predator ears (~9 deg outward-back)
    ear_base_z = eye_z + 0.070
    ear_w = (
        smoothstep(ear_base_z, ear_base_z + 0.045, z_new)
        * smoothstep(0.065, 0.115, ax)
        * smoothstep(-0.68, -0.80, y_new)
        * (1.0 - smoothstep(-0.96, -1.04, y_new))
    )
    ear_h = np.maximum(z_new - ear_base_z, 0.0)
    x_new += sgn_x * 0.14 * ear_h * ear_w
    y_new += 0.15 * ear_h * ear_w
    z_new -= 0.06 * ear_h * ear_w

    print(
        f"[Sculpt] Anatomically refined Bengal head: nose=(x={nose_x:.3f}, y={nose_y:.3f}, z={nose_z:.3f}), "
        f"head_X=[{float(x_new[y_new < -0.70].min()):.3f}, {float(x_new[y_new < -0.70].max()):.3f}], "
        f"head_W={float(x_new[y_new < -0.70].max() - x_new[y_new < -0.70].min()):.3f}m, "
        f"head_H={float(z_new[y_new < -0.70].max() - z_new[y_new < -0.70].min()):.3f}m"
    )

    coords[:, 0] = x_new
    coords[:, 1] = y_new
    coords[:, 2] = z_new
    tiger.data.vertices.foreach_set("co", coords.ravel())
    tiger.data.update()

    # UV-preserving Decimate to ~32,500 triangles so UVs stay 100% crisp and leave ~1,600 tris budget for mouth/fangs
    cur_tris = len(tiger.data.polygons)
    target_tris = 32500
    if cur_tris > target_tris:
        dec = tiger.modifiers.new(name="UVSafeDecimate", type="DECIMATE")
        dec.decimate_type = "COLLAPSE"
        dec.ratio = target_tris / float(cur_tris)
        if hasattr(dec, "delimit"):
            dec.delimit = {"UV"}
        bpy.ops.object.modifier_apply(modifier=dec.name)

    bm = bmesh.new()
    bm.from_mesh(tiger.data)
    bmesh.ops.triangulate(bm, faces=bm.faces)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(tiger.data)
    bm.free()

    # Shift existing pelage UVs cleanly from v in [0, 1] -> [0.028, 1.0] so bottom strip v in [0, 0.024]
    # is dedicated exclusively to the recessed oral cavity, dark crimson gums/tongue, and sculpted ivory fangs!
    uv_layer = tiger.data.uv_layers.active
    if uv_layer is not None:
        uv_flat = np.empty(len(uv_layer.data) * 2, dtype=np.float32)
        uv_layer.data.foreach_get("uv", uv_flat)
        uv_arr = uv_flat.reshape((-1, 2))
        uv_arr[:, 1] = 0.028 + uv_arr[:, 1] * 0.972
        uv_layer.data.foreach_set("uv", uv_arr.ravel())
        tiger.data.update()

    bpy.ops.object.shade_smooth()
    print(f"[Mesh] Normalized Hunyuan 3D BengalTiger: {len(tiger.data.vertices)} verts, {len(tiger.data.polygons)} tris")
    return tiger


def build_anatomical_roar_mouth_and_fangs(tiger):
    """
    Splits the closed mouth seam cleanly along the anatomical lip line and constructs:
      - Recessed dark velvety oral cavity + upper palate dome (100% tiger_Head)
      - Dark lower jaw floor + contoured feline tongue (100% tiger_Jaw)
      - Elastic inner buccal cheek-curtains (graded 0..1 tiger_Head -> tiger_Jaw, zero open holes!)
      - 20 sculpted curved Bengal tiger teeth (2 long upper canines, 2 lower canines, 12 incisors, 4 premolars)
        recessed cleanly inside the closed lips at rest and revealed naturally when tiger_Jaw rotates open.
    Stores clean vertex tags in temporary vertex groups (_oral_head, _oral_jaw, _oral_buccal) for skinning.
    """
    n_v = len(tiger.data.vertices)
    v_co = np.empty(n_v * 3, dtype=np.float32)
    tiger.data.vertices.foreach_get("co", v_co)
    v_co = v_co.reshape((-1, 3))
    front_m = (v_co[:, 1] < -0.82) & (v_co[:, 2] > 0.65)
    f_idx = np.flatnonzero(front_m)
    ni = f_idx[int(np.argmin(v_co[front_m, 1]))]
    nose_x = float(v_co[ni, 0])
    nose_y = float(v_co[ni, 1])
    nose_z = float(v_co[ni, 2])

    # Anatomical curved lip cleft z(x, y): sits cleanly inside the true black mouth seam BELOW the whisker pads!
    def cleft_z_at(px, py):
        dy = max(py - nose_y, 0.0)
        return nose_z - 0.059 - 0.10 * dy + 0.004 * math.exp(-((px - nose_x) / 0.020) ** 2)

    # Helper: measure anterior outer lip surface Y at a given (x, z) so internal teeth & cavity NEVER poke out at rest!
    def outer_surface_y_at(qx, qz):
        m = (
            (np.abs(v_co[:, 0] - qx) < 0.014)
            & (np.abs(v_co[:, 2] - qz) < 0.014)
            & (v_co[:, 1] < nose_y + 0.14)
        )
        if np.sum(m) > 0:
            return float(np.percentile(v_co[m, 1], 15))
        return nose_y + 0.045

    bm = bmesh.new()
    bm.from_mesh(tiger.data)
    bm.verts.ensure_lookup_table()
    bm.edges.ensure_lookup_table()
    bm.faces.ensure_lookup_table()

    uv_lay = bm.loops.layers.uv.active
    deform_lay = bm.verts.layers.deform.verify()

    vg_head_tag = tiger.vertex_groups.new(name="_oral_head")
    vg_jaw_tag = tiger.vertex_groups.new(name="_oral_jaw")
    vg_buccal_tag = tiger.vertex_groups.new(name="_oral_buccal")
    id_h = vg_head_tag.index
    id_j = vg_jaw_tag.index
    id_b = vg_buccal_tag.index

    # 1. Partition anterior mouth faces cleanly across the cleft plane and split seam edges
    mouth_half_w = 0.064
    mouth_back_y = nose_y + 0.145
    upper_faces = set()
    lower_faces = set()
    for f in bm.faces:
        c = f.calc_center_median()
        if abs(c.x - nose_x) < mouth_half_w + 0.016 and c.y < mouth_back_y + 0.020:
            cz = cleft_z_at(c.x, c.y)
            if abs(c.z - cz) < 0.048:
                if c.z >= cz:
                    upper_faces.add(f)
                else:
                    lower_faces.add(f)

    seam_edges = []
    for e in bm.edges:
        if len(e.link_faces) == 2:
            f0, f1 = e.link_faces[0], e.link_faces[1]
            if (f0 in upper_faces and f1 in lower_faces) or (f1 in upper_faces and f0 in lower_faces):
                mid = 0.5 * (e.verts[0].co + e.verts[1].co)
                if abs(mid.x - nose_x) < mouth_half_w and mid.y < mouth_back_y:
                    seam_edges.append(e)

    if len(seam_edges) >= 4:
        bmesh.ops.split_edges(bm, edges=seam_edges)
        bm.verts.ensure_lookup_table()
        bm.edges.ensure_lookup_table()
        bm.faces.ensure_lookup_table()
        print(f"[Mouth] Split {len(seam_edges)} lip-seam edges cleanly along mouth cleft (z_front={cleft_z_at(nose_x, nose_y + 0.04):.3f})")
    else:
        print(f"[Mouth] Warning: only {len(seam_edges)} seam edges found")

    # Tag outer upper-lip & lower-lip boundary verts so upper lip stays 100% Head and lower lip 100% Jaw
    upper_rim_edges = []
    lower_rim_edges = []
    for e in bm.edges:
        if len(e.link_faces) == 1:
            f = e.link_faces[0]
            mid = 0.5 * (e.verts[0].co + e.verts[1].co)
            if abs(mid.x - nose_x) < mouth_half_w + 0.008 and mid.y < mouth_back_y + 0.008:
                cz = cleft_z_at(mid.x, mid.y)
                if abs(mid.z - cz) < 0.048:
                    if f in upper_faces:
                        upper_rim_edges.append(e)
                        for v in e.verts:
                            v[deform_lay][id_h] = 1.0
                    elif f in lower_faces:
                        lower_rim_edges.append(e)
                        for v in e.verts:
                            v[deform_lay][id_j] = 1.0

    def assign_face_uv(face, u_val, v_val):
        if uv_lay is not None:
            for lp in face.loops:
                lp[uv_lay].uv = (u_val, v_val)

    # Extrude both lip rims inward into JET-BLACK fleshy feline lip margins (real Bengal tigers have black lips framing crimson gums & ivory fangs!)
    def extrude_inner_rim(rim_edges, dy_in, dz_off, tag_id, uv_u):
        if not rim_edges:
            return []
        v_map = {}
        for e in rim_edges:
            for v in e.verts:
                if v not in v_map:
                    in_x = nose_x + (v.co.x - nose_x) * 0.86
                    nv = bm.verts.new((in_x, v.co.y + dy_in, v.co.z + dz_off))
                    nv[deform_lay][tag_id] = 1.0
                    v_map[v] = nv
            v0, v1 = e.verts[0], e.verts[1]
            nv0, nv1 = v_map[v0], v_map[v1]
            try:
                nf = bm.faces.new((v0, v1, nv1, nv0))
                assign_face_uv(nf, uv_u, 0.010)
            except ValueError:
                pass
        return list(v_map.values())

    extrude_inner_rim(upper_rim_edges, 0.018, 0.004, id_h, 0.06)
    extrude_inner_rim(lower_rim_edges, 0.018, -0.004, id_j, 0.06)

    # 2. Build recessed dark oral cavity strictly BEHIND the closed lips (outer_surface_y + 0.022 m)
    def add_curved_sheet(u_vals, v_vals, pos_fn, uv_fn, tag_fn):
        nu, nv = len(u_vals), len(v_vals)
        grid = []
        for j, vv in enumerate(v_vals):
            row = []
            for i, uu in enumerate(u_vals):
                p = pos_fn(uu, vv)
                vert = bm.verts.new(p)
                tag_id, w_b = tag_fn(uu, vv)
                if tag_id is not None:
                    vert[deform_lay][tag_id] = 1.0
                if w_b is not None:
                    vert[deform_lay][id_b] = w_b
                row.append(vert)
            grid.append(row)
        for j in range(nv - 1):
            for i in range(nu - 1):
                try:
                    f = bm.faces.new((grid[j][i], grid[j][i + 1], grid[j + 1][i + 1], grid[j + 1][i]))
                    if uv_lay is not None:
                        u0, v0 = uv_fn(u_vals[i], v_vals[j])
                        u1, v1 = uv_fn(u_vals[i + 1], v_vals[j + 1])
                        um = 0.5 * (u0 + u1)
                        vm = 0.5 * (v0 + v1)
                        for lp in f.loops:
                            lp[uv_lay].uv = (um, vm)
                except ValueError:
                    pass

    front_lip_y = outer_surface_y_at(nose_x, cleft_z_at(nose_x, nose_y + 0.04))
    pal_y0 = front_lip_y + 0.024
    pal_y1 = nose_y + 0.185
    u_lat = np.linspace(-1.0, 1.0, 10)
    v_dep = np.linspace(0.0, 1.0, 8)

    # Upper palate & dark throat roof (100% tiger_Head), recessed safely inside upper muzzle
    add_curved_sheet(
        u_lat,
        v_dep,
        lambda u, v: (
            nose_x + u * (0.040 + 0.012 * v - 0.010 * (1.0 - v) ** 2),
            pal_y0 + v * (pal_y1 - pal_y0) + 0.012 * (u * u) * (1.0 - v),
            cleft_z_at(nose_x + u * 0.040, pal_y0 + v * (pal_y1 - pal_y0)) + 0.008 + 0.022 * (1.0 - u * u) * (0.35 + 0.65 * v),
        ),
        lambda u, v: (0.14 if v > 0.45 else 0.42, 0.010),
        lambda u, v: (id_h, None),
    )

    # Back dark throat wall (graded cleanly 0..1 across jaw hinge)
    u_thr = np.linspace(-1.0, 1.0, 8)
    v_thr = np.linspace(0.0, 1.0, 6)
    thr_z_top = cleft_z_at(nose_x, pal_y1) + 0.028
    thr_z_bot = cleft_z_at(nose_x, pal_y1) - 0.022
    add_curved_sheet(
        u_thr,
        v_thr,
        lambda u, v: (
            nose_x + u * 0.050,
            pal_y1 + 0.008 * (1.0 - u * u),
            thr_z_top * (1.0 - v) + thr_z_bot * v,
        ),
        lambda u, v: (0.10, 0.010),
        lambda u, v: (None, float(v)),
    )

    # Elastic dark left & right buccal cheek-curtains (graded 0..1 top->bottom so open jaw forms a clean organic feline mouth corner!)
    for side in (-1.0, 1.0):
        add_curved_sheet(
            np.linspace(0.0, 1.0, 8),
            np.linspace(0.0, 1.0, 6),
            lambda u, v, s=side: (
                nose_x + s * (0.044 + 0.010 * u - 0.004 * math.sin(math.pi * v)),
                (pal_y0 + 0.014) + u * (pal_y1 - (pal_y0 + 0.014)),
                cleft_z_at(nose_x + s * 0.044, (pal_y0 + 0.014) + u * (pal_y1 - (pal_y0 + 0.014))) + 0.016 * (1.0 - 2.0 * v),
            ),
            lambda u, v: (0.08, 0.010),
            lambda u, v: (None, float(v)),
        )

    # Lower jaw floor & sculpted dark-crimson feline tongue (100% tiger_Jaw), recessed cleanly inside chin
    add_curved_sheet(
        u_lat,
        v_dep,
        lambda u, v: (
            nose_x + u * (0.034 + 0.010 * v),
            (pal_y0 + 0.012) + v * (pal_y1 - (pal_y0 + 0.012)) + 0.010 * (u * u) * (1.0 - v),
            cleft_z_at(nose_x + u * 0.034, (pal_y0 + 0.012) + v * (pal_y1 - (pal_y0 + 0.012)))
            - 0.010
            + 0.011 * math.exp(-((u / 0.62) ** 2)) * math.sin(math.pi * min(max(v, 0.0), 1.0)) ** 0.75,
        ),
        lambda u, v: (0.50 if abs(u) < 0.70 and v < 0.75 else 0.16, 0.010),
        lambda u, v: (id_j, None),
    )

    # 3. Anatomically Sculpted Curved Bengal Tiger Teeth
    #    Positioned strictly BEHIND the outer closed lip surface (+0.022..0.032 m in +Y) so ZERO tooth vertex
    #    ever clips through the closed lips at rest, while emerging fiercely when tiger_Jaw rotates open ~32 deg!
    def add_sculpted_tooth(base_pos, length, rx, ry, dir_z, curve_y, curve_x, tag_id, segs=8, rings=5):
        bx, by, bz = base_pos
        ring_verts = []
        for r in range(rings):
            t = r / float(rings)
            rad_scale = (1.0 - t) ** 0.78
            cz = bz + dir_z * (t * length)
            cy = by + curve_y * (t * t) * length
            cx = bx + curve_x * (t * t) * length
            row = []
            for s in range(segs):
                a = (2.0 * math.pi * s) / segs
                vx = cx + math.cos(a) * rx * rad_scale
                vy = cy + math.sin(a) * ry * rad_scale
                vert = bm.verts.new((vx, vy, cz))
                vert[deform_lay][tag_id] = 1.0
                row.append(vert)
            ring_verts.append(row)

        tip_v = bm.verts.new((
            bx + curve_x * length,
            by + curve_y * length,
            bz + dir_z * length,
        ))
        tip_v[deform_lay][tag_id] = 1.0

        for r in range(rings - 1):
            t_mid = (r + 0.5) / float(rings)
            u_enamel = 0.72 + 0.24 * t_mid
            for s in range(segs):
                sn = (s + 1) % segs
                v00, v01 = ring_verts[r][s], ring_verts[r][sn]
                v10, v11 = ring_verts[r + 1][s], ring_verts[r + 1][sn]
                quad = (v00, v01, v11, v10) if dir_z < 0 else (v00, v10, v11, v01)
                try:
                    f = bm.faces.new(quad)
                    assign_face_uv(f, u_enamel, 0.010)
                except ValueError:
                    pass

        for s in range(segs):
            sn = (s + 1) % segs
            v0, v1 = ring_verts[-1][s], ring_verts[-1][sn]
            tri = (v0, v1, tip_v) if dir_z < 0 else (v0, tip_v, v1)
            try:
                f = bm.faces.new(tri)
                assign_face_uv(f, 0.96, 0.010)
            except ValueError:
                pass

    # Upper canines & incisors recessed cleanly behind upper lip (y >= outer_surface_y + 0.022)
    for side in (-1.0, 1.0):
        cx = nose_x + side * 0.028
        cz_cleft = cleft_z_at(cx, pal_y0 + 0.012)
        cy = max(outer_surface_y_at(cx, cz_cleft + 0.008) + 0.022, pal_y0 + 0.010)
        cz = cz_cleft + 0.018
        add_sculpted_tooth(
            (cx, cy, cz),
            length=0.036,
            rx=0.0062,
            ry=0.0074,
            dir_z=-1.0,
            curve_y=0.22,
            curve_x=-side * 0.05,
            tag_id=id_h,
            segs=10,
            rings=5,
        )
        # Upper Premolar behind canine
        pm_x = nose_x + side * 0.033
        pm_y = cy + 0.022
        add_sculpted_tooth(
            (pm_x, pm_y, cleft_z_at(pm_x, pm_y) + 0.014),
            length=0.013,
            rx=0.0040,
            ry=0.0062,
            dir_z=-1.0,
            curve_y=0.08,
            curve_x=0.0,
            tag_id=id_h,
            segs=6,
            rings=3,
        )

    # 6 Upper Incisors neatly recessed inside upper front lip
    for inc_i in range(6):
        u_inc = (inc_i - 2.5) / 2.5
        ix = nose_x + u_inc * 0.0165
        iz_cleft = cleft_z_at(ix, pal_y0)
        iy = max(outer_surface_y_at(ix, iz_cleft + 0.008) + 0.020, pal_y0 + 0.004 * (u_inc * u_inc))
        add_sculpted_tooth(
            (ix, iy, iz_cleft + 0.014),
            length=0.0095,
            rx=0.0024,
            ry=0.0025,
            dir_z=-1.0,
            curve_y=0.12,
            curve_x=0.0,
            tag_id=id_h,
            segs=6,
            rings=3,
        )

    # Lower canines & incisors recessed cleanly behind lower lip (interlocking inside upper canines)
    for side in (-1.0, 1.0):
        cx = nose_x + side * 0.022
        cz_cleft = cleft_z_at(cx, pal_y0 + 0.018)
        cy = max(outer_surface_y_at(cx, cz_cleft - 0.008) + 0.024, pal_y0 + 0.016)
        cz = cz_cleft - 0.016
        add_sculpted_tooth(
            (cx, cy, cz),
            length=0.029,
            rx=0.0054,
            ry=0.0066,
            dir_z=1.0,
            curve_y=0.24,
            curve_x=side * 0.05,
            tag_id=id_j,
            segs=10,
            rings=5,
        )
        pm_x = nose_x + side * 0.027
        pm_y = cy + 0.022
        add_sculpted_tooth(
            (pm_x, pm_y, cleft_z_at(pm_x, pm_y) - 0.013),
            length=0.011,
            rx=0.0036,
            ry=0.0054,
            dir_z=1.0,
            curve_y=0.08,
            curve_x=0.0,
            tag_id=id_j,
            segs=6,
            rings=3,
        )

    for inc_i in range(6):
        u_inc = (inc_i - 2.5) / 2.5
        ix = nose_x + u_inc * 0.0125
        iz_cleft = cleft_z_at(ix, pal_y0 + 0.010)
        iy = max(outer_surface_y_at(ix, iz_cleft - 0.008) + 0.022, pal_y0 + 0.010 + 0.004 * (u_inc * u_inc))
        add_sculpted_tooth(
            (ix, iy, iz_cleft - 0.013),
            length=0.0080,
            rx=0.0021,
            ry=0.0022,
            dir_z=1.0,
            curve_y=0.12,
            curve_x=0.0,
            tag_id=id_j,
            segs=6,
            rings=3,
        )

    bmesh.ops.triangulate(bm, faces=bm.faces)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(tiger.data)
    bm.free()
    bpy.ops.object.shade_smooth()
    print(f"[Mouth] Built recessed oral cavity + 20 sculpted teeth -> total {len(tiger.data.vertices)} verts, {len(tiger.data.polygons)} tris")
    return tiger


def optimize_and_enrich_pelage_texture(tiger, tex_size=2048):
    """
    Extracts the imported high-res baseColor texture, scales to 2048x2048, and uses a fast
    1-sample Cycles L4 GPU 3D Position+Normal UV bake to enrich:
      - Warm molten golden-amber irises (#FFB830) with vertical black feline slit pupils
      - Crisp white back-of-ear ocelli spots on jet-black posterior ear pinnae
      - Deep velvet-black stripe contrast & rich saffron warmth
    """
    orig_img = None
    for mat in tiger.data.materials:
        if mat and mat.use_nodes:
            for node in mat.node_tree.nodes:
                if node.type == "TEX_IMAGE" and node.image is not None:
                    orig_img = node.image
                    break
        if orig_img:
            break

    if orig_img is None:
        raise RuntimeError("No embedded baseColor texture found on imported Hunyuan 3D tiger")

    print(f"[Texture] Original Hunyuan texture: {orig_img.name} ({orig_img.size[0]}x{orig_img.size[1]})")
    work_img = orig_img.copy()
    work_img.name = "BengalTigerPelage2K"
    # Fit original pelage cleanly into top 97.2% of the 2048x2048 atlas (rows 57..2048) matching UV v -> 0.028 + 0.972*v
    pelage_h = int(round(tex_size * 0.972))
    strip_h = tex_size - pelage_h
    work_img.scale(tex_size, pelage_h)

    raw_pixels = np.empty(tex_size * pelage_h * 4, dtype=np.float32)
    work_img.pixels.foreach_get(raw_pixels)
    pelage_rgb = raw_pixels.reshape((pelage_h, tex_size, 4))[:, :, :3].copy()

    rgb = np.zeros((tex_size, tex_size, 3), dtype=np.float32)
    rgb[strip_h:, :, :] = pelage_rgb
    # Fill dedicated bottom strip (rows 0..strip_h) with oral throat, wet crimson gums/tongue, and ivory fangs!
    u_cols = np.linspace(0.0, 1.0, tex_size, dtype=np.float32)
    strip_rgb = np.zeros((strip_h, tex_size, 3), dtype=np.float32)
    # u in [0.00, 0.34]: deep velvety dark oral cavity / throat
    m_throat = u_cols < 0.34
    strip_rgb[:, m_throat, :] = np.array([0.045, 0.014, 0.018], dtype=np.float32)
    # u in [0.34, 0.68]: rich wet dark-crimson gums & feline tongue
    m_gum = (u_cols >= 0.34) & (u_cols < 0.68)
    t_gum = np.clip((u_cols[m_gum] - 0.34) / 0.34, 0.0, 1.0)
    strip_rgb[:, m_gum, 0] = 0.28 + 0.20 * t_gum
    strip_rgb[:, m_gum, 1] = 0.07 + 0.08 * t_gum
    strip_rgb[:, m_gum, 2] = 0.09 + 0.07 * t_gum
    # u in [0.68, 1.00]: warm sculpted ivory canine/incisor enamel (root -> sharp bright tip)
    m_tooth = u_cols >= 0.68
    t_tooth = np.clip((u_cols[m_tooth] - 0.68) / 0.32, 0.0, 1.0)
    strip_rgb[:, m_tooth, 0] = 0.80 + 0.16 * t_tooth
    strip_rgb[:, m_tooth, 1] = 0.72 + 0.19 * t_tooth
    strip_rgb[:, m_tooth, 2] = 0.56 + 0.26 * t_tooth
    rgb[:strip_h, :, :] = strip_rgb

    # Fast 1-sample Cycles L4 GPU 3D position + normal bake on the existing UV layout
    scene = bpy.context.scene
    scene.render.bake.margin = 8
    scene.render.bake.margin_type = "EXTEND"

    def bake_uv_field(name, setup_fn):
        b_img = bpy.data.images.new(name, width=tex_size, height=tex_size, alpha=False, float_buffer=True)
        b_img.colorspace_settings.name = "Non-Color"
        b_mat = bpy.data.materials.new(f"Tmp_{name}")
        b_mat.use_nodes = True
        nodes = b_mat.node_tree.nodes
        links = b_mat.node_tree.links
        nodes.clear()
        out_n = nodes.new("ShaderNodeOutputMaterial")
        tex_n = nodes.new("ShaderNodeTexImage")
        tex_n.image = b_img
        setup_fn(nodes, links, out_n)
        for n in nodes:
            n.select = False
        tex_n.select = True
        nodes.active = tex_n

        saved_mats = list(tiger.data.materials)
        tiger.data.materials.clear()
        tiger.data.materials.append(b_mat)

        bpy.ops.object.select_all(action="DESELECT")
        tiger.select_set(True)
        bpy.context.view_layer.objects.active = tiger
        scene.cycles.samples = 1
        bpy.ops.object.bake(type="EMIT")

        tiger.data.materials.clear()
        for sm in saved_mats:
            tiger.data.materials.append(sm)

        buf = np.empty(tex_size * tex_size * 4, dtype=np.float32)
        b_img.pixels.foreach_get(buf)
        arr = buf.reshape((tex_size, tex_size, 4)).copy()
        bpy.data.images.remove(b_img)
        bpy.data.materials.remove(b_mat)
        return arr

    def setup_pos(nodes, links, out_n):
        tc = nodes.new("ShaderNodeTexCoord")
        vadd = nodes.new("ShaderNodeVectorMath")
        vadd.operation = "ADD"
        vadd.inputs[1].default_value = (3.0, 3.0, 3.0)
        em = nodes.new("ShaderNodeEmission")
        links.new(tc.outputs["Object"], vadd.inputs[0])
        links.new(vadd.outputs["Vector"], em.inputs["Color"])
        links.new(em.outputs["Emission"], out_n.inputs["Surface"])

    def setup_nrm(nodes, links, out_n):
        gm = nodes.new("ShaderNodeNewGeometry")
        vm = nodes.new("ShaderNodeVectorMath")
        vm.operation = "MULTIPLY_ADD"
        vm.inputs[1].default_value = (0.5, 0.5, 0.5)
        vm.inputs[2].default_value = (0.5, 0.5, 0.5)
        em = nodes.new("ShaderNodeEmission")
        links.new(gm.outputs["Normal"], vm.inputs[0])
        links.new(vm.outputs["Vector"], em.inputs["Color"])
        links.new(em.outputs["Emission"], out_n.inputs["Surface"])

    pos_rgba = bake_uv_field("UVPos", setup_pos)
    valid_uv = pos_rgba[:, :, 0] > 0.01
    pos = pos_rgba[:, :, :3] - 3.0
    nrm = bake_uv_field("UVNrm", setup_nrm)[:, :, :3] * 2.0 - 1.0

    px = pos[:, :, 0]
    py = pos[:, :, 1]
    pz = pos[:, :, 2]
    ny = nrm[:, :, 1]
    ax = np.abs(px)

    # Measure dynamic head landmarks from the resculpted tiger vertices for texture enrichment
    n_verts = len(tiger.data.vertices)
    v_co = np.empty(n_verts * 3, dtype=np.float32)
    tiger.data.vertices.foreach_get("co", v_co)
    v_co = v_co.reshape((-1, 3))
    nose_idx = int(np.argmin(v_co[:, 1]))
    nose_y = float(v_co[nose_idx, 1])
    nose_z = float(v_co[nose_idx, 2])
    eye_z_est = nose_z + 0.102
    eye_y_est = nose_y + 0.095
    eye_x_est = 0.072
    ear_mask_verts = (v_co[:, 1] < nose_y + 0.36) & (v_co[:, 2] > eye_z_est + 0.085) & (np.abs(v_co[:, 0]) > 0.08)
    ear_x_est = float(np.median(np.abs(v_co[ear_mask_verts, 0]))) if np.sum(ear_mask_verts) > 10 else 0.145
    ear_y_est = float(np.median(v_co[ear_mask_verts, 1])) if np.sum(ear_mask_verts) > 10 else nose_y + 0.25
    ear_z_est = float(np.percentile(v_co[ear_mask_verts, 2], 65)) if np.sum(ear_mask_verts) > 10 else eye_z_est + 0.14

    # Restrict pelage contrast/eye/ear enrichment strictly to pelage rows (>= strip_h) so oral/teeth strip stays pristine!
    pelage_region = np.zeros((tex_size, tex_size), dtype=bool)
    pelage_region[strip_h + 2 :, :] = True
    valid_pelage = valid_uv & pelage_region

    # 1. Punchy S-curve contrast & vibrant Bengal saffron warmth on valid pelage UV islands
    luma = 0.30 * rgb[:, :, 0] + 0.59 * rgb[:, :, 1] + 0.11 * rgb[:, :, 2]
    dark_pull = smoothstep(0.25, 0.06, luma) * valid_pelage
    rgb = rgb * (1.0 - 0.58 * dark_pull[:, :, None])
    saffron_mid = (rgb[:, :, 0] > rgb[:, :, 2] * 1.32) & (luma > 0.18) & valid_pelage
    rgb[:, :, 0] = np.where(saffron_mid, np.clip(rgb[:, :, 0] * 1.12, 0.0, 1.0), rgb[:, :, 0])
    rgb[:, :, 1] = np.where(saffron_mid, np.clip(rgb[:, :, 1] * 1.05, 0.0, 1.0), rgb[:, :, 1])

    # 2. Convert ONLY true greenish-teal iris pixels tightly inside the eyeballs to natural golden-amber
    #    (strictly excluding white inner-eye corner fur so ZERO yellow blotches bleed onto white facial markings!)
    nose_x = float(v_co[nose_idx, 0])
    rel_x = px - nose_x
    rel_ax = np.abs(rel_x)
    # Detect exact measured eyeball centers from cool greenish/bluish iris pixels on left & right sides
    raw_iris_cand = (
        valid_pelage
        & (rel_ax > 0.045)
        & (rel_ax < 0.115)
        & (py < eye_y_est + 0.050)
        & (pz > eye_z_est - 0.040)
        & (pz < eye_z_est + 0.040)
        & (rgb[:, :, 1] > rgb[:, :, 0] * 1.05)
        & (rgb[:, :, 2] > rgb[:, :, 0] * 0.88)
        & (luma > 0.10)
        & (luma < 0.68)
    )
    eye_l_m = raw_iris_cand & (rel_x > 0.0)
    eye_r_m = raw_iris_cand & (rel_x < 0.0)
    if np.sum(eye_l_m) > 25 and np.sum(eye_r_m) > 25:
        el_x, el_y, el_z = float(np.median(px[eye_l_m])), float(np.median(py[eye_l_m])), float(np.median(pz[eye_l_m]))
        er_x, er_y, er_z = float(np.median(px[eye_r_m])), float(np.median(py[eye_r_m])), float(np.median(pz[eye_r_m]))
        print(f"[Texture] Measured exact eyeballs: L=({el_x:.4f}, {el_y:.4f}, {el_z:.4f}), R=({er_x:.4f}, {er_y:.4f}, {er_z:.4f})")
    else:
        el_x, el_y, el_z = nose_x + 0.078, eye_y_est, eye_z_est
        er_x, er_y, er_z = nose_x - 0.078, eye_y_est, eye_z_est
        print(f"[Texture] Fallback eyeball centers: L=({el_x:.4f}, {el_y:.4f}, {el_z:.4f}), R=({er_x:.4f}, {er_y:.4f}, {er_z:.4f})")

    d_eye_l = np.sqrt(((px - el_x) / 0.022) ** 2 + ((pz - el_z) / 0.017) ** 2 + ((py - el_y) / 0.025) ** 2)
    d_eye_r = np.sqrt(((px - er_x) / 0.022) ** 2 + ((pz - er_z) / 0.017) ** 2 + ((py - er_y) / 0.025) ** 2)
    in_tight_iris = valid_pelage & ((d_eye_l < 1.0) | (d_eye_r < 1.0))
    # Only recolor genuine cool/teal iris pixels (G > R * 1.02) and NOT bright white fur (luma < 0.68)!
    cool_iris = in_tight_iris & (rgb[:, :, 1] > rgb[:, :, 0] * 1.02) & (luma > 0.08) & (luma < 0.68)
    amber_gold = np.array([0.98, 0.66, 0.12], dtype=np.float32)
    rgb = np.where(cool_iris[:, :, None], amber_gold[None, None, :] * np.clip(luma[:, :, None] * 1.85, 0.45, 1.0), rgb)

    # Crisp natural dark lip-seam margin aligned strictly with true mouth cleft (nose_z - 0.059)
    mouth_cleft = (
        valid_pelage.astype(np.float32)
        * smoothstep(eye_y_est + 0.045, nose_y + 0.025, py)
        * (1.0 - smoothstep(0.062, 0.092, rel_ax))
        * np.exp(-(((pz - (nose_z - 0.059 - 0.10 * np.maximum(py - nose_y, 0.0))) / 0.011) ** 2))
    )
    face_darken = np.clip(0.82 * mouth_cleft, 0.0, 0.82)
    rgb = rgb * (1.0 - face_darken[:, :, None]) + np.array([0.018, 0.010, 0.012], dtype=np.float32)[None, None, :] * face_darken[:, :, None]

    # 3. Reinforce iconic black posterior ear backs + bright ivory-white ocelli eye-spots!
    ear_back_mask = (
        valid_pelage
        & (pz > eye_z_est + 0.065)
        & (ax > ear_x_est - 0.055)
        & (py > ear_y_est - 0.095)
        & (py < ear_y_est + 0.095)
        & (ny > 0.16)
    )
    ear_black_w = smoothstep(eye_z_est + 0.065, eye_z_est + 0.095, pz) * smoothstep(0.14, 0.36, ny) * ear_back_mask
    ocelli_w = (
        ear_black_w
        * np.exp(-(((ax - ear_x_est) / 0.032) ** 2))
        * np.exp(-(((pz - ear_z_est) / 0.028) ** 2))
    )
    ocelli_spot = smoothstep(0.24, 0.54, ocelli_w)
    rgb = rgb * (1.0 - 0.86 * ear_black_w[:, :, None]) + np.array([0.018, 0.018, 0.022], dtype=np.float32)[None, None, :] * (0.86 * ear_black_w[:, :, None])
    rgb = rgb * (1.0 - ocelli_spot[:, :, None]) + np.array([0.99, 0.97, 0.93], dtype=np.float32)[None, None, :] * ocelli_spot[:, :, None]

    out_rgba = np.ones((tex_size, tex_size, 4), dtype=np.float32)
    out_rgba[:, :, :3] = np.clip(rgb, 0.0, 1.0)

    final_img = bpy.data.images.new("BengalTigerPelage", width=tex_size, height=tex_size, alpha=True, float_buffer=False)
    final_img.colorspace_settings.name = "sRGB"
    final_img.pixels.foreach_set(out_rgba.ravel())
    # Save via PNG temp file and pack so Blender compresses the 2048x2048 PNG cleanly (~2 MB instead of 16 MB raw!)
    tmp_png = "/tmp/bengal_pelage_2k.png"
    final_img.filepath_raw = tmp_png
    final_img.file_format = "PNG"
    final_img.save()
    packed_img = bpy.data.images.load(tmp_png)
    packed_img.name = "BengalTigerPelage"
    packed_img.pack()
    bpy.data.images.remove(final_img)
    bpy.data.images.remove(work_img)

    # Build clean glTF Principled BSDF material
    mat = bpy.data.materials.new(name="BengalTigerMaterial")
    mat.use_nodes = True
    nodes = mat.node_tree.nodes
    links = mat.node_tree.links
    nodes.clear()
    out_node = nodes.new("ShaderNodeOutputMaterial")
    bsdf = nodes.new("ShaderNodeBsdfPrincipled")
    bsdf.inputs["Roughness"].default_value = 0.72
    tex_node = nodes.new("ShaderNodeTexImage")
    tex_node.image = packed_img
    links.new(tex_node.outputs["Color"], bsdf.inputs["Base Color"])
    links.new(bsdf.outputs["BSDF"], out_node.inputs["Surface"])

    tiger.data.materials.clear()
    tiger.data.materials.append(mat)
    # Remove old unused 21MB image so it doesn't bloat the exported GLB
    for img in list(bpy.data.images):
        if img != packed_img and img.users == 0:
            bpy.data.images.remove(img)

    print(f"[Texture] Packed optimized 2048x2048 PNG ({os.path.getsize(tmp_png) / 1024:.1f} KB)")
    return packed_img


def extract_landmarks_and_rig(tiger):
    """
    Measures exact cross-sectional centroids directly from the normalized BengalTiger mesh
    to position all 33 symmetric quadruped bones dead-center inside the anatomy, then skins
    via welded geodesic bone-heat diffusion + DATA_TRANSFER + L/R limb isolation.
    """
    n_v = len(tiger.data.vertices)
    coords = np.empty(n_v * 3, dtype=np.float32)
    tiger.data.vertices.foreach_get("co", coords)
    coords = coords.reshape((-1, 3))
    vx, vy, vz = coords[:, 0], coords[:, 1], coords[:, 2]

    def slice_centroid(mask, fallback):
        pts = coords[mask]
        if len(pts) < 5:
            return Vector(fallback)
        med = np.median(pts, axis=0)
        return Vector((float(med[0]), float(med[1]), float(med[2])))

    # Symmetrized forelimb & hindlimb joint landmarks measured directly from both L and R columns!
    def measure_limb_y_z(y_min, y_max, z_center, z_half):
        m = (vy > y_min) & (vy < y_max) & (np.abs(vz - z_center) < z_half) & (np.abs(vx) > 0.025)
        pts = coords[m]
        if len(pts) < 6:
            return 0.13, 0.5 * (y_min + y_max), z_center
        abs_x = float(np.median(np.abs(pts[:, 0])))
        med_y = float(np.median(pts[:, 1]))
        med_z = float(np.median(pts[:, 2]))
        return abs_x, med_y, med_z

    # Forelimb stations (y_bl in [-0.65, -0.18])
    fx_paw, fy_paw, _ = measure_limb_y_z(-0.65, -0.25, 0.030, 0.025)
    fx_ank, fy_ank, _ = measure_limb_y_z(-0.62, -0.25, 0.065, 0.028)
    fx_wri, fy_wri, _ = measure_limb_y_z(-0.60, -0.22, 0.210, 0.035)
    fx_elb, fy_elb, _ = measure_limb_y_z(-0.55, -0.20, 0.390, 0.040)
    fx_sho, fy_sho, _ = measure_limb_y_z(-0.56, -0.25, 0.640, 0.050)

    # Hindlimb stations (y_bl in [0.35, 0.82])
    hx_paw, hy_paw, _ = measure_limb_y_z(0.35, 0.82, 0.030, 0.025)
    hx_ank, hy_ank, _ = measure_limb_y_z(0.35, 0.82, 0.065, 0.028)
    hx_hoc, hy_hoc, _ = measure_limb_y_z(0.45, 0.84, 0.215, 0.035)
    hx_kne, hy_kne, _ = measure_limb_y_z(0.35, 0.78, 0.430, 0.040)
    hx_hip, hy_hip, _ = measure_limb_y_z(0.42, 0.76, 0.700, 0.050)

    # Dynamic head, jaw, and ear landmarks measured directly from the enlarged ferocious skull!
    nose_idx = int(np.argmin(vy))
    nose_y = float(vy[nose_idx])
    nose_z = float(vz[nose_idx])
    head_max_z = float(vz[vy < nose_y + 0.42].max())
    ear_mask = (vz > head_max_z - 0.095) & (vy < nose_y + 0.40) & (np.abs(vx) > 0.06)
    ear_x = float(np.median(np.abs(vx[ear_mask]))) if np.sum(ear_mask) >= 6 else 0.145
    ear_y = float(np.median(vy[ear_mask])) if np.sum(ear_mask) >= 6 else nose_y + 0.25
    ear_base_z = head_max_z - 0.125
    ear_tip_z = head_max_z + 0.005

    neck_top_y = nose_y + 0.34
    neck_top_z = nose_z + 0.055
    jaw_hinge_y = nose_y + 0.165
    jaw_hinge_z = nose_z - 0.044
    jaw_tip_y = nose_y + 0.022
    jaw_tip_z = nose_z - 0.088

    # Tail stations along y_bl in [0.72 .. 1.22]
    tail_ys = [0.72, 0.83, 0.94, 1.05, 1.14, 1.22]
    tail_nodes = []
    for ty in tail_ys:
        m = (np.abs(vy - ty) < 0.045) & (vz > 0.14) & (np.abs(vx) < 0.09)
        if np.sum(m) >= 5:
            tz = float(np.median(vz[m]))
        else:
            tz = 0.25
        tail_nodes.append((0.0, ty, tz))

    print(f"[Rig] Measured Forepaw: (+-{fx_paw:.3f}, {fy_paw:.3f}), Wrist: {fy_wri:.3f}, Elbow: {fy_elb:.3f}, Shoulder: {fy_sho:.3f}")
    print(f"[Rig] Measured Hindpaw: (+-{hx_paw:.3f}, {hy_paw:.3f}), Hock: {hy_hoc:.3f}, Knee: {hy_kne:.3f}, Hip: {hy_hip:.3f}")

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

    pelvis = make_bone("tiger_Pelvis", (0.0, 0.58, 0.72), (0.0, 0.34, 0.71))
    spine1 = make_bone("tiger_Spine1", (0.0, 0.34, 0.71), (0.0, 0.08, 0.70), pelvis, True)
    spine2 = make_bone("tiger_Spine2", (0.0, 0.08, 0.70), (0.0, -0.18, 0.72), spine1, True)
    spine3 = make_bone("tiger_Spine3", (0.0, -0.18, 0.72), (0.0, -0.42, 0.78), spine2, True)

    neck1 = make_bone("tiger_Neck1", (0.0, -0.42, 0.78), (0.0, 0.5 * (-0.42 + neck_top_y), 0.5 * (0.78 + neck_top_z)), spine3, True)
    neck2 = make_bone("tiger_Neck2", (0.0, 0.5 * (-0.42 + neck_top_y), 0.5 * (0.78 + neck_top_z)), (0.0, neck_top_y, neck_top_z), neck1, True)
    head = make_bone("tiger_Head", (0.0, neck_top_y, neck_top_z), (0.0, nose_y + 0.015, nose_z + 0.015), neck2, True)
    make_bone("tiger_Jaw", (0.0, jaw_hinge_y, jaw_hinge_z), (0.0, jaw_tip_y, jaw_tip_z), head, False)
    make_bone("tiger_Ear_L", (ear_x * 0.78, ear_y, ear_base_z), (ear_x * 1.08, ear_y, ear_tip_z), head, False)
    make_bone("tiger_Ear_R", (-ear_x * 0.78, ear_y, ear_base_z), (-ear_x * 1.08, ear_y, ear_tip_z), head, False)

    t_parent = pelvis
    for ti in range(5):
        tb = make_bone(f"tiger_Tail{ti + 1}", tail_nodes[ti], tail_nodes[ti + 1], t_parent, ti > 0)
        t_parent = tb

    limb_landmarks = {}
    for tag, sx in (("L", 1.0), ("R", -1.0)):
        scap = make_bone(
            f"tiger_{tag}_Scapula",
            (sx * (fx_sho * 0.76), fy_sho + 0.03, 0.86),
            (sx * fx_sho, fy_sho, 0.65),
            spine3,
            False,
        )
        uarm = make_bone(
            f"tiger_{tag}_UpperArm",
            (sx * fx_sho, fy_sho, 0.65),
            (sx * fx_elb, fy_elb, 0.39),
            scap,
            True,
        )
        farm = make_bone(
            f"tiger_{tag}_Forearm",
            (sx * fx_elb, fy_elb, 0.39),
            (sx * fx_wri, fy_wri, 0.21),
            uarm,
            True,
        )
        hand = make_bone(
            f"tiger_{tag}_Hand",
            (sx * fx_wri, fy_wri, 0.21),
            (sx * fx_ank, fy_ank, 0.052),
            farm,
            True,
        )
        make_bone(
            f"tiger_{tag}_PawF",
            (sx * fx_ank, fy_ank, 0.052),
            (sx * fx_paw, fy_paw - 0.085, 0.022),
            hand,
            True,
        )

        thigh = make_bone(
            f"tiger_{tag}_Thigh",
            (sx * (hx_hip * 0.92), hy_hip, 0.72),
            (sx * hx_kne, hy_kne, 0.43),
            pelvis,
            False,
        )
        shin = make_bone(
            f"tiger_{tag}_Shin",
            (sx * hx_kne, hy_kne, 0.43),
            (sx * hx_hoc, hy_hoc, 0.215),
            thigh,
            True,
        )
        hock = make_bone(
            f"tiger_{tag}_Hock",
            (sx * hx_hoc, hy_hoc, 0.215),
            (sx * hx_ank, hy_ank, 0.052),
            shin,
            True,
        )
        make_bone(
            f"tiger_{tag}_PawH",
            (sx * hx_ank, hy_ank, 0.052),
            (sx * hx_paw, hy_paw - 0.080, 0.022),
            hock,
            True,
        )

        limb_landmarks[tag] = {
            "fore_x": sx * fx_ank,
            "fore_y": fy_ank,
            "hind_x": sx * hx_ank,
            "hind_y": hy_ank,
        }

    bone_segments = {b.name: (b.head.copy(), b.tail.copy()) for b in eb}
    bpy.ops.object.mode_set(mode="OBJECT")

    # Preserve explicit oral/teeth tags BEFORE DATA_TRANSFER overwrites vertex groups!
    oral_head_verts = set()
    oral_jaw_verts = set()
    oral_buccal_weights = {}
    oh_vg = tiger.vertex_groups.get("_oral_head")
    oj_vg = tiger.vertex_groups.get("_oral_jaw")
    ob_vg = tiger.vertex_groups.get("_oral_buccal")
    oh_idx = oh_vg.index if oh_vg else -1
    oj_idx = oj_vg.index if oj_vg else -1
    ob_idx = ob_vg.index if ob_vg else -1
    for v in tiger.data.vertices:
        for g in v.groups:
            if g.group == oh_idx and g.weight > 0.5:
                oral_head_verts.add(v.index)
            elif g.group == oj_idx and g.weight > 0.5:
                oral_jaw_verts.add(v.index)
            elif g.group == ob_idx:
                oral_buccal_weights[v.index] = float(g.weight)
    for tmp_name in ("_oral_head", "_oral_jaw", "_oral_buccal"):
        vg_tmp = tiger.vertex_groups.get(tmp_name)
        if vg_tmp:
            tiger.vertex_groups.remove(vg_tmp)

    # Geodesic Bone-Heat Skinning on a temporary welded manifold duplicate so UV seam splits
    # never block heat diffusion and air gaps keep L/R legs & tail separated!
    welded = tiger.copy()
    welded.data = tiger.data.copy()
    welded.name = "TigerWeldedProxy"
    bpy.context.collection.objects.link(welded)

    bm = bmesh.new()
    bm.from_mesh(welded.data)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=0.0006)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(welded.data)
    bm.free()

    bpy.ops.object.select_all(action="DESELECT")
    welded.select_set(True)
    arm_obj.select_set(True)
    bpy.context.view_layer.objects.active = arm_obj
    bpy.ops.object.parent_set(type="ARMATURE_AUTO")

    # Fallback capsule fill on welded proxy if any tiny island missed heat solution
    unweighted_w = [v.index for v in welded.data.vertices if sum(g.weight for g in v.groups) < 1e-3]
    print(f"[Rig] Welded geodesic heat-weighting: {len(unweighted_w)} unweighted out of {len(welded.data.vertices)}")
    bnames = list(bone_segments.keys())
    heads = np.array([bone_segments[n][0] for n in bnames], dtype=np.float32)
    tails = np.array([bone_segments[n][1] for n in bnames], dtype=np.float32)
    ab = tails - heads
    ab_len2 = np.maximum(np.sum(ab * ab, axis=1), 1e-8)

    if len(unweighted_w) > 0:
        w_vgroups = {n: (welded.vertex_groups.get(n) or welded.vertex_groups.new(name=n)) for n in bnames}
        for vi in unweighted_w:
            p = np.array(welded.data.vertices[vi].co, dtype=np.float32)
            ap = p[None, :] - heads
            t = np.clip(np.sum(ap * ab, axis=1) / ab_len2, 0.0, 1.0)
            closest = heads + ab * t[:, None]
            d2 = np.sum((p[None, :] - closest) ** 2, axis=1)
            # Penalize opposite-side limb bones
            for bi, bn in enumerate(bnames):
                if ("_L_" in bn and p[0] < -0.01) or ("_R_" in bn and p[0] > 0.01):
                    d2[bi] += 4.0
            top4 = np.argsort(d2)[:4]
            sigma2 = max(float(d2[top4[0]]) * 1.6, 0.0012)
            w = np.exp(-d2[top4] / sigma2)
            w /= np.sum(w)
            for idx_b, weight in zip(top4, w):
                if weight > 0.01:
                    w_vgroups[bnames[idx_b]].add([vi], float(weight), "REPLACE")

    # Transfer geodesic vertex weights onto UV-preserved tiger FIRST (before Armature modifier)
    bpy.ops.object.select_all(action="DESELECT")
    tiger.select_set(True)
    bpy.context.view_layer.objects.active = tiger
    dt_mod = tiger.modifiers.new(name="TransferSkin", type="DATA_TRANSFER")
    dt_mod.object = welded
    dt_mod.use_vert_data = True
    dt_mod.data_types_verts = {"VGROUP_WEIGHTS"}
    dt_mod.vert_mapping = "NEAREST"
    bpy.ops.object.datalayout_transfer(modifier=dt_mod.name)
    bpy.ops.object.modifier_apply(modifier=dt_mod.name)

    # Remove temporary welded proxy
    bpy.data.objects.remove(welded, do_unlink=True)

    # Parent UV-preserved tiger to armature (preserving transferred vertex groups)
    bpy.ops.object.select_all(action="DESELECT")
    tiger.select_set(True)
    arm_obj.select_set(True)
    bpy.context.view_layer.objects.active = arm_obj
    bpy.ops.object.parent_set(type="ARMATURE")

    # Enforce strict L/R limb cross-bleed cleanup & 4-bone normalization
    bpy.ops.object.select_all(action="DESELECT")
    tiger.select_set(True)
    bpy.context.view_layer.objects.active = tiger
    l_groups = {tiger.vertex_groups[n].index for n in bnames if "_L_" in n or n.endswith("_L")}
    r_groups = {tiger.vertex_groups[n].index for n in bnames if "_R_" in n or n.endswith("_R")}
    for v in tiger.data.vertices:
        if v.co.x < -0.018:
            for g in list(v.groups):
                if g.group in l_groups:
                    g.weight = 0.0
        elif v.co.x > 0.018:
            for g in list(v.groups):
                if g.group in r_groups:
                    g.weight = 0.0

    # Refine tiger_Jaw vs tiger_Head split so runtime roar jaw-drop opens the split mouth & lower mandible cleanly
    # while keeping upper snout, upper fangs, nose tip, and orbital sockets 100% rigid on tiger_Head!
    jaw_vg = tiger.vertex_groups.get("tiger_Jaw") or tiger.vertex_groups.new(name="tiger_Jaw")
    head_vg = tiger.vertex_groups.get("tiger_Head") or tiger.vertex_groups.new(name="tiger_Head")
    jaw_idx = jaw_vg.index
    head_idx = head_vg.index
    nose_x_rig = float(vx[nose_idx])

    # Ensure clean full jaw weighting on the entire lower chin/mandible below the split cleft
    # so opening tiger_Jaw by ~33 deg drops the entire lower lip, chin, tongue, and lower fangs as one solid unit!
    for v in tiger.data.vertices:
        vi = v.index
        if vi in oral_head_verts:
            for g in list(v.groups):
                g.weight = 0.0
            head_vg.add([vi], 1.0, "REPLACE")
            continue
        if vi in oral_jaw_verts:
            # Taper outer lower-lip rim smoothly at mouth corners (|x| > 0.044) so jaw opens in a sleek oval feline curve!
            corner_fade = 1.0 - float(smoothstep(0.044, 0.064, abs(v.co.x - nose_x_rig)))
            jw_rim = 0.25 + 0.75 * corner_fade if v.co.y < nose_y + 0.135 else 1.0
            for g in list(v.groups):
                g.weight = 0.0
            jaw_vg.add([vi], jw_rim, "REPLACE")
            if 1.0 - jw_rim > 1e-4:
                head_vg.add([vi], 1.0 - jw_rim, "REPLACE")
            continue
        if vi in oral_buccal_weights:
            jw = float(np.clip(oral_buccal_weights[vi], 0.0, 1.0))
            for g in list(v.groups):
                g.weight = 0.0
            if jw > 1e-4:
                jaw_vg.add([vi], jw, "REPLACE")
            if 1.0 - jw > 1e-4:
                head_vg.add([vi], 1.0 - jw, "REPLACE")
            continue

        vx_i, vy_i, vz_i = v.co.x, v.co.y, v.co.z
        if vy_i < jaw_hinge_y + 0.075:
            dy_c = max(vy_i - nose_y, 0.0)
            cleft_z = nose_z - 0.059 - 0.10 * dy_c + 0.004 * math.exp(-((vx_i - nose_x_rig) / 0.020) ** 2)
            if vz_i >= cleft_z:
                # Upper muzzle, nose, eyes, brow: strictly zero jaw bleed
                for g in list(v.groups):
                    if g.group == jaw_idx:
                        g.weight = 0.0
            elif abs(vx_i - nose_x_rig) < 0.125 and vy_i < jaw_hinge_y + 0.040:
                # Lower chin & mandible below cleft: full 1.0 jaw articulation forward of mouth corner
                fwd_w = float(smoothstep(jaw_hinge_y + 0.035, jaw_hinge_y - 0.030, vy_i))
                lat_w = 1.0 - float(smoothstep(0.068, 0.118, abs(vx_i - nose_x_rig)))
                # Throat transition below mandible (z < nose_z - 0.145) blends smoothly back to neck/head
                throat_w = float(smoothstep(nose_z - 0.185, nose_z - 0.125, vz_i))
                jw = fwd_w * lat_w * throat_w
                if jw > 0.04:
                    for g in list(v.groups):
                        if g.group not in (jaw_idx, head_idx):
                            g.weight *= 1.0 - jw
                    jaw_vg.add([vi], jw, "REPLACE")
                    head_vg.add([vi], max(1.0 - jw, 0.0), "REPLACE")

    bpy.ops.object.vertex_group_limit_total(group_select_mode="ALL", limit=4)
    bpy.ops.object.vertex_group_normalize_all(group_select_mode="ALL", lock_active=False)
    print(f"[Rig] Transferred & normalized 4-joint geodesic weights + crisp jaw split across {len(tiger.data.vertices)} UV-preserved vertices")
    return arm_obj, limb_landmarks


def solve_two_bone_ik(p_root, p_target, len1, len2, pole_dir):
    delta = p_target - p_root
    dist = max(1e-5, min(delta.length, (len1 + len2) * 0.992))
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


def bake_prowl_walk_cycle(arm_obj, limb_landmarks):
    """
    Bakes a poised, natural 48-frame (1.60s @ 30fps) 4-beat feline lateral-sequence
    "ProwlWalk" cycle calibrated directly around each limb's exact measured rest stance.
    """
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

    duty = 0.64
    stride = 0.56  # Natural, poised big-cat prowl stride without limb hyper-extension (~0.55 m/s)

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
            dz = 0.082 * (math.sin(math.pi * w) ** 1.35) * (1.0 - 0.16 * w)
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

        pelvis_sway_x = 0.012 * math.sin(ang + 0.35)
        pelvis_bob_z = 0.010 * math.cos(2.0 * ang - 0.4)
        pelvis_roll = 0.046 * math.sin(ang)
        pelvis_yaw = 0.028 * math.cos(ang)

        p_pelvis = pb["tiger_Pelvis"]
        r_pel = p_pelvis.bone.matrix_local.to_3x3()
        p_pelvis.location = r_pel.inverted() @ Vector((pelvis_sway_x, 0.0, pelvis_bob_z))

        aim_pose_bone(
            p_pelvis,
            (rest_dirs["tiger_Pelvis"] + Vector((-math.sin(pelvis_yaw) * 0.16, 0.0, 0.008 * math.sin(2.0 * ang)))).normalized(),
            extra_local_euler=Euler((0.0, pelvis_roll, 0.0), "XYZ"),
        )

        fore_roll = -0.038 * math.sin(ang - 0.23 * 2.0 * math.pi)
        for s_idx, sname in enumerate(("tiger_Spine1", "tiger_Spine2", "tiger_Spine3")):
            lat = 0.018 * math.sin(ang - 0.65 * (s_idx + 1)) * (-1.0 if s_idx == 2 else 1.0)
            aim_pose_bone(
                pb[sname],
                (rest_dirs[sname] + Vector((lat, 0.0, 0.0))).normalized(),
                extra_local_euler=Euler((0.0, 0.33 * (fore_roll - pelvis_roll), 0.0), "XYZ"),
            )

        # Steady predator neck & head gimbal stabilization
        aim_pose_bone(pb["tiger_Neck1"], (rest_dirs["tiger_Neck1"] + Vector((-0.008 * math.sin(ang), 0.0, 0.0))).normalized())
        aim_pose_bone(pb["tiger_Neck2"], rest_dirs["tiger_Neck2"])
        aim_pose_bone(
            pb["tiger_Head"],
            (rest_dirs["tiger_Head"] + Vector((0.006 * math.cos(ang), 0.0, -0.008 * math.cos(2.0 * ang)))).normalized(),
            extra_local_euler=Euler((0.0, -0.35 * fore_roll, 0.0), "XYZ"),
        )
        aim_pose_bone(pb["tiger_Jaw"], (rest_dirs["tiger_Jaw"] + Vector((0.0, 0.0, -0.010 * (0.5 + 0.5 * math.sin(ang))))).normalized())
        for etag, esign in (("L", 1.0), ("R", -1.0)):
            aim_pose_bone(
                pb[f"tiger_Ear_{etag}"],
                (rest_dirs[f"tiger_Ear_{etag}"] + Vector((0.0, 0.022 * math.sin(ang + esign * 0.9), 0.0))).normalized(),
            )

        for ti in range(1, 6):
            tb = pb[f"tiger_Tail{ti}"]
            wave_x = (0.032 + 0.024 * ti) * math.sin(ang - 0.58 * ti)
            wave_z = 0.014 * ti * math.cos(2.0 * ang - 0.45 * ti)
            aim_pose_bone(tb, (rest_dirs[f"tiger_Tail{ti}"] + Vector((wave_x, 0.0, wave_z))).normalized())

        # Rolling Scapulae & Forelimb 2-Bone IK
        for tag, sx in (("L", 1.0), ("R", -1.0)):
            lm = limb_landmarks[tag]
            u_f = (t_norm - phases[(tag, "F")]) % 1.0
            dy_f, dz_f, swing_f, stance_f = eval_paw_cycle(u_f)

            if stance_f:
                scap_lift = 0.013 * math.sin(math.pi * (u_f / duty))
                scap_swing = 0.020 * ((u_f / duty) - 0.5)
            else:
                scap_lift = -0.005 * math.sin(math.pi * swing_f)
                scap_swing = -0.020 * math.cos(math.pi * swing_f)

            p_scap = pb[f"tiger_{tag}_Scapula"]
            r_scap = p_scap.matrix.to_3x3().normalized()
            p_scap.location = r_scap.inverted() @ Vector((0.0, 0.0, scap_lift))
            bpy.context.view_layer.update()
            aim_pose_bone(p_scap, (rest_dirs[f"tiger_{tag}_Scapula"] + Vector((0.0, scap_swing, 0.05 * (scap_lift / 0.013)))).normalized())

            p_uarm = pb[f"tiger_{tag}_UpperArm"]
            p_farm = pb[f"tiger_{tag}_Forearm"]
            p_hand = pb[f"tiger_{tag}_Hand"]
            p_pawf = pb[f"tiger_{tag}_PawF"]

            target_paw_head = Vector((lm["fore_x"], lm["fore_y"] + dy_f, 0.052 + dz_f))
            base_hand_dir = rest_dirs[f"tiger_{tag}_Hand"]
            if stance_f:
                s_st = u_f / duty
                hand_dir = (base_hand_dir + Vector((0.0, -0.14 + 0.28 * s_st, 0.0))).normalized()
            else:
                curl = math.sin(math.pi * (swing_f ** 0.8))
                hand_dir = (base_hand_dir + Vector((0.0, 0.14 + 0.45 * curl - 0.28 * swing_f, 0.0))).normalized()

            target_wrist = target_paw_head - hand_dir * rest_len[f"tiger_{tag}_Hand"]
            dir_uarm, dir_farm = solve_two_bone_ik(
                p_uarm.head.copy(),
                target_wrist,
                rest_len[f"tiger_{tag}_UpperArm"],
                rest_len[f"tiger_{tag}_Forearm"],
                pole_dir=Vector((sx * 0.04, 1.0, -0.08)).normalized(),
            )
            aim_pose_bone(p_uarm, dir_uarm)
            aim_pose_bone(p_farm, dir_farm)
            aim_pose_bone(p_hand, hand_dir)

            if stance_f:
                aim_pose_bone(p_pawf, rest_dirs[f"tiger_{tag}_PawF"])
            else:
                paw_curl = math.sin(math.pi * (swing_f ** 0.85))
                aim_pose_bone(p_pawf, (rest_dirs[f"tiger_{tag}_PawF"] + Vector((0.0, 0.30 * paw_curl, -0.75 * paw_curl))).normalized())

        # Hindlimb 2-Bone IK
        for tag, sx in (("L", 1.0), ("R", -1.0)):
            lm = limb_landmarks[tag]
            u_h = (t_norm - phases[(tag, "H")]) % 1.0
            dy_h, dz_h, swing_h, stance_h = eval_paw_cycle(u_h)

            p_thigh = pb[f"tiger_{tag}_Thigh"]
            p_shin = pb[f"tiger_{tag}_Shin"]
            p_hock = pb[f"tiger_{tag}_Hock"]
            p_pawh = pb[f"tiger_{tag}_PawH"]

            target_pawh_head = Vector((lm["hind_x"], lm["hind_y"] + dy_h, 0.052 + dz_h))
            base_hock_dir = rest_dirs[f"tiger_{tag}_Hock"]
            if stance_h:
                s_st = u_h / duty
                hock_dir = (base_hock_dir + Vector((0.0, -0.14 + 0.28 * s_st, 0.0))).normalized()
            else:
                curl = math.sin(math.pi * (swing_h ** 0.85))
                hock_dir = (base_hock_dir + Vector((0.0, 0.14 - 0.38 * curl - 0.20 * swing_h, 0.0))).normalized()

            target_calcaneus = target_pawh_head - hock_dir * rest_len[f"tiger_{tag}_Hock"]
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
                aim_pose_bone(p_pawh, rest_dirs[f"tiger_{tag}_PawH"])
            else:
                paw_curl = math.sin(math.pi * (swing_h ** 0.85))
                aim_pose_bone(p_pawh, (rest_dirs[f"tiger_{tag}_PawH"] + Vector((0.0, 0.25 * paw_curl, -0.68 * paw_curl))).normalized())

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
    bpy.ops.export_scene.gltf(**valid_kwargs)
    print(f"[Export] Wrote {out_glb_path} ({os.path.getsize(out_glb_path) / 1024.0:.1f} KB)")


def render_cycles_qa_contact_sheet(out_sheet_path):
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
        fbsdf.inputs["Base Color"].default_value = (0.025, 0.030, 0.038, 1.0)
        fbsdf.inputs["Roughness"].default_value = 0.28
    floor.data.materials.append(fmat)

    world = bpy.data.worlds.new("QAWorld")
    world.use_nodes = True
    bg = world.node_tree.nodes.get("Background")
    if bg:
        bg.inputs["Color"].default_value = (0.050, 0.058, 0.075, 1.0)
        bg.inputs["Strength"].default_value = 1.0
    scene.world = world

    def add_area_light(name, loc, target, energy, color, size=2.5):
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
        add_area_light("KeyLight", (2.6, -2.6, 2.5), (0.0, -0.05, 0.62), 440.0, (1.0, 0.96, 0.90), 2.5),
        add_area_light("FillLight", (-2.8, -1.9, 1.7), (0.0, -0.05, 0.58), 240.0, (0.80, 0.90, 1.0), 2.8),
        add_area_light("RimLight", (-1.5, 3.0, 2.3), (0.0, 0.1, 0.72), 360.0, (0.86, 0.96, 1.0), 2.2),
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

    arm_obj = next((o for o in bpy.context.scene.objects if o.type == "ARMATURE"), None)

    views = [
        (24, (0.00, -2.05, 0.90), (0.0, -0.88, 0.88), 75.0, False),     # Top-left: Dead-front close-up portrait (symmetry + eyes!)
        (24, (-0.72, -1.92, 0.94), (0.0, -0.86, 0.86), 72.0, False),    # Top-right: 3/4 resting portrait (cheek ruff + brow + muzzle)
        (12, (2.05, -2.35, 0.92), (0.0, -0.18, 0.58), 50.0, False),     # Bottom-left: Full-body 3/4 stalking prowl
        (24, (0.34, -1.96, 0.86), (0.0, -0.90, 0.84), 78.0, True),      # Bottom-right: Close-up open-jaw roar + sculpted fangs check
    ]

    panels = []
    for idx, (frame_no, cam_pos, look_at, lens_mm, is_roar_pose) in enumerate(views):
        scene.frame_set(frame_no)
        bpy.context.view_layer.update()
        saved_action = None
        if is_roar_pose and arm_obj is not None:
            # Detach walk action AFTER evaluating frame_no so Cycles render doesn't overwrite our roar pose!
            if arm_obj.animation_data is not None:
                saved_action = arm_obj.animation_data.action
                # Copy current evaluated pose quaternions/locations before unlinking action
                pose_snap = {
                    b.name: (b.location.copy(), b.rotation_quaternion.copy())
                    for b in arm_obj.pose.bones
                }
                arm_obj.animation_data.action = None
                for b in arm_obj.pose.bones:
                    loc, quat = pose_snap[b.name]
                    b.location = loc
                    b.rotation_quaternion = quat
                bpy.context.view_layer.update()
            jaw_pb = arm_obj.pose.bones.get("tiger_Jaw")
            if jaw_pb is not None:
                # Rotate cleanly ~33 deg DOWNWARD around +X jaw hinge (in Blender fwd=-Y, up=+Z -> +X opens jaw downward!)
                jaw_pb.rotation_mode = "QUATERNION"
                jaw_rest = (jaw_pb.bone.tail_local - jaw_pb.bone.head_local).normalized()
                rot_open = Euler((0.60, 0.0, 0.0), "XYZ").to_matrix()
                aim_pose_bone(jaw_pb, (rot_open @ jaw_rest).normalized())
            head_pb = arm_obj.pose.bones.get("tiger_Head")
            if head_pb is not None:
                head_rest = (head_pb.bone.tail_local - head_pb.bone.head_local).normalized()
                aim_pose_bone(head_pb, (head_rest + Vector((0.0, 0.0, 0.10))).normalized())
            for etag, esgn in (("L", 1.0), ("R", -1.0)):
                epb = arm_obj.pose.bones.get(f"tiger_Ear_{etag}")
                if epb is not None:
                    erest = (epb.bone.tail_local - epb.bone.head_local).normalized()
                    aim_pose_bone(epb, (erest + Vector((esgn * 0.18, 0.42, -0.25))).normalized())
            bpy.context.view_layer.update()
        cam_data.lens = lens_mm
        cam_obj.location = Vector(cam_pos)
        d = (Vector(look_at) - Vector(cam_pos)).normalized()
        cam_obj.rotation_euler = d.to_track_quat("-Z", "Y").to_euler()

        tmp_panel = f"/tmp/qa_panel_{idx}.png"
        scene.render.filepath = tmp_panel
        print(f"[QA] Rendering Cycles panel {idx + 1}/4 at frame {frame_no}...")
        bpy.ops.render.render(write_still=True)

        if saved_action is not None and arm_obj is not None and arm_obj.animation_data is not None:
            arm_obj.animation_data.action = saved_action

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


def main():
    in_glb, out_glb, out_sheet = parse_cli_args()
    tiger = import_and_normalize_tiger_mesh(in_glb)
    build_anatomical_roar_mouth_and_fangs(tiger)
    optimize_and_enrich_pelage_texture(tiger, tex_size=2048)
    arm_obj, limb_landmarks = extract_landmarks_and_rig(tiger)
    bake_prowl_walk_cycle(arm_obj, limb_landmarks)

    bpy.context.scene.frame_set(0)
    bpy.context.view_layer.update()
    export_tiger_glb(out_glb)

    render_cycles_qa_contact_sheet(out_sheet)
    print("[Done] Reference-driven Modal Blender 4.2 Bengal Tiger pipeline succeeded.")


if __name__ == "__main__":
    main()
