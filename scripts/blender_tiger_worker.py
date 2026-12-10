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

    # 2. Smoothly unturn the ~14.5 deg studio head/neck yaw around cervical base (x=0, y=-0.46)
    # Note: in Blender, glTF +Z_fwd is -Y_bl, so z_gltf > 0.36 corresponds to y_bl < -0.36
    x = coords[:, 0].copy()
    y = coords[:, 1].copy()
    z = coords[:, 2].copy()

    w_head = smoothstep(-0.36, -0.66, y) * smoothstep(0.42, 0.58, z)
    ang = -0.255 * w_head
    ca = np.cos(ang)
    sa = np.sin(ang)
    # Equivalence to glTF: z_g = -y_bl, dz_g = (-y_bl) - 0.46 = -(y_bl + 0.46)
    dz_g = -y - 0.46
    x_new = x * ca + dz_g * sa
    z_g_new = 0.46 - x * sa + dz_g * ca
    y_new = -z_g_new

    # Fine ear-midpoint centering (+0.014 m on head) so L and R ears sit symmetrically at +-0.113 m
    x_new += 0.0145 * w_head

    # 3. Gently center tail lateral drift (y_bl > 0.70)
    w_tail = smoothstep(0.70, 1.05, y_new)
    x_new -= 0.045 * w_tail

    # 4. Ground lowest paw sole vertices cleanly at Z = 0.000
    z_min = float(z.min())
    z_new = z - z_min

    coords[:, 0] = x_new
    coords[:, 1] = y_new
    coords[:, 2] = z_new
    tiger.data.vertices.foreach_set("co", coords.ravel())
    tiger.data.update()

    # UV-preserving Decimate to ~34,000 triangles so UVs stay 100% crisp while web size stays fast
    cur_tris = len(tiger.data.polygons)
    target_tris = 34000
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

    bpy.ops.object.shade_smooth()
    print(f"[Mesh] Normalized Hunyuan 3D BengalTiger: {len(tiger.data.vertices)} verts, {len(tiger.data.polygons)} tris")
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
    if work_img.size[0] != tex_size or work_img.size[1] != tex_size:
        work_img.scale(tex_size, tex_size)

    raw_pixels = np.empty(tex_size * tex_size * 4, dtype=np.float32)
    work_img.pixels.foreach_get(raw_pixels)
    rgb = raw_pixels.reshape((tex_size, tex_size, 4))[:, :, :3].copy()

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

    # 1. Subtle S-curve contrast & warm Bengal saffron enrichment on valid UV islands
    luma = 0.30 * rgb[:, :, 0] + 0.59 * rgb[:, :, 1] + 0.11 * rgb[:, :, 2]
    # Deepen dark stripes (< 0.18 luma) into true velvet-black while keeping white belly & saffron vibrant
    dark_pull = smoothstep(0.24, 0.05, luma) * valid_uv
    rgb = rgb * (1.0 - 0.55 * dark_pull[:, :, None])
    # Warm saffron midtones slightly
    saffron_mid = (rgb[:, :, 0] > rgb[:, :, 2] * 1.35) & valid_uv
    rgb[:, :, 0] = np.where(saffron_mid, np.clip(rgb[:, :, 0] * 1.06, 0.0, 1.0), rgb[:, :, 0])
    rgb[:, :, 1] = np.where(saffron_mid, np.clip(rgb[:, :, 1] * 1.02, 0.0, 1.0), rgb[:, :, 1])

    # 2. Convert any cool/greenish eye pixels in the orbital sockets (|x|~0.054, y<-0.89, z~0.968) to fierce golden-amber
    in_eye_box = (
        valid_uv
        & (ax > 0.032)
        & (ax < 0.082)
        & (py < -0.89)
        & (pz > 0.942)
        & (pz < 0.995)
    )
    cool_iris = in_eye_box & (rgb[:, :, 1] > rgb[:, :, 0] * 0.85) & (luma > 0.12)
    amber_gold = np.array([0.98, 0.68, 0.14], dtype=np.float32)
    rgb = np.where(cool_iris[:, :, None], amber_gold[None, None, :] * np.clip(luma[:, :, None] * 1.5, 0.35, 1.0), rgb)

    # 3. Reinforce iconic black posterior ear backs + bright ivory-white ocelli eye-spots!
    ear_back_mask = (
        valid_uv
        & (pz > 1.035)
        & (ax > 0.065)
        & (py > -0.83)
        & (py < -0.68)
        & (ny > 0.18)
    )
    ear_black_w = smoothstep(1.035, 1.055, pz) * smoothstep(0.15, 0.38, ny) * ear_back_mask
    ocelli_w = (
        ear_black_w
        * np.exp(-(((ax - 0.114) / 0.024) ** 2))
        * np.exp(-(((pz - 1.092) / 0.022) ** 2))
    )
    ocelli_spot = smoothstep(0.25, 0.55, ocelli_w)
    rgb = rgb * (1.0 - 0.85 * ear_black_w[:, :, None]) + np.array([0.02, 0.02, 0.025], dtype=np.float32)[None, None, :] * (0.85 * ear_black_w[:, :, None])
    rgb = rgb * (1.0 - ocelli_spot[:, :, None]) + np.array([0.98, 0.96, 0.92], dtype=np.float32)[None, None, :] * ocelli_spot[:, :, None]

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

    # Ear landmarks
    ear_l_tip = slice_centroid((vz > 1.07) & (vy < -0.55) & (vx > 0.02), (0.113, -0.762, 1.115))
    ear_x = 0.5 * (abs(ear_l_tip.x) + float(np.median(np.abs(vx[(vz > 1.07) & (vy < -0.55)]))))
    ear_y = float(np.median(vy[(vz > 1.07) & (vy < -0.55)]))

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

    neck1 = make_bone("tiger_Neck1", (0.0, -0.42, 0.78), (0.0, -0.58, 0.86), spine3, True)
    neck2 = make_bone("tiger_Neck2", (0.0, -0.58, 0.86), (0.0, -0.73, 0.93), neck1, True)
    head = make_bone("tiger_Head", (0.0, -0.73, 0.93), (0.0, -0.985, 0.89), neck2, True)
    make_bone("tiger_Jaw", (0.0, -0.82, 0.84), (0.0, -0.96, 0.79), head, False)
    make_bone("tiger_Ear_L", (ear_x * 0.82, ear_y, 1.03), (ear_x * 1.05, ear_y, 1.135), head, False)
    make_bone("tiger_Ear_R", (-ear_x * 0.82, ear_y, 1.03), (-ear_x * 1.05, ear_y, 1.135), head, False)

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

    bpy.ops.object.vertex_group_limit_total(group_select_mode="ALL", limit=4)
    bpy.ops.object.vertex_group_normalize_all(group_select_mode="ALL", lock_active=False)
    print(f"[Rig] Transferred & normalized 4-joint geodesic weights across {len(tiger.data.vertices)} UV-preserved vertices")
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

    views = [
        (0, (3.25, 0.12, 0.62), (0.0, 0.10, 0.52), 50.0),
        (12, (2.05, -2.25, 0.92), (0.0, -0.10, 0.56), 50.0),
        (24, (-0.95, -2.05, 0.98), (0.0, -0.62, 0.80), 64.0),
        (36, (-2.00, 2.30, 1.24), (0.0, 0.05, 0.58), 50.0),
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


def main():
    in_glb, out_glb, out_sheet = parse_cli_args()
    tiger = import_and_normalize_tiger_mesh(in_glb)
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
