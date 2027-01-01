import type { SceneTransition } from '../model'

/**
 * How a scene replaces the one before it (43.2, after 43): frames for the
 * new scene and, when it moves too, for the old one. `dir` is -1 going back,
 * so a slide, a cover or a wipe comes from the other side.
 *
 * Before, `dissolve` drew as `fade` and only a slide moved the old scene;
 * now a dissolve crossfades both through a blur, a zoom pushes the old one
 * forward while the new one arrives from behind, and a flip turns the stage
 * over halfway through.
 */

export interface TransitionPlan {
  next: Keyframe[]
  old?: Keyframe[]
  easing: string
}

const SMOOTH = 'cubic-bezier(.2,.75,.2,1)'

export function sceneTransition(kind: SceneTransition | string, dir: 1 | -1): TransitionPlan | null {
  switch (kind) {
    case 'fade':
      return { next: [{ opacity: 0 }, { opacity: 1 }], easing: 'ease-out' }
    case 'dissolve':
      return {
        next: [{ opacity: 0, filter: 'blur(14px)' }, { opacity: 1, filter: 'blur(0px)' }],
        old: [{ opacity: 1, filter: 'blur(0px)' }, { opacity: 0, filter: 'blur(14px)' }],
        easing: 'ease-in-out',
      }
    case 'slide':
      return {
        next: [{ transform: `translateX(${dir * 100}%)` }, { transform: 'translateX(0%)' }],
        old: [{ transform: 'translateX(0%)' }, { transform: `translateX(${-dir * 100}%)` }],
        easing: SMOOTH,
      }
    case 'cover':
      return {
        next: [{ transform: `translateX(${dir * 100}%)`, boxShadow: '0 0 0 rgba(0,0,0,0)' }, { transform: 'translateX(0%)', boxShadow: '-40px 0 80px rgba(0,0,0,.35)' }],
        old: [{ opacity: 1 }, { opacity: 0.6 }],
        easing: SMOOTH,
      }
    case 'scale':
      return { next: [{ opacity: 0, transform: 'scale(1.04)' }, { opacity: 1, transform: 'scale(1)' }], easing: SMOOTH }
    case 'zoom':
      return {
        next: [{ opacity: 0, transform: 'scale(0.72)' }, { opacity: 1, transform: 'scale(1)' }],
        old: [{ opacity: 1, transform: 'scale(1)' }, { opacity: 0, transform: 'scale(1.3)' }],
        easing: SMOOTH,
      }
    case 'flip':
      // the old scene turns away for the first half, the new one turns in for the second
      return {
        next: [
          { offset: 0, opacity: 0, transform: `perspective(2400px) rotateY(${dir * 90}deg)` },
          { offset: 0.5, opacity: 0, transform: `perspective(2400px) rotateY(${dir * 90}deg)` },
          { offset: 0.5, opacity: 1, transform: `perspective(2400px) rotateY(${dir * 90}deg)` },
          { offset: 1, opacity: 1, transform: 'perspective(2400px) rotateY(0deg)' },
        ],
        old: [
          { offset: 0, opacity: 1, transform: 'perspective(2400px) rotateY(0deg)' },
          { offset: 0.5, opacity: 1, transform: `perspective(2400px) rotateY(${-dir * 90}deg)` },
          { offset: 0.5, opacity: 0, transform: `perspective(2400px) rotateY(${-dir * 90}deg)` },
          { offset: 1, opacity: 0, transform: `perspective(2400px) rotateY(${-dir * 90}deg)` },
        ],
        easing: 'ease-in-out',
      }
    case 'wipe':
      return {
        next: [{ clipPath: dir > 0 ? 'inset(0% 0% 0% 100%)' : 'inset(0% 100% 0% 0%)' }, { clipPath: 'inset(0% 0% 0% 0%)' }],
        easing: 'ease-in-out',
      }
    case 'iris':
      return { next: [{ clipPath: 'circle(0% at 50% 50%)' }, { clipPath: 'circle(75% at 50% 50%)' }], easing: 'ease-in-out' }
    default:
      return null
  }
}
