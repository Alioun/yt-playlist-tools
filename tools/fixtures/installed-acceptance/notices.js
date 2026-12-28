// Records what the user was told, in order. Perchling's words sit in a shadow root and go away after some seconds.
{
  const fixture = window.fixture
  fixture.toasts = []
  let shown = ""
  fixture.showing = () => shown
  /** Starts the record afresh, so a message that is still on screen or comes back counts again. */
  fixture.clearToasts = () => {
    fixture.toasts.length = 0
    shown = ""
  }
  setInterval(() => {
    const nodes = [...(document.querySelector("pp-toast-layer")?.shadowRoot?.querySelectorAll("*:not(style)") ?? [])]
    const words = nodes.flatMap(node => [...node.childNodes].filter(child => child.nodeType === 3).map(child => child.data.trim())).filter(Boolean)
    const text = words.join(" ")
    if (text && text !== shown) fixture.toasts.push(text)
    shown = text
  }, 60)
}
