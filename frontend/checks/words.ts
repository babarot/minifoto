import { parseSync } from 'vite'
import { isNode, walk, type Node } from './walk'

/** The attributes that are read out or shown, and those that components call them. */
const shown = new Set(['alt', 'aria-label', 'aria-description', 'aria-roledescription', 'aria-valuetext', 'label', 'message', 'placeholder', 'title'])
const japanese = /[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Han}]/u
const letter = /\p{L}/u

/**
 * The words written into a file of src that belong in messages. The path is
 * from src. Japanese is found anywhere; English only where it is written into
 * JSX, since elsewhere it cannot be told from the names the code uses.
 */
export function strayWords(path: string, code: string): string[] {
  if (path.startsWith('messages/')) return []
  const found: string[] = []
  const say = (text: unknown) => found.push(`${path}: "${String(text).trim()}" belongs in messages`)
  if (japanese.test(code)) say(code.split('\n').find((l) => japanese.test(l)))
  const texts = (n: unknown): string[] => {
    if (!isNode(n)) return []
    if (n.type === 'Literal') return typeof n['value'] === 'string' ? [n['value']] : []
    if (n.type === 'JSXExpressionContainer') return texts(n['expression'])
    if (n.type === 'ConditionalExpression') return [...texts(n['consequent']), ...texts(n['alternate'])]
    if (n.type === 'LogicalExpression') return texts(n['right'])
    if (n.type === 'BinaryExpression') return [...texts(n['left']), ...texts(n['right'])]
    if (n.type === 'TemplateLiteral') {
      return (n['quasis'] as Node[]).map((q) => (q['value'] as { raw: string }).raw)
    }
    return []
  }
  walk(parseSync(path, code).program as unknown as Node, (n) => {
    if (n.type === 'JSXText' && letter.test(String(n['value'])) && !japanese.test(String(n['value']))) say(n['value'])
    const parts =
      n.type === 'JSXElement' || n.type === 'JSXFragment'
        ? (n['children'] as Node[]).filter((c) => c.type === 'JSXExpressionContainer')
        : n.type === 'JSXAttribute' && isNode(n['name']) && shown.has(String(n['name']['name']))
          ? [n['value']]
          : []
    for (const text of parts.flatMap(texts)) if (letter.test(text) && !japanese.test(text)) say(text)
  })
  return found
}
