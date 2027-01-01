"""HTML Slides / Lightweight: the work behind the five nodes (43.16, #942).

Lattice sends a *package*: a ZIP with `manifest.json` and the deck's files
under `assets/`. Each node below takes the package one stage further and the
last one writes a ZIP back with `result.json` and the files that changed.
The deck itself (scenes, text, code) never leaves the browser: only its
media do, and Lattice rebuilds the optimised copy from the answer.

Nothing here imports ComfyUI, so `comfy/tests/test_html_slides.py` runs it
on a machine with Python and Pillow alone. `__init__.py` wraps these
functions as nodes.
"""

from __future__ import annotations

import hashlib
import io
import json
import re
import shutil
import subprocess
import tempfile
import zipfile
from dataclasses import dataclass, field
from pathlib import Path, PurePosixPath
from typing import Callable

FORMAT = "lattice-html-slides"
VERSION = 1

#: longest edge in px and encoder quality, per profile
PROFILES: dict[str, tuple[int, int]] = {
    "quality": (3840, 92),
    "balanced": (2560, 84),
    "smallest": (1920, 70),
}
#: x264 constant rate factor per profile: lower is better and bigger
VIDEO_CRF = {"quality": 20, "balanced": 24, "smallest": 28}

MAX_ENTRIES = 5_000
MAX_TOTAL_BYTES = 4 * 1024**3
RASTER = re.compile(r"^image/(png|jpe?g|webp|bmp|tiff)$", re.I)
TEXTUAL = re.compile(r"^(image/svg\+xml|application/json|text/)", re.I)

Progress = Callable[[int, int], None]


class PackageError(ValueError):
    """A package Lattice would not have written: refused before any work."""


@dataclass
class Outcome:
    id: str
    kind: str
    mime: str
    #: the bytes this asset ends up with: the original's when it is kept
    data: bytes
    changed: bool = False
    width: int | None = None
    height: int | None = None
    duplicate_of: str | None = None
    kept: str | None = None


@dataclass
class Package:
    profile: str
    instructions: str
    manifest: dict
    files: dict[str, bytes]
    outcomes: dict[str, Outcome] = field(default_factory=dict)
    checks: list[dict] = field(default_factory=list)


def _safe_name(name: str) -> bool:
    path = PurePosixPath(name)
    return not path.is_absolute() and ".." not in path.parts and "\\" not in name


def load(data: bytes, profile: str, instructions: str = "") -> Package:
    """Open a package, refusing anything that is not one or would not fit."""
    if profile not in PROFILES:
        raise PackageError(f"Unknown profile {profile!r}.")
    try:
        archive = zipfile.ZipFile(io.BytesIO(data))
    except zipfile.BadZipFile as err:
        raise PackageError("The package is not a ZIP file.") from err
    infos = archive.infolist()
    if len(infos) > MAX_ENTRIES:
        raise PackageError("The package has more files than a deck carries.")
    if sum(i.file_size for i in infos) > MAX_TOTAL_BYTES:
        raise PackageError("The package expands to more than 4 GB.")
    files: dict[str, bytes] = {}
    for info in infos:
        if info.is_dir():
            continue
        if not _safe_name(info.filename):
            raise PackageError(f"Refused a file outside the package: {info.filename!r}.")
        files[info.filename] = archive.read(info)
    try:
        manifest = json.loads(files.pop("manifest.json"))
    except (KeyError, ValueError) as err:
        raise PackageError("The package has no readable manifest.json.") from err
    if manifest.get("format") != FORMAT or manifest.get("version") != VERSION:
        raise PackageError("The package was written for another version of this workflow.")
    return Package(profile=profile, instructions=instructions[:2000], manifest=manifest, files=files)


def analyse(pkg: Package) -> Package:
    """Stage 1: every listed asset is present, and starts out as kept."""
    for entry in pkg.manifest.get("assets", []):
        asset_id, name = str(entry.get("id", "")), str(entry.get("file", ""))
        data = pkg.files.get(name)
        if not asset_id:
            continue
        if data is None:
            pkg.outcomes[asset_id] = Outcome(asset_id, entry.get("kind", ""), entry.get("mime", ""), b"", kept="missing")
            continue
        pkg.outcomes[asset_id] = Outcome(
            asset_id,
            str(entry.get("kind", "")),
            str(entry.get("mime", "")),
            data,
            width=entry.get("width"),
            height=entry.get("height"),
            kept="not-smaller",
        )
    return pkg


def _image(out: Outcome, profile: str) -> None:
    from PIL import Image, ImageOps, features

    max_edge, quality = PROFILES[profile]
    with Image.open(io.BytesIO(out.data)) as source:
        if getattr(source, "is_animated", False):
            out.kept = "animated"
            return
        image = ImageOps.exif_transpose(source)
        image.load()
    if image.mode not in ("RGB", "RGBA"):
        image = image.convert("RGBA" if "A" in image.getbands() else "RGB")
    if max(image.size) > max_edge:
        image.thumbnail((max_edge, max_edge), Image.Resampling.LANCZOS)
    candidates: list[tuple[bytes, str]] = []
    buffer = io.BytesIO()
    image.save(buffer, "WEBP", quality=quality, method=6)
    candidates.append((buffer.getvalue(), "image/webp"))
    if profile == "smallest" and features.check("avif"):
        buffer = io.BytesIO()
        image.save(buffer, "AVIF", quality=quality)
        candidates.append((buffer.getvalue(), "image/avif"))
    best, mime = min(candidates, key=lambda c: len(c[0]))
    if len(best) < len(out.data):
        out.data, out.mime, out.changed, out.kept = best, mime, True, None
        out.width, out.height = image.size


def _video(out: Outcome, profile: str) -> None:
    ffmpeg = shutil.which("ffmpeg")
    if not ffmpeg:
        out.kept = "no-ffmpeg"
        return
    max_edge = PROFILES[profile][0]
    with tempfile.TemporaryDirectory() as tmp:
        src, dst = Path(tmp, "in"), Path(tmp, "out.mp4")
        src.write_bytes(out.data)
        scale = f"scale='if(gt(iw,ih),min({max_edge},iw),-2)':'if(gt(iw,ih),-2,min({max_edge},ih))'"
        command = [
            ffmpeg, "-y", "-loglevel", "error", "-i", str(src),
            "-vf", scale, "-c:v", "libx264", "-preset", "slow", "-crf", str(VIDEO_CRF[profile]),
            "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "128k", "-movflags", "+faststart", str(dst),
        ]
        done = subprocess.run(command, capture_output=True, timeout=1800, check=False)
        if done.returncode != 0 or not dst.exists():
            out.kept = "encoder-failed"
            return
        data = dst.read_bytes()
    if len(data) < len(out.data):
        out.data, out.mime, out.changed, out.kept = data, "video/mp4", True, None


def minify_text(text: str) -> str:
    """Comments and the whitespace between tags or JSON tokens go; content stays."""
    text = re.sub(r"<!--(?!\[if).*?-->", "", text, flags=re.S)
    return re.sub(r">\s+<", "><", text).strip()


def optimise_media(pkg: Package, progress: Progress | None = None) -> Package:
    """Stage 2: pictures to WebP (AVIF when smaller), video to H.264 when ffmpeg is here."""
    items = [o for o in pkg.outcomes.values() if o.data]
    for done, out in enumerate(items, 1):
        try:
            if out.kind == "image" and RASTER.match(out.mime):
                _image(out, pkg.profile)
            elif out.kind == "video":
                _video(out, pkg.profile)
            else:
                out.kept = "unsupported"
        except Exception as err:  # noqa: BLE001 - one bad file keeps its original
            out.kept = f"failed: {err}"[:200]
        if progress:
            progress(done, len(items))
    return pkg


def minify_dedupe(pkg: Package) -> Package:
    """Stage 3: text files lose comments and spacing; identical files become one."""
    for out in pkg.outcomes.values():
        if out.data and TEXTUAL.match(out.mime) and not out.changed:
            try:
                smaller = minify_text(out.data.decode("utf-8")).encode("utf-8")
            except UnicodeDecodeError:
                continue
            if len(smaller) < len(out.data):
                out.data, out.changed, out.kept = smaller, True, None
    first: dict[tuple[str, str], str] = {}
    for out in pkg.outcomes.values():
        if not out.data:
            continue
        key = (out.kind, hashlib.sha256(out.data).hexdigest())
        if key in first:
            out.duplicate_of, out.kept = first[key], None
        else:
            first[key] = out.id
    return pkg


def verify(pkg: Package) -> Package:
    """Stage 4: every changed picture opens, and every asset has an answer."""
    pkg.checks = []
    listed = {str(e.get("id")) for e in pkg.manifest.get("assets", [])}
    for asset_id in sorted(listed - set(pkg.outcomes)):
        pkg.checks.append({"id": asset_id, "ok": False, "problem": "no-outcome"})
    for out in pkg.outcomes.values():
        if out.changed and out.mime in ("image/webp", "image/avif"):
            try:
                from PIL import Image

                with Image.open(io.BytesIO(out.data)) as image:
                    image.verify()
            except Exception:  # noqa: BLE001
                out.data, out.changed, out.kept = pkg.files.get(_file_of(pkg, out.id), b""), False, "unreadable"
                pkg.checks.append({"id": out.id, "ok": False, "problem": "unreadable"})
                continue
        pkg.checks.append({"id": out.id, "ok": True})
    return pkg


def _file_of(pkg: Package, asset_id: str) -> str:
    for entry in pkg.manifest.get("assets", []):
        if str(entry.get("id")) == asset_id:
            return str(entry.get("file", ""))
    return ""


EXT = {"image/webp": "webp", "image/avif": "avif", "video/mp4": "mp4", "image/svg+xml": "svg", "application/json": "json"}


def rebuild(pkg: Package) -> bytes:
    """Stage 5: the answer, as a ZIP holding `result.json` and the files that changed."""
    out = io.BytesIO()
    entries = []
    with zipfile.ZipFile(out, "w", zipfile.ZIP_STORED) as archive:
        for n, item in enumerate(pkg.outcomes.values()):
            entry: dict = {"id": item.id}
            if item.duplicate_of:
                entry["duplicateOf"] = item.duplicate_of
            elif item.changed:
                name = f"assets/{n}.{EXT.get(item.mime, 'bin')}"
                archive.writestr(name, item.data)
                entry.update({"file": name, "mime": item.mime})
                if item.width and item.height:
                    entry.update({"width": item.width, "height": item.height})
            else:
                entry["kept"] = item.kept or "not-smaller"
            entries.append(entry)
        result = {
            "format": FORMAT,
            "version": VERSION,
            "profile": pkg.profile,
            "instructions": pkg.instructions,
            "assets": entries,
            "checks": pkg.checks,
        }
        archive.writestr("result.json", json.dumps(result, indent=1))
    return out.getvalue()
