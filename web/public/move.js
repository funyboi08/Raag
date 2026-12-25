// Android only, once: reads the library that Raag 1.0 kept in another profile. See moveLibrary in MainActivity.kt.
(() => {
  const send = v => window.raagMove.postMessage(v)
  const open = indexedDB.open('raag')
  open.onupgradeneeded = () => { open.transaction.abort() }      // Nothing was there: do not leave an empty one behind.
  open.onerror = () => send('')
  open.onsuccess = () => {
    try {
      const out = {}, walk = open.result.transaction('kv').objectStore('kv').openCursor()
      walk.onerror = () => send('')
      walk.onsuccess = () => {
        const c = walk.result
        if (c) { out[c.key] = c.value; return c.continue() }
        send(JSON.stringify({ kv: out, home: localStorage.getItem('raag.home') }))
      }
    } catch { send('') }
  }
})()
