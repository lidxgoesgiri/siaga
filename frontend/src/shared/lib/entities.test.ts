import { describe, expect, it } from 'vitest'
import { decodeEntities } from './entities'

describe('decodeEntities', () => {
  it('decodes the named entities tweets carry', () => {
    expect(decodeEntities('My sister &amp; others')).toBe('My sister & others')
    expect(decodeEntities('&lt;3 &gt; &quot;help&quot; it&#39;s &apos;ok&apos;')).toBe('<3 > "help" it\'s \'ok\'')
  })

  it('decodes decimal and hexadecimal references', () => {
    expect(decodeEntities('caf&#233; &#x1F198; &#X41;')).toBe('café 🆘 A')
  })

  it('decodes one level only, as a browser shows the text', () => {
    expect(decodeEntities('&amp;amp; &amp;lt;')).toBe('&amp; &lt;')
  })

  it('leaves text without entities, unknown names and invalid code points as written', () => {
    const plain = 'water rising on Main St & 5th, call 112'
    expect(decodeEntities(plain)).toBe(plain)
    expect(decodeEntities('&copyx; &notanentity; & ;')).toBe('&copyx; &notanentity; & ;')
    expect(decodeEntities('&#0; &#xD800; &#1114112; &#7;')).toBe('&#0; &#xD800; &#1114112; &#7;')
  })

  it('returns text, never markup: a decoded tag stays literal characters', () => {
    expect(decodeEntities('&lt;script&gt;alert(1)&lt;/script&gt;')).toBe('<script>alert(1)</script>')
  })
})
