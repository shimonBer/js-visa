/**
 * Keep best-effort Blob mirrors off the login/logout response path.
 * On Vercel, waitUntil lets the function finish the mirror after the response.
 */

const pending = new Set()

export function scheduleAuthBackground(work) {
  const task = Promise.resolve()
    .then(work)
    .catch((err) => {
      console.warn('[jvisa-auth] background mirror failed', err?.message || err)
    })
    .finally(() => pending.delete(task))
  pending.add(task)
  import('@vercel/functions')
    .then((mod) => {
      if (typeof mod.waitUntil === 'function') mod.waitUntil(task)
    })
    .catch(() => {})
  return task
}

export async function flushAuthBackgroundForTests() {
  await Promise.all([...pending])
}
