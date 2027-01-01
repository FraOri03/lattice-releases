# The window of Lattice's disk image, for dmgbuild: its picture, where the two
# icons are, and nothing else to look at. Written as Finder would have saved it,
# and without Finder, which GitHub's Mac cannot be asked to open.
# `scripts/installer-art.mjs` draws the picture, and leaves the middle blank for the icons.
app = defines["app"]  # noqa: F821, dmgbuild gives it

format = "UDZO"
filesystem = "HFS+"
files = [app]
symlinks = {"Applications": "/Applications"}
icon = "desktop/icons/icon.icns"

# dmg@2x.png, beside it, is for the sharper screens
background = "desktop/installer/dmg.png"
default_view = "icon-view"
# the picture is 660 by 420, and the title bar is counted in
window_rect = ((240, 180), (660, 448))
show_status_bar = False
show_tab_view = False
show_toolbar = False
show_pathbar = False
show_sidebar = False

icon_size = 112
text_size = 13
icon_locations = {"Lattice.app": (180, 150), "Applications": (480, 150)}
