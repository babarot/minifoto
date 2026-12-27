export type Node = { type: string; [key: string]: unknown }

export const isNode = (v: unknown): v is Node => typeof v === 'object' && v !== null && 'type' in v

export function walk(node: Node, visit: (n: Node) => void) {
  visit(node)
  for (const child of Object.values(node)) {
    for (const c of Array.isArray(child) ? child : [child]) if (isNode(c)) walk(c, visit)
  }
}
