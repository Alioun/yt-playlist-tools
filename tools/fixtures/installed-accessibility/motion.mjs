// Runs inside the document. getAnimations includes the controls inside open shadow roots.
export function unexpectedMotion() {
  if (!matchMedia("(prefers-reduced-motion: reduce)").matches) return "Reduced motion is off"
  for (const { effect } of document.getAnimations()) {
    for (const frame of effect.getKeyframes()) {
      for (const key of Object.keys(frame)) {
        if (!["offset", "computedOffset", "easing", "composite", "opacity"].includes(key)) return "Unexpected animation of " + key + " on " + effect.target.tagName
      }
    }
  }
  return null
}
