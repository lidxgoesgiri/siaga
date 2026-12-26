import { describe, expect, it } from 'vitest'
import { placesApart } from './places-apart'

describe('placesApart', () => {
  it('names the places when the cited reports share none', () => {
    const summary =
      'Rescue 20 people including 5 kids stuck near Kottamam Bridge and deliver food to Cochin University shelter.'
    const quotes = [
      'Got stuck near Kottamam Bridge. Almost 20 people are there including 5 kids. They need food-water urgently',
      'Cochin University of Science and Tech is now a shelter. Food is required.',
    ]
    expect(placesApart(summary, quotes)).toEqual(['Kottamam Bridge', 'Cochin University'])
    expect(placesApart(summary, quotes.slice(0, 1))).toEqual([])
  })

  it('is silent when a town joins them', () => {
    const summary =
      'Rescue 9 people at Old Desom Road and evacuate families at East Kadungallor and Chattukulam Siva Temple Rd; deliver food to a grandmother alone in Aluva.'
    expect(
      placesApart(summary, [
        '9ppl stuck in 1st floor @ Aluva, Kerala. Ad: Sivam, Old Desom Road',
        'many families stranded at Location : East Kadungallor, Aluva',
        'A Family Need urgent Help. Chattukulam Siva Temple Rd, Kadungalloor, Aluva',
        'supplies(food & water) for 91 year old grandmother(she is alone) in aluva',
      ]),
    ).toEqual([])
  })

  it('reads names in tags and without accents, and leaves out a report that names no place', () => {
    const summary = 'Evacuate 40 people and the Mar Gregorios camp in North Paravūr, Chirayam.'
    expect(
      placesApart(summary, [
        '40 people stranded in the second floor',
        'Mar Gregorios camp in #NorthParavur require food',
        '4000 peoples trapped in north paravoor , chirayam',
      ]),
    ).toEqual([])
  })
})
