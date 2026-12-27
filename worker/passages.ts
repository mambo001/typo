import type { Passage } from '../shared/protocol.ts'

const SOURCE = 'keydash originals'

// Original passages written for this project. Plain ASCII only, so every
// character can be typed on a standard keyboard without special input.
const TEXTS: string[] = [
  'The lighthouse keeper counted ships the way other people count sheep. On clear nights she could name each one by the rhythm of its lights, and on foggy nights she simply listened.',
  'A good map does not show everything. It leaves out the puddles, the stray cats, and the smell of bread from the corner bakery, and trusts you to find those on your own.',
  'My grandfather fixed clocks for fifty years and was late to nearly everything. He said that knowing exactly how time worked made it much harder to take it seriously.',
  'The train left the station four minutes early, which in this town counted as a scandal. By noon there were three theories, two petitions, and one very embarrassed conductor.',
  'Rain on a tin roof sounds like applause if you are in the right mood. The trick, she decided, was to do something worth clapping for before the clouds moved on.',
  'Every kitchen has one drawer that holds everything nobody could name. Ours had string, a single chess piece, nine keys to unknown doors, and a battery of doubtful charge.',
  'The mountain did not care how fast we climbed it. It had been there for a million years and planned to stay a million more, so we slowed down and looked around instead.',
  'He learned to bake during a long winter and never really stopped. Friends began to visit more often, always by coincidence, always around the time the oven timer rang.',
  'A library at closing time is a quiet kind of magic. The lights dim row by row, the chairs are pushed in, and ten thousand stories settle down to wait for morning.',
  'The first rule of the night market was simple: arrive hungry. The second rule, learned the hard way by most visitors, was to bring a friend willing to share.',
  'Nobody remembers who planted the old oak in the square. It was simply there, wide and patient, holding up a tire swing and several generations of carved initials.',
  'The ferry crossed the bay twice a day, weather permitting. The captain permitted most weather, and the passengers had learned to hold their coffee with both hands.',
  'She kept a notebook of small victories: a parallel park on the first try, a stranger who laughed at her joke, a Tuesday that went exactly according to plan.',
  'Snow fell all night without making a sound. By morning the street had lost its edges, and the only tracks belonged to a fox who clearly had somewhere important to be.',
  'The robot was built to sort mail and nothing else. Still, it paused a little longer over the postcards, as if the pictures of distant beaches meant something to it.',
  'There is an art to skipping stones. You need a flat rock, a low throw, and a willingness to look foolish for as long as it takes to get five good bounces.',
  'The orchestra tuned up in a wave of cheerful noise. Then the conductor raised one hand, the room held its breath, and eighty people agreed on a single note.',
  'Our street has a cat who belongs to nobody and is fed by everyone. He keeps a strict schedule, visiting each porch in order, and accepts no changes to the menu.',
  'The old typewriter still worked, though the letter e stuck a little. She liked that about it. Every page came out with a small flaw that proved a person had made it.',
  'Desert roads run straight for so long that a single curve feels like an event. We cheered at the first one, took a photo of the second, and napped through the rest.',
  'The bakery opened at five, long before the sun. By six the whole block smelled of warm bread, and even the people who swore they were not hungry found a reason to stop by.',
  'He practiced the same four bars of music every evening for a month. On the last night he played them perfectly, bowed to the empty room, and started on the next four.',
  'Fog rolled in from the harbor and erased the far side of the street. The bookshop put out a lamp, the cafe put out a chalkboard, and the town carried on by guesswork.',
  'A paper boat will float longer than you expect if you fold it with care. Ours made it under two bridges and past a very surprised duck before the current took it.',
]

export const PASSAGES: Passage[] = TEXTS.map((text, i) => ({
  id: `k${String(i + 1).padStart(3, '0')}`,
  text,
  source: SOURCE,
}))

const BY_ID = new Map(PASSAGES.map((p) => [p.id, p]))

export function getPassage(id: string): Passage | undefined {
  return BY_ID.get(id)
}

// Picks a random passage, avoiding an immediate repeat of `notId`.
export function randomPassage(notId?: string | null): Passage {
  const pool = PASSAGES.length > 1 ? PASSAGES.filter((p) => p.id !== notId) : PASSAGES
  const n = crypto.getRandomValues(new Uint32Array(1))[0]
  return pool[n % pool.length]
}
