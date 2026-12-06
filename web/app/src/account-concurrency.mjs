export const STANDARD_PROJECT_LIMIT = 2

// Synchronous layout previews have their own browser pool. Only ordinary
// accounts occupy its slots. Authentication supplies the actor.
export function reservePreviewSlot(activeUsers, actor) {
  if (actor.role === 'admin') return () => {}
  if (activeUsers.has(actor.id) || activeUsers.size >= 2) return null
  activeUsers.add(actor.id)
  return () => activeUsers.delete(actor.id)
}
