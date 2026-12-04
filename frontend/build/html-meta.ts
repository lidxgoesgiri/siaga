import type { Plugin } from 'vite'

/*
  Adds to index.html what needs the build output or the site's address:
  - a preload of the Barlow Condensed 600 latin woff2 (hashed by the build), so headings do not
    shift when the font swaps in;
  - Open Graph and Twitter card tags. Crawlers need an absolute image URL: set VITE_SITE_URL to the
    deployed origin at build time. Without it the tags use a root-relative path.
*/
export function htmlMeta(siteUrl: string): Plugin {
  const origin = siteUrl.trim().replace(/\/+$/, '')
  const title = 'Siaga'
  const description = 'Siaga sorts disaster posts as they arrive and bounds how many urgent ones it misses.'
  const image = `${origin}/og.png`
  return {
    name: 'siaga:html-meta',
    transformIndexHtml: {
      order: 'post',
      handler(_html, ctx) {
        const tags: { tag: string; attrs: Record<string, string | boolean>; injectTo: 'head' }[] = [
          ['og:type', 'website'],
          ['og:title', title],
          ['og:description', description],
          ['og:image', image],
          ['og:image:width', '1200'],
          ['og:image:height', '630'],
        ].map(([property, content]) => ({ tag: 'meta', attrs: { property: property!, content: content! }, injectTo: 'head' }))
        for (const [name, content] of [
          ['twitter:card', 'summary_large_image'],
          ['twitter:title', title],
          ['twitter:description', description],
          ['twitter:image', image],
        ]) {
          tags.push({ tag: 'meta', attrs: { name: name!, content: content! }, injectTo: 'head' })
        }
        if (origin) tags.push({ tag: 'meta', attrs: { property: 'og:url', content: `${origin}/` }, injectTo: 'head' })
        const font = Object.keys(ctx.bundle ?? {}).find((file) =>
          /barlow-condensed-latin-600-normal-[\w-]+\.woff2$/.test(file),
        )
        if (font) {
          tags.unshift({
            tag: 'link',
            attrs: { rel: 'preload', as: 'font', type: 'font/woff2', href: `/${font}`, crossorigin: true },
            injectTo: 'head',
          })
        }
        return tags
      },
    },
  }
}
