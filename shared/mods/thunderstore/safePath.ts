// Pure path check shared by the zip reader (main process) and the install planner (also
// bundled into the window via game descriptors), so it must not import node: modules.

/** A zip entry name as a safe relative forward-slash path, or null if it could escape. */
export function safeRelativePath(name: string): string | null {
  const n = name.replace(/\\/g, '/');
  if (!n || n.includes('\u0000') || n.startsWith('/') || /^[A-Za-z]:/.test(n)) return null;
  const parts = n.split('/').filter((s) => s !== '' && s !== '.');
  if (!parts.length || parts.some((s) => s === '..')) return null;
  return parts.join('/');
}
