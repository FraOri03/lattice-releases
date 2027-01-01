Encoders of sound that Lattice serves with itself
=================================================

When a film or a sound is exported from Flux and the browser has no encoder of
its own, the page fetches one of these from this site. Neither is changed.

AAC: @mediabunny/aac-encoder 1.66.8 (MPL-2.0, Vanilagy and contributors),
  which contains FFmpeg's AAC encoder, compiled to WebAssembly.
  FFmpeg is under the GNU Lesser General Public License, version 2.1 or later;
  the build has no part under the GPL and none that is not free.
  Its source: https://github.com/FFmpeg/FFmpeg
    commit 60a2818f76dcd1fee3155b1791304af104a0fc1b
  The bridge, and the commands it is built with, to build it again with an
  FFmpeg of your own: https://github.com/Vanilagy/mediabunny
    packages/aac-encoder
  Lattice's own source, to put yours in its place:
    https://github.com/FraOri03/lattice-releases

FLAC: @mediabunny/flac-encoder 1.66.8 (MPL-2.0, Vanilagy and contributors),
  which contains libFLAC, compiled to WebAssembly.
  libFLAC is under Xiph.Org's BSD-style licence.
  Its source: https://github.com/xiph/flac
    commit 3f1ecff843dd1b8c07fbb5f59425a4ec71fe4f6c

What reads and writes the files is mediabunny 1.66.8, under the MPL-2.0 too:
  https://github.com/Vanilagy/mediabunny

The licences, whole, beside this file:
  ffmpeg-LGPL-2.1.txt
  libflac-BSD.txt
  mediabunny-MPL-2.0.txt


Marks of outside services
=========================

The settings draw a service's own mark beside what belongs to it. The marks are
their owners' trademarks, and are there only to say which service is meant.
The drawings come from:
  Simple Icons 16.42.0 and 9.21.0 (CC0-1.0): https://github.com/simple-icons/simple-icons
  Lobe Icons 1.107.0 (MIT, LobeHub): https://github.com/lobehub/lobe-icons
    its licence, whole, beside this file: lobe-icons-MIT.txt
