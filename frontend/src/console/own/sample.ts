/**
 * A list to try the console with: made-up messages of a typhoon drill in Bicol, Philippines. An
 * exclamation mark leads those in which someone is hurt, missing or asks for help.
 */
const DRILL = `Power is back in Daet since this morning
! We are trapped on the roof in Naga, water is still rising, 4 adults and 2 children, please send a boat
Praying for everyone in Bicol tonight
Road from Legazpi to Tabaco is blocked by a fallen tree
! Need insulin for my mother in Iriga, the pharmacy is closed and she has one dose left
Is the grocery store open today?
! My father cannot walk and the water is at the second floor, Naga, near the old market, please hurry
Classes are suspended tomorrow in all levels
! Two people injured by flying roof sheets in Tabaco, one is bleeding badly, no ambulance yet
Thank you to the volunteers who brought rice today
! Family of 7 stuck upstairs in Naga, the baby has a fever, call 0900 000 0000
Stay away from the river in Nabua, the dike may break tonight
We have 40 blankets to give, where can we bring them?
! House collapsed in Virac, two people are under the wall, we need help to lift it
The mayor will speak on the radio at 6
! Looking for my brother, last seen at the evacuation center in Legazpi on Friday, he wears a red jacket
! No drinking water in the evacuation center in Sorsogon for two days, 120 people, many of them children
Selling a generator, almost new, message me
! Old woman has trouble breathing at the school in Iriga, the oxygen tank is empty
Bridge to Baao is damaged, trucks cannot pass
We are safe at my aunt's house, do not worry
! Landslide on the road above Tabaco, one van is buried, people are digging by hand
Water is going down in Polangui
! Please send a boat to Naga, Block 4 behind the church, 9 people on the roof since 3 am
Stay strong, Bicol
! Donations of clothes are enough, now we need soap and milk
! A child was swept away by the current in Nabua, neighbours are searching, send rescuers
Photos of the storm from our window
Evacuate now if you live near the coast of Virac, waves are over the sea wall
! The hospital in Daet runs out of diesel for its generator in 3 hours, we need fuel tonight
Good morning, is there work today?
! Food for 60 families needed in Sorsogon, the last packs came two days ago
! My neighbour in Legazpi has chest pain, the street is flooded and the ambulance cannot come in
Roof of the gym blew off, the evacuees were moved to the high school in Baao
Does someone have a charger for a power bank?
! Missing: a girl, 9 years old, yellow shirt, separated from her mother in Iriga yesterday
12,000 houses are still without power, says the electric company
! A woman is in labor in Sorsogon and the road to the hospital is cut, we need a doctor
Thank God we are all alive
! Fishing boat with 5 men has not come back to Virac since last night
Which bank gives loans after a typhoon?
! Water is chest deep in Nabua, my grandparents are inside, nobody can reach them
Volunteers needed to pack relief goods on Saturday
Our dog is on the balcony and we cannot go back
The best storm jokes, a thread
! Many children in Daet have diarrhea, we need medicine and clean water
Flights from Legazpi start again on Monday
Wind is weaker now, the rain has stopped`.split('\n')

const URGENT = /^! /

export const SAMPLE = DRILL.map((line) => line.replace(URGENT, '')).join('\n')

export const SAMPLE_URGENT: ReadonlySet<string> = new Set(
  DRILL.filter((line) => URGENT.test(line)).map((line) => line.replace(URGENT, '')),
)
