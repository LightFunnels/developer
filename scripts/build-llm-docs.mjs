// Generates plain-Markdown copies of every docs page for AI agents / LLMs.
//
//   public/<page>.md     one file per MDX page   (/orders -> /orders.md, / -> /index.md)
//   public/llms.txt      index of all pages in the sidebar (https://llmstxt.org)
//   public/llms-full.txt every sidebar page concatenated into one file
//
// Runs automatically before `next build` (npm "prebuild") and `next dev` (npm "predev").
// Output is git-ignored — edit the .mdx pages, not the generated files.

import fs from 'node:fs'
import path from 'node:path'
import { unified } from 'unified'
import remarkParse from 'remark-parse'
import remarkMdx from 'remark-mdx'
import remarkGfm from 'remark-gfm'
import { toMarkdown } from 'mdast-util-to-markdown'
import { gfmToMarkdown } from 'mdast-util-gfm'

const SITE = 'https://developer.lightfunnels.com'
const API_ENDPOINT = 'https://services.lightfunnels.com/api/v2'
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..')
const PAGES_DIR = path.join(ROOT, 'src/pages')
const OUT_DIR = path.join(ROOT, 'public')
const GENERATED_LIST = path.join(OUT_DIR, '.llm-docs-generated')

const processor = unified().use(remarkParse).use(remarkMdx).use(remarkGfm)

// ---------- helpers ----------

function attr(node, name) {
  let a = node.attributes?.find((a) => a.type === 'mdxJsxAttribute' && a.name === name)
  if (!a) return undefined
  if (a.value === null) return true
  if (typeof a.value === 'string') return a.value
  // expression value, e.g. children="..." is a string, but href={...} is not — take the raw source
  return a.value?.value
}

function absoluteUrl(href) {
  if (!href || typeof href !== 'string') return href
  if (href.startsWith('/')) return SITE + href
  if (href.startsWith('#')) return href
  return href
}

function text(value) {
  return { type: 'text', value }
}
function inlineCode(value) {
  return { type: 'inlineCode', value }
}
function strong(value) {
  return { type: 'strong', children: [text(value)] }
}
function paragraph(children) {
  return { type: 'paragraph', children }
}

// Remove common leading whitespace from code blocks (MDX keeps the JSX nesting indent).
function dedent(code) {
  let lines = code.replace(/\t/g, '  ').split('\n')
  let indents = lines.filter((l) => l.trim()).map((l) => l.match(/^ */)[0].length)
  let min = indents.length ? Math.min(...indents) : 0
  return lines.map((l) => l.slice(min)).join('\n').replace(/\s+$/, '')
}

// Flatten a list of block/inline children into one paragraph's worth of inline content.
function inlineChildren(children) {
  let out = []
  for (let child of children) {
    if (child.type === 'paragraph') {
      if (out.length) out.push(text(' '))
      out.push(...child.children)
    } else if (child.type === 'text' || child.type === 'inlineCode' || child.type === 'link' || child.type === 'strong' || child.type === 'emphasis') {
      out.push(child)
    }
  }
  return out
}

// ---------- JSX component -> Markdown ----------

function convertProperty(node) {
  let name = attr(node, 'name')
  let type = attr(node, 'type')
  let label = attr(node, 'label')
  let route = attr(node, 'route')

  let head = []
  if (name) head.push(strong(name))
  if (type) {
    if (head.length) head.push(text(' '))
    head.push(inlineCode(type))
  }
  if (label) {
    if (head.length) head.push(text(' '))
    let labelNode = inlineCode(label)
    head.push(route ? { type: 'link', url: absoluteUrl(route), children: [labelNode] } : labelNode)
  }

  let body = transformChildren(node.children)
  let desc = inlineChildren(body)
  let rest = body.filter((c) => c.type !== 'paragraph' && !['text', 'inlineCode', 'link', 'strong', 'emphasis'].includes(c.type))

  let first = paragraph(desc.length ? [...head, text(' — '), ...desc] : head)
  return { type: 'listItem', spread: false, children: [first, ...rest] }
}

function convertJsx(node) {
  switch (node.name) {
    // pure layout wrappers: keep the content
    case 'Row':
    case 'Col':
    case 'div':
    case 'span':
      return transformChildren(node.children)

    case 'Properties': {
      let items = node.children
        .filter((c) => c.type === 'mdxJsxFlowElement' && c.name === 'Property')
        .map(convertProperty)
      return items.length ? [{ type: 'list', ordered: false, spread: false, children: items }] : []
    }

    case 'Property':
      return [{ type: 'list', ordered: false, spread: false, children: [convertProperty(node)] }]

    case 'CodeGroup': {
      let title = attr(node, 'title')
      let tag = attr(node, 'tag')
      let label = attr(node, 'label')
      let line = []
      if (title) line.push(strong(title + ':'))
      if (tag || label) {
        if (line.length) line.push(text(' '))
        line.push(inlineCode([tag && String(tag).toUpperCase(), label].filter(Boolean).join(' ')))
      }
      if (label === API_ENDPOINT) line.push(text(' (GraphQL)'))
      return [...(line.length ? [paragraph(line)] : []), ...transformChildren(node.children)]
    }

    case 'Note':
      return [{ type: 'blockquote', children: [paragraph([strong('Note:')]), ...transformChildren(node.children)] }]

    case 'Button':
    case 'a': {
      let href = absoluteUrl(attr(node, 'href'))
      let label = attr(node, 'children')
      let kids = typeof label === 'string' ? [text(label)] : inlineChildren(transformChildren(node.children))
      if (!href) return kids.length ? [paragraph(kids)] : []
      if (!kids.length) {
        // image-only links, e.g. the "Run in Postman" badge
        let img = node.children.find((c) => c.name === 'img')
        let alt = img && attr(img, 'alt')
        let src = img && attr(img, 'src')
        kids = [text(alt || (src?.includes('pstmn.io') ? 'Run in Postman' : href))]
      }
      return [paragraph([{ type: 'link', url: href, children: kids }])]
    }

    case 'CopyPromptButton': {
      let src = attr(node, 'src') || '/htmlflux-prompt.md'
      return [paragraph([text('Full prompt as Markdown: '), { type: 'link', url: absoluteUrl(src), children: [text(absoluteUrl(src))] }])]
    }

    // decorative / interactive-only components on the landing page
    case 'HeroPattern':
    case 'Guides':
    case 'Resources':
    case 'Tutorials':
    case 'Libraries':
    case 'img':
      return []

    default:
      return transformChildren(node.children || [])
  }
}

function transformNode(node) {
  switch (node.type) {
    case 'mdxjsEsm':
    case 'mdxFlowExpression':
    case 'mdxTextExpression':
      return []
    case 'mdxJsxFlowElement':
    case 'mdxJsxTextElement': {
      let out = convertJsx(node)
      // inline JSX must stay inline
      if (node.type === 'mdxJsxTextElement') return inlineChildren(out)
      return out
    }
    case 'code': {
      // meta looks like {{ title: 'Response' }} (mdx-annotations)
      let title = node.meta?.match(/title:\s*['"]([^'"]+)['"]/)?.[1]
      let code = { type: 'code', lang: node.lang || null, meta: null, value: dedent(node.value) }
      return title ? [paragraph([strong(title + ':')]), code] : [code]
    }
    case 'link':
    case 'definition':
      return [{ ...node, url: absoluteUrl(node.url), children: node.children && transformChildren(node.children) }]
    case 'paragraph':
    case 'heading': {
      let children = transformChildren(node.children)
      // drop whitespace left behind by stripped {{ annotations }}
      let last = children.at(-1)
      if (last?.type === 'text') last = children[children.length - 1] = { ...last, value: last.value.replace(/\s+$/, '') }
      if (last?.type === 'text' && !last.value) children.pop()
      return children.length ? [{ ...node, children }] : []
    }
    default:
      if (node.children) return [{ ...node, children: transformChildren(node.children) }]
      return [node]
  }
}

function transformChildren(children) {
  return children.flatMap(transformNode)
}

// "{{ className: 'lead' }}" / "{{ anchor: false }}" annotations left at the end of text
function stripAnnotations(md) {
  return md.replace(/[ \t]*\\?\{\\?\{[^{}\n]*\}\}[ \t]*$/gm, '')
}

// ---------- pages ----------

function listMdxFiles(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    let p = path.join(dir, e.name)
    if (e.isDirectory()) return listMdxFiles(p)
    return e.name.endsWith('.mdx') ? [p] : []
  })
}

function routeFor(file) {
  let rel = path.relative(PAGES_DIR, file).replace(/\.mdx$/, '').split(path.sep).join('/')
  rel = rel.replace(/(^|\/)index$/, '')
  return '/' + rel
}

function mdPathFor(route) {
  return route === '/' ? '/index.md' : route + '.md'
}

function readExport(source, name) {
  let m = source.match(new RegExp(`export\\s+const\\s+${name}\\s*=\\s*(['"\`])([\\s\\S]*?)\\1`))
  return m?.[2]
}

function convertPage(file) {
  let source = fs.readFileSync(file, 'utf8')
  let tree = processor.parse(source)
  let root = { type: 'root', children: transformChildren(tree.children) }
  let md = toMarkdown(root, {
    extensions: [gfmToMarkdown()],
    bullet: '-',
    fences: true,
    rule: '-',
    listItemIndent: 'one',
  })
  md = stripAnnotations(md).replace(/\n{3,}/g, '\n\n').trim() + '\n'
  let title = md.match(/^# (.+)$/m)?.[1]?.trim()
  return { md, title, description: readExport(source, 'description') }
}

// Sidebar order + titles, read from the navigation array in Navigation.jsx
function readNavigation() {
  let src = fs.readFileSync(path.join(ROOT, 'src/components/Navigation.jsx'), 'utf8')
  let block = src.slice(src.indexOf('export const navigation'))
  block = block.replace(/^\s*\/\/.*$/gm, '')
  let groups = []
  let re = /title:\s*'([^']+)'(?:,\s*href:\s*'([^']+)')?/g
  let m
  while ((m = re.exec(block))) {
    if (m[2]) groups.at(-1)?.links.push({ title: m[1], href: m[2] })
    else groups.push({ title: m[1], links: [] })
  }
  return groups.filter((g) => g.links.length)
}

// ---------- main ----------

// Clean up the previous run's output first, so renamed/deleted pages don't linger.
if (fs.existsSync(GENERATED_LIST)) {
  for (let rel of fs.readFileSync(GENERATED_LIST, 'utf8').split('\n').filter(Boolean)) {
    fs.rmSync(path.join(OUT_DIR, rel), { force: true })
  }
}

let pages = new Map()
let written = []

function write(rel, content) {
  let out = path.join(OUT_DIR, rel)
  fs.mkdirSync(path.dirname(out), { recursive: true })
  fs.writeFileSync(out, content)
  written.push(rel)
}

for (let file of listMdxFiles(PAGES_DIR)) {
  let route = routeFor(file)
  let page = convertPage(file)
  let mdPath = mdPathFor(route)
  // don't clobber hand-written files in /public (e.g. htmlflux-prompt.md)
  if (fs.existsSync(path.join(OUT_DIR, mdPath)) && !written.includes(mdPath.slice(1))) {
    console.warn(`[llm-docs] skipping ${mdPath}: a hand-written file already exists in /public`)
    continue
  }
  let header = `> Source: ${SITE}${route === '/' ? '' : route}\n> All Lightfunnels docs for LLMs: ${SITE}/llms.txt\n\n`
  pages.set(route, { ...page, mdPath })
  write(mdPath.slice(1), header + page.md)
}

let nav = readNavigation()
let intro =
  '# Lightfunnels API\n\n' +
  '> Lightfunnels is a funnel and store builder. Its API is GraphQL, served at ' +
  `${API_ENDPOINT}, and lets apps manage funnels, products, orders, customers and other store resources. ` +
  'Requests are authenticated with an OAuth access token (see Authentication).\n'

let index = intro
let full = intro + `\nThis file contains the full Lightfunnels developer documentation (${SITE}).\n`
for (let group of nav) {
  index += `\n## ${group.title}\n\n`
  for (let link of group.links) {
    let page = pages.get(link.href)
    if (!page) {
      console.warn(`[llm-docs] navigation link ${link.href} has no matching page`)
      continue
    }
    index += `- [${link.title}](${SITE}${page.mdPath})${page.description ? ': ' + page.description : ''}\n`
    full += `\n\n---\n\n<!-- ${SITE}${link.href === '/' ? '' : link.href} -->\n\n` + page.md
  }
}

write('llms.txt', index)
write('llms-full.txt', full)
fs.writeFileSync(GENERATED_LIST, written.join('\n') + '\n')

console.log(`[llm-docs] wrote ${pages.size} pages + llms.txt + llms-full.txt (${Math.round(full.length / 1024)} KB)`)
