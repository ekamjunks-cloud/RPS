// Which usernames are refused. Used when a player picks a name (claimName), so nobody else ever sees a bad one.
// It catches the usual tricks: numbers for letters (sh1t), underscores between letters (s_h_i_t), stretched letters.
// To block another word, add it to ANYWHERE (blocked even inside a longer name) or, if ordinary words contain it,
// to ALONE (blocked only as a word of its own). If a harmless name is refused, add its word to FINE.

const ANYWHERE = [
  // swearing and sexual
  'fuck', 'fuk', 'fvck', 'phuck', 'shit', 'cunt', 'bitch', 'biatch', 'whore', 'slut', 'bastard', 'asshole', 'arsehole', 'dickhead',
  'cocksuck', 'blowjob', 'handjob', 'penis', 'vagina', 'pussy', 'dildo', 'wank', 'jizz', 'porn', 'pornhub', 'boobs', 'titties',
  'bollock', 'twat', 'milf', 'hentai', 'masturbat', 'ejaculat', 'orgasm', 'bukkake', 'deepthroat', 'cumshot', 'creampie',
  // sexual violence and abuse
  'rapist', 'molest', 'pedophil', 'paedophil', 'childporn',
  // slurs
  'nigger', 'nigga', 'niqqa', 'niqqer', 'faggot', 'tranny', 'retard', 'wetback', 'beaner', 'raghead', 'towelhead', 'sandnig',
  'golliwog', 'gypo', 'chingchong', 'kaffir', 'kafir', 'dalitscum', 'shemale',
  // hate and terror
  'hitler', 'nazi', 'siegheil', 'heilhit', 'kukluxklan', 'whitepower', 'whitepride', 'gasthejew', 'osamabin', 'binladen',
  // telling people to hurt themselves
  'killyourself', 'killurself', 'gokys', 'hangyourself',
  // Hindi and Punjabi
  'madarchod', 'maderchod', 'madarjat', 'behenchod', 'bhenchod', 'bhanchod', 'behnchod', 'benchod', 'bhosdi', 'bhosda',
  'bhosad', 'chutiy', 'chutia', 'chodu', 'gaandu', 'gandu', 'lavda', 'lawda', 'haramzad', 'jhant',
  'jhaat', 'kanjar', 'penchod', 'gashti', 'phudi', 'phuddi', 'katwa',
];
const ALONE = [
  'ass', 'arse', 'cum', 'cock', 'dick', 'tit', 'tits', 'boob', 'anal', 'anus', 'sex', 'sexy', 'nude', 'nudes', 'hoe', 'thot', 'prick',
  'piss', 'crap', 'rape', 'raper', 'raped', 'pedo', 'paedo', 'fag', 'fags', 'dyke', 'homo', 'coon', 'spic', 'chink', 'gook', 'kike',
  'paki', 'pakis', 'nig', 'nigs', 'negro', 'jap', 'gyp', 'gypsy', 'tard', 'spaz', 'mong', 'kkk', 'kys', 'bsdk', 'bkl',
  'mkc', 'bkc', 'mc_bc', 'lund', 'lun', 'chut', 'gand', 'gaand', 'rand', 'saala', 'chuhra', 'chura', 'chamar', 'bhangi',
  'lauda', 'randi', 'harami', 'tatti', 'chakka', 'hijra', 'katua', 'pencho',
  'milfs', 'wtf', 'stfu', 'fck', 'fcuk', 'sht', 'btch',
];
/** Ordinary words and names that contain a blocked one. They are cut out before the check. */
const FINE = ['scunthorpe', 'penistone', 'therapist', 'twater', 'twatch', 'rapper', 'whittler', 'snazz', 'pussycat',
  'milford', 'poorn', 'ignazio', 'bonazzi', 'ufuk', 'fuksa', 'dildora', 'eshita', 'bhooshit', 'bhushit', 'swank', 'gandur', 'shitake', 'shiitake', 'ashkenazi',
  'nazim', 'nazir', 'nazia', 'nazish', 'nazif', 'matsushita', 'yamashita', 'kinoshita', 'takeshita', 'morishita', 'miyashita',
  'harshit', 'akshit', 'rakshit', 'dikshit', 'parikshit', 'lakshit', 'rishit', 'ishit', 'nishit'];

const DIGIT: Record<string, string> = { a: '4', b: '8', e: '3', g: '9', i: '1', l: '1', o: '0', s: '5', t: '7' };
/** A blocked word as a pattern: letters may be stretched or swapped for the number that looks like them. A double
 *  letter stays at least double, so "Niger" isn't read as the slur. */
const pattern = (w: string) => w.replace(/([a-z])\1*/g, run => {
  const c = run[0]!, one = DIGIT[c] ? `[${c}${DIGIT[c]}]` : c;
  return run.length > 1 ? `${one}{${run.length},}` : `${one}+`;
});
const anywhere = new RegExp(ANYWHERE.map(pattern).join('|'));
const alone = new RegExp(`^(?:${ALONE.map(w => pattern(w.replace(/_/g, ''))).join('|')})[0-9]*$`);
const fine = new RegExp([...FINE].sort((a, b) => b.length - a.length).join('|'), 'g');

export function badName(name: string): boolean {
  if (/1488/.test(name)) return true;
  // the whole name without underscores, and again without numbers (fu9ck)
  const joined = name.toLowerCase().replace(/_/g, ''), letters = joined.replace(/[0-9]/g, '');
  if ([joined, letters].some(s => anywhere.test(s.replace(fine, '.')))) return true;
  // each word of the name: split at underscores, numbers and capitals (Big_Dog99, BigDog)
  const capitals = name.replace(/([a-z0-9])([A-Z])/g, '$1_$2');
  const words = [name, capitals].flatMap(n => [...n.split('_'), ...n.split(/[_0-9]+/)]);
  return [...words.map(w => w.toLowerCase()), joined, letters].some(w => alone.test(w.replace(fine, '.')));
}
