"""
Modal.com Cloud GPU Builder for BAGH (Panthera tigris tigris).
Never invokes local Blender on macOS. Runs official Blender 4.2 LTS (Linux x64)
on an NVIDIA L4 GPU + 8 vCPU + 16 GB RAM Modal container, streams back:
  - public/bengal_tiger.glb
  - scratch/tiger_contact_sheet.png (Cycles L4 GPU 4-angle + stride-pose QA sheet)
"""

from pathlib import Path
import subprocess
import modal

BLENDER_VERSION = "4.2.4"
BLENDER_TAR = f"blender-{BLENDER_VERSION}-linux-x64.tar.xz"
BLENDER_URL_PRIMARY = f"https://download.blender.org/release/Blender4.2/{BLENDER_TAR}"
BLENDER_URL_MIRROR = f"https://mirror.clarkson.edu/blender/release/Blender4.2/{BLENDER_TAR}"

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
def build_tiger_remote(worker_source: str) -> dict:
    worker_path = Path("/tmp/blender_tiger_worker.py")
    out_glb = Path("/tmp/bengal_tiger.glb")
    out_sheet = Path("/tmp/tiger_contact_sheet.png")
    worker_path.write_text(worker_source, encoding="utf-8")

    cmd = [
        "/opt/blender/blender",
        "--background",
        "--factory-startup",
        "--python-exit-code",
        "1",
        "--python",
        str(worker_path),
        "--",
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
    public_glb = repo_root / "public" / "bengal_tiger.glb"
    scratch_sheet = repo_root / "scratch" / "tiger_contact_sheet.png"

    print(f"[Modal] Dispatching Blender {BLENDER_VERSION} build on NVIDIA L4 GPU (8 vCPU, 16 GB RAM)...")
    result = build_tiger_remote.remote(worker_file.read_text(encoding="utf-8"))

    public_glb.parent.mkdir(parents=True, exist_ok=True)
    scratch_sheet.parent.mkdir(parents=True, exist_ok=True)
    public_glb.write_bytes(result["glb_bytes"])
    scratch_sheet.write_bytes(result["sheet_bytes"])

    print(f"[Modal] Downloaded {public_glb} ({len(result['glb_bytes']) / 1024:.1f} KB)")
    print(f"[Modal] Downloaded {scratch_sheet} ({len(result['sheet_bytes']) / 1024:.1f} KB)")
