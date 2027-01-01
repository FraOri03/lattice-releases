"""ComfyUI custom nodes for Lattice's "HTML Slides / Lightweight" workflow.

Copy this folder into `ComfyUI/custom_nodes/` and restart ComfyUI. Lattice
checks for these five nodes before it sends anything. The work itself is in
`core.py`; these classes only connect it to ComfyUI's inputs, progress bar
and output folder.
"""

from __future__ import annotations

import os
import uuid

from . import core

PACKAGE = "LATTICE_SLIDES_PACKAGE"
CATEGORY = "Lattice/HTML Slides"


def _progress(total: int):
    try:
        from comfy.utils import ProgressBar  # type: ignore[import-not-found]
    except ImportError:
        return lambda done, _total: None
    bar = ProgressBar(max(1, total))
    return lambda done, _total: bar.update_absolute(done, max(1, _total))


class LatticeSlidesLoad:
    """Stage 1, analyse: open the uploaded package and check what it lists."""

    CATEGORY = CATEGORY
    RETURN_TYPES = (PACKAGE,)
    FUNCTION = "run"

    @classmethod
    def INPUT_TYPES(cls):
        return {
            "required": {
                "package": ("STRING", {"default": ""}),
                "profile": (list(core.PROFILES), {"default": "balanced"}),
                "instructions": ("STRING", {"default": "", "multiline": True}),
            }
        }

    @classmethod
    def IS_CHANGED(cls, **_kwargs):
        return float("nan")

    def run(self, package: str, profile: str, instructions: str):
        import folder_paths  # type: ignore[import-not-found]

        name = os.path.basename(package)
        if not name or name != package:
            raise core.PackageError("The package name must be a file in ComfyUI's input folder.")
        path = os.path.join(folder_paths.get_input_directory(), name)
        with open(path, "rb") as handle:
            pkg = core.load(handle.read(), profile, instructions)
        try:
            os.remove(path)
        except OSError:
            pass
        return (core.analyse(pkg),)


class LatticeSlidesOptimizeMedia:
    """Stage 2: pictures and video."""

    CATEGORY = CATEGORY
    RETURN_TYPES = (PACKAGE,)
    FUNCTION = "run"

    @classmethod
    def INPUT_TYPES(cls):
        return {"required": {"package": (PACKAGE,)}}

    def run(self, package):
        return (core.optimise_media(package, _progress(len(package.outcomes))),)


class LatticeSlidesMinifyDedupe:
    """Stage 3: text files and identical files."""

    CATEGORY = CATEGORY
    RETURN_TYPES = (PACKAGE,)
    FUNCTION = "run"

    @classmethod
    def INPUT_TYPES(cls):
        return {"required": {"package": (PACKAGE,)}}

    def run(self, package):
        return (core.minify_dedupe(package),)


class LatticeSlidesVerify:
    """Stage 4: what changed still opens."""

    CATEGORY = CATEGORY
    RETURN_TYPES = (PACKAGE,)
    FUNCTION = "run"

    @classmethod
    def INPUT_TYPES(cls):
        return {"required": {"package": (PACKAGE,)}}

    def run(self, package):
        return (core.verify(package),)


class LatticeSlidesRebuild:
    """Stage 5: write the answer to the output folder, where Lattice fetches it."""

    CATEGORY = CATEGORY
    RETURN_TYPES = ()
    FUNCTION = "run"
    OUTPUT_NODE = True

    @classmethod
    def INPUT_TYPES(cls):
        return {"required": {"package": (PACKAGE,)}}

    def run(self, package):
        import folder_paths  # type: ignore[import-not-found]

        subfolder = "lattice-slides"
        directory = os.path.join(folder_paths.get_output_directory(), subfolder)
        os.makedirs(directory, exist_ok=True)
        filename = f"optimized-{uuid.uuid4().hex[:12]}.zip"
        with open(os.path.join(directory, filename), "wb") as handle:
            handle.write(core.rebuild(package))
        return {"ui": {"lattice_package": [{"filename": filename, "subfolder": subfolder, "type": "output"}]}, "result": ()}


NODE_CLASS_MAPPINGS = {
    "LatticeSlidesLoad": LatticeSlidesLoad,
    "LatticeSlidesOptimizeMedia": LatticeSlidesOptimizeMedia,
    "LatticeSlidesMinifyDedupe": LatticeSlidesMinifyDedupe,
    "LatticeSlidesVerify": LatticeSlidesVerify,
    "LatticeSlidesRebuild": LatticeSlidesRebuild,
}

NODE_DISPLAY_NAME_MAPPINGS = {
    "LatticeSlidesLoad": "Lattice · 1 Analyse HTML",
    "LatticeSlidesOptimizeMedia": "Lattice · 2 Optimize media",
    "LatticeSlidesMinifyDedupe": "Lattice · 3 Minify & deduplicate",
    "LatticeSlidesVerify": "Lattice · 4 Verify slides",
    "LatticeSlidesRebuild": "Lattice · 5 Rebuild HTML",
}
