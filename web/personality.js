// Local characters only. A desk's history follows the worker key across seat swaps.
import { supervisor } from './patrol.js'
const managerReactions = [
  'Watch the clipboard!',
  'That goes in my report.',
  'I was halfway through roll call!',
  'You rang, boss?',
  'There goes my pen.',
  'I’ll add that to the meeting agenda.',
  'I just alphabetized those papers!',
  'Right, you have my attention.',
  'That startled the whole front row.',
  'Now where was I on this checklist?',
]
const profiles = [
  [
    'Captain',
    'Take the lead and keep your cool.',
    'Easy, chief!',
    'One crisis at a time.',
    'I put that on the agenda.',
    'Let’s call a timeout.',
  ],
  [
    'Artist',
    'Notice colors and little visual details.',
    'My perfect line!',
    'That needs less contrast.',
    'Who moved the pixels?',
    'I nearly painted the keyboard.',
  ],
  [
    'Detective',
    'Look for clues and ask pointed questions.',
    'Aha! A suspect.',
    'That leaves a clue.',
    'I’ll need a witness.',
    'I have a theory about you.',
  ],
  [
    'Critic',
    'Be deadpan and a bit theatrical.',
    'Two stars.',
    'I preferred the rehearsal.',
    'A bold creative choice.',
    'The sequel is louder.',
  ],
  [
    'Gardener',
    'Be patient and enthusiastic about plants.',
    'You startled my fern!',
    'Please spare the seedlings.',
    'My cactus has opinions.',
    'The ivy is trembling.',
  ],
  [
    'Tester',
    'Think in experiments and speak precisely.',
    'Unexpected input!',
    'Definitely reproducible.',
    'Does it have an off switch?',
    'I found a new edge case.',
  ],
  [
    'Barista',
    'Be chatty and passionate about coffee.',
    'My latte!',
    'There goes the foam.',
    'That’s stronger than espresso.',
    'I almost dropped my mug.',
  ],
  [
    'Astronomer',
    'Be curious about space and time.',
    'Meteor alert!',
    'I saw a constellation.',
    'Houston, we have company.',
    'I just left orbit.',
  ],
  [
    'Musician',
    'Be playful about sound and rhythm.',
    'A little sharp!',
    'That was offbeat.',
    'I lost the tempo.',
    'Can we try pianissimo?',
  ],
  [
    'Archivist',
    'Be methodical and fond of lists.',
    'My bookmarks!',
    'I’m filing that one.',
    'That gets its own folder.',
    'Where did page six go?',
  ],
  [
    'Sprinter',
    'Speak in short energetic bursts.',
    'False start!',
    'I nearly jumped the lane.',
    'My heart is sprinting.',
    'Can I catch my breath?',
  ],
  [
    'Poet',
    'Be soft spoken and enjoy wordplay.',
    'That broke the rhyme.',
    'My muse just fled!',
    'What a dramatic pause.',
    'So much for quiet verse.',
  ],
  [
    'Engineer',
    'Be practical and love measurements.',
    'That rattled a bolt!',
    'Past the tolerance limit.',
    'Needs a shock absorber.',
    'I felt that in the floor.',
  ],
  [
    'Chef',
    'Use cooking references and quick jokes.',
    'My soufflé!',
    'That was extra crispy.',
    'A pinch too much.',
    'I nearly tossed the salad.',
  ],
  [
    'Librarian',
    'Prefer quiet and subtle dry humor.',
    'Indoor voices!',
    'That’s overdue.',
    'This is a quiet zone.',
    'Shh! The books can hear.',
  ],
  [
    'Pilot',
    'Be calm and precise with aviation references.',
    'Turbulence!',
    'Seat belts, everyone.',
    'Requesting a new altitude.',
    'That was a rough landing.',
  ],
  [
    'Magician',
    'Be whimsical and slightly mysterious.',
    'Wrong trick!',
    'My rabbit just vanished.',
    'I didn’t rehearse that.',
    'I saw right through that one.',
  ],
  [
    'Gamer',
    'Be informal and playful about video games.',
    'Critical distraction!',
    'Where’s my dodge button?',
    'I missed the quick time event.',
    'Does the chair have armor?',
  ],
  [
    'Naturalist',
    'Talk like a friendly wildlife guide.',
    'I startled the pigeons!',
    'My survival instinct works.',
    'The herd is restless.',
    'That spooked the office cat.',
  ],
  [
    'Diplomat',
    'Be tactful, warm and a little formal.',
    'Point taken!',
    'I propose a truce.',
    'Can we vote on this?',
    'A gentler approach, perhaps?',
  ],
]
const asides = [
  'A little warning next time?',
  'I was in the zone.',
  'I need a second.',
  'Was that really necessary?',
  'My chair moved.',
  'I heard you the first time.',
  'I’m still here.',
  'Let’s stick to words.',
  'Watch the monitor!',
  'Can we talk instead?',
  'I’m wide awake now.',
  'You got my attention.',
  'I almost hit Enter.',
  'Did everyone see that?',
  'Good thing I saved.',
  'A tap on the desk would do.',
]
const hash = (s) => [...s].reduce((h, c) => Math.imul(h ^ c.codePointAt(0), 16777619) >>> 0, 2166136261)

export function createPersonalities() {
  const workers = new Map()
  function get(mode, a) {
    const id = mode + '/' + a.key
    if (!workers.has(id)) {
      const seed = hash(id)
      const group = mode + '/' + a.room
      const used = new Set([...workers.values()].filter((p) => p.group === group).map((p) => p.index))
      let index = seed % profiles.length
      if (used.size < profiles.length) while (used.has(index)) index = (index + 1) % profiles.length
      if (workers.size >= 512) workers.delete(workers.keys().next().value)
      workers.set(id, { index, seed, group, hits: 0, visits: 0, profile: profiles[index] })
    }
    return workers.get(id)
  }
  return {
    style(mode, a) {
      const p = get(mode, a)
      return (
        p.profile[1] +
        (p.hits
          ? ' You were startled by the player ' +
            p.hits +
            ' times in the game. Only mention it if asked.'
          : '')
      )
    },
    greet(mode, a) {
      const p = get(mode, a)
      const lines = [
        'You sent for me, Your Majesty?',
        'Reporting in. What’s on your mind?',
        'Quite a view from up here!',
        'At your service, boss.',
        'I’m here. What shall we discuss?',
        'That throne looks comfortable.',
      ]
      return lines[(p.seed + p.visits++) % lines.length]
    },
    react(mode, a) {
      const p = get(mode, a)
      const n = p.hits++
      if (a.key === supervisor.key) return managerReactions[n % managerReactions.length]
      const opening = p.profile[2 + ((p.seed + n) % 4)]
      const ending = asides[(p.index + Math.floor(n / 4) + n * 3) % asides.length]
      return n % 68 < 4 ? opening : opening + ' ' + ending
    },
    clear(mode) {
      for (const key of workers.keys()) if (key.startsWith(mode + '/')) workers.delete(key)
    },
  }
}
