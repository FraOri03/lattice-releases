#!/usr/bin/env python3
"""Connect a ComfyUI Pod to Lattice: its models in, its images out (41.8, 41.9).

    curl -fsSO https://lattice-apps.com/pod/lattice_pod.py
    python3 lattice_pod.py models
    python3 lattice_pod.py images --project <project id>

`models` asks Lattice which models are approved, downloads the ones this ComfyUI does
not have into the folder each belongs in, and checks every byte against the
digest that was reviewed. Run it again and it downloads only what is missing.

`images` files what ComfyUI made in `output/` in a project. With `--watch` it
stays and files each new image as it appears.

Each needs an access token (Lattice, Settings, Security, Access tokens): one that
reads models, one that only adds images. Give each the shortest life that covers
the work.
The script asks for it, or reads LATTICE_TOKEN. **No bucket key is ever on the
Pod**, whose address has no password: each file comes from a link Lattice signs
for that one file, for an hour.

Standard library only: a Pod's image has a Python and may have nothing else.
"""

from __future__ import annotations

import argparse
import getpass
import hashlib
import json
import os
import re
import shutil
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any, Callable

DEFAULT_URL = "https://lattice-apps.com"
#: Where the usual templates put ComfyUI, the first that exists.
COMFYUI_PLACES = (
    "/workspace/runpod-slim/ComfyUI",
    "/workspace/ComfyUI",
    "/workspace/madapps/ComfyUI",
    "/ComfyUI",
    "/opt/ComfyUI",
    "/root/ComfyUI",
)
CHUNK = 4 * 1024 * 1024
#: Room left on the disk after a download, for ComfyUI itself.
SPARE_BYTES = 2 * 1024**3
#: The same grammar the worker's cache holds a file name to: one component, no path in it.
FILE_NAME = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$")
FOLDER = re.compile(r"^[a-z][a-z_]{0,31}$")
SHA256 = re.compile(r"^[0-9a-f]{64}$")
#: What this script already checked, so a second run does not hash gigabytes again.
LEDGER = ".lattice-models.json"


class PodError(Exception):
    """Something the person running the script has to read."""


class Refused(PodError):
    """The token, or the project, is refused: asking again gets the same answer."""


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    """A redirect is refused: urllib would carry the token to wherever it points."""

    def redirect_request(self, *args: Any, **kwargs: Any) -> None:
        return None


_OPENER = urllib.request.build_opener(_NoRedirect)


def is_web_address(url: str) -> bool:
    """https, or this computer — which is how the script is tried without a deployment."""
    return url.startswith("https://") or re.match(r"^http://(127\.0\.0\.1|localhost)(:\d+)?(/|$)", url) is not None


class Lattice:
    """Lattice's API, with a token."""

    def __init__(self, url: str, token: str) -> None:
        if not is_web_address(url):
            raise PodError(f"{url} is not an https address, so the token was not sent to it.")
        self.url = url.rstrip("/")
        self._token = token

    def call(self, operation: str, body: dict[str, Any] | None = None) -> dict[str, Any]:
        request = urllib.request.Request(
            f"{self.url}/api/ai/{operation}",
            data=json.dumps(body or {}).encode("utf-8"),
            headers={"Authorization": f"Bearer {self._token}", "Content-Type": "application/json"},
            method="POST",
        )
        try:
            with _OPENER.open(request, timeout=60) as response:
                return json.load(response)
        except urllib.error.HTTPError as err:
            try:
                said = json.load(err).get("error", "")
            except Exception:  # noqa: BLE001 - whatever it sent, it was not a reason
                said = ""
            refusal = Refused if err.code in (401, 403, 410) else PodError
            raise refusal(f"Lattice answered {err.code}. {said}".strip()) from None
        except (urllib.error.URLError, TimeoutError, ValueError) as err:
            raise PodError(f"Lattice could not be reached at {self.url}: {err}") from None


# ---------------- models ----------------


def digest_of(path: Path) -> str:
    sha = hashlib.sha256()
    with path.open("rb") as file:
        while chunk := file.read(CHUNK):
            sha.update(chunk)
    return sha.hexdigest()


def read_ledger(models: Path) -> dict[str, Any]:
    try:
        ledger = json.loads((models / LEDGER).read_text("utf-8"))
        return ledger if isinstance(ledger, dict) else {}
    except (OSError, ValueError):
        return {}


def known_good(path: Path, sha256: str, ledger: dict[str, Any]) -> bool:
    """Whether this file was already checked, and has not been touched since."""
    stat = path.stat()
    return ledger.get(str(path)) == [sha256, stat.st_size, stat.st_mtime_ns]


def note_good(models: Path, path: Path, sha256: str, ledger: dict[str, Any]) -> None:
    stat = path.stat()
    ledger[str(path)] = [sha256, stat.st_size, stat.st_mtime_ns]
    partial = models / f"{LEDGER}.partial"
    partial.write_text(json.dumps(ledger, indent=1), "utf-8")
    os.replace(partial, models / LEDGER)


def place_of(models: Path, model: dict[str, Any]) -> Path:
    """Where a model goes. The answer came over a network, so it is checked like one."""
    folder, name, sha256 = model.get("folder"), model.get("fileName"), model.get("sha256")
    if not (isinstance(folder, str) and FOLDER.fullmatch(folder)):
        raise PodError(f"{model.get('ref')}: {folder!r} is not a model folder.")
    if not (isinstance(name, str) and FILE_NAME.fullmatch(name) and ".." not in name):
        raise PodError(f"{model.get('ref')}: {name!r} is not a file name.")
    if not (isinstance(sha256, str) and SHA256.fullmatch(sha256)):
        raise PodError(f"{model.get('ref')}: there is no digest to check it against.")
    return models / folder / name


def download(url: str, target: Path, sha256: str, size: int) -> None:
    """Into a file of its own beside the target, which it becomes only once it is the right bytes."""
    if not is_web_address(url):
        raise PodError("the link is not an https address.")
    target.parent.mkdir(parents=True, exist_ok=True)
    if shutil.disk_usage(target.parent).free < size + SPARE_BYTES:
        raise PodError(f"there is no room for it on the disk ({size / 1024**3:.1f} GB).")
    partial = target.with_name(f"{target.name}.partial")
    sha = hashlib.sha256()
    written = 0
    try:
        # No token here: the link is its own permission, and the bucket is nobody to give ours to.
        with urllib.request.urlopen(url, timeout=60) as response, partial.open("wb") as file:
            while chunk := response.read(CHUNK):
                written += len(chunk)
                if written > size:
                    raise PodError("it is larger than the file that was reviewed.")
                sha.update(chunk)
                file.write(chunk)
        if written != size or sha.hexdigest() != sha256:
            raise PodError("it is not the file that was reviewed.")
        os.replace(partial, target)
    except (OSError, ValueError) as err:
        # A URLError can carry the address, which is a credential: only its kind is said.
        raise PodError(f"the download failed ({type(err).__name__}).") from None
    finally:
        partial.unlink(missing_ok=True)


def sync_models(
    lattice: Lattice,
    models: Path,
    say: Callable[[str], None] = print,
    fetch: Callable[[str, Path, str, int], None] = download,
) -> int:
    """Bring every approved model. Returns how many could not be brought."""
    answer = lattice.call("pod-models")
    ledger = read_ledger(models)
    failed = 0
    for ref in answer.get("withoutCopy", []):
        say(f"-    {ref}: approved, with no copy in the bucket. Ask an administrator to mirror it.")
    for model in answer.get("models", []):
        ref = model.get("ref")
        try:
            target = place_of(models, model)
            sha256, size = model["sha256"], int(model["sizeBytes"])
            if target.exists():
                if not known_good(target, sha256, ledger):
                    if target.stat().st_size != size or digest_of(target) != sha256:
                        raise PodError(f"{target} exists and is another file. It was left alone.")
                    note_good(models, target, sha256, ledger)
                say(f"ok   {ref}: already here")
                continue
            say(f"...  {ref}: downloading {size / 1024**3:.2f} GB into {target.parent.name}/")
            link = lattice.call("pod-models", {"ref": ref})["url"]
            fetch(link, target, sha256, size)
            note_good(models, target, sha256, ledger)
            say(f"ok   {ref}: {target.name}")
        except (PodError, OSError, KeyError, TypeError, ValueError) as err:
            failed += 1
            say(f"FAIL {ref}: {err}")
    return failed


# ---------------- images ----------------

IMAGE_TYPES = {".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp"}
#: Larger ones travel in parts, which this script does not do.
MAX_IMAGE_BYTES = 16 * 1024 * 1024 - 1
#: A file still being written is left for the next look.
SETTLED_SECONDS = 2.0
SENT = ".lattice-sent.json"


def images_in(output: Path) -> list[Path]:
    """What ComfyUI made, oldest first. A link is not followed: it could point anywhere on the Pod."""
    found = [p for p in output.rglob("*") if p.suffix.lower() in IMAGE_TYPES and p.is_file() and not p.is_symlink()]
    root = output.resolve()
    inside = [p for p in found if root in p.resolve().parents]
    return sorted(inside, key=lambda p: p.stat().st_mtime)


def put(url: str, headers: dict[str, str], body: bytes) -> None:
    if not is_web_address(url):
        raise PodError("the upload link is not an https address.")
    request = urllib.request.Request(url, data=body, headers=headers, method="PUT")
    try:
        with _OPENER.open(request, timeout=300):
            pass
    except OSError as err:
        raise PodError(f"the upload failed ({type(err).__name__}).") from None


def send_image(lattice: Lattice, project: str, path: Path) -> None:
    body = path.read_bytes()
    sha256 = hashlib.sha256(body).hexdigest()
    named = {"projectId": project, "sha256": sha256}
    answer = lattice.call(
        "pod-upload",
        {**named, "size": len(body), "contentType": IMAGE_TYPES[path.suffix.lower()], "name": path.name},
    )
    if answer.get("state") == "exists":
        return
    target = answer["put"]
    # The length is urllib's to say, and the host is the address's.
    headers = {k: v for k, v in target["headers"].items() if k.lower() not in ("content-length", "host")}
    put(target["url"], headers, body)
    lattice.call("pod-complete", named)


def send_images(lattice: Lattice, project: str, output: Path, say: Callable[[str], None] = print) -> int:
    """File every image not sent to this project yet. Returns how many could not be."""
    try:
        sent = json.loads((output / SENT).read_text("utf-8"))
    except (OSError, ValueError):
        sent = {}
    failed = 0
    for path in images_in(output):
        try:
            stat = path.stat()
            mark = [stat.st_size, stat.st_mtime_ns]
            key = f"{project}:{path.relative_to(output).as_posix()}"
            if sent.get(key) == mark or time.time() - stat.st_mtime < SETTLED_SECONDS:
                continue
            large = stat.st_size > MAX_IMAGE_BYTES
            if not large:
                send_image(lattice, project, path)
            sent[key] = mark  # One that is too large is said once.
            partial = output / f"{SENT}.partial"
            partial.write_text(json.dumps(sent), "utf-8")
            os.replace(partial, output / SENT)
            if large:
                raise PodError("it is larger than 16 MB. Save it from ComfyUI instead.")
            say(f"ok   {path.name}")
        except Refused:
            raise
        except (PodError, OSError, KeyError, TypeError) as err:
            failed += 1
            say(f"FAIL {path.name}: {err}")
    return failed


# ---------------- the command ----------------


def find_comfyui(given: str | None) -> Path:
    places = [given] if given else [os.environ.get("COMFYUI_DIR"), *COMFYUI_PLACES]
    for place in places:
        if place and (Path(place) / "models").is_dir():
            return Path(place)
    raise PodError("ComfyUI was not found. Say where it is with --comfyui /path/to/ComfyUI.")


def token() -> str:
    found = os.environ.get("LATTICE_TOKEN") or getpass.getpass("Lattice access token: ")
    if not found.strip():
        raise PodError("There is no access token. Make one in Lattice: Settings, Security, Access tokens.")
    return found.strip()


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Connect this ComfyUI to Lattice.")
    parser.add_argument("--lattice", default=os.environ.get("LATTICE_URL", DEFAULT_URL), help="the Lattice address")
    parser.add_argument("--comfyui", help="where ComfyUI is installed")
    commands = parser.add_subparsers(dest="command", required=True)
    commands.add_parser("models", help="download the approved models this ComfyUI does not have")
    images = commands.add_parser("images", help="file what ComfyUI made in a Lattice project")
    images.add_argument("--project", required=True, help="the project's id, from Storage, Library")
    images.add_argument("--watch", action="store_true", help="stay, and file each new image as it appears")
    args = parser.parse_args(argv)
    try:
        comfyui = find_comfyui(args.comfyui)
        if args.command == "images":
            lattice = Lattice(args.lattice, token())
            failed = send_images(lattice, args.project, comfyui / "output")
            while args.watch:
                time.sleep(10)
                send_images(lattice, args.project, comfyui / "output")
            return 1 if failed else 0
        failed = sync_models(Lattice(args.lattice, token()), comfyui / "models")
        print("Done. Press R in ComfyUI to refresh its lists." if not failed else f"{failed} model(s) could not be brought.")
        return 1 if failed else 0
    except PodError as err:
        print(err, file=sys.stderr)
        return 2
    except KeyboardInterrupt:
        return 130


if __name__ == "__main__":
    sys.exit(main())
