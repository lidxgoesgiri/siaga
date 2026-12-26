import type { Plugin } from 'vite'

/*
  Adds to index.html what needs the build output or the site's address:
  - preloads of the Barlow Condensed 600 and Public Sans latin woff2 files (hashed by the build),
    so both are ready for the first paint (fonts.css shows them only then);
  - Open Graph and Twitter card tags. Crawlers need an absolute image URL: set VITE_SITE_URL to the
    deployed origin at build time. Without it the tags use a root-relative path.
*/
export function htmlMeta(siteUrl: string): Plugin {
  const origin = siteUrl.trim().replace(/\/+$/, '')
  const title = 'Siaga'
  const description =
    'Siaga sorts disaster posts as they arrive, drafts the next assignment for a person to approve, and bounds how many urgent posts it misses.'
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
        // The heading and body faces (latin), declared with font-display: optional in fonts.css.
        for (const pattern of [/barlow-condensed-latin-600-normal-[\w-]+\.woff2$/, /public-sans-latin-wght-normal-[\w-]+\.woff2$/]) {
          const font = Object.keys(ctx.bundle ?? {}).find((file) => pattern.test(file))
          if (font) {
            tags.unshift({
              tag: 'link',
              attrs: { rel: 'preload', as: 'font', type: 'font/woff2', href: `/${font}`, crossorigin: true },
              injectTo: 'head',
            })
          }
        }
        return tags
      },
    },
  }
}
