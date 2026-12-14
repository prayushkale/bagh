"""
Modal.com Cloud GPU Builder for BAGH (Panthera tigris tigris).
Never invokes local Blender on macOS. Runs official Blender 4.2 LTS (Linux x64)
on an NVIDIA L4 GPU + 8 vCPU + 16 GB RAM Modal container to transform the reference-generated
3D Bengal tiger sculpture into our production rigged, 2K-textured, 4-beat animated GLB:
  - public/bengal_tiger.glb
  - scratch/tiger_contact_sheet.png (Cycles L4 GPU 4-angle + stride-pose QA sheet)
"""

from pathlib import Path
import subprocess
import urllib.request
import modal

BLENDER_VERSION = "4.2.4"
BLENDER_TAR = f"blender-{BLENDER_VERSION}-linux-x64.tar.xz"
BLENDER_URL_PRIMARY = f"https://download.blender.org/release/Blender4.2/{BLENDER_TAR}"
BLENDER_URL_MIRROR = f"https://mirror.clarkson.edu/blender/release/Blender4.2/{BLENDER_TAR}"
DEFAULT_RAW_GLB_URL = "https://v3b.fal.media/files/b/0ab5d8c5/HXQT3lCG7zaEIGQORcIdC_model.glb"

image = (
    modal.Image.debian_slim(python_version="3.11")
    .apt_install(
        "curl",
        "xz-utils",
        "ca-certificates",
        "libgl1",
        "libegl1",
        "libxi6",
        "libxrender1",
        "libxxf86vm1",
        "libxfixes3",
        "libxkbcommon0",
        "libsm6",
        "libice6",
        "libx11-6",
        "libxext6",
        "libgomp1",
    )
    .run_commands(
        f"(curl -fsSL --retry 3 {BLENDER_URL_PRIMARY} -o /tmp/blender.tar.xz "
        f"|| curl -fsSL --retry 3 {BLENDER_URL_MIRROR} -o /tmp/blender.tar.xz) "
        "&& mkdir -p /opt/blender "
        "&& tar -xJf /tmp/blender.tar.xz -C /opt/blender --strip-components=1 "
        "&& rm -f /tmp/blender.tar.xz "
        "&& /opt/blender/blender --version"
    )
)

app = modal.App("bagh-blender-tiger-builder")


@app.function(
    image=image,
    gpu="L4",
    cpu=8.0,
    memory=16384,
    timeout=600,
)
def build_tiger_remote(worker_source: str, raw_glb_url: str = "", raw_glb_bytes: bytes = b"") -> dict:
    worker_path = Path("/tmp/blender_tiger_worker.py")
    raw_in_glb = Path("/tmp/raw_tiger_input.glb")
    out_glb = Path("/tmp/bengal_tiger.glb")
    out_sheet = Path("/tmp/tiger_contact_sheet.png")
    worker_path.write_text(worker_source, encoding="utf-8")

    if raw_glb_bytes:
        raw_in_glb.write_bytes(raw_glb_bytes)
        print(f"[Modal] Loaded {len(raw_glb_bytes) / 1024:.1f} KB uploaded raw tiger GLB")
    elif raw_glb_url:
        print(f"[Modal] Fetching raw 3D tiger mesh from {raw_glb_url}...")
        try:
            urllib.request.urlretrieve(raw_glb_url, str(raw_in_glb))
        except Exception as exc:
            raise RuntimeError(f"URL_FETCH_FAILED: {exc}") from exc
        print(f"[Modal] Fetched {raw_in_glb.stat().st_size / 1024:.1f} KB raw tiger GLB")
    else:
        raise RuntimeError("Either raw_glb_url or raw_glb_bytes must be supplied")

    cmd = [
        "/opt/blender/blender",
        "--background",
        "--factory-startup",
        "--python-exit-code",
        "1",
        "--python",
        str(worker_path),
        "--",
        "--in-glb",
        str(raw_in_glb),
        "--out-glb",
        str(out_glb),
        "--out-sheet",
        str(out_sheet),
    ]
    proc = subprocess.run(cmd, text=True, capture_output=True, check=False)
    print(proc.stdout)
    if proc.returncode != 0:
        print(proc.stderr)
        raise RuntimeError(f"Blender 4.2 worker failed with exit code {proc.returncode}:\n{proc.stderr[-3000:]}")

    if not out_glb.exists() or not out_sheet.exists():
        raise RuntimeError("Expected bengal_tiger.glb or tiger_contact_sheet.png missing after Blender run")

    return {
        "glb_bytes": out_glb.read_bytes(),
        "sheet_bytes": out_sheet.read_bytes(),
        "stdout": proc.stdout[-4000:],
    }


@app.local_entrypoint()
def main():
    repo_root = Path(__file__).resolve().parent.parent
    worker_file = repo_root / "scripts" / "blender_tiger_worker.py"
    local_raw_glb = repo_root / "scratch" / "hunyuan_raw_tiger.glb"
    public_glb = repo_root / "public" / "bengal_tiger.glb"
    scratch_sheet = repo_root / "scratch" / "tiger_contact_sheet.png"

    print(f"[Modal] Dispatching Blender {BLENDER_VERSION} ferocious sculpt, rigging & Cycles QA build on NVIDIA L4 GPU...")
    # Prefer local cached raw Hunyuan GLB directly so we never depend on expired CDN links or spend extra credits
    if local_raw_glb.exists():
        print(f"[Modal] Uploading local raw tiger mesh {local_raw_glb} ({local_raw_glb.stat().st_size / 1024:.1f} KB)...")
        result = build_tiger_remote.remote(
            worker_file.read_text(encoding="utf-8"),
            raw_glb_url="",
            raw_glb_bytes=local_raw_glb.read_bytes(),
        )
    else:
        print(f"[Modal] Local raw mesh not found; fetching from {DEFAULT_RAW_GLB_URL}...")
        result = build_tiger_remote.remote(
            worker_file.read_text(encoding="utf-8"),
            raw_glb_url=DEFAULT_RAW_GLB_URL,
            raw_glb_bytes=b"",
        )

    public_glb.parent.mkdir(parents=True, exist_ok=True)
    scratch_sheet.parent.mkdir(parents=True, exist_ok=True)
    public_glb.write_bytes(result["glb_bytes"])
    scratch_sheet.write_bytes(result["sheet_bytes"])

    print(f"[Modal] Downloaded {public_glb} ({len(result['glb_bytes']) / 1024:.1f} KB)")
    print(f"[Modal] Downloaded {scratch_sheet} ({len(result['sheet_bytes']) / 1024:.1f} KB)")
