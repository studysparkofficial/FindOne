export const goals = [
  { label: 'Study partner', tag: 'Studying', pref: 'A learning partner',
    example: 'I want to study for my exams with someone and quiz each other twice a week.',
    milestone: 'Complete two focused study sessions' },
  { label: 'Co-founder', tag: 'Startups', pref: 'A startup co-founder',
    example: 'I want to build a startup with someone and test our first product with real users.',
    milestone: 'Interview three potential customers' },
  { label: 'Creative partner', tag: 'Art', pref: 'A creative collaborator',
    example: 'I want to work on a creative project together and share a new sketch every Sunday.',
    milestone: 'Share a first draft and exchange feedback' },
  { label: 'Fitness buddy', tag: 'Fitness', pref: 'An accountability partner',
    example: 'I want to train for my first 5K and check in with a running buddy after each run.',
    milestone: 'Go on three short runs' },
  { label: 'New friend', tag: 'Friendship', pref: 'A meaningful friend',
    example: 'I want to make a friend who enjoys good books and long conversations over coffee.',
    milestone: 'Swap favorite books over a coffee chat' },
  { label: 'Travel buddy', tag: 'Travel', pref: 'Someone with similar goals',
    example: 'I want to plan a backpacking trip with someone who loves mountains and local food.',
    milestone: 'Compare two routes and agree on a budget' },
];

export function goalArt(index: number) {
  return { backgroundPosition: (index % 3) * 50 + '% ' + Math.floor(index / 3) * 100 + '%' };
}
