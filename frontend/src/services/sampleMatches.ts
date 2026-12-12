import { goals } from '../data/goals';
import type { MatchProfile, OnboardingDraft, DiscoverFilters } from '../types';

const samples: [string,string,string,string,string[],string][] = [
  ['Anika', 'Delhi', 'India', 'I’m practicing coding interview problems. I’d love to compare solutions and talk through the tricky ones twice a week.', ['Coding','Study','Python','Exams'], 'One graph problem every day'],
  ['Kabir', 'Karnataka', 'India', 'I’m building a tool to help students find internships. Looking for a co-founder to interview students and ship a prototype.', ['Startups','Technology','Design'], 'Making my first prototype'],
  ['Maya', 'London', 'United Kingdom', 'I’m illustrating a short story. I’d love to swap drawings on Sundays with another artist.', ['Art','Design','Illustration'], 'Painting with gouache'],
  ['Rohan', 'Maharashtra', 'India', 'I’m training for a 5K and want a running buddy to keep me accountable three times a week.', ['Running','Fitness','5K'], 'Running without stopping for 25 minutes'],
  ['Zoya', 'Rajasthan', 'India', 'I’m hoping to meet someone who likes trading book recommendations over a cup of coffee.', ['Books','Friendship','Coffee'], 'Finishing a novel every month'],
  ['Leo', 'Ontario', 'Canada', 'I’m planning a low-budget trip through the mountains and want to share ideas with another traveler.', ['Travel','Photography','Hiking'], 'Learning to shoot on film'],
];

export function sampleMatch(draft:OnboardingDraft, excluded:string[], filters:DiscoverFilters = {}):MatchProfile|null {
  const words = new Set((draft.goalsText+' '+draft.interests.join(' ')).toLowerCase().split(/[^a-z0-9]+/).filter(w => w.length>3));
  const candidates = samples.map(([displayName,state,country,goalsText,interests,answer],i) => {
    const sharedInterests = interests.filter(t => words.has(t.toLowerCase()));
    const match:MatchProfile = {
      userId:'sample-'+i, displayName,state,country,goalsText,interests,sharedInterests,
      avatarUrl:null,avatarType:'generated',experienceText:'',
      commitmentLevel:i===1?'deep':i>3?'casual':'steady',availability:i%2?'weekends':'evenings',
      gender:i%2?'male':'female',roleStatus:i===1?'founder':i===2?'freelancer':i===3?'worker':'student',
      connectionPreferences:[goals[i].pref],
      profilePrompts:[{question:'A goal I am chasing this month',answer}],
      whyConnect:sharedInterests.length ? 'You both mentioned '+sharedInterests.join(' and ')+'. Ask about a first step you could take together.' :
        displayName+' is looking for '+goals[i].pref.toLowerCase()+'. See if your schedules and plans fit.',
    };
    const score = (draft.connectionPreferences.includes(goals[i].pref)?10:0) + sharedInterests.length * 3 +
      goalsText.toLowerCase().split(/[^a-z0-9]+/).filter(w=>words.has(w)).length +
      Number(draft.commitmentLevel===match.commitmentLevel) + Number(draft.availability===match.availability);
    return {match,score};
  });
  return candidates.filter(({match:m})=>!excluded.includes(m.userId) &&
    (!filters.interest?.trim() || m.interests.some(t=>t.toLowerCase().includes(filters.interest!.trim().toLowerCase()))) &&
    (!filters.lookingFor || m.connectionPreferences.includes(filters.lookingFor)) &&
    (['gender','roleStatus','country','state','commitmentLevel','availability'] as const).every(k=>!filters[k] || m[k]===filters[k])
  ).sort((a,b)=>b.score-a.score)[0]?.match ?? null;
}
