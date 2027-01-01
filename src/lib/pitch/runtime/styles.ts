/**
 * The runtime's own CSS (43.2). It travels inside every exported file and the
 * preview frame, so it is plain CSS with no build step and no app tokens: a
 * deck's look comes from its theme, written inline by the renderer.
 */
/** What a scene needs wherever it is drawn: the page, the editor's shadow root, a thumbnail. */
export const STAGE_CSS = `
.pmap{position:relative;overflow:hidden;background:var(--p-surface)}
.pw-poster{position:absolute;inset:0;width:100%;height:100%;object-fit:cover}
.pmap .pw-gl{position:absolute;inset:0;background:#0c1826;visibility:hidden}
.pmap .pw-credit{position:absolute;bottom:0;left:0;padding:4px 8px;line-height:1.4;background:#091621bc;color:#fff;font-size:12px;visibility:hidden;pointer-events:none}
.pmap.pw-ready .pw-gl,.pmap.pw-ready .pw-credit{visibility:visible}
.pmap .pw-switch{position:absolute;bottom:54px;left:50%;transform:translateX(-50%);display:flex;gap:4px;padding:5px;border:1px solid #ffffff36;border-radius:12px;background:#0b1524e8;visibility:hidden;opacity:0;transition:opacity .2s}
.pmap.pw-ready .pw-switch{visibility:visible}
.pmap.pw-ready:hover .pw-switch,.pmap .pw-switch:focus-within{opacity:1}
.pmap .pw-switch button{cursor:pointer;white-space:nowrap;font:550 16px/1.35 system-ui;color:#fff;background:none;padding:8px 13px;border:1px solid transparent;border-radius:8px}
.pmap .pw-switch button[aria-pressed=true]{background:#f5f7fb;color:#102132}
.pmap .pw-key-panel{max-width:min(420px,85vw);padding:20px;border:1px solid #ffffff33;background:#172534;color:white;border-radius:12px;font:15px/1.5 system-ui}
.pmap .pw-key-panel input{width:100%;margin:12px 0;padding:8px;box-sizing:border-box}
.pmap .pw-key-panel button{cursor:pointer;padding:7px 12px;border:0;border-radius:6px;margin-right:8px;color:#102132;background:#f5f7fb}
.pmap .pw-switch button[hidden]{display:none}
.pmap .pw-switch button:hover{border-color:#ff9a3c}
.pmap:not(.pw-ready)>.pw-optics{visibility:hidden}
@media (hover:none){.pmap.pw-ready .pw-switch{opacity:1}}
@media print{.pmap .pw-switch{display:none}}
.pw-ready>.pmap-flat,.pw-ready>.pw-poster,.pw-ready>.pmap-credit{visibility:hidden}
.pmap-flat,.pmap-plane{position:absolute;inset:0}
.pmap-plane{transform-origin:0 0}
.pmap-img{display:block;width:100%;height:100%;object-fit:fill}
.pmap-route{position:absolute;inset:0;width:100%;height:100%;overflow:visible}
.pmap-route polyline{fill:none;stroke:var(--p-accent);stroke-width:5;stroke-linecap:round;stroke-linejoin:round}
.pmap-pin{position:absolute;width:22px;height:22px;margin:-11px 0 0 -11px;border:4px solid white;border-radius:50%;background:var(--p-accent);box-shadow:0 2px 8px rgba(0,0,0,.35);transition:opacity .4s}
.pmap-label{position:absolute;left:26px;top:50%;transform:translateY(-50%);padding:2px 10px;border-radius:6px;background:color-mix(in srgb,var(--p-surface) 90%,transparent);color:var(--p-text);font-size:22px;line-height:1.3;white-space:nowrap;box-shadow:0 1px 4px rgba(0,0,0,.18)}
.pmap-off{opacity:0}
.pmap-globe{position:absolute;inset:0;width:100%;height:100%;overflow:visible}.pmap.pmap-globe{background:transparent}.pmap.pmap-world{overflow:hidden}
.pmap-credit{position:absolute;bottom:0;left:0;max-width:100%;font-size:12px;line-height:1.35;color:white;background:#091621bb;z-index:3;padding:3px 7px;pointer-events:none;overflow-wrap:anywhere}
.pmap-gl>.pmap-flat{visibility:hidden}
.pmap-canvas{position:absolute;inset:0;width:100%;height:100%;display:block}
.pmap-tags{position:absolute;inset:0;pointer-events:none}
.pmap-tag{position:absolute;padding:2px 10px;border-radius:6px;background:color-mix(in srgb,var(--p-surface) 90%,transparent);color:var(--p-text);font-size:22px;white-space:nowrap;transform:translate(14px,-50%)}
.pg{position:relative;overflow:hidden}
.pg-img{display:block;width:100%;height:100%;object-fit:cover}
.pg-cell{position:relative;margin:0;width:100%;height:100%;overflow:hidden;border-radius:12px}
.pg-cap{position:absolute;left:0;right:0;bottom:0;padding:16px 20px;font-size:22px;color:#fff;background:linear-gradient(transparent,rgba(0,0,0,.6))}
.pg-grid{display:grid;gap:16px;grid-auto-rows:1fr}
.pg-compare>.pg-img{position:absolute;inset:0}
.pg-divider{position:absolute;top:0;bottom:0;width:4px;margin-left:-2px;background:white;box-shadow:0 0 8px rgba(0,0,0,.4);pointer-events:none}
.pg-range{position:absolute;inset:0;width:100%;height:100%;margin:0;opacity:0;cursor:ew-resize}
.pg-nav{position:absolute;top:calc(50% - 32px);width:64px;height:64px;border:0;border-radius:50%;background:rgba(0,0,0,.45);color:#fff;font:40px/1 system-ui,sans-serif;cursor:pointer}
.pg-prev{left:16px}.pg-next{right:16px}
.pg-count{position:absolute;top:16px;right:16px;padding:4px 12px;border-radius:999px;background:rgba(0,0,0,.45);color:#fff;font:20px/1.4 system-ui,sans-serif}
.pg-nav:focus-visible,.pk-opt:focus-visible,.pp-tab:focus-visible,.pp-head:focus-visible,.ph-pin:focus-visible,.pk-switch:focus-visible,.pk-range:focus-visible,.pp-card:focus-visible,.pg-stack:focus-visible{outline:3px solid var(--p-accent);outline-offset:3px}
.pg-ghost{position:absolute;inset:0}
.pg-stack{overflow:visible}
.pg-card{position:absolute;inset:6% 12%;margin:0;padding:12px 12px 48px;border-radius:14px;background:#fbfbf8;box-shadow:0 14px 40px rgba(0,0,0,.3);transform-origin:50% 60%}
.pg-card .pg-img{border-radius:6px}
.pg-card .pg-cap{bottom:8px;padding:0 18px;background:none;color:#2a2a2a;font-size:20px}
.pk{display:flex;flex-direction:column;gap:14px;font-size:26px}
.pk-options{display:flex;flex:1;min-height:0;gap:16px}
.pk-opt{flex:1;border:0;border-radius:6px;background:var(--p-text);color:var(--p-surface);font:inherit;cursor:pointer;transition:background .2s,color .2s,transform .2s,border-color .2s}
.pk-opt[aria-checked=true]{background:var(--p-accent);color:var(--p-text)}
.pk-cards .pk-options,.pk-quiz .pk-options{display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:20px}
.pk-cards .pk-opt,.pk-quiz .pk-opt{padding:24px;border:3px solid transparent;border-radius:18px;background:var(--p-surface);color:var(--p-text);font-weight:600;text-align:left;box-shadow:0 6px 22px rgba(0,0,0,.18)}
.pk-cards .pk-opt[aria-checked=true]{border-color:var(--p-accent);background:var(--p-surface);transform:translateY(-6px)}
.pk-quiz .pk-opt[aria-checked=true]{background:var(--p-surface)}
.pk-quiz .pk-opt[data-verdict=right]{border-color:#14ae5c;background:color-mix(in srgb,#14ae5c 18%,var(--p-surface))}
.pk-quiz .pk-opt[data-verdict=wrong]{border-color:#e5484d;background:color-mix(in srgb,#e5484d 16%,var(--p-surface))}
.pk-feedback{margin:0;min-height:1.4em;font-weight:600}
.pk-feedback[data-verdict=right]{color:#14ae5c}
.pk-feedback[data-verdict=wrong]{color:#e5484d}
.pk-toggle{flex-direction:row;align-items:center;justify-content:center;gap:24px}
.pk-side{font-weight:600;opacity:.5;transition:opacity .2s}
.pk-side[data-on]{opacity:1}
.pk-switch{position:relative;flex:none;width:120px;height:64px;border:0;border-radius:999px;background:color-mix(in srgb,var(--p-text) 25%,transparent);cursor:pointer;transition:background .25s}
.pk-switch[aria-checked=true]{background:var(--p-accent)}
.pk-thumb{position:absolute;top:6px;left:6px;width:52px;height:52px;border-radius:50%;background:white;box-shadow:0 2px 6px rgba(0,0,0,.3);transition:transform .3s cubic-bezier(.3,1.4,.5,1)}
.pk-switch[aria-checked=true] .pk-thumb{transform:translateX(56px)}
.pk-slider{justify-content:center}
.pk-out{font-size:44px;font-weight:700;line-height:1.1}
.pk-range{width:100%;height:36px;margin:0;accent-color:var(--p-accent);cursor:pointer}
.pk-ticks{display:flex;justify-content:space-between;gap:8px;font-size:20px}
.pk-ticks span{opacity:.55}
.pk-ticks span[data-on]{opacity:1;color:var(--p-accent);font-weight:700}
.pp{display:flex;flex-direction:column;font-size:26px}
.pp-list{display:flex;gap:4px;border-bottom:2px solid color-mix(in srgb,var(--p-text) 15%,transparent)}
.pp-tab{border:0;border-bottom:4px solid transparent;margin-bottom:-2px;padding:12px 20px;background:none;color:var(--p-muted);font:inherit;font-weight:600;cursor:pointer}
.pp-tab[aria-selected=true]{color:var(--p-text);border-color:var(--p-accent)}
.pp-body{padding:20px 4px;white-space:pre-wrap;line-height:1.45}
.pp-row{border-bottom:2px solid color-mix(in srgb,var(--p-text) 15%,transparent)}
.pp-head{display:flex;width:100%;justify-content:space-between;border:0;padding:16px 4px;background:none;color:inherit;font:inherit;font-weight:600;text-align:left;cursor:pointer}
.pp-head::after{content:"+";color:var(--p-accent)}
.pp-head[aria-expanded=true]::after{content:"\\2212"}
.pp-flip{perspective:1600px}
.pp-card{position:relative;width:100%;height:100%;transform-style:preserve-3d;transition:transform .7s cubic-bezier(.3,.7,.2,1);cursor:pointer}
.pp-face{position:absolute;inset:0;display:flex;flex-direction:column;justify-content:center;gap:16px;padding:40px;border-radius:24px;background:var(--p-surface);color:var(--p-text);box-shadow:0 12px 40px rgba(0,0,0,.22);backface-visibility:hidden;-webkit-backface-visibility:hidden}
.pp-back{background:var(--p-accent);color:#fff;transform:rotateY(180deg)}
.pp-face-title{font-size:44px;font-weight:700;line-height:1.1}
.pp-face-body{font-size:26px;line-height:1.45;white-space:pre-wrap;opacity:.88}
.ph{position:relative}
.ph-img{display:block;width:100%;height:100%;object-fit:cover;border-radius:12px}
.ph-live .ph-pin::after{content:"";position:absolute;inset:-6px;border:3px solid var(--p-accent);border-radius:50%;animation:ph-ring 2.4s ease-out infinite;pointer-events:none}
@keyframes ph-ring{0%{transform:scale(.9);opacity:.9}100%{transform:scale(1.9);opacity:0}}
.ph-pin{position:absolute;width:48px;height:48px;margin:-24px 0 0 -24px;border:3px solid #fff;border-radius:50%;background:var(--p-accent);color:#fff;font:700 22px/1 system-ui,sans-serif;cursor:pointer;box-shadow:0 2px 10px rgba(0,0,0,.35)}
.ph-note{position:absolute;max-width:40%;padding:16px 20px;border-radius:12px;background:var(--p-surface);color:var(--p-text);font-size:22px;box-shadow:0 8px 28px rgba(0,0,0,.25)}
.ph-note p{margin:6px 0 0}
.ph-legend{position:absolute;left:0;right:0;bottom:0;margin:0;padding:16px 20px 16px 52px;background:color-mix(in srgb,var(--p-surface) 92%,transparent);color:var(--p-text);font-size:20px}
.pt-tail{position:absolute;width:28px;height:28px;background:inherit;transform:rotate(45deg);z-index:-1}
.pt-tail-bottom-left{left:48px;bottom:-12px}
.pt-tail-bottom{left:calc(50% - 14px);bottom:-12px}
.pt-tail-left{left:-12px;top:calc(50% - 14px)}
.pt-callout{isolation:isolate;overflow:visible}
.pscene{position:absolute;inset:0;overflow:hidden}
.pc{position:absolute;transform-origin:50% 50%}
.pc>*{width:100%;height:100%}
.pt{display:flex;flex-direction:column;overflow:hidden;overflow-wrap:break-word}
.pt p,.pt ul,.pt ol{margin:0}
.pt ul,.pt ol{padding-left:1.2em}
.pt a{color:inherit}
.pt-cite{display:block;margin-top:.6em;font-size:.55em;font-style:normal;opacity:.7}
.pi{position:relative;overflow:hidden}
.pi img{display:block;width:100%;height:100%}
.pv,.pv-still,.pf-img{display:block;width:100%;height:100%;background:#000}
.pa{display:flex;flex-direction:column;gap:16px;justify-content:center;font:28px/1.4 system-ui,sans-serif}
.pa audio{width:100%}
.pa-transcript{margin:0;opacity:.75;font-size:22px}
.ptb{border-collapse:collapse;table-layout:fixed;font-family:inherit}
.ptb td,.ptb th{border:1px solid currentColor;border-color:color-mix(in srgb,currentColor 25%,transparent);padding:.4em .6em;text-align:left;vertical-align:top}
.ptb th{font-weight:700}
.pch{display:flex;flex-direction:column;gap:12px;font-family:inherit}
.pch svg{flex:1;min-height:0;width:100%}
.pch-title{font-size:32px;font-weight:600}
.pch-legend{display:flex;gap:24px;font-size:22px}
.pch-legend span::before{content:"";display:inline-block;width:.8em;height:.8em;margin-right:.4em;border-radius:3px;background:var(--swatch)}
.pm{display:flex;flex-direction:column;justify-content:center;gap:8px}
.pm-words{display:flex;flex-direction:column;gap:8px;min-width:0}
.pm-has-ring{flex-direction:row;align-items:center;justify-content:flex-start;gap:40px}
.pm-dial{position:relative;flex:none}
.pm-has-ring .pm-dial{height:100%;aspect-ratio:1}
.pm-has-gauge .pm-dial{width:100%;height:46%}
.pm-has-bar .pm-dial{order:2;width:100%;height:34px;margin-top:8px}
.pm-meter{display:block;width:100%;height:100%;overflow:visible}
.pm-meter path{fill:none;stroke-width:28;stroke-linecap:round}
.pm-track{stroke:color-mix(in srgb,currentColor 14%,transparent)}
.pm-fill{stroke:var(--p-accent)}
.pm-label{font-size:24px;letter-spacing:.08em;text-transform:uppercase;opacity:.7}
.pm-value{font-size:120px;font-weight:700;line-height:1}
.pm-context{font-size:30px}
.pm-source{font-size:20px;opacity:.6}
.pcu{border:0;background:transparent}
.pf{display:grid;place-items:center;border:2px dashed rgba(127,127,127,.5);color:rgba(127,127,127,.9);font:24px system-ui,sans-serif;text-align:center;padding:16px}
@media (prefers-reduced-motion:reduce){.pitch-stage *{scroll-behavior:auto}.ph-live .ph-pin::after{animation:none}.pp-card,.pk-thumb{transition:none}}
.pc-device{container-type:size}
.pdev{position:relative;display:flex;flex-direction:column;--dev:#141418;--dev-edge:#2e2e35}
.pdev-light{--dev:#ececf1;--dev-edge:#c4c4cc}
.pdev-screen{position:relative;flex:1;min-height:0;overflow:hidden;background:#000}
.pdev-screen>*{position:absolute;inset:0;width:100%;height:100%}
.pdev-phone{padding:3.2cqmin;border-radius:14cqmin;background:var(--dev);box-shadow:inset 0 0 0 .9cqmin var(--dev-edge),0 3cqmin 8cqmin rgba(0,0,0,.35)}
.pdev-phone .pdev-screen{border-radius:11cqmin}
.pdev-phone .pdev-screen::after{content:"";position:absolute;top:2.6cqmin;left:50%;z-index:5;width:26cqmin;height:7.4cqmin;border-radius:99px;background:#000;transform:translateX(-50%);pointer-events:none}
.pdev-phone::before{content:"";position:absolute;right:-.9cqmin;top:24%;width:1.1cqmin;height:11%;border-radius:0 .6cqmin .6cqmin 0;background:var(--dev-edge)}
.pdev-tablet{padding:5cqmin;border-radius:7cqmin;background:var(--dev);box-shadow:inset 0 0 0 .7cqmin var(--dev-edge),0 3cqmin 8cqmin rgba(0,0,0,.3)}
.pdev-tablet .pdev-screen{border-radius:2.6cqmin}
.pdev-tablet::after{content:"";position:absolute;top:1.8cqmin;left:50%;width:1.6cqmin;height:1.6cqmin;margin-left:-.8cqmin;border-radius:50%;background:#2a2a30}
.pdev-laptop .pdev-screen{margin:0 9%;border:2.6cqmin solid var(--dev);border-bottom-width:4cqmin;border-radius:3cqmin 3cqmin 0 0;box-shadow:0 0 0 .5cqmin var(--dev-edge)}
.pdev-base{position:relative;flex:none;height:5cqmin;border-radius:0 0 4cqmin 4cqmin/0 0 3cqmin 3cqmin;background:linear-gradient(var(--dev-edge),var(--dev) 45%);box-shadow:0 2cqmin 5cqmin rgba(0,0,0,.3)}
.pdev-base::before{content:"";position:absolute;top:0;left:42%;width:16%;height:40%;border-radius:0 0 1.4cqmin 1.4cqmin;background:color-mix(in srgb,var(--dev) 70%,#000)}
.pdev-browser{overflow:hidden;border-radius:2cqmin;background:var(--dev);box-shadow:0 3cqmin 9cqmin rgba(0,0,0,.3),0 0 0 .3cqmin var(--dev-edge)}
.pdev-browser .pdev-screen{background:white}
.pdev-bar{display:flex;flex:none;align-items:center;gap:1.4cqmin;height:max(28px,7cqmin);padding:0 2.4cqmin}
.pdev-bar i{width:2cqmin;height:2cqmin;border-radius:50%;background:#ff5f57}
.pdev-bar i:nth-child(2){background:#febc2e}
.pdev-bar i:nth-child(3){background:#28c840}
.pdev-url{flex:1;max-width:60%;height:55%;margin-left:3cqmin;border-radius:99px;background:color-mix(in srgb,var(--dev-edge) 70%,transparent)}
.pdev-desktop .pdev-screen{border:2.4cqmin solid var(--dev);border-radius:2.2cqmin;box-shadow:0 0 0 .4cqmin var(--dev-edge),0 3cqmin 8cqmin rgba(0,0,0,.3)}
.pdev-neck{flex:none;align-self:center;width:12%;height:9cqmin;background:linear-gradient(90deg,var(--dev-edge),var(--dev),var(--dev-edge))}
.pdev-foot{flex:none;align-self:center;width:30%;height:2.4cqmin;border-radius:1.2cqmin 1.2cqmin .6cqmin .6cqmin;background:var(--dev-edge)}
.pscene{box-sizing:border-box}
.pscene *,.pscene *::before,.pscene *::after{box-sizing:border-box}
`

/** The page around the stage, and printing: only in a player document. */
const PAGE_CSS = `
*,*::before,*::after{box-sizing:border-box}
html,body{margin:0;height:100%;background:#0b0b0d;overflow:hidden}
#pitch-root{position:fixed;inset:0}
.pitch-viewport{position:absolute;inset:0;overflow:hidden;touch-action:pan-y;user-select:none;-webkit-user-select:none}
.pitch-stage{position:absolute;left:50%;top:50%;overflow:hidden;transform-origin:50% 50%;contain:layout paint}
.pitch-black{position:absolute;inset:0;background:#000;z-index:10}
.pitch-print{display:none}
@media print{
html,body{height:auto;overflow:visible;background:#fff}
#pitch-root{display:none}
.pitch-print{display:block}
.pitch-page{position:relative;overflow:hidden;break-after:page;page-break-after:always;break-inside:avoid}
.pitch-page:last-child{break-after:auto;page-break-after:auto}
*{-webkit-print-color-adjust:exact;print-color-adjust:exact;animation:none!important;transition:none!important}
}
`

export const RUNTIME_CSS = PAGE_CSS + STAGE_CSS

/** The audience window's bar (43.5): only in a presenter session's audience page. */
export const AUDIENCE_CSS = `
.pitch-bar{display:none}
.pitch-audience .pitch-viewport{bottom:48px}
.pitch-audience .pitch-bar{position:absolute;left:0;right:0;bottom:0;height:48px;display:flex;align-items:center;gap:10px;padding:0 16px;background:#202024;color:#e8e8ec;font:12px/1.2 Inter,ui-sans-serif,system-ui,sans-serif}
.pitch-bar .pb-title{flex:1;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;font-size:13px}
.pitch-bar .pb-pill{padding:4px 8px;border-radius:4px;background:#14ae5c22;color:#14ae5c;font-size:11px}
.pitch-bar .pb-pill[data-live=false]{background:#ffffff14;color:#cfcfd6}
.pitch-bar button{font:inherit;color:inherit;background:#2c2c31;border:1px solid #3a3a40;border-radius:6px;padding:6px 12px;cursor:pointer}
.pitch-bar button:hover{background:#36363c}
.pitch-bar button.pb-primary{background:#ff9a3c;border-color:#ff9a3c;color:#111}
.pitch-bar .pb-pos{color:#ff9a3c;background:#ff9a3c1a;padding:4px 8px;border-radius:4px;font-variant-numeric:tabular-nums}
.pitch-bar .pb-step{color:#9a9aa3;font-variant-numeric:tabular-nums}
.pitch-bar .pb-plain{background:none;border:0;color:#9a9aa3}
.pitch-bar button,.pitch-bar span{white-space:nowrap;flex:none}
.pitch-bar .pb-title{flex:1 1 auto}
html:fullscreen .pitch-audience .pitch-bar{display:none}
html:fullscreen .pitch-audience .pitch-viewport{bottom:0}
@media print{.pitch-bar{display:none!important}}
`
